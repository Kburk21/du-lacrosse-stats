import { DU_ID, type Game, type Player, type Site, type Team } from "../types";
import { findTeam, slug, type StatsDB } from "./db";
import { connectPlayers, rosters, saveImport } from "./gamePlays";
import type { PlayByPlay } from "./playbyplay";
import { buildGame } from "./possessions";
import { compareRoster, type RosterRow } from "./roster";

/** A whole season in one file: every roster, and every game with its official play-by-play. No tags. */
export interface SeasonFile {
  app: "du-lacrosse-stats"; kind: "season"; version: 1; season: number;
  rosters: { team: string; players: RosterRow[] }[];
  games: { date: string; opponent: string; site: Site; pbp: PlayByPlay }[];
}
/** Gives back null when it's some other kind of file. */
export function readSeason(text: string): SeasonFile | null {
  let x: any;
  try { x = JSON.parse(text); } catch { return null; }
  if (x?.app !== "du-lacrosse-stats" || x.kind !== "season") return null;
  const s = (...v: unknown[]) => v.every((y) => typeof y === "string");
  const good = x.version === 1 && typeof x.season === "number" && Array.isArray(x.rosters) && Array.isArray(x.games)
    && x.rosters.every((r: any) => s(r?.team) && Array.isArray(r.players) && r.players.every((p: any) => s(p?.number, p?.name, p?.position, p?.classYear)))
    && x.games.every((g: any) => s(g?.date, g?.opponent, g?.site) && Array.isArray(g.pbp?.plays) && g.pbp.plays.length && g.pbp.plays.every((p: any) => typeof p?.period === "number" && s(p.clock, p.type, p.side, p.player, p.other, p.ground, p.detail, p.raw)));
  if (!good) throw new Error("This season file is damaged, or needs a newer version of the app. Nothing was changed.");
  return x;
}

/** "Never edited", so loading the file on a second device can't beat real work done on the first. */
const FRESH = 1;
/** "Cuse" and "Syracuse", or "St Johns" and "St. John's": one has every letter of the other, in order. */
function alike(a: string, b: string) {
  const [short, long] = [slug(a), slug(b)].map((x) => x.replace(/-/g, "")).sort((x, y) => x.length - y.length);
  let at = 0;
  for (const c of long) if (c === short[at]) at++;
  return short.length > 2 && at === short.length;
}
const lines = async (gameId: string, d: StatsDB) => new Set((await d.plays.where({ gameId }).filter((p) => !p.deleted && !!p.raw).toArray()).map((p) => `${p.period} ${p.clock} ${p.raw}`));
/** The same official sheet: most of the lines match. */
const sameSheet = (a: Set<string>, b: Set<string>) => a.size > 0 && b.size > 0 && [...a].filter((x) => b.has(x)).length > Math.min(a.size, b.size) / 2;
export interface SeasonResult { games: number; filled: number; kept: number; deleted: number; players: number }

/**
 * Add what's missing and leave everything else alone. A game he already has on that date keeps its tags, fixes and notes.
 * The ids repeat, so the same file on two devices makes the same records.
 */
