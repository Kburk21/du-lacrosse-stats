import { useState } from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { percent } from "../lib/counts";
import { CLOSE, onceEach } from "../lib/critical";
import { db } from "../lib/db";
import { DIVISION, GROUP_NAMES, betterWon, countGame, label, ordinal, swap, valueOf, winners } from "../lib/division";
import { GAMES, SEASONS, US, YEAR, TOTAL, standing, standouts, type Row } from "../lib/divisionData";
import { loadPossessions } from "../lib/gamePlays";
import { GROUPS } from "../lib/teams2026";
import { Table } from "../tagging";
import { niceDate, plural } from "../ui";
import { vs } from "./Games";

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
  const total = TOTAL, others = total - 1, stats = standing(team, picked);
  const place = (x: (typeof stats)[number]) => (x.rank ? `${x.tied ? "Tied " : ""}${ordinal(x.rank)}` : "");
  const { best, worst } = standouts(stats);
  const short = (l: typeof stats) => l.map((x) => [label(x.s), x.mine.text, x.avg, place(x)]);
  return (
    <div className="seasonstats">
      <header className="top"><div><h1>Division I comparison</h1><p>{one ? `${team} ${one.label}, ${niceDate(one.date)}, next to a usual Division I game` : `${team}, ${plural(picked.length, "game")}, next to the other ${others} teams`}</p></div></header>
      <div className="filters left">
        <select aria-label="Team" value={team} onChange={(e) => { setTeam(e.target.value); setGame(""); }}><option value={US}>{US}</option>
          {GROUPS.map((g) => <optgroup key={g.name} label={g.name}>{g.teams.map((t) => <option key={t} value={t}>{t}</option>)}</optgroup>)}</select>
        {seasons.length > 1 && <select aria-label="Season" value={year} onChange={(e) => { setSeason(Number(e.target.value)); setGame(""); }}>{seasons.map((s) => <option key={s} value={s}>{s} season</option>)}</select>}
        <select aria-label="Which games" value={gameId} onChange={(e) => setGame(e.target.value)}><option value="">Every game</option>{inYear.map((g) => <option key={g.id} value={g.id}>{g.label}, {niceDate(g.date)}</option>)}</select>
      </div>
      <p className="hint">Everything here comes from the official play-by-plays of the {YEAR} season, so nothing needs tagging.{year !== YEAR ? ` The other teams' numbers are from ${YEAR}.` : ""} {team === US && data.length ? "Denver's numbers include possessions corrected from film. The other teams' come straight from the sheets. " : ""}The average is the other {others} teams, each counted by the same rules. {one ? "" : `1st is always best, out of ${total}. `}Schedules aren't equal, and this doesn't adjust for who a team played. Every number is explained on the <a href="#/glossary">Glossary</a> page.</p>
      {!one && <>
        <Table title="Best numbers" note={`Where ${team} is in the top quarter of the ${total} teams. Quick goals are left out of this table and the next one because they're rare, and so are Possessions per Game and Assisted Goal % because they show style more than how good a team is.`} head={["", team, "Division I average", "Rank"]} rows={short(best)} />
        <Table title="Most room to improve" note={`Where ${team} is in the bottom quarter. Shots can be low just from playing slower, so check that before acting on it.`} head={["", team, "Division I average", "Rank"]} rows={short(worst)} />
      </>}
      {GROUP_NAMES.map((g) => <Table key={g} title={g} note={g === "Quick goals" ? "These are rare, so a goal or two can move a team a long way." : undefined}
        head={["", one ? "This game" : team, "Division I average", ...(one ? [] : ["Rank"])]} rows={stats.filter((x) => x.s.group === g).map((x) => [label(x.s), x.mine.text, x.avg, ...(one ? [] : [place(x)])])} />)}
      <Table title="What goes with winning" note={`From ${ONCE.length} Division I games in ${YEAR}. In each game, which team was better at each thing, and did that team win? Around 50% means being better at it didn't go with winning. If both teams had the same number, that game isn't counted in that row. This shows what winning teams do, not what causes a win. Shooting %, Save %, Goals per Possession, runs and quick goals all have goals in them, so they go with winning partly because goals are the score.`}
        head={["Stat", "Better team won", `Better team won, games decided by ${CLOSE} or fewer`, "Winning teams' average", "Losing teams' average"]} rows={WINNING.map((w) => w.row)} />
    </div>
  );
}
