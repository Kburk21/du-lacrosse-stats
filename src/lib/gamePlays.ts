import { DU_ID, type Faceoff, type Game, type Play, type Player, type Possession, type Side } from "../types";
import { db, save, type StatsDB } from "./db";
import { seconds, type PlayByPlay } from "./playbyplay";
import { buildGame, flip, viewPossessions, type PossessionView } from "./possessions";
import { findPlayer } from "./roster";

type New<T> = Omit<T, "updatedAt">;
export interface Change { plays?: New<Play>[]; possessions?: New<Possession>[]; games?: New<Game>[]; faceoffs?: New<Faceoff>[] }
const TABLES = ["plays", "possessions", "games", "faceoffs"] as const;

/** Save several things together, all or nothing. Gives back a way to undo it. */
export async function applyChange(c: Change, d: StatsDB = db): Promise<() => Promise<void>> {
  const before: Change = {};
  await d.transaction("rw", [d.plays, d.possessions, d.games, d.faceoffs, d.meta], async () => {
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

/** A faceoff's name comes from its quarter and clock, so it stays the same if the play-by-play is brought in again. */
export const faceoffId = (gameId: string, period: number, clock: string, n: number) => ["fo", gameId, period, clock.replace(":", ""), n].join("-");
/** Names for the official faceoffs. Two at the same time are numbered in order. */
export function officialFaceoffs<T extends New<Play>>(gameId: string, plays: T[]): { id: string; play: T }[] {
  const used = new Map<string, number>();
  return plays.filter((p) => p.type === "faceoff").sort((a, b) => a.period - b.period || a.order - b.order).map((play) => {
    const key = play.period + " " + play.clock, n = (used.get(key) ?? 0) + 1;
    used.set(key, n);
    return { id: faceoffId(gameId, play.period, play.clock, n), play };
  });
}
/** If a corrected sheet moved a faceoff's time a little, its tags move with it. */
function moveTags(gameId: string, before: Play[], after: New<Play>[], recs: Faceoff[]): New<Faceoff>[] {
  const now = officialFaceoffs(gameId, after), was = officialFaceoffs(gameId, before);
  const open = now.filter((x) => !was.some((y) => y.id === x.id));
  const out: New<Faceoff>[] = [];
  for (const o of was) {
    const rec = recs.find((x) => x.id === o.id && !x.deleted);
    if (!rec || now.some((x) => x.id === o.id)) continue;
    const gap = (x: (typeof open)[number]) => Math.abs(seconds(x.play.clock) - seconds(o.play.clock));
    const to = open.filter((x) => x.play.period === o.play.period && gap(x) <= 30).sort((a, b) => gap(a) - gap(b))[0];
    if (!to) continue; // it vanished from the sheet, so it stays in the list as one found on film
    open.splice(open.indexOf(to), 1);
    out.push({ ...rec, id: to.id, clock: to.play.clock, winner: to.play.side }, { ...rec, deleted: true });
  }
  return out;
}

/** Put an imported play-by-play into a game, replacing the one that was there. */
export async function saveImport(game: Game, pbp: PlayByPlay, d: StatsDB = db) {
  const r = await rosters(game, d);
  const built = buildGame(game.id, pbp, r.us, r.them);
  const extra = <T extends { id: string }>(old: T[], now: { id: string }[]) => { const keep = new Set(now.map((x) => x.id)); return old.filter((x) => !keep.has(x.id)).map((x) => ({ ...x, deleted: true })); };
  const oldPlays = await live<Play>("plays", game.id, d);
  return applyChange({
    faceoffs: moveTags(game.id, oldPlays, built.plays, await d.faceoffs.where({ gameId: game.id }).toArray()),
    plays: [...built.plays, ...extra(oldPlays, built.plays)],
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
    possessions: [{ ...v.pos, deleted: true },
      // If he said this one's faceoff wasn't real, that answer goes along with it.
      ...(v.pos.startHow === "Penalty" ? [{ ...prev.pos, checked: [...prev.pos.checked, ...v.plays.filter((p) => p.type === "faceoff").slice(0, 1).map((p) => "notFaceoff-" + p.id)] }] : [])],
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
