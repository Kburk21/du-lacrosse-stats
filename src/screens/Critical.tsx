import { useState } from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { percent, tally } from "../lib/counts";
import { QUALITIES, WINDOWS, WINDOW_MINUTES, addUp, critical, net, quality, record, signed, standsOut, timeoutScore, usualFor, type Critical, type Score, type TimeoutPlay } from "../lib/critical";
import { db } from "../lib/db";
import { loadPossessions } from "../lib/gamePlays";
import { VIEW } from "../lib/view";
import { Table } from "../tagging";
import { niceDate, plural } from "../ui";
import { vs } from "./Games";

const per = (n: number) => signed(Math.round(n * 10) / 10);
const points = (s: Score) => `${s.us}–${s.them}`;

/** The coach's Critical Moment Theorem: four moments, and whether winning them goes with winning games. */
export function CriticalMoments() {
  const [season, setSeason] = useState(0), [gameId, setGame] = useState("");
  const data = useLiveQuery(async () => {
    const names = new Map((await db.teams.toArray()).map((t) => [t.id, t.name]));
    const games = (await db.games.orderBy("date").toArray()).filter((g) => !g.deleted);
    const list = await Promise.all(games.map(async (game) => ({ game, views: await loadPossessions(game.id) })));
    return list.filter((g) => g.views.length).map(({ game, views }) => ({ game, c: critical(views), label: `${vs(game.site)} ${names.get(game.opponentId) ?? "Unknown team"}`, them: names.get(game.opponentId) ?? "Them" }));
  });
  if (!data) return <p className="empty">Adding up every game…</p>;
  const head = (sub: string) => <header className="top"><div><h1>Critical Moment Theorem</h1><p>{sub}</p></div></header>;
  if (!data.length) return <>{head("")}<p className="empty">{VIEW ? "No games shared yet." : <>No games with a play-by-play yet. Add the season file at the bottom of the <a href="#/games">Games</a> page.</>}</p></>;
  const seasons = [...new Set(data.map((g) => g.game.season))].sort((a, b) => b - a), year = seasons.includes(season) ? season : seasons[0];
  const inYear = data.filter((g) => g.game.season === year), picked = inYear.filter((g) => !gameId || g.game.id === gameId);
  const one = gameId ? picked[0] : undefined, them = one?.them ?? "Opponents";

  const cs = picked.map((g) => g.c), windows = WINDOWS.map((_, i) => addUp(cs.map((c) => c.windows[i])));
  const inside = addUp(windows), rest = addUp(cs.map((c) => c.rest)), all = addUp([inside, rest]), minutes = 60 * cs.length;
  const outs = cs.flatMap((c) => c.timeouts), none = cs.reduce((n, c) => n + c.none, 0);
  const row = (s: Score) => [String(s.us), String(s.them), signed(net(s))];
  const verdict = (s: Score, m: number) => ({ better: "Stands out: better", worse: "Stands out: worse", "": "Normal range" })[standsOut(s, m, all, minutes)];
  const usual = (m: number) => per(usualFor(m, all, minutes));
  const overtime = net(addUp(cs.map((c) => c.final))) !== net(all);

  const won = (t: TimeoutPlay) => t.winner === "us", scored = (t: TimeoutPlay) => t.winner === t.ball;
  const outRow = (name: string, list: TimeoutPlay[]) => [name, String(list.length), points(timeoutScore(list)), percent(tally(list, won))];
  const ours = outs.filter((t) => t.ball === "us"), theirs = outs.filter((t) => t.ball === "them");

  const trips = (s: "us" | "them") => ({ top: cs.reduce((n, c) => n + c.trips[s].top, 0), of: cs.reduce((n, c) => n + c.trips[s].of, 0) });
  const split = (name: string, of: (c: Critical) => Score) => [name, ...[1, 0, -1].map((s) => record(cs.filter((c) => Math.sign(net(of(c))) === s)))];
  const wonParts = (c: Critical) => QUALITIES.filter((q) => net(quality(c, q.id)) > 0).length;
  return (
    <div className="seasonstats">
      {head(one ? `${one.label}, ${niceDate(one.game.date)}. ${points(one.c.final)}` : `${plural(picked.length, "game")}, our record ${record(cs)}`)}
      <div className="filters left">
        {seasons.length > 1 && <select aria-label="Season" value={year} onChange={(e) => { setSeason(Number(e.target.value)); setGame(""); }}>{seasons.map((s) => <option key={s} value={s}>{s} season</option>)}</select>}
        <select aria-label="Which games" value={gameId} onChange={(e) => setGame(e.target.value)}><option value="">Every game</option>{inYear.map((g) => <option key={g.game.id} value={g.game.id}>{g.label}, {niceDate(g.game.date)}</option>)}</select>
      </div>
      <p className="hint">The idea: the games that matter are won in four moments. Plus/minus is our goals minus theirs. It all comes from the official play-by-play, so nothing needs tagging. Overtime is left out.</p>
      <Table title="The four moments" note="A timeout has no plus or minus. Whoever wins the possession gets a point." head={["Moment", "When", "Us", them, "Plus/minus"]}
        rows={QUALITIES.map((q) => { const s = addUp(cs.map((c) => quality(c, q.id))); return [q.name, q.when, String(s.us), String(s.them), q.id === "timeout" ? "Points only" : signed(net(s))]; })} />
      <Table title="Each stretch of the game" note={one ? "One game is only a few goals. Pick Every game to see which stretch stands out." : `Expected is our plus/minus over full games, shrunk to the same number of minutes. A stretch stands out when it's further from expected than luck normally explains. With only ${plural(cs.length, "game")}, treat it as something to check on film, not proof.`}
        head={["Minutes", "On the clock", "Our goals", "Their goals", "Plus/minus", ...(one ? [] : ["Expected from our season", "Compared with expected"])]}
        rows={[...WINDOWS.map((w, i) => [w.id, w.say, ...row(windows[i]), ...(one ? [] : [usual(w.minutes * cs.length), verdict(windows[i], w.minutes * cs.length)])]),
          ["All six", `${WINDOW_MINUTES} of 60 minutes`, ...row(inside), ...(one ? [] : [usual(WINDOW_MINUTES * cs.length), verdict(inside, WINDOW_MINUTES * cs.length)])],
          ["Rest of the game", `${60 - WINDOW_MINUTES} of 60 minutes`, ...row(rest), ...(one ? [] : [usual((60 - WINDOW_MINUTES) * cs.length), verdict(rest, (60 - WINDOW_MINUTES) * cs.length)])]]} />
      <Table title="First possession after a timeout" note={`If we have the ball, we get the point by scoring. If they have it, we get the point with a stop. The other team gets the point if not. Media timeouts don't count. Two timeouts in one possession count once.${outs.some((t) => t.check) ? ` ${plural(outs.filter((t) => t.check).length, "possession")} should be checked on film, because the sheet isn't clear about who had the ball.` : ""}${none ? ` The sheet shows no possession after ${plural(none, "timeout")}, so nobody gets a point there.` : ""}`}
        head={["", "Possessions", "Points, us–them", "We won"]} rows={!outs.length ? [] : [outRow("All", outs), outRow("We had the ball", ours), outRow("They had the ball", theirs), outRow("We called the timeout", outs.filter((t) => t.caller === "us")), outRow("They called the timeout", outs.filter((t) => t.caller === "them"))]} />
      {!one && <Table title="Scoring after a timeout" note="Most possessions don't end in a goal, so compare with how often each team scores on all its possessions. Pick one game above to see each timeout." head={["", "After a timeout", "All possessions"]}
        rows={[["We scored", percent(tally(ours, scored)), percent(trips("us"))], ["They scored", percent(tally(theirs, scored)), percent(trips("them"))]]} />}
      {one ? <Table title="Every timeout" note="Check film means the sheet isn't clear about who had the ball." head={["Time", "Called by", "Who had the ball", "How it ended", "Point"]}
          rows={outs.map((t) => [`Q${t.period} ${t.clock}`, t.caller === "us" ? "Denver" : them, t.ball === "us" ? "Denver" : them, t.end === "Unknown" ? "Sheet doesn't say" : t.end, `${won(t) ? "Denver" : them}${t.check ? " (check film)" : ""}`])} />
        : <>
          <Table title="Does it win games?" note={`Our record when we won, tied or lost each moment in that game. Goals in these minutes also count in the final score, so winning them should help some. If a moment matters, our record should be much better when we win it than when we lose it. The Rest of the game row covers 38 minutes, so it naturally goes with winning more. With this few games, it's a hint, not proof.${overtime ? " Records include games decided in overtime." : ""}`}
            head={["Moment", "Our record when we won it", "When it was even", "When they won it"]} rows={[...QUALITIES.map((q) => split(q.name, (c) => quality(c, q.id))), split("All six stretches together", (c) => addUp(c.windows)), split("Rest of the game", (c) => c.rest)]} />
          <Table title="How many of the four we won" head={["Moments won", "Games", "Our record"]} rows={[4, 3, 2, 1, 0].map((n) => { const l = cs.filter((c) => wonParts(c) === n); return [String(n), String(l.length), record(l)]; })} />
          <Table title="Game by game" note="Plus/minus in each stretch, then timeout points." head={["Game", "Score", ...WINDOWS.map((w) => w.id), "All six", "Timeouts, us–them", "Moments won"]}
            rows={picked.map((g) => [`${g.label}, ${niceDate(g.game.date)}`, `${net(g.c.final) > 0 ? "W" : "L"} ${points(g.c.final)}`, ...g.c.windows.map((s) => signed(net(s))), signed(net(addUp(g.c.windows))), points(timeoutScore(g.c.timeouts)), `${wonParts(g.c)} of 4`])} />
        </>}
    </div>
  );
}
