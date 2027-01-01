import type { ScoutTeam, TeamLine, TeamPlayer } from "../types";
import { db, save, slug, type StatsDB } from "./db";

/**
 * The opponent scouting sheet. What each player on a team we'll face did last season, from the official box scores,
 * and who's on the new roster. It has player names, so it's a file loaded on each device and never part of the public app.
 */
export interface TeamScoutFile { app: "du-lacrosse-stats"; kind: "teamscout"; version: 1; season: number; made: number; teams: Omit<ScoutTeam, "id" | "updatedAt" | "notes" | "season" | "made">[] }
export const scoutTeamId = (season: number, team: string) => `opponent-${season}-${slug(team)}`;
export const isTeamId = (id: string) => id.startsWith("opponent-");

const str = (...v: unknown[]) => v.every((y) => typeof y === "string"), nums = (l: unknown, n: number) => Array.isArray(l) && l.length === n && l.every((x) => typeof x === "number");
/** Every player number in a row points at someone on the team. -1 is "the sheet leaves him out". */
const real = (t: any, l: number[], at: number[], low = 0) => at.every((i) => Number.isInteger(l[i]) && l[i] >= low && l[i] < t.players.length);
/** The same check for the file and for a backup. */
export const goodTeam = (t: any) => str(t?.team, t?.roster) && Array.isArray(t.players) && t.players.every((p: any) => str(p?.name, p?.number, p?.pos, p?.year, p?.now))
  && Array.isArray(t.games) && t.games.every((g: any) => str(g?.date, g?.opponent) && typeof g.us === "number" && typeof g.them === "number" && Array.isArray(g.lines) && g.lines.every((l: any) => nums(l, 10) && real(t, l, [0]))
    && Array.isArray(g.goalies) && g.goalies.every((l: any) => nums(l, 4) && real(t, l, [0])) && Array.isArray(g.goals) && g.goals.every((l: any) => nums(l, 4) && real(t, l, [1, 2], -1)) && Array.isArray(g.against) && g.against.every((n: unknown) => typeof n === "number"))
  && Array.isArray(t.added) && t.added.every((p: any) => str(p?.name, p?.number, p?.pos, p?.year, p?.from) && (p.line === undefined || nums(p.line, 10)));

/** Gives back null when it's some other kind of file. */
export function readTeamScout(text: string): TeamScoutFile | null {
  let x: any;
  try { x = JSON.parse(text); } catch { return null; }
  if (x?.app !== "du-lacrosse-stats" || x.kind !== "teamscout") return null;
  if (x.version !== 1 || typeof x.season !== "number" || typeof x.made !== "number" || !Array.isArray(x.teams) || !x.teams.every(goodTeam)) throw new Error("This scouting file is damaged, or needs a newer version of the app. Nothing was changed.");
  return x;
}
/** Adds or updates each team. The coach's notes are never touched. */
export async function addTeamScout(file: TeamScoutFile, d: StatsDB = db) {
  const n = { added: 0, updated: 0 };
  await d.transaction("rw", [d.scoutTeams, d.meta], async () => {
    for (const t of file.teams) {
      const id = scoutTeamId(file.season, t.team), old = await d.scoutTeams.get(id);
      if (!old) { await d.scoutTeams.put({ ...t, id, season: file.season, made: file.made, notes: "", updatedAt: 1 }); n.added++; continue; } // "never edited"
      const fresh = { ...old, ...t };
      if (file.made >= old.made && JSON.stringify(fresh) !== JSON.stringify(old)) { await d.scoutTeams.put({ ...fresh, made: file.made, updatedAt: Math.max(Date.now(), old.updatedAt + 1) }); n.updated++; }
    }
    if (n.added + n.updated) await d.meta.put({ key: "changeCount", value: (((await d.meta.get("changeCount"))?.value as number) ?? 0) + 1 });
  });
  return n;
}
export async function saveTeamNotes(id: string, notes: string, d: StatsDB = db) {
  const now = await d.scoutTeams.get(id);
  if (now) await save("scoutTeams", [{ ...now, notes, when: { ...now.when, notes: Math.max(Date.now(), (now.when?.notes ?? 0) + 1) } }], d);
}
/** One team from two devices: the newest file's players and games, with the newest notes. Typing a note can't bring back an old roster. */
export function mergeTeam(a: ScoutTeam, b: ScoutTeam): ScoutTeam {
  const [old, now] = b.made !== a.made ? (b.made > a.made ? [a, b] : [b, a]) : b.updatedAt > a.updatedAt ? [a, b] : [b, a];
  const out = { ...now, updatedAt: Math.max(a.updatedAt, b.updatedAt) };
  return (old.when?.notes ?? 0) > (now.when?.notes ?? 0) ? { ...out, notes: old.notes, when: { ...now.when, notes: old.when!.notes } } : out;
}

