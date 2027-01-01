import { useState } from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { percent } from "../lib/counts";
import { CLOSE, onceEach } from "../lib/critical";
import { db } from "../lib/db";
import { DIVISION, GROUP_NAMES, average, betterWon, countGame, label, ordinal, rankOf, swap, unpack, valueOf, winners, type Sheet } from "../lib/division";
import { loadPossessions } from "../lib/gamePlays";
import { GROUPS } from "../lib/teams2026";
import { Table } from "../tagging";
import { niceDate, plural } from "../ui";
import { vs } from "./Games";

interface Row extends Sheet { id: string; season: number; date: string; label: string }
const US = "Denver", YEAR = 2026;
const files = Object.values(import.meta.glob("../data/division-2026/*.json", { eager: true, import: "default" })) as { team: string; games: { date: string; opponent: string; us: number[]; them: number[] }[] }[];
const GAMES = files.flatMap((f) => f.games.map((g) => ({ team: f.team, them: g.opponent, date: g.date, sheet: { us: unpack(g.us), them: unpack(g.them) } as Sheet })));
/** Denver's 2026 games as the sheets have them, read from the other side of each opponent's file. */
const SEASONS = new Map<string, Row[]>([
  ...files.map((f): [string, Row[]] => [f.team, GAMES.filter((g) => g.team === f.team).map((g) => ({ ...g.sheet, id: `${g.team} ${g.date}`, season: YEAR, date: g.date, label: `vs. ${g.them}` }))]),
  [US, GAMES.filter((g) => g.them === US).map((g) => ({ ...swap(g.sheet), id: `${US} ${g.date}`, season: YEAR, date: g.date, label: `vs. ${g.team}` }))],
]);
/** Every game once, for what goes with winning. */
const ONCE = onceEach(GAMES).map((g) => g.sheet), CLOSE_GAMES = ONCE.filter((g) => Math.abs(g.us.goals - g.them.goals) <= CLOSE);
const WON = winners(ONCE), LOST = WON.map(swap);
const WINNING = DIVISION.filter((s) => !s.mirror && s.id !== "dGoals")
  .map((s) => { const all = betterWon(s, ONCE), near = betterWon(s, CLOSE_GAMES); return { s, all, near, share: all.top / all.of, row: [label(s), percent(all), percent(near), s.show(valueOf(s, WON).n!), s.show(valueOf(s, LOST).n!)] }; })
  .sort((a, b) => b.share - a.share);

