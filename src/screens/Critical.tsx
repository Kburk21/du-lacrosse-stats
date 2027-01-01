import { useState } from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { percent, tally, type Count } from "../lib/counts";
import { CLOSE, QUALITIES, WINDOWS, WINDOW_MINUTES, addUp, aheadWon, critical, fourMargin, goalMargin, momentsWon, net, onceEach, quality, record, signed, standsOut, timeoutScore, usualFor, type Critical, type Score, type TimeoutPlay } from "../lib/critical";
import { db } from "../lib/db";
import { loadPossessions } from "../lib/gamePlays";
import { VIEW } from "../lib/view";
import { Table } from "../tagging";
import { niceDate, plural } from "../ui";
import { vs } from "./Games";

const per = (n: number) => signed(Math.round(n * 10) / 10);
const points = (s: Score) => `${s.us}–${s.them}`;
const US = "Denver", COMPARE = "compare";
/** All four moments added up: 69% won at exactly +3, 87% at exactly +4 (570 games, 2026). */
const TARGET = 4;
interface Row { id: string; season: number; date: string; c: Critical; label: string; them: string }

/** Other teams' 2026 games. Only goals, times and who had the ball, so they can sit in the public app. */
const YEAR = 2026;
const files = Object.values(import.meta.glob("../data/critical-2026/*.json", { eager: true, import: "default" })) as { team: string; games: { date: string; opponent: string; c: Critical }[] }[];
const GROUPS = [
  { name: "Big East", teams: ["Georgetown", "Marquette", "Providence", "St. John's", "Villanova"] },
  { name: "ACC", teams: ["Duke", "North Carolina", "Notre Dame", "Syracuse", "Virginia"] },
  { name: "Big Ten", teams: ["Johns Hopkins", "Maryland", "Michigan", "Ohio State", "Penn State", "Rutgers"] },
  { name: "Ivy League", teams: ["Brown", "Cornell", "Dartmouth", "Harvard", "Penn", "Princeton", "Yale"] },
  { name: "Patriot League", teams: ["Army", "Boston University", "Bucknell", "Colgate", "Holy Cross", "Lafayette", "Lehigh", "Loyola", "Navy"] },
  { name: "Atlantic 10", teams: ["Delaware", "High Point", "Hobart", "Massachusetts", "Richmond", "Saint Joseph's", "St. Bonaventure"] },
  { name: "CAA", teams: ["Drexel", "Fairfield", "Hampton", "Hofstra", "Monmouth", "Stony Brook", "Towson"] },
  { name: "ASUN", teams: ["Air Force", "Bellarmine", "Jacksonville", "Mercer", "Queens", "Utah"] },
  { name: "America East", teams: ["Binghamton", "Bryant", "NJIT", "UAlbany", "UMass Lowell", "UMBC", "Vermont"] },
  { name: "MAAC", teams: ["Canisius", "Iona", "Manhattan", "Marist", "Merrimack", "Mount St. Mary's", "Quinnipiac", "Sacred Heart", "Siena"] },
  { name: "NEC", teams: ["Cleveland State", "Detroit Mercy", "Le Moyne", "LIU", "Mercyhurst", "Robert Morris", "VMI", "Wagner"] },
];
const SEMIS = ["Princeton", "Notre Dame", "Syracuse", "Duke"];
const TEAMS: { team: string; rows: Row[] }[] = files
  .map(({ team, games }) => ({ team, rows: games.map((g) => ({ id: `${team} ${g.date}`, season: YEAR, date: g.date, c: g.c, label: `vs. ${g.opponent}`, them: g.opponent })) }));

const sumTrips = (cs: Critical[], s: "us" | "them"): Count => ({ top: cs.reduce((n, c) => n + c.trips[s].top, 0), of: cs.reduce((n, c) => n + c.trips[s].of, 0) });
const scored = (t: TimeoutPlay) => t.winner === t.ball;
const wonGame = (c: Critical) => (net(c.final) > 0 ? "Win" : "Loss");
const regulation = (cs: Critical[]) => addUp(cs.flatMap((c) => [...c.windows, c.rest]));

