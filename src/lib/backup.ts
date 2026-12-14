import type { Game, Player, Rec, Team } from "../types";
import type { StatsDB } from "./db";

export const FORMAT = 1;
export interface Snapshot { app: "du-lacrosse-stats"; format: number; teams: Team[]; players: Player[]; games: Game[] }
const TABLES = ["teams", "players", "games"] as const;
const byId = (a: Rec, b: Rec) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

export async function takeSnapshot(d: StatsDB): Promise<{ snap: Snapshot; changeCount: number }> {
  return d.transaction("r", d.teams, d.players, d.games, d.meta, async () => ({
    snap: {
      app: "du-lacrosse-stats" as const, format: FORMAT,
      teams: (await d.teams.toArray()).sort(byId),
      players: (await d.players.toArray()).sort(byId),
      games: (await d.games.toArray()).sort(byId),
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
  const str = (r: any, ...ks: string[]) => ks.every((k) => typeof r[k] === "string");
  const ok: Record<(typeof TABLES)[number], (r: any) => boolean> = {
    teams: (r) => str(r, "name"),
    players: (r) => str(r, "teamId", "number", "name", "position", "classYear") && typeof r.season === "number",
    games: (r) => str(r, "opponentId", "date", "site", "notes") && typeof r.season === "number",
  };
  for (const t of TABLES)
    if (!Array.isArray(x[t]) || !x[t].every((r: any) => r && str(r, "id") && typeof r.updatedAt === "number" && ok[t](r)))
      throw new Error("Part of this backup is damaged. Nothing was changed.");
  return x;
}

/** Combine a backup with what's here. The newest version of each item wins; nothing only on this device is lost. */
export async function mergeIn(d: StatsDB, snap: Snapshot) {
  const n = { teams: 0, players: 0, games: 0 };
  await d.transaction("rw", d.teams, d.players, d.games, async () => {
    for (const t of TABLES)
      for (const r of snap[t]) {
        const mine = (await d.table(t).get(r.id)) as Rec | undefined;
        if (!mine || r.updatedAt > mine.updatedAt) { await d.table(t).put(r); n[t]++; }
      }
  });
  return n;
}

/** The online copy is one shared file plus one file per game, so tagging one game never rewrites the others. */
export function toFiles(s: Snapshot): Record<string, string> {
  const file = (part: Partial<Snapshot>) => JSON.stringify({ app: s.app, format: s.format, teams: [], players: [], games: [], ...part }, null, 1);
  const files: Record<string, string> = { "shared.json": file({ teams: s.teams, players: s.players }) };
  for (const g of s.games) files[`games/${g.id}.json`] = file({ games: [g] });
  return files;
}