/* ---------- What the sheet shows ---------- */

export interface PlayerSeason {
  p: TeamPlayer; games: number; goals: number; assists: number; shots: number; onGoal: number; groundBalls: number; turnovers: number; caused: number; won: number; lost: number;
  /** From the play-by-play: goals with an assist, and man-up goals. */
  assisted: number; manUp: number;
}
export type Games = ScoutTeam["games"];
/** Each player's numbers over these games. Anyone with no game in them is left out. */
export function playerSeasons(t: ScoutTeam, games: Games = t.games): PlayerSeason[] {
  const sum = (lines: TeamLine[], i: number) => lines.reduce((n, l) => n + l[i], 0);
  return t.players.flatMap((p, i) => {
    const lines = games.flatMap((g) => g.lines.filter((l) => l[0] === i)), goals = games.flatMap((g) => g.goals.filter((x) => x[1] === i));
    return lines.length ? [{ p, games: lines.length, goals: sum(lines, 1), assists: sum(lines, 2), shots: sum(lines, 3), onGoal: sum(lines, 4), groundBalls: sum(lines, 5), turnovers: sum(lines, 6), caused: sum(lines, 7), won: sum(lines, 8), lost: sum(lines, 9), assisted: goals.filter((x) => x[2] >= 0).length, manUp: goals.filter((x) => x[3] === 1).length }] : [];
  });
}
export const points = (s: PlayerSeason) => s.goals + s.assists;
export const byPoints = (a: PlayerSeason, b: PlayerSeason) => points(b) - points(a) || b.goals - a.goals || b.shots - a.shots;
/** Who sets up who: [passer, scorer, goals], most first. */
export function pairs(t: ScoutTeam, games: Games = t.games) {
  const m = new Map<string, [number, number, number]>();
  for (const [, scorer, passer] of games.flatMap((g) => g.goals)) if (scorer >= 0 && passer >= 0) { const k = `${passer}-${scorer}`, x = m.get(k) ?? [passer, scorer, 0]; x[2]++; m.set(k, x); }
  return [...m.values()].sort((a, b) => b[2] - a[2]).map(([a, b, n]) => ({ from: t.players[a], to: t.players[b], n }));
}
/** Goals for and against in each quarter, overtime together. */
export function quarters(games: Games) {
  return ["1st", "2nd", "3rd", "4th", "Overtime"].map((name, q) => ({
    name, us: games.reduce((n, g) => n + g.goals.filter((x) => (q === 4 ? x[0] > 4 : x[0] === q + 1)).length, 0),
    them: games.reduce((n, g) => n + (q === 4 ? g.against.slice(4) : [g.against[q] ?? 0]).reduce((a, b) => a + b, 0), 0),
  })).filter((r) => r.name !== "Overtime" || r.us + r.them > 0);
}
export function goalieSeasons(t: ScoutTeam, games: Games = t.games) {
  return t.players.flatMap((p, i) => {
    const l = games.flatMap((g) => g.goalies.filter((x) => x[0] === i && x[1] + x[2] + x[3] > 0));
    return l.length ? [{ p, games: l.length, seconds: l.reduce((n, x) => n + x[1], 0), against: l.reduce((n, x) => n + x[2], 0), saves: l.reduce((n, x) => n + x[3], 0) }] : [];
  }).sort((a, b) => b.seconds - a.seconds);
}
