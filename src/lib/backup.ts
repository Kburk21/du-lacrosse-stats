import type { Faceoff, Game, Play, Player, Possession, Rec, ScoutGame, ScoutGoalie, ScoutTeam, Shot, Team } from "../types";
import { inOrder, type StatsDB } from "./db";
import { dropCopies } from "./season";
import { isScout, mergeGoalie } from "./scout";
import { goodTeam, mergeTeam } from "./teamScout";

/** 2 added plays and possessions, 3 added faceoffs, 4 added shots, 5 added the goalie scout, 6 added opponent sheets. An older app refuses a newer number, so it can't save over them. */
export const FORMAT = 6;
export interface Snapshot { app: "du-lacrosse-stats"; format: number; teams: Team[]; players: Player[]; games: Game[]; plays: Play[]; possessions: Possession[]; faceoffs: Faceoff[]; shots: Shot[]; scoutGoalies: ScoutGoalie[]; scoutGames: ScoutGame[]; scoutTeams: ScoutTeam[] }
const TABLES = ["teams", "players", "games", "plays", "possessions", "faceoffs", "shots", "scoutGoalies", "scoutGames", "scoutTeams"] as const;
const byId = (a: Rec, b: Rec) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

export async function takeSnapshot(d: StatsDB): Promise<{ snap: Snapshot; changeCount: number }> {
  return d.transaction("r", [d.teams, d.players, d.games, d.plays, d.possessions, d.faceoffs, d.shots, d.scoutGoalies, d.scoutGames, d.scoutTeams, d.meta], async () => ({
    snap: {
      app: "du-lacrosse-stats" as const, format: FORMAT,
      teams: (await d.teams.toArray()).sort(byId),
      players: (await d.players.toArray()).sort(byId),
      games: (await d.games.toArray()).sort(byId),
      plays: (await d.plays.toArray()).sort(byId),
      possessions: (await d.possessions.toArray()).sort(byId),
      faceoffs: (await d.faceoffs.toArray()).sort(byId),
      shots: (await d.shots.toArray()).sort(byId),
      scoutGoalies: (await d.scoutGoalies.toArray()).sort(byId),
      scoutGames: (await d.scoutGames.toArray()).sort(byId),
      scoutTeams: (await d.scoutTeams.toArray()).sort(byId),
    },
    changeCount: ((await d.meta.get("changeCount"))?.value as number) ?? 0,
  }));
}

/** Reads a backup and refuses anything damaged, so a bad file can never touch saved games. */
export function readSnapshot(text: string): Snapshot {
  let x: any;
  try { x = JSON.parse(text); } catch { throw new Error("This file is damaged or isn't a backup file. Nothing was changed."); }
  if (x?.app !== "du-lacrosse-stats") throw new Error("This isn't a DU Lacrosse Stats backup file. Nothing was changed.");
  if (!(x.format <= FORMAT)) throw new Error("This backup came from a newer version of the app. Update the app on this device, then try again. Nothing was changed.");
  if (x.format === 1) { x.plays = []; x.possessions = []; }
  if (x.format < 3) x.faceoffs = [];
  if (x.format < 4) x.shots = [];
  if (x.format < 5) { x.scoutGoalies = []; x.scoutGames = []; }
  if (x.format < 6) x.scoutTeams = [];
  const str = (r: any, ...ks: string[]) => ks.every((k) => typeof r[k] === "string");
  const ok: Record<(typeof TABLES)[number], (r: any) => boolean> = {
    teams: (r) => str(r, "name"),
    players: (r) => str(r, "teamId", "number", "name", "position", "classYear") && typeof r.season === "number",
    games: (r) => str(r, "opponentId", "date", "site", "notes") && typeof r.season === "number",
    plays: (r) => str(r, "gameId", "possessionId", "clock", "type", "side", "player", "raw") && typeof r.period === "number" && typeof r.order === "number",
    possessions: (r) => str(r, "gameId", "startClock") && (r.side === "us" || r.side === "them") && typeof r.period === "number" && typeof r.order === "number" && Array.isArray(r.checked),
    shots: (r) => str(r, "gameId", "clock") && (r.side === "us" || r.side === "them") && typeof r.period === "number" && Array.isArray(r.checked) && !!r.tags && typeof r.tags === "object",
    scoutGoalies: (r) => str(r, "team", "name", "number", "filmTeam", "status", "hand", "notes") && typeof r.season === "number" && !!r.last && typeof r.last === "object",
    scoutGames: (r) => str(r, "team", "opponent", "date", "site") && typeof r.season === "number" && Array.isArray(r.goals) && r.goals.every((g: any) => g && typeof g.period === "number" && typeof g.clock === "string" && typeof g.shooter === "string" && typeof g.goalie === "string") && Array.isArray(r.goalies),
    scoutTeams: (r) => str(r, "notes") && typeof r.season === "number" && goodTeam(r),
    faceoffs: (r) => str(r, "gameId", "clock", "winner", "violation") && typeof r.period === "number" && Array.isArray(r.checked) && !!r.tags && typeof r.tags === "object",
  };
  for (const t of TABLES)
    if (!Array.isArray(x[t]) || !x[t].every((r: any) => r && str(r, "id") && typeof r.updatedAt === "number" && ok[t](r)))
      throw new Error("Part of this backup is damaged. Nothing was changed.");
  return x;
}

