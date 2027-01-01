import { VIEW } from "./view";
import Dexie, { type Table } from "dexie";
import { DU_ID, type Faceoff, type Game, type Play, type Player, type Possession, type Rec, type ScoutGame, type ScoutGoalie, type ScoutTeam, type Shot, type Team } from "../types";

/** Facts about this device only. Never included in a backup (it holds the GitHub key). */
export interface Meta { key: string; value: unknown }

export class StatsDB extends Dexie {
  teams!: Table<Team, string>;
  players!: Table<Player, string>;
  games!: Table<Game, string>;
  plays!: Table<Play, string>;
  possessions!: Table<Possession, string>;
  faceoffs!: Table<Faceoff, string>;
  shots!: Table<Shot, string>;
  scoutGoalies!: Table<ScoutGoalie, string>;
  scoutGames!: Table<ScoutGame, string>;
  scoutTeams!: Table<ScoutTeam, string>;
  meta!: Table<Meta, string>;
  constructor(name = "du-lacrosse-stats") {
    super(name);
    this.version(1).stores({
      teams: "id",
      players: "id, [teamId+season]",
      games: "id, date",
      meta: "key",
    });
    this.version(2).stores({ plays: "id, gameId", possessions: "id, gameId" });
    this.version(3).stores({ faceoffs: "id, gameId" });
    this.version(4).stores({ shots: "id, gameId" });
    this.version(5).stores({ scoutGoalies: "id", scoutGames: "id" });
    this.version(6).stores({ scoutTeams: "id" });
    this.on("populate", (tx) => {
      // updatedAt 1 = "never edited", so it can't beat a real change from another device.
      void tx.table("teams").add({ id: DU_ID, name: "Denver", updatedAt: 1 });
    });
  }
}
/** The staff page keeps its own copy, so it can never touch the coach's work on the same device. */
export const db = new StatsDB(VIEW ? "du-lacrosse-view" : "du-lacrosse-stats");

export const slug = (s: string) =>
  s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");

/** Always the same order, so two devices with the same answers make the same backup. */
export const inOrder = <T extends object>(x: T): T => Object.fromEntries(Object.entries(x).sort(([a], [b]) => (a < b ? -1 : 1))) as T;

export const getMeta = async <T>(key: string, d: StatsDB = db) => (await d.meta.get(key))?.value as T | undefined;
export const setMeta = (key: string, value: unknown, d: StatsDB = db) => d.meta.put({ key, value });

export interface Tables { teams: Team; players: Player; games: Game; plays: Play; possessions: Possession; faceoffs: Faceoff; shots: Shot; scoutGoalies: ScoutGoalie; scoutGames: ScoutGame; scoutTeams: ScoutTeam }

/** The only way the app saves your work. Stamps the time and marks that a backup is needed, all or nothing. */
export async function save<T extends keyof Tables>(table: T, recs: (Omit<Tables[T], "updatedAt"> & { id: string })[], d: StatsDB = db) {
  await d.transaction("rw", d.table(table), d.meta, async () => {
    for (const r of recs) {
      const old = (await d.table(table).get(r.id)) as Rec | undefined;
      // Always newer than the copy it replaces, even if this device's clock is behind.
      await d.table(table).put({ ...r, updatedAt: Math.max(Date.now(), (old?.updatedAt ?? 0) + 1) });
    }
    const n = ((await d.meta.get("changeCount"))?.value as number) ?? 0;
    await d.meta.put({ key: "changeCount", value: n + 1 });
  });
}

/** A school already on the list, matched by name so spelling fixes and capital letters don't matter. */
export const findTeam = async (name: string, d: StatsDB = db) =>
  (await d.teams.toArray()).find((t) => !t.deleted && slug(t.name) === slug(name));

/** The same new school name always gives the same id, so two devices don't create it twice. */
export async function findOrAddTeam(name: string, d: StatsDB = db) {
  const found = await findTeam(name, d);
  if (found) return found.id;
  const clean = name.trim().replace(/\s+/g, " ");
  const base = "team-" + slug(clean);
  let id = base;
  // Skip an id that belongs to a team since renamed to something else.
  for (let n = 2; ; n++) {
    const taken = await d.teams.get(id);
    if (!taken || taken.deleted) break;
    id = `${base}-${n}`;
  }
  await save("teams", [{ id, name: clean }], d);
  return id;
}