/** The coach's Critical Moment Theorem: four moments, and whether winning them goes with winning games. */
export function CriticalMoments() {
  const [team, setTeam] = useState(US), [season, setSeason] = useState(0), [gameId, setGame] = useState("");
  const data = useLiveQuery(async () => {
    const names = new Map((await db.teams.toArray()).map((t) => [t.id, t.name]));
    const games = (await db.games.orderBy("date").toArray()).filter((g) => !g.deleted);
    const list = await Promise.all(games.map(async (game) => ({ game, views: await loadPossessions(game.id) })));
    return list.filter((g) => g.views.length).map(({ game, views }): Row => ({ id: game.id, season: game.season, date: game.date, c: critical(views), label: `${vs(game.site)} ${names.get(game.opponentId) ?? "Unknown team"}`, them: names.get(game.opponentId) ?? "Opponent" }));
  });
  if (!data) return <p className="empty">Adding up every game…</p>;
  const choose = <select aria-label="Team" value={team} onChange={(e) => { setTeam(e.target.value); setGame(""); }}>
    <option value={US}>{US}</option><option value={COMPARE}>Compare all teams</option>
    {GROUPS.map((g) => <optgroup key={g.name} label={g.name}>{g.teams.map((t) => <option key={t} value={t}>{t}</option>)}</optgroup>)}</select>;
  const head = (sub: string, more?: React.ReactNode) => <><header className="top"><div><h1>Critical Moment Theorem</h1><p>{sub}</p></div></header><div className="filters left">{choose}{more}</div></>;
  if (team === COMPARE) return <div className="seasonstats">{head(`${YEAR} season: ${US} and ${TEAMS.length} other teams`)}<Compare ours={data.filter((g) => g.season === YEAR)} /></div>;

  const du = team === US, rows = du ? data : TEAMS.find((t) => t.team === team)!.rows;
  if (!rows.length) return <div className="seasonstats">{head("")}<p className="empty">{VIEW ? "No Denver games shared yet." : <>No Denver games with a play-by-play yet. Add the season file at the bottom of the <a href="#/games">Games</a> page.</>}</p></div>;
  const seasons = [...new Set(rows.map((g) => g.season))].sort((a, b) => b - a), year = seasons.includes(season) ? season : seasons[0];
  const inYear = rows.filter((g) => g.season === year), picked = inYear.filter((g) => !gameId || g.id === gameId);
  const one = gameId ? picked[0] : undefined, them = one?.them ?? "Opponents";
  // Denver reads "we" and "our". Any other team is called by its name.
  const owner = /s$/.test(team) ? team : `${team}'s`; // St. John's goals, Georgetown's goals
  const S = du ? { us: "Us", our: "Our", ours: "our", we: "We", obj: "us" } : { us: team, our: owner, ours: owner, we: team, obj: team };

  const cs = picked.map((g) => g.c), windows = WINDOWS.map((_, i) => addUp(cs.map((c) => c.windows[i]))), close = WINDOWS.map((_, i) => addUp(cs.map((c) => c.close[i])));
  const inside = addUp(windows), rest = addUp(cs.map((c) => c.rest)), all = regulation(cs), minutes = 60 * cs.length;
  const outs = cs.flatMap((c) => c.timeouts), none = cs.reduce((n, c) => n + c.none, 0);
  const row = (s: Score) => [String(s.us), String(s.them), signed(net(s))];
  const verdict = (s: Score, m: number) => ({ better: "Stands out: better", worse: "Stands out: worse", "": "About usual" })[standsOut(s, m, all, minutes)];
  const usual = (m: number) => per(usualFor(m, all, minutes));
  const overtime = net(addUp(cs.map((c) => c.final))) !== net(all);

  const won = (t: TimeoutPlay) => t.winner === "us";
  const outRow = (name: string, list: TimeoutPlay[]) => [name, String(list.length), points(timeoutScore(list)), percent(tally(list, won))];
  const ours = outs.filter((t) => t.ball === "us"), theirs = outs.filter((t) => t.ball === "them");
  const split = (name: string, of: (c: Critical) => Score) => [name, ...[1, 0, -1].map((s) => record(cs.filter((c) => Math.sign(net(of(c))) === s)))];
  return (
    <div className="seasonstats">
      {head(one ? `${du ? "" : `${team} `}${one.label}, ${niceDate(one.date)}. ${points(one.c.final)}${net(one.c.final) !== net(all) ? " (overtime)" : ""}` : `${plural(picked.length, "game")}, ${S.ours} record ${record(cs)}`, <>
        {seasons.length > 1 && <select aria-label="Season" value={year} onChange={(e) => { setSeason(Number(e.target.value)); setGame(""); }}>{seasons.map((s) => <option key={s} value={s}>{s} season</option>)}</select>}
        <select aria-label="Which games" value={gameId} onChange={(e) => setGame(e.target.value)}><option value="">Every game</option>{inYear.map((g) => <option key={g.id} value={g.id}>{g.label}, {niceDate(g.date)}</option>)}</select>
      </>)}
      <p className="hint">The idea: the games that matter are won in four moments. Plus/minus is {S.ours} goals minus {du ? "our" : "their"} opponents'. It all comes from the official play-by-play, so nothing needs tagging. Overtime is left out.</p>
      <Table title="The four moments" note="A timeout has no plus or minus. Whoever wins the possession gets a point." head={["Moment", "When", S.us, them, "Plus/minus"]}
        rows={QUALITIES.map((q) => { const s = addUp(cs.map((c) => quality(c, q.id))); return [q.name, q.id === "timeout" ? "Both teams' timeouts, not media" : q.when, String(s.us), String(s.them), q.id === "timeout" ? "Points only" : signed(net(s))]; })} />
      {!one && <Table title="Plus/minus in each stretch, by game" note="By game minute. + means outscored the opponent in those minutes, and − means got outscored. One game is only a few goals, so look for what keeps showing up. Pick one game above to see its timeouts." head={["Game", ...WINDOWS.map((w) => `Min ${w.id}`), "All six", "Win/Loss"]}
        rows={[...picked.map((g) => [`${g.label}, ${niceDate(g.date)}`, ...g.c.windows.map((s) => signed(net(s))), signed(net(addUp(g.c.windows))), wonGame(g.c)]), ["All games", ...windows.map((s) => signed(net(s))), signed(net(inside)), record(cs)]]} />}
      <Table title="Each stretch of the game" note={one ? "One game is only a few goals. Pick Every game to see which stretch stands out." : `Usual is what ${S.ours} full-game plus/minus would give in that many minutes. A stretch stands out when it's further from usual than luck normally explains. With only ${plural(cs.length, "game")}, treat it as something to check on film, not proof. "While close" counts only goals scored when neither team led by more than ${CLOSE} just before the goal. The comparison with usual counts every goal.`}
        head={["Minutes", "On the clock", `${S.our} goals`, one ? `${them} goals` : "Opponents' goals", "Plus/minus", ...(one ? [] : ["Usual", "Compared with usual", "Plus/minus while close"])]}
        rows={[...WINDOWS.map((w, i) => [w.id, w.say, ...row(windows[i]), ...(one ? [] : [usual(w.minutes * cs.length), verdict(windows[i], w.minutes * cs.length), signed(net(close[i]))])]),
          ["All six", `${WINDOW_MINUTES} of 60 minutes`, ...row(inside), ...(one ? [] : [usual(WINDOW_MINUTES * cs.length), verdict(inside, WINDOW_MINUTES * cs.length), signed(net(addUp(close)))])],
          ["Rest of the game", `${60 - WINDOW_MINUTES} of 60 minutes`, ...row(rest), ...(one ? [] : [usual((60 - WINDOW_MINUTES) * cs.length), verdict(rest, (60 - WINDOW_MINUTES) * cs.length), ""])]]} />
      <Table title="First possession after a timeout" note={`With the ball, a team gets the point by scoring. Without it, a team gets the point with a stop. Most possessions don't end in a goal, so the defense usually wins these. Media timeouts don't count. Two timeouts in one possession count once.${outs.some((t) => t.check) ? ` ${plural(outs.filter((t) => t.check).length, "possession")} should be checked on film, because the sheet isn't clear about who had the ball.` : ""}${none ? ` The sheet shows no possession after ${plural(none, "timeout")}, so nobody gets a point there.` : ""}`}
        head={["", "Possessions", `Points, ${S.obj}–them`, `Possessions ${du ? "we" : team} won`]} rows={!outs.length ? [] : [outRow("All", outs), outRow(`${S.we} had the ball`, ours), outRow("Opponent had the ball", theirs), outRow(`${S.we} called the timeout`, outs.filter((t) => t.caller === "us")), outRow("Opponent called the timeout", outs.filter((t) => t.caller === "them"))]} />
      {!one && <Table title="Scoring after a timeout" note="Most possessions don't end in a goal, so compare with how often each team scores on all its possessions. Many timeouts come after a team has already cleared the ball and settled in, so a little higher is normal. Pick one game above to see each timeout." head={["", "After a timeout", "All possessions"]}
        rows={[[`${S.we} scored`, percent(tally(ours, scored)), percent(sumTrips(cs, "us"))], ["Opponents scored", percent(tally(theirs, scored)), percent(sumTrips(cs, "them"))]]} />}
      {one ? <Table title="Every timeout" note="Check film means the sheet isn't clear about who had the ball." head={["Time", "Called by", "Who had the ball", "How it ended", "Point"]}
          rows={outs.map((t) => [`Q${t.period} ${t.clock || "(no time listed)"}`, t.caller === "us" ? team : them, t.ball === "us" ? team : them, t.end === "Unknown" ? "Sheet doesn't say" : t.end, `${won(t) ? team : them}${t.check ? " (check film)" : ""}`])} />
        : <>
          <Table title="Does it win games?" note={`${S.our} record when ${du ? "we" : "they"} won, tied or lost each moment in that game. A better record when a moment is won doesn't prove it matters, because those goals count in the final score too. The Rest of the game row covers 38 minutes, so it naturally goes with winning more. With this few games, it's a hint, not proof.${overtime ? " Records include games decided in overtime." : ""}`}
            head={["Moment", `${S.our} record when ${du ? "we" : "they"} won it`, "When it was even", "When the opponent won it"]} rows={[...QUALITIES.map((q) => split(q.name, (c) => quality(c, q.id))), split("All six stretches together", (c) => addUp(c.windows)), split("Rest of the game", (c) => c.rest)]} />
          <Table title={`How many of the four ${du ? "we" : team} won`} head={["Moments won", "Games", `${S.our} record`]} rows={[4, 3, 2, 1, 0].map((n) => { const l = cs.filter((c) => momentsWon(c) === n); return [String(n), String(l.length), record(l)]; })} />
          <Table title="Timeouts and moments won, by game" head={["Game", `Timeout points, ${S.obj}–them`, "Moments won", "Win/Loss"]} rows={picked.map((g) => [`${g.label}, ${niceDate(g.date)}`, points(timeoutScore(g.c.timeouts)), `${momentsWon(g.c)} of 4`, wonGame(g.c)])} />
        </>}
    </div>
  );
}

/** Every team in one place. */
function Compare({ ours }: { ours: Row[] }) {
  const [group, setGroup] = useState("");
  const du = ours.length ? [{ name: US, cs: ours.map((r) => r.c) }] : [];
  const get = (names: string[]) => names.map((name) => ({ name, cs: TEAMS.find((t) => t.team === name)!.rows.map((r) => r.c) }));
  const members = (g: (typeof GROUPS)[number]) => [...(g.name === "Big East" ? du : []), ...get(g.teams)];
  const together = (name: string, l: { cs: Critical[] }[]) => ({ name, cs: l.flatMap((t) => t.cs) });
  const picked = GROUPS.find((g) => g.name === group);
  const list = picked ? [...members(picked), together(`${picked.name} together`, members(picked))]
    : [...du, ...GROUPS.map((g) => together(g.name, members(g))), together("Semifinal teams", get(SEMIS))];

  const games = onceEach([...ours.map((r) => ({ ...r, team: US })), ...TEAMS.flatMap((t) => t.rows.map((r) => ({ ...r, team: t.team })))]).map((g) => g.c);
  const near = games.filter((c) => Math.abs(net(c.final)) <= CLOSE), rest = (c: Critical) => net(c.rest);
  const moment = (name: string, of: (c: Critical) => number) => [name, percent(aheadWon(games, of, 1)), percent(aheadWon(near, of, 1))];
  const when = (cs: Critical[], yes: (c: Critical) => boolean) => record(cs.filter(yes));
  const stretch = (cs: Critical[], i: number) => {
    const s = addUp(cs.map((c) => c.windows[i])), out = standsOut(s, WINDOWS[i].minutes * cs.length, regulation(cs), 60 * cs.length);
    return `${signed(net(s))}${out ? ` (${out})` : ""}`;
  };
  return <>
    <p className="hint">Treat this as a hint, not proof. Good teams win more of everything, and goals in these moments count in the final score too. Denver's numbers include any possession fixes made in the app. The other teams' come straight from the official sheets.</p>
    <Table title="The number to hit" note={`The number is +${TARGET}: add up all four moments and finish at least ${TARGET} ahead. Each goal is a point, and so is each possession won after a timeout. A goal right after a timeout can count as both. This isn't the lead on the scoreboard. The table shows how often the team that was ahead by each amount won the game, in ${plural(games.length, "game")}, each counted once. A lead in the rest of the game holds up just as well, so these minutes aren't shown to matter more than others.`}
      head={["Won the moments by", "All four moments: exactly this", "All four moments: this or more", "Goals only, no timeouts: this or more", "Rest of the game: this or more"]}
      rows={[1, 2, 3, 4, 5, 6].map((n) => [`+${n}`, percent(aheadWon(games, fourMargin, n, true)), percent(aheadWon(games, fourMargin, n)), percent(aheadWon(games, goalMargin, n)), percent(aheadWon(games, rest, n))])} />
    <Table title="How often winning a moment goes with winning the game" note="Of the games where one team won the moment, how many that team won. Even games are left out. For the three goal moments, compare with about 70%: that's how often the team that won any other 8-minute or 6-minute stretch won the game. So these moments don't stand out from the rest of the game. The last two rows cover more minutes, so they're naturally higher." head={["Moment", "Won the game", `Games decided by ${CLOSE} or fewer`]}
      rows={[...QUALITIES.map((q) => moment(q.name, (c) => net(quality(c, q.id)))), moment(`All six stretches together (${WINDOW_MINUTES} minutes)`, goalMargin), moment(`Rest of the game (${60 - WINDOW_MINUTES} minutes)`, rest)]} />
    <div className="filters left"><select aria-label="Which teams" value={group} onChange={(e) => setGroup(e.target.value)}><option value="">By conference</option>{GROUPS.map((g) => <option key={g.name} value={g.name}>{g.name} teams</option>)}</select></div>
    <p className="hint">The semifinal teams were Princeton (champion), Notre Dame, Syracuse and Duke. In the tables below, a game between two teams in the same row counts once for each.{ours.length ? "" : " Denver shows up here once its games are loaded."}</p>
    <Table title={`Record at +${TARGET} or better`} note={`+${TARGET} or better means all four moments added up, with each possession won after a timeout worth a point. Those goals count in the final score too, so a good record here is expected. In the last two columns, a moment that ended even doesn't count as won.`} head={["Team", "Record", `+${TARGET} or better`, `Below +${TARGET}`, "Won 2 or more of the 4", "Won 0 or 1 of the 4"]}
      rows={list.map((t) => [t.name, record(t.cs), when(t.cs, (c) => fourMargin(c) >= TARGET), when(t.cs, (c) => fourMargin(c) < TARGET), when(t.cs, (c) => momentsWon(c) >= 2), when(t.cs, (c) => momentsWon(c) < 2)])} />
    <Table title="Record when a team won each moment" note="Games where the moment was even aren't in this table or the next one, so the two don't add up to the full record. Rest of the game covers 38 minutes, so it naturally goes with winning more." head={["Team", ...QUALITIES.map((q) => q.name), "Rest of the game"]} rows={list.map((t) => [t.name, ...QUALITIES.map((q) => when(t.cs, (c) => net(quality(c, q.id)) > 0)), when(t.cs, (c) => rest(c) > 0)])} />
    <Table title="Record when a team lost each moment" head={["Team", ...QUALITIES.map((q) => q.name), "Rest of the game"]} rows={list.map((t) => [t.name, ...QUALITIES.map((q) => when(t.cs, (c) => net(quality(c, q.id)) < 0)), when(t.cs, (c) => rest(c) < 0)])} />
    <Table title="Plus/minus in each stretch" note="Better or worse means further from that team's usual than luck normally explains. With this many boxes, a few can show up by luck, so check film before believing one." head={["Team", ...WINDOWS.map((w) => `Min ${w.id}`), "All six"]}
      rows={list.map((t) => [t.name, ...WINDOWS.map((_, i) => stretch(t.cs, i)), signed(net(addUp(t.cs.flatMap((c) => c.windows))))])} />
    <Table title="Plus/minus per 60 minutes" note="Both are stretched to a full 60 minutes so they can be compared. +4 means outscoring opponents by 4 over a full game. This shows whether a team plays better in these minutes. It doesn't show whether these minutes decide games. For one team, a gap of a few goals can be luck." head={["Team", `The six stretches (${WINDOW_MINUTES} minutes)`, `Rest of the game (${60 - WINDOW_MINUTES} minutes)`]}
      rows={list.map((t) => [t.name, per((net(addUp(t.cs.flatMap((c) => c.windows))) / (WINDOW_MINUTES * t.cs.length)) * 60), per((net(addUp(t.cs.map((c) => c.rest))) / ((60 - WINDOW_MINUTES) * t.cs.length)) * 60)])} />
    <Table title="Scoring on the first possession after a timeout" note="Many timeouts come after a team has already cleared the ball and settled in, so scoring a little more often than on all possessions is normal." head={["Team", "With the ball after a timeout", "On all its possessions", "Opponents after a timeout", "Opponents on all possessions"]}
      rows={list.map((t) => { const o = t.cs.flatMap((c) => c.timeouts); return [t.name, percent(tally(o.filter((x) => x.ball === "us"), scored)), percent(sumTrips(t.cs, "us")), percent(tally(o.filter((x) => x.ball === "them"), scored)), percent(sumTrips(t.cs, "them"))]; })} />
  </>;
}
