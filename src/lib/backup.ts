import type { Faceoff, Game, Play, Player, Possession, Rec, Team } from "../types";
import { inOrder, type StatsDB } from "./db";

/** 2 added plays and possessions, 3 added faceoffs. An older app refuses a newer number, so it can't save over them. */
export const FORMAT = 3;
export interface Snapshot { app: "du-lacrosse-stats"; format: number; teams: Team[]; players: Player[]; games: Game[]; plays: Play[]; possessions: Possession[]; faceoffs: Faceoff[] }
const TABLES = ["teams", "players", "games", "plays", "possessions", "faceoffs"] as const;
const byId = (a: Rec, b: Rec) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

export async function takeSnapshot(d: StatsDB): Promise<{ snap: Snapshot; changeCount: number }> {
  return d.transaction("r", [d.teams, d.players, d.games, d.plays, d.possessions, d.faceoffs, d.meta], async () => ({
    snap: {
      app: "du-lacrosse-stats" as const, format: FORMAT,
      teams: (await d.teams.toArray()).sort(byId),
      players: (await d.players.toArray()).sort(byId),
      games: (await d.games.toArray()).sort(byId),
      plays: (await d.plays.toArray()).sort(byId),
      possessions: (await d.possessions.toArray()).sort(byId),
      faceoffs: (await d.faceoffs.toArray()).sort(byId),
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
  const str = (r: any, ...ks: string[]) => ks.every((k) => typeof r[k] === "string");
  const ok: Record<(typeof TABLES)[number], (r: any) => boolean> = {
    teams: (r) => str(r, "name"),
    players: (r) => str(r, "teamId", "number", "name", "position", "classYear") && typeof r.season === "number",
    games: (r) => str(r, "opponentId", "date", "site", "notes") && typeof r.season === "number",
    plays: (r) => str(r, "gameId", "possessionId", "clock", "type", "side", "player", "raw") && typeof r.period === "number" && typeof r.order === "number",
    possessions: (r) => str(r, "gameId", "startClock") && (r.side === "us" || r.side === "them") && typeof r.period === "number" && typeof r.order === "number" && Array.isArray(r.checked),
    faceoffs: (r) => str(r, "gameId", "clock", "winner", "violation") && typeof r.period === "number" && Array.isArray(r.checked) && !!r.tags && typeof r.tags === "object",
  };
  for (const t of TABLES)
    if (!Array.isArray(x[t]) || !x[t].every((r: any) => r && str(r, "id") && typeof r.updatedAt === "number" && ok[t](r)))
      throw new Error("Part of this backup is damaged. Nothing was changed.");
  return x;
}

/** The same faceoff tagged on two devices: keep the newest answer to each question, not just the newest faceoff. */
function mergeFaceoff(a: Faceoff, b: Faceoff): Faceoff {
  const [old, now] = b.updatedAt > a.updatedAt ? [a, b] : [b, a];
  const tags: Record<string, unknown> = { ...now.tags }, when = { ...now.when };
  for (const k of new Set([...Object.keys(old.tags), ...Object.keys(old.when ?? {})]) as Set<keyof typeof when>) {
    if ((old.when?.[k] ?? 0) <= (now.when?.[k] ?? -1)) continue;
    if (k in old.tags) tags[k] = old.tags[k]; else delete tags[k];
    when[k] = old.when?.[k] ?? 0;
  }
  return { ...now, tags: inOrder(tags), when: inOrder(when) };
}

/** Combine a backup with what's here. The newest version of each item wins; nothing only on this device is lost. */
export async function mergeIn(d: StatsDB, snap: Snapshot) {
  const n = { teams: 0, players: 0, games: 0, plays: 0, possessions: 0, faceoffs: 0 };
  await d.transaction("rw", [d.teams, d.players, d.games, d.plays, d.possessions, d.faceoffs], async () => {
    for (const t of TABLES)
      for (const r of snap[t]) {
        const mine = (await d.table(t).get(r.id)) as Rec | undefined;
        if (mine && t === "faceoffs") {
          const both = mergeFaceoff(mine as Faceoff, r as Faceoff);
          if (JSON.stringify([both.tags, both.updatedAt]) !== JSON.stringify([(mine as Faceoff).tags, mine.updatedAt])) { await d.faceoffs.put(both); n[t]++; }
        } else if (!mine || r.updatedAt > mine.updatedAt) { await d.table(t).put(r); n[t]++; }
      }
  });
  return n;
}

/** The online copy is one shared file plus one file per game, so tagging one game never rewrites the others. */
export function toFiles(s: Snapshot): Record<string, string> {
  const file = (part: Partial<Snapshot>) => JSON.stringify({ app: s.app, format: s.format, teams: [], players: [], games: [], plays: [], possessions: [], faceoffs: [], ...part }, null, 1);
  const files: Record<string, string> = { "shared.json": file({ teams: s.teams, players: s.players }) };
  for (const g of s.games) files[`games/${g.id}.json`] = file({ games: [g], plays: s.plays.filter((p) => p.gameId === g.id), possessions: s.possessions.filter((p) => p.gameId === g.id), faceoffs: s.faceoffs.filter((p) => p.gameId === g.id) });
  return files;
}
