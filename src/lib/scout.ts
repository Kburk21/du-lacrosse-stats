import type { Play, ScoutGame, ScoutGoal, ScoutGoalie, Shot, ShotTags, Side, Site } from "../types";
import { db, save, slug, type StatsDB } from "./db";
import type { PlayByPlay, RawPlay } from "./playbyplay";
import { cleanName } from "./roster";
import { blankShot, loadShots, needsMark, type ShotRow } from "./shots";

/** Saved in extras on a goal when the goalie wasn't in the cage (out chasing, or pulled). Those goals are left off his maps and need no marks. */
export const OUT = "Out of cage";
export const outOfCage = (t: ShotTags) => t.extras.includes(OUT);
/** A goal still to mark: not out of the cage, and missing its spot or box. */
export const toMark = (t: ShotTags) => !outOfCage(t) && needsMark(t);

/** "Sam Keeper", "KEEPER, Sam" and "S. Keeper" all come out "s keeper". */
export const goalieKey = (s: string) => {
  const w = cleanName(s).toLowerCase().replace(/[^a-z ]/g, " ").trim().split(/\s+/).filter(Boolean);
  return w.length ? `${w[0][0]} ${w[w.length - 1]}` : "";
};
/** "Sam Keeper" and "KEEPER, Sam" are "sam keeper". */
const fullKey = (s: string) => { const w = cleanName(s).toLowerCase().replace(/[^a-z ]/g, " ").trim().split(/\s+/).filter(Boolean); return w.length ? `${w[0]} ${w[w.length - 1]}` : ""; };
/** Is `name` this goalie? By full name when the sheet gives one, so two Goodes on one team never share goals. */
export function isHim(name: string, goalie: string, others: string[]) {
  if (fullKey(name) === fullKey(goalie)) return true;
  if (goalieKey(name) !== goalieKey(goalie)) return false;
  // "S. Keeper" is him, unless a teammate with a different first name has the same initial and last name.
  return !others.some((o) => goalieKey(o) === goalieKey(goalie) && fullKey(o) !== fullKey(goalie) && fullKey(o).split(" ")[0].length > 1);
}
/** The hand and notes are his answers: saved with a stamp each, so two devices keep both. */
export async function saveGoalie(id: string, patch: Partial<Pick<ScoutGoalie, "hand" | "notes">>, d: StatsDB = db) {
  const now = await d.scoutGoalies.get(id);
  if (!now) return;
  const when = { ...now.when };
  for (const k of Object.keys(patch)) when[k] = Math.max(Date.now(), (when[k] ?? 0) + 1);
  await save("scoutGoalies", [{ ...now, ...patch, when }], d);
}
/** Combine one goalie from two devices: the newest scout file's facts, with the newest hand and notes. */
export function mergeGoalie(a: ScoutGoalie, b: ScoutGoalie): ScoutGoalie {
  const [old, now] = b.updatedAt > a.updatedAt ? [a, b] : [b, a];
  const out = { ...now, when: { ...now.when } };
  // Typing a note on a device with the old file can't bring back his old status or numbers.
  if ((old.when?.file ?? 0) > (now.when?.file ?? 0)) { const { team, filmTeam, name, number, status, last } = old; Object.assign(out, { team, filmTeam, name, number, status, last }); out.when.file = old.when!.file; }
  for (const k of ["hand", "notes"] as const) if ((old.when?.[k] ?? 0) > (now.when?.[k] ?? 0)) { out[k] = old[k]; out.when[k] = old.when![k]; }
  return out;
}
/** Same team, whatever the sheet calls it: "St. John's" and "St Johns", "Ohio St." and "Ohio State". */
export const sameTeam = (a: string, b: string) => {
  const t = (s: string) => slug(s.replace(/\bst\.?$/i, "state").replace(/['’]/g, "")).replace(/-?(university|college)-?/g, "");
  return t(a) === t(b);
};

/** Who was in goal for `side` at each play. A goal before the first "at goalie" line goes to the first goalie listed. */
export function inGoal<T extends Pick<Play, "type" | "side" | "player" | "period">>(plays: T[], side: Side): string[] {
  const first = plays.find((p) => p.type === "goalie" && p.side === side)?.player ?? "";
  let now = first;
  return plays.map((p) => { if (p.type === "goalie" && p.side === side && p.player) now = p.player; return now; });
}

/** The goals the scouted team gave up in one game, and who was in goal for each. `pbp` reads the scouted team as "us". */
export function scoutGoals(pbp: Pick<PlayByPlay, "plays">): { goals: ScoutGoal[]; goalies: string[] } {
  const who = inGoal(pbp.plays, "us");
  const goals = pbp.plays.flatMap((p: RawPlay, i): ScoutGoal[] => (p.type === "goal" && p.side === "them" ? [{ period: p.period, clock: p.clock, shooter: p.player, assist: p.other, manUp: p.manUp, goalie: who[i] }] : []));
  return { goals, goalies: [...new Set(pbp.plays.filter((p) => p.type === "goalie" && p.side === "us" && p.player).map((p) => p.player))] };
}

/** One goal against a scouted goalie, from another team's game or from one of ours. */
export interface ScoutRow {
  r: ShotRow; gameId: string; date: string; site: Site;
  /** Who scored on him, like "Brown" or "Denver". */
  against: string;
  /** True when it's one of our own games, so the tags are on our own shot. */
  ours: boolean;
  /** What the sheet left out for this game. */
  note?: string;
}

const rowFor = (game: ScoutGame, g: ScoutGoal, n: number, rec?: Shot): ShotRow => {
  const tags = rec && !rec.deleted ? rec.tags : {};
  const t: ShotTags = { ...blankShot, situation: g.manUp ? "Man-up" : "", ...tags, result: "Goal" };
  return {
    id: scoutShotId(game.id, g, n), number: n, side: "them", period: g.period, clock: g.clock, source: "sheet", official: "Goal",
    names: { shooter: g.shooter, assist: g.assist }, t, score: [0, 0], real: true, started: !!rec, done: !toMark(t), missing: [], warnings: [], rec,
  };
};
export const scoutShotId = (gameId: string, g: ScoutGoal, n: number) => `sc-${gameId.slice(6)}-${g.period}-${g.clock.replace(":", "") || "x"}-${n}`;

/** Every goal he gave up on film: from the scout file's games, plus our own games against his team last season. */
export async function goalieRows(goalie: ScoutGoalie, d: StatsDB = db): Promise<ScoutRow[]> {
  const team = goalie.filmTeam || goalie.team, out: ScoutRow[] = [];
  const games = (await d.scoutGames.toArray()).filter((g) => !g.deleted && g.season === goalie.season - 1 && sameTeam(g.team, team));
  for (const game of games) {
    const recs = new Map((await d.shots.where({ gameId: game.id }).toArray()).map((s) => [s.id, s]));
    game.goals.forEach((g, i) => { if (isHim(g.goalie, goalie.name, game.goalies)) { const id = scoutShotId(game.id, g, i + 1); out.push({ r: rowFor(game, g, i + 1, recs.get(id)), gameId: game.id, date: game.date, site: game.site, against: game.opponent, ours: false, note: game.note }); } });
  }
  // Our own games: the goals we scored while he was in, already tagged as our shots.
  const teams = new Map((await d.teams.toArray()).map((t) => [t.id, t.name]));
  for (const game of await d.games.toArray()) {
    if (game.deleted || game.season !== goalie.season - 1 || !sameTeam(teams.get(game.opponentId) ?? "", team)) continue;
    const plays = (await d.plays.where({ gameId: game.id }).toArray()).filter((p) => !p.deleted).sort((a, b) => a.period - b.period || a.order - b.order);
    const who = inGoal(plays, "them"), when = new Map<string, string[]>(), names = [...new Set(plays.filter((p) => p.type === "goalie" && p.side === "them").map((p) => p.player))];
    plays.forEach((p, i) => { if (p.type === "goal" && p.side === "us") when.set(`${p.period} ${p.clock}`, [...(when.get(`${p.period} ${p.clock}`) ?? []), who[i]]); });
    for (const r of await loadShots(game.id, "us", d)) {
      if (!r.real || r.t.result !== "Goal" || r.official !== "Goal") continue;
      const list = when.get(`${r.period} ${r.clock}`) ?? [];
      // An empty-net goal isn't charged to any goalie, so it isn't his. Skip it after taking its place in the list.
      if (r.t.extras?.includes("Empty net")) { list.shift(); continue; }
      if (!isHim(list.shift() ?? "", goalie.name, names)) continue;
      const name = async (id: string, fallback: string) => { const p = id ? await d.players.get(id) : undefined; return p ? `#${p.number} ${p.name}` : fallback; };
      const named = { ...r, names: { shooter: await name(r.t.shooter, r.names.shooter), assist: await name(r.t.assist, r.names.assist) } };
      out.push({ r: named, gameId: game.id, date: game.date, site: game.site === "Home" ? "Away" : game.site === "Away" ? "Home" : "Neutral", against: "Denver", ours: true });
    }
  }
  return out.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0) || a.r.period - b.r.period || clockLeft(b.r.clock) - clockLeft(a.r.clock));
}
const clockLeft = (c: string) => { const [m, s] = c.split(":").map(Number); return Number.isFinite(m) ? m * 60 + (s || 0) : -1; };

/* ---------- The scout file ---------- */

/** Every goalie we'll scout and the games he played last season, with only what's needed: the goals. Made by us, loaded on each device. */
export interface ScoutFile {
  app: "du-lacrosse-stats"; kind: "scout"; version: 1; season: number;
  goalies: Omit<ScoutGoalie, "id" | "updatedAt" | "hand" | "notes" | "season">[];
  games: Omit<ScoutGame, "id" | "updatedAt">[];
}
export const goalieId = (season: number, team: string, name: string) => `goalie-${season}-${slug(team)}-${slug(name)}`;
export const scoutGameId = (g: Pick<ScoutGame, "team" | "date" | "opponent">) => `scout-${slug(g.team)}-${g.date}-${slug(g.opponent)}`;

/** Gives back null when it's some other kind of file. */
export function readScout(text: string): ScoutFile | null {
  let x: any;
  try { x = JSON.parse(text); } catch { return null; }
  if (x?.app !== "du-lacrosse-stats" || x.kind !== "scout") return null;
  const s = (...v: unknown[]) => v.every((y) => typeof y === "string");
  const good = x.version === 1 && typeof x.season === "number" && Array.isArray(x.goalies) && Array.isArray(x.games)
    && x.goalies.every((g: any) => s(g?.team, g?.name, g?.number, g?.filmTeam, g?.status) && g.last && typeof g.last.goalsAgainst === "number")
    && x.games.every((g: any) => s(g?.team, g?.opponent, g?.date, g?.site) && typeof g.season === "number" && Array.isArray(g.goalies) && Array.isArray(g.goals) && g.goals.every((y: any) => typeof y?.period === "number" && s(y.clock, y.shooter, y.assist, y.goalie)));
  if (!good) throw new Error("This scout file is damaged, or needs a newer version of the app. Nothing was changed.");
  return x;
}

/** Adds what's missing. A goalie already here gets the file's status and numbers but keeps his hand and notes; games never change. */
export async function addScout(file: ScoutFile, d: StatsDB = db) {
  const n = { goalies: 0, games: 0, updated: 0 };
  await d.transaction("rw", [d.scoutGoalies, d.scoutGames, d.meta], async () => {
    for (const g of file.goalies) {
      const id = goalieId(file.season, g.team, g.name), old = await d.scoutGoalies.get(id);
      if (old) {
        const fresh = { ...old, team: g.team, filmTeam: g.filmTeam, name: g.name, number: g.number, status: g.status, last: g.last };
        if (JSON.stringify(fresh) !== JSON.stringify(old)) { await d.scoutGoalies.put({ ...fresh, when: { ...old.when, file: Math.max(Date.now(), (old.when?.file ?? 0) + 1) }, updatedAt: Math.max(Date.now(), old.updatedAt + 1) }); n.updated++; }
        continue;
      }
      await d.scoutGoalies.put({ ...g, id, season: file.season, hand: "", notes: "", updatedAt: 1 });
      n.goalies++;
    }
    for (const g of file.games) {
      const id = scoutGameId(g);
      if (await d.scoutGames.get(id)) continue;
      await d.scoutGames.put({ ...g, id, updatedAt: 1 }); // "never edited", so it can't beat anything from another device
      n.games++;
    }
    if (n.goalies + n.games + n.updated) await d.meta.put({ key: "changeCount", value: (((await d.meta.get("changeCount"))?.value as number) ?? 0) + 1 });
  });
  return n;
}
/** Scout games are other teams' games, so their ids never look like ours. */
export const isScout = (gameId: string) => gameId.startsWith("scout-");