/** Our season, or one game, next to the rest of Division I. Only numbers every team's play-by-play gives. */
export function Division() {
  const [team, setTeam] = useState(US), [season, setSeason] = useState(0), [gameId, setGame] = useState("");
  const data = useLiveQuery(async () => {
    const names = new Map((await db.teams.toArray()).map((t) => [t.id, t.name]));
    const games = (await db.games.orderBy("date").toArray()).filter((g) => !g.deleted);
    const list = await Promise.all(games.map(async (game) => ({ game, views: await loadPossessions(game.id) })));
    return list.filter((g) => g.views.length).map(({ game, views }): Row => ({ ...countGame(views), id: game.id, season: game.season, date: game.date, label: `${vs(game.site)} ${names.get(game.opponentId) ?? "Unknown team"}` }));
  });
  if (!data) return <p className="empty">Adding up every game…</p>;
  const rows = team === US && data.length ? data : SEASONS.get(team)!;
  const seasons = [...new Set(rows.map((g) => g.season))].sort((a, b) => b - a), year = seasons.includes(season) ? season : seasons[0];
  const inYear = rows.filter((g) => g.season === year), one = inYear.find((g) => g.id === gameId), picked = one ? [one] : inYear;
  const others = [...SEASONS].filter(([name]) => name !== team).map(([, games]) => games);
  const stats = DIVISION.map((s) => {
    const mine = valueOf(s, picked), rest = others.map((g) => valueOf(s, g).n).filter((n): n is number => n !== null);
    return { s, mine, avg: s.show(average(rest)), rank: mine.n === null ? 0 : rankOf(s, mine.n, rest), tied: mine.n !== null && rest.some((n) => Math.abs(n - mine.n!) < 1e-9) };
  });
  const place = (x: (typeof stats)[number]) => (x.rank ? `${x.tied ? "Tied " : ""}${ordinal(x.rank)}` : "");
  const total = others.length + 1, ranked = stats.filter((x) => x.rank && x.s.group !== "Quick goals" && x.s.id !== "dPossessions");
  const best = ranked.filter((x) => x.rank <= total / 4).sort((a, b) => a.rank - b.rank), worst = ranked.filter((x) => x.rank > (total * 3) / 4).sort((a, b) => b.rank - a.rank);
  const short = (l: typeof stats) => l.map((x) => [label(x.s), x.mine.text, x.avg, place(x)]);
  return (
    <div className="seasonstats">
      <header className="top"><div><h1>Division I comparison</h1><p>{one ? `${team} ${one.label}, ${niceDate(one.date)}, next to a usual Division I game` : `${team}, ${plural(picked.length, "game")}, next to the other ${others.length} teams`}</p></div></header>
      <div className="filters left">
        <select aria-label="Team" value={team} onChange={(e) => { setTeam(e.target.value); setGame(""); }}><option value={US}>{US}</option>
          {GROUPS.map((g) => <optgroup key={g.name} label={g.name}>{g.teams.map((t) => <option key={t} value={t}>{t}</option>)}</optgroup>)}</select>
        {seasons.length > 1 && <select aria-label="Season" value={year} onChange={(e) => { setSeason(Number(e.target.value)); setGame(""); }}>{seasons.map((s) => <option key={s} value={s}>{s} season</option>)}</select>}
        <select aria-label="Which games" value={gameId} onChange={(e) => setGame(e.target.value)}><option value="">Every game</option>{inYear.map((g) => <option key={g.id} value={g.id}>{g.label}, {niceDate(g.date)}</option>)}</select>
      </div>
      <p className="hint">Everything here comes from the official play-by-plays of the {YEAR} season, so nothing needs tagging.{year !== YEAR ? ` The other teams' numbers are from ${YEAR}.` : ""} {team === US && data.length ? "Denver's numbers include possessions corrected from film. The other teams' come straight from the sheets. " : ""}The average is the other {others.length} teams, each counted by the same rules. {one ? "" : `1st is always best, out of ${total}. `}Schedules aren't equal, and this doesn't adjust for who a team played. Every number is explained on the <a href="#/glossary">Glossary</a> page.</p>
      {!one && <>
        <Table title="Best numbers" note={`Where ${team} is in the top quarter of the ${total} teams. Quick goals are left out of this table and the next one because they're rare, and so is Possessions per Game because it can just mean fast or slow games.`} head={["", team, "Division I average", "Rank"]} rows={short(best)} />
        <Table title="Most room to improve" note={`Where ${team} is in the bottom quarter. Shots can be low just from playing slower, so check that before acting on it.`} head={["", team, "Division I average", "Rank"]} rows={short(worst)} />
      </>}
      {GROUP_NAMES.map((g) => <Table key={g} title={g} note={g === "Quick goals" ? "These are rare, so a goal or two can move a team a long way." : undefined}
        head={["", one ? "This game" : team, "Division I average", ...(one ? [] : ["Rank"])]} rows={stats.filter((x) => x.s.group === g).map((x) => [label(x.s), x.mine.text, x.avg, ...(one ? [] : [place(x)])])} />)}
      <Table title="What goes with winning" note={`From ${ONCE.length} Division I games in ${YEAR}. In each game, which team was better at each thing, and did that team win? Around 50% means being better at it didn't go with winning. If both teams had the same number, that game isn't counted in that row. This shows what winning teams do, not what causes a win. Shooting %, Save %, Goals per Possession, runs and quick goals all have goals in them, so they go with winning partly because goals are the score.`}
        head={["Stat", "Better team won", `Better team won, games decided by ${CLOSE} or fewer`, "Winning teams' average", "Losing teams' average"]} rows={WINNING.map((w) => w.row)} />
    </div>
  );
}