/** Stamps in `when` that aren't tags. fresh = this id started over with a different shot. */
const NOT_TAGS = new Set(["notReal", "checked", "moved", "fresh"]);
type Both = Faceoff | Shot;
type Stamps = Record<string, number>;
/** Bring answers from `from` into `into` wherever they're newer. */
function fold(into: Both, from: Both, after = -1): Both {
  const out = { ...into } as Both & Record<string, unknown>, tags: Record<string, unknown> = { ...into.tags }, when: Stamps = { ...into.when };
  const its = from.tags as Record<string, unknown>, stamps = (from.when ?? {}) as Stamps;
  for (const k of new Set([...Object.keys(its), ...Object.keys(stamps)])) {
    const at = stamps[k] ?? 0;
    if (at <= after || at <= (when[k] ?? -1) || k === "moved" || k === "fresh") continue;
    if (NOT_TAGS.has(k)) out[k] = (from as unknown as Record<string, unknown>)[k];
    else if (k in its) tags[k] = its[k]; else delete tags[k];
    when[k] = at;
  }
  return { ...out, tags: inOrder(tags), when: inOrder(when) } as Both;
}
/** The same faceoff or shot tagged on two devices: keep the newest answer to each question, not just the newest record. */
function mergeTags(a: Both, b: Both): Both {
  const [old, now] = b.updatedAt > a.updatedAt ? [a, b] : [b, a];
  const at = (x: Both, k: string) => ((x.when ?? {}) as Stamps)[k] ?? 0;
  const fo = at(old, "fresh"), fn = at(now, "fresh");
  // One device gave this id to a different shot. Answers from before that belong to the old one.
  const out = fo > fn ? { ...fold(old, now, fo), updatedAt: now.updatedAt } : fold(now, old, fn > fo ? fn : -1);
  const move = at(old, "moved") > at(now, "moved") ? old : now;
  if (at(move, "moved")) { out.movedTo = move.movedTo; out.deleted = move.deleted; out.when = inOrder({ ...out.when, moved: at(move, "moved") }); }
  return out;
}

/** Combine a backup with what's here. The newest version of each item wins; nothing only on this device is lost. */
export async function mergeIn(d: StatsDB, snap: Snapshot) {
  const n = { teams: 0, players: 0, games: 0, plays: 0, possessions: 0, faceoffs: 0, shots: 0, scoutGoalies: 0, scoutGames: 0, scoutTeams: 0 };
  await d.transaction("rw", [d.teams, d.players, d.games, d.plays, d.possessions, d.faceoffs, d.shots, d.scoutGoalies, d.scoutGames, d.scoutTeams], async () => {
    for (const t of TABLES)
      for (const r of snap[t]) {
        const mine = (await d.table(t).get(r.id)) as Rec | undefined;
        if (mine && (t === "faceoffs" || t === "shots")) {
          const both = mergeTags(mine as Both, r as Both);
          if (JSON.stringify(inOrder(both)) !== JSON.stringify(inOrder(mine))) { await d.table(t).put(both); n[t]++; }
        } else if (mine && t === "scoutGoalies") {
          const both = mergeGoalie(mine as ScoutGoalie, r as ScoutGoalie);
          if (JSON.stringify(both) !== JSON.stringify(mine)) { await d.table(t).put(both); n[t]++; }
        } else if (mine && t === "scoutTeams") {
          const both = mergeTeam(mine as ScoutTeam, r as ScoutTeam);
          if (JSON.stringify(both) !== JSON.stringify(mine)) { await d.table(t).put(both); n[t]++; }
        } else if (!mine || r.updatedAt > mine.updatedAt) { await d.table(t).put(r); n[t]++; }
      }
    // Tags put on an old time by one device, after another device moved that faceoff or shot to its corrected time.
    for (const t of ["faceoffs", "shots"] as const)
      for (const old of await d.table<Both, string>(t).filter((x) => !!x.deleted && !!x.movedTo).toArray()) {
        const to = await d.table<Both, string>(t).get(old.movedTo!);
        if (!to || to.deleted) continue;
        const both = { ...fold(to, old), updatedAt: Math.max(to.updatedAt, old.updatedAt) };
        if (JSON.stringify([both.tags, both.notReal, both.checked]) !== JSON.stringify([inOrder(to.tags), to.notReal, to.checked])) { await d.table(t).put(both); n[t]++; }
      }
    await dropCopies(d);
  });
  return n;
}

/** The online copy is one shared file plus one file per game, so tagging one game never rewrites the others. */
export function toFiles(s: Snapshot): Record<string, string> {
  const file = (part: Partial<Snapshot>) => JSON.stringify({ app: s.app, format: s.format, teams: [], players: [], games: [], plays: [], possessions: [], faceoffs: [], shots: [], scoutGoalies: [], scoutGames: [], scoutTeams: [], ...part }, null, 1);
  const files: Record<string, string> = { "shared.json": file({ teams: s.teams, players: s.players }) };
  for (const g of s.games) files[`games/${g.id}.json`] = file({ games: [g], plays: s.plays.filter((p) => p.gameId === g.id), possessions: s.possessions.filter((p) => p.gameId === g.id), faceoffs: s.faceoffs.filter((p) => p.gameId === g.id), shots: s.shots.filter((p) => p.gameId === g.id) });
  // The goalie scout is its own file: other teams' games, and the goals tagged in them.
  if (s.scoutGoalies.length || s.scoutGames.length || s.scoutTeams.length) files["scout.json"] = file({ scoutGoalies: s.scoutGoalies, scoutGames: s.scoutGames, scoutTeams: s.scoutTeams, shots: s.shots.filter((p) => isScout(p.gameId)) });
  return files;
}