export async function addSeason(file: SeasonFile, d: StatsDB): Promise<SeasonResult> {
  const out: SeasonResult = { games: 0, filled: 0, kept: 0, deleted: 0, players: 0 };
  await d.transaction("rw", [d.teams, d.players, d.games, d.plays, d.possessions, d.faceoffs, d.shots, d.meta], async () => {
    const everyGame = await d.games.toArray(), names = new Map((await d.teams.toArray()).map((t) => [t.id, t.name]));
    /** His game that this one in the file is. The date isn't enough by itself, in case he put a wrong date on another game. */
    const his = new Map<SeasonFile["games"][number], Game>();
    for (const g of file.games) {
      const sheet = new Set(g.pbp.plays.map((p) => `${p.period} ${p.clock} ${p.raw}`));
      for (const x of everyGame.filter((y) => y.date === g.date && !y.putAway).sort((a, b) => Number(!!a.deleted) - Number(!!b.deleted)))
        if (alike(names.get(x.opponentId) ?? "", g.opponent) || sameSheet(await lines(x.id, d), sheet)) { his.set(g, x); break; }
    }
    const ids = new Map<string, string>([["denver", DU_ID]]);
    const teamId = async (name: string) => {
      const key = slug(name);
      if (ids.has(key)) return ids.get(key)!;
      // A game on the same date says which team it is, even if he spelled the school another way.
      const mine = file.games.filter((g) => slug(g.opponent) === key).map((g) => his.get(g)).find((x) => x && !x.deleted)?.opponentId ?? (await findTeam(name, d))?.id;
      const id = mine ?? "team-" + key, old = await d.teams.get(id);
      if (!old || old.deleted) await d.teams.put({ id, name: old?.name ?? name, updatedAt: old ? Math.max(Date.now(), old.updatedAt + 1) : FRESH } satisfies Team);
      ids.set(key, id);
      return id;
    };
    for (const r of file.rosters) {
      const team = await teamId(r.team);
      const all = await d.players.where({ teamId: team, season: file.season }).toArray(), here = all.filter((p) => !p.deleted);
      // A roster he already has is only topped up: nobody he changed, renumbered or deleted comes back.
      const same = (p: Player, x: RosterRow) => slug(p.name) === slug(x.name);
      const add = compareRoster(here, r.players, team, file.season).added.filter((x) => !all.some((p) => same(p, x)) && !(here.length && here.some((p) => p.number === x.number)));
      const known = new Set(all.map((p) => p.id)); // the same player, under a name or number he changed
      const recs = compareRoster([], add, team, file.season).toSave.filter((p) => !known.has(p.id)).map((p) => ({ ...p, updatedAt: FRESH }));
      await d.players.bulkPut(recs);
      out.players += recs.length;
    }
    for (const g of file.games) {
      const opponentId = await teamId(g.opponent), id = `game-${g.date}-${slug(g.opponent)}`;
      const mine = his.get(g);
      if (mine?.deleted) { out.deleted++; continue; } // he deleted it, so it stays deleted
      const put = async (game: Game) => {
        const r = await rosters(game, d), built = buildGame(game.id, g.pbp, r.us, r.them);
        await d.games.put(game);
        await d.plays.bulkPut(built.plays.map((p) => ({ ...p, updatedAt: FRESH })));
        await d.possessions.bulkPut(built.possessions.map((p) => ({ ...p, updatedAt: FRESH })));
      };
      if (mine) {
        const old = await d.plays.where({ gameId: mine.id }).toArray();
        if (old.some((p) => !p.deleted)) { await connectPlayers(mine, d); out.kept++; }
        else { if (old.length) await saveImport(mine, g.pbp, d); else await put({ ...mine, official: g.pbp.official, updatedAt: mine.updatedAt + 1 }); out.filled++; }
        continue;
      }
      if (await d.games.get(id)) { out.kept++; continue; }
      await put( { id, opponentId, date: g.date, season: file.season, site: g.site, notes: "", official: g.pbp.official, updatedAt: FRESH });
      out.games++;
    }
    const n = ((await d.meta.get("changeCount"))?.value as number) ?? 0;
    if (out.games + out.filled + out.players) await d.meta.put({ key: "changeCount", value: n + 1 });
  });
  return out;
}

/**
 * The season file's copy of a game, when another device had already made its own.
 * If nobody touched the file's copy, it's put away and the one with the work stays. If tags show up on it later, it comes back.
 */
export async function dropCopies(d: StatsDB) {
  const touched = async (id: string) => (await d.faceoffs.where({ gameId: id }).count()) + (await d.shots.where({ gameId: id }).count())
    + (await d.possessions.where({ gameId: id }).filter((p) => p.updatedAt > FRESH).count()) > 0;
  const games = await d.games.toArray(), live = games.filter((g) => !g.deleted);
  for (const g of games.filter((x) => x.deleted && x.putAway)) if (await touched(g.id)) await d.games.put({ ...g, deleted: undefined, putAway: undefined, updatedAt: Math.max(Date.now(), g.updatedAt + 1) });
  for (const g of live) {
    if (!g.id.startsWith("game-") || g.notes || (await touched(g.id))) continue;
    for (const x of live) {
      if (x.id === g.id || x.id.startsWith("game-") || x.date !== g.date) continue;
      if (sameSheet(await lines(x.id, d), await lines(g.id, d))) { await d.games.put({ ...g, deleted: true, putAway: true, updatedAt: Math.max(Date.now(), g.updatedAt + 1) }); break; }
    }
  }
}
