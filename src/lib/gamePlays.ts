import { DU_ID, type Faceoff, type Game, type Play, type Player, type Possession, type Shot, type Side } from "../types";
import { db, save, type StatsDB } from "./db";
import { seconds, type PlayByPlay } from "./playbyplay";
import { buildGame, flip, viewPossessions, type PossessionView } from "./possessions";
import { findPlayer } from "./roster";

type New<T> = Omit<T, "updatedAt">;
export interface Change { plays?: New<Play>[]; possessions?: New<Possession>[]; games?: New<Game>[]; faceoffs?: New<Faceoff>[]; shots?: New<Shot>[] }
const TABLES = ["plays", "possessions", "games", "faceoffs", "shots"] as const;

/** Save several things together, all or nothing. Gives back a way to undo it. */
export async function applyChange(c: Change, d: StatsDB = db): Promise<() => Promise<void>> {
  const before: Change = {};
  await d.transaction("rw", [d.plays, d.possessions, d.games, d.faceoffs, d.shots, d.meta], async () => {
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
/** A shot's name comes from its team, quarter and clock, for the same reason. */
export const shotId = (gameId: string, side: string, period: number, clock: string, n: number) => ["sh", gameId, side, period, clock.replace(":", ""), n].join("-");
/** One found on film. The time it was added comes first, so two at the same clock stay in the order he added them. */
let lastId = 0;
export const filmShotId = () => `sh-film-${(lastId = Math.max(Date.now(), lastId + 1))}-${crypto.randomUUID().slice(0, 8)}`;
export function officialShots<T extends New<Play>>(gameId: string, plays: T[]): { id: string; play: T }[] {
  const used = new Map<string, number>();
  return plays.filter((p) => (p.type === "shot" || p.type === "goal") && p.side).sort((a, b) => a.period - b.period || a.order - b.order).map((play) => {
    const key = [play.side, play.period, play.clock].join(" "), n = (used.get(key) ?? 0) + 1;
    used.set(key, n);
    return { id: shotId(gameId, play.side, play.period, play.clock, n), play };
  });
}
type Place = { id: string; play: New<Play> };
/** Which faceoff on the corrected sheet is which one from before: the same time, or the closest open one within 30 seconds. */
function matchFaceoffs(was: Place[], now: Place[]): [Place, Place][] {
  const open = now.filter((x) => !was.some((y) => y.id === x.id));
  return was.flatMap((o): [Place, Place][] => {
    if (now.some((x) => x.id === o.id)) return [];
    const gap = (x: Place) => Math.abs(seconds(x.play.clock) - seconds(o.play.clock));
    const to = open.filter((x) => x.play.period === o.play.period && gap(x) <= 30).sort((a, b) => gap(a) - gap(b))[0];
    if (!to) return []; // it vanished from the sheet, so it stays in the list as one found on film
    open.splice(open.indexOf(to), 1);
    return [[o, to]];
  });
}
/** Which shot is which. One shooter's shots in a quarter stay in order, so two close together can never swap tags. */
function matchShots(was: Place[], now: Place[]): [Place, Place][] {
  const key = ({ play: p }: Place) => [p.side, p.period, p.player.toLowerCase()].join("|");
  const cost = (a: New<Play>, b: New<Play>) => {
    const gap = a.clock === b.clock ? 0 : a.clock && b.clock ? Math.abs(seconds(a.clock) - seconds(b.clock)) : 10;
    return gap > 30 ? Infinity : gap + (a.type === b.type && a.detail === b.detail ? 0 : 5);
  };
  const out: [Place, Place][] = [];
  for (const k of new Set(was.map(key))) {
    const a = was.filter((x) => key(x) === k), b = now.filter((x) => key(x) === k);
    // best[i][j] = the best pairing of the first i old and first j new: the most pairs, then the least time moved.
    type Best = { pairs: [Place, Place][]; off: number };
    const better = (x: Best, y: Best) => (y.pairs.length > x.pairs.length || (y.pairs.length === x.pairs.length && y.off < x.off) ? y : x);
    const best: Best[][] = [Array.from({ length: b.length + 1 }, () => ({ pairs: [], off: 0 }))];
    a.forEach((o, i) => {
      best[i + 1] = [{ pairs: [], off: 0 }];
      b.forEach((x, j) => {
        let top = better(best[i][j + 1], best[i + 1][j]);
        const c = cost(o.play, x.play), was = best[i][j];
        if (c < Infinity) top = better(top, { pairs: [...was.pairs, [o, x]], off: was.off + c });
        best[i + 1][j + 1] = top;
      });
    });
    out.push(...best[a.length][b.length].pairs);
  }
  // The same time but a different name: the sheet fixed who shot it.
  for (const o of was) {
    if (out.some(([x]) => x === o)) continue;
    const to = now.find((x) => !out.some(([, y]) => y === x) && o.play.clock && x.play.clock === o.play.clock && x.play.period === o.play.period && x.play.side === o.play.side);
    if (to) out.push([o, to]);
  }
  return out;
}
/** Move tags to where the corrected sheet puts them. The old record points to the new one, for a device that hasn't seen the change. */
function moveTags<R extends Faceoff | Shot>(pairs: [Place, Place][], recs: R[], fix: (p: New<Play>) => Partial<R>): Map<string, New<R>> {
  const moved = Date.now(), out = new Map<string, New<R>>(), left: R[] = [];
  for (const [o, to] of pairs) {
    const rec = recs.find((x) => x.id === o.id && !x.deleted);
    if (!rec || o.id === to.id) continue;
    out.set(to.id, { ...rec, id: to.id, clock: to.play.clock, ...fix(to.play), movedTo: undefined, when: { ...rec.when, moved, fresh: moved } });
    left.push({ ...rec, deleted: true, movedTo: to.id, when: { ...rec.when, moved } });
  }
  for (const x of left) if (!out.has(x.id)) out.set(x.id, x);
  return out;
}
/** Tagged shots that are gone from the corrected sheet stay as ones found on film, and keep who shot it and what happened. */
function keepShots(was: Place[], now: Place[], pairs: [Place, Place][], recs: Shot[], out: Map<string, New<Shot>>) {
  const moved = Date.now();
  for (const o of was) {
    const rec = recs.find((x) => x.id === o.id && !x.deleted), p = o.play;
    if (!rec || pairs.some(([x]) => x === o) || !Object.values(rec.tags).some((x) => (Array.isArray(x) ? x.length : x))) continue;
    const kept = { ...rec, tags: { shooter: p.playerId, result: shotWord(p), ...(p.type === "goal" && { assist: p.otherId }), ...rec.tags } };
    if (!now.some((x) => x.id === o.id)) { out.set(o.id, kept); continue; }
    const id = filmShotId(); // another shot has this one's time now
    out.set(id, { ...kept, id, added: true, when: { ...rec.when, fresh: moved } });
    if (!out.has(o.id)) out.set(o.id, { ...rec, deleted: true, movedTo: id, when: { ...rec.when, moved } });
  }
}
/** What the sheet says happened, in the app's words. "" when it doesn't say. */
export const shotWord = (p: Pick<Play, "type" | "detail">) => (p.type === "goal" ? "Goal" : !p.detail ? "" : p.detail === "Saved" || p.detail === "Blocked" ? p.detail : /^hit /i.test(p.detail) ? "Pipe" : "Missed");

/** Put an imported play-by-play into a game, replacing the one that was there. */
export async function saveImport(game: Game, pbp: PlayByPlay, d: StatsDB = db) {
  const r = await rosters(game, d);
  const built = buildGame(game.id, pbp, r.us, r.them);
  const extra = <T extends { id: string }>(old: T[], now: { id: string }[]) => { const keep = new Set(now.map((x) => x.id)); return old.filter((x) => !keep.has(x.id)).map((x) => ({ ...x, deleted: true })); };
  const oldPlays = await live<Play>("plays", game.id, d);
  const fo = moveTags(matchFaceoffs(officialFaceoffs(game.id, oldPlays), officialFaceoffs(game.id, built.plays)), await d.faceoffs.where({ gameId: game.id }).toArray(), (x) => ({ winner: x.side }));
  const was = officialShots(game.id, oldPlays), now = officialShots(game.id, built.plays), recs = await d.shots.where({ gameId: game.id }).toArray();
  const pairs = matchShots(was, now), sh = moveTags<Shot>(pairs, recs, () => ({}));
  keepShots(was, now, pairs, recs, sh);
  const undo = await applyChange({
    faceoffs: [...fo.values()], shots: [...sh.values()],
    plays: [...built.plays, ...extra(oldPlays, built.plays)],
    possessions: [...built.possessions, ...extra(await live<Possession>("possessions", game.id, d), built.possessions)],
    games: [{ ...game, official: pbp.official }],
  }, d);
  return async () => {
    await undo();
    // Another device may have seen the move already, so say it was taken back.
    const back = async <R extends Faceoff | Shot>(t: "faceoffs" | "shots", ids: string[]) => (await d.table<R, string>(t).bulkGet(ids)).flatMap((x) => (x ? [{ ...x, when: { ...x.when, moved: Date.now() } }] : []));
    await applyChange({ faceoffs: await back<Faceoff>("faceoffs", [...fo.keys()]), shots: await back<Shot>("shots", [...sh.keys()]) }, d);
  };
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
