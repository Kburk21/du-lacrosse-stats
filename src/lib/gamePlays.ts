import { DU_ID, type Game, type Play, type Player, type Possession, type Side } from "../types";
import { db, save, type StatsDB } from "./db";
import type { PlayByPlay } from "./playbyplay";
import { buildGame, flip, viewPossessions, type PossessionView } from "./possessions";
import { findPlayer } from "./roster";

type New<T> = Omit<T, "updatedAt">;
export interface Change { plays?: New<Play>[]; possessions?: New<Possession>[]; games?: New<Game>[] }
const TABLES = ["plays", "possessions", "games"] as const;

/** Save several things together, all or nothing. Gives back a way to undo it. */
export async function applyChange(c: Change, d: StatsDB = db): Promise<() => Promise<void>> {
  const before: Change = {};
  await d.transaction("rw", [d.plays, d.possessions, d.games, d.meta], async () => {
    for (const t of TABLES) {
      const recs = c[t];
      if (!recs?.length) continue;
      const old = await d.table(t).bulkGet(recs.map((r) => r.id));
      // Something that didn't exist before is undone by marking it deleted.
      before[t] = recs.map((r, i) => old[i] ?? { ...r, deleted: true }) as never;
      await save(t, recs as never, d);
    }
  });
  return async () => { await applyChange(before, d); };
}

export async function rosters(game: Game, d: StatsDB = db): Promise<Record<Side, Player[]>> {
  const get = (teamId: string) => d.players.where({ teamId, season: game.season }).filter((p) => !p.deleted).toArray();
  return { us: await get(DU_ID), them: await get(game.opponentId) };
}

const live = async <T extends Play | Possession>(t: "plays" | "possessions", gameId: string, d: StatsDB) =>
  (await d.table<T, string>(t).where({ gameId }).toArray()).filter((r) => !r.deleted);

/** Put an imported play-by-play into a game, replacing the one that was there. */
export async function saveImport(game: Game, pbp: PlayByPlay, d: StatsDB = db) {
  const r = await rosters(game, d);
  const built = buildGame(game.id, pbp, r.us, r.them);
  const extra = <T extends { id: string }>(old: T[], now: { id: string }[]) => { const keep = new Set(now.map((x) => x.id)); return old.filter((x) => !keep.has(x.id)).map((x) => ({ ...x, deleted: true })); };
  return applyChange({
    plays: [...built.plays, ...extra(await live<Play>("plays", game.id, d), built.plays)],
    possessions: [...built.possessions, ...extra(await live<Possession>("possessions", game.id, d), built.possessions)],
    games: [{ ...game, official: pbp.official }],
  }, d);
}

export async function loadPossessions(gameId: string, d: StatsDB = db): Promise<PossessionView[]> {
  const game = await d.games.get(gameId);
  const them = (game && (await d.teams.get(game.opponentId))?.name) || "The other team";
  return viewPossessions(await live<Possession>("possessions", gameId, d), await live<Play>("plays", gameId, d), { us: "Denver", them });
}

/** After a roster is filled in, connect plays whose player wasn't on it before. Never changes one that's already connected. */
export async function connectPlayers(game: Game, d: StatsDB = db) {
  const r = await rosters(game, d);
  const id = (s: Side | "", name: string) => (s && findPlayer(r[s], name)?.id) || "";
  const changed: Play[] = [];
  for (const p of await live<Play>("plays", game.id, d)) {
    if (!p.side) continue;
    const fo = p.type === "faceoff";
    const next = {
      ...p,
      playerId: p.playerId || id(fo ? "us" : p.side, p.player),
      otherId: p.otherId || id(fo ? "them" : p.type === "goal" ? p.side : flip(p.side), p.other),
      groundId: p.groundId || id(p.side, p.ground),
    };
    if (next.playerId !== p.playerId || next.otherId !== p.otherId || next.groundId !== p.groundId) changed.push(next);
  }
  if (changed.length) await applyChange({ plays: changed }, d);
}

const between = (a?: number, b?: number) => (a === undefined ? (b ?? 2) - 1 : b === undefined ? a + 1 : (a + b) / 2);
const samePeriod = (a?: PossessionView, b?: PossessionView) => (a && b && a.pos.period === b.pos.period ? a : undefined);

/** The fixes a coach can make to the possession list. Each one returns what to save, and never changes an official play. */
export const fixes = {
  switchTeam: (v: PossessionView): Change => ({ possessions: [{ ...v.pos, side: flip(v.pos.side), checked: [], startHow: undefined, endHow: undefined }] }),
  looksRight: (v: PossessionView, code: string): Change => ({ possessions: [{ ...v.pos, checked: [...v.pos.checked, code] }] }),
  startedWith: (v: PossessionView, startHow: string): Change => ({ possessions: [{ ...v.pos, startHow }] }),
  endedWith: (v: PossessionView, endHow: string): Change => ({ possessions: [{ ...v.pos, endHow }] }),
  checkAgain: (v: PossessionView): Change => ({ possessions: [{ ...v.pos, checked: [], startHow: undefined, endHow: undefined }] }),
  setTime: (v: PossessionView, startClock: string): Change => ({ possessions: [{ ...v.pos, startClock }] }),
  joinPrevious: (prev: PossessionView, v: PossessionView): Change => ({
    plays: v.plays.map((p) => ({ ...p, possessionId: prev.pos.id })),
    possessions: [{ ...v.pos, deleted: true }],
  }),
  split: (v: PossessionView, at: Play, next?: PossessionView): Change => {
    const moved = v.plays.filter((p) => p.order >= at.order);
    const id = crypto.randomUUID();
    const side = moved.find((p) => p.side && !["penalty", "timeout", "goalie"].includes(p.type))?.side || flip(v.pos.side);
    return {
      possessions: [{ id, gameId: v.pos.gameId, period: v.pos.period, order: between(v.pos.order, samePeriod(next, v)?.pos.order), side, startClock: "", checked: [] }],
      plays: moved.map((p) => ({ ...p, possessionId: id })),
    };
  },
  addBefore: (v: PossessionView, prev?: PossessionView): Change => ({
    possessions: [{ id: crypto.randomUUID(), gameId: v.pos.gameId, period: v.pos.period, order: between(samePeriod(prev, v)?.pos.order, v.pos.order), side: flip(v.pos.side), startClock: "", checked: [] }],
  }),
  remove: (v: PossessionView): Change => ({ possessions: [{ ...v.pos, deleted: true }] }),
};
