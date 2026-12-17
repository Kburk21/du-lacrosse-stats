import { useState } from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { Cage, Field, HeatLayer, ShotDot } from "../Field";
import { Fold } from "../Fold";
import { groups, percent } from "../lib/counts";
import { db } from "../lib/db";
import { playerNumbers } from "../lib/faceoffs";
import { BASIC, AREAS, CONTESTED, HANDS, cageMarked, counts, isMiss, needsMark, onGoal, UNSURE, loadShots, place, yardsOut, type ShotRow } from "../lib/shots";
import { StatList, Table } from "../tagging";
import type { Game } from "../types";
import { niceDate, plural } from "../ui";
import { vs } from "./Games";
import { quarterName } from "./ImportPlays";
import { openQuick } from "./Shots";
import { VIEW } from "../lib/view";

interface SeasonShot { r: ShotRow; game: Game; who: string }
const SHOW = [["", "All shots"], ["goal", "Goals only"], ["no", "Shots that didn't score"]] as const;

/** Every shot from every game. The map uses any shot with a spot, even if the rest of it isn't tagged yet. */
export function SeasonMap() {
  const [season, setSeason] = useState(0), [gameId, setGame] = useState(""), [player, setPlayer] = useState(""), [show, setShow] = useState(""), [hand, setHand] = useState(""), [guarded, setGuarded] = useState(""), [colors, setColors] = useState(() => localStorage.getItem("heatColors") ?? "split"), [view, setView] = useState<"heat" | "dots" | "3d">("heat"), dots = view === "dots";
  const data = useLiveQuery(async () => {
    const games = (await db.games.orderBy("date").toArray()).filter((g) => !g.deleted), names = new Map((await db.teams.toArray()).map((t) => [t.id, t.name]));
    const shots = (await Promise.all(games.map(async (game) => {
      const { us } = await playerNumbers(game);
      return (await loadShots(game.id)).filter((r) => r.real).map((r): SeasonShot => { const p = us.find((x) => x.id === r.t.shooter); return { r, game, who: p ? `#${p.number} ${p.name}` : r.names.shooter || "Unknown" }; });
    }))).flat();
    return { games, names, shots };
  });
  if (!data) return null;
  const seasons = [...new Set(data.games.map((g) => g.season))].sort((a, b) => b - a), year = seasons.includes(season) ? season : seasons[0];
  const games = data.games.filter((g) => g.season === year), all = data.shots.filter((s) => s.game.season === year);
  const label = (g: Game) => `${vs(g.site)} ${data.names.get(g.opponentId) ?? "Unknown team"}`;
  const inGame = all.filter((s) => !gameId || s.game.id === gameId), his = inGame.filter((s) => !player || s.who === player), mine = his.filter((s) => (!hand || s.r.t.hand === hand) && (!guarded || s.r.t.contested === guarded));
  const handed = his.filter((s) => s.r.t.hand);
  const picked = mine.filter((s) => !show || (s.r.t.result === "Goal") === (show === "goal"));
  const spots = picked.filter((s) => s.r.t.x !== null && s.r.t.y !== null), marked = mine.filter((s) => s.r.t.x !== null && s.r.t.y !== null);
  const rows = his.map((s) => s.r), players = groups(inGame, (s) => s.who);
  const line = (name: string, list: ShotRow[]) => [name, percent(counts.shooting(list)), percent(counts.onGoal(list))];
  const byArea = groups(marked, (s) => place(s.r)).sort((a, b) => AREAS.indexOf(a.name as never) - AREAS.indexOf(b.name as never));
  // The cage: every goal or save with a box marked, whether or not the field spot is.
  const onCage = picked.filter((s) => onGoal(s.r)), boxed = onCage.filter((s) => cageMarked(s.r)), inBox = (c: string) => boxed.filter((s) => s.r.t.cage === c);
  const drawn = boxed.filter((s) => s.r.t.x !== null && s.r.t.y !== null);
  const unsure = onCage.filter((s) => s.r.t.cage === UNSURE).length;
  const busiest = Math.max(1, ...groups(boxed, (s) => s.r.t.cage).map((g) => g.rows.length)), wide = picked.filter((s) => s.r.t.result === "Missed"), wideMarked = wide.filter((s) => isMiss(s.r.t.cage));
  const cell = (c: string) => {
    if (isMiss(c)) { const n = wideMarked.filter((s) => s.r.t.cage === c).length; return n ? <b>{n}</b> : null; }
    const list = inBox(c), goals = list.filter((s) => s.r.t.result === "Goal").length;
    return list.length ? <span className="box"><b>{list.length}</b>{!show && <><small>{plural(goals, "goal")}</small><small className="pct">{Math.round((100 * goals) / list.length)}% scored</small></>}</span> : null;
  };
  const what = show === "goal" ? "goal" : "shot";
  // Goals are blue and shots that didn't score are red everywhere in the app. "One color" is the first heat map.
  const tone = colors === "one" ? "red" : show === "goal" ? "blue" : show === "no" ? "red" : "split";
  return (
    <>
      <header className="top"><div><h1>Season shot map</h1><p>{plural(games.length, "game")}, {plural(all.length, "Denver shot")}</p></div></header>
      {!all.length ? <p className="empty">{VIEW ? "No shots shared yet." : <>No shots yet. Add the season file at the bottom of the <a href="#/games">Games</a> page.</>}</p> : <>
        <div className="filters left">
          {seasons.length > 1 && <select aria-label="Season" value={year} onChange={(e) => { setSeason(Number(e.target.value)); setGame(""); setPlayer(""); }}>{seasons.map((s) => <option key={s} value={s}>{s} season</option>)}</select>}
          <select aria-label="Game" value={gameId} onChange={(e) => { setGame(e.target.value); setPlayer(""); }}><option value="">Every game</option>{games.map((g) => <option key={g.id} value={g.id}>{label(g)}, {niceDate(g.date)}</option>)}</select>
          <select aria-label="Player" value={player} onChange={(e) => setPlayer(e.target.value)}><option value="">Everyone</option>{players.map((p) => <option key={p.name} value={p.name}>{p.name} ({plural(p.rows.length, "shot")})</option>)}</select>
          <select aria-label="Which shots" value={show} onChange={(e) => setShow(e.target.value)}>{SHOW.map(([v, t]) => <option key={v} value={v}>{t}</option>)}</select>
          <select aria-label="Shooting hand" value={hand} onChange={(e) => setHand(e.target.value)}><option value="">Either hand</option>{HANDS.map((h) => <option key={h} value={h}>{h} hand</option>)}</select>
          <select aria-label="Contested or not" value={guarded} onChange={(e) => setGuarded(e.target.value)}><option value="">Contested or not</option>{CONTESTED.map((c) => <option key={c} value={c}>{c}</option>)}</select>
          {view === "heat" && <select aria-label="Heat map colors" value={colors} onChange={(e) => { setColors(e.target.value); localStorage.setItem("heatColors", e.target.value); }}><option value="split">Goals blue, didn't score red</option><option value="one">One color</option></select>}
          <div className="choices tabs"><button aria-pressed={view === "heat"} onClick={() => setView("heat")}>Heat map</button><button aria-pressed={dots} onClick={() => setView("dots")}>Every shot</button><button aria-pressed={view === "3d"} onClick={() => setView("3d")}>3D</button></div>
        </div>
        {view === "3d" ? <div className="foldbox">
          <Fold shots={drawn.map((s) => ({ id: s.r.id, x: s.r.t.x!, y: s.r.t.y!, box: s.r.t.cage, goal: s.r.t.result === "Goal", who: s.who, about: `${label(s.game)}, ${niceDate(s.game.date)}. ${quarterName(s.r.period)}, ${s.r.clock}. ${s.r.t.cage}, from ${plural(Math.round(yardsOut(s.r.t.x!, s.r.t.y!)), "yard")}.` }))} />
          {onCage.length ? <p className={drawn.length + unsure < onCage.length ? "warnbox" : "good"}><b>{drawn.length} of {plural(onCage.length, show === "goal" ? "goal" : "shot")} on cage {drawn.length === 1 ? "is" : "are"} drawn.</b>{drawn.length + unsure < onCage.length && (VIEW ? " A shot needs its field spot and its box on the cage to be drawn." : " A shot needs its field spot and its box on the cage, so mark the rest in Quick spots.")}{unsure > 0 && ` ${unsure} more couldn't be seen on film.`}</p> : <p className="empty">No shots on cage for this choice.</p>}
          <p className="hint">Goals and saves only. The cage is drawn bigger than real so you can read it. We mark the box and not the exact spot, so shots are spread out inside each box. The lines join the two spots. They aren't the ball's real flight.</p>
        </div> : <>
        <div className="seasonmap">
          <div>
            <h2>Where they came from</h2>
            <p className={spots.length < picked.length ? "warnbox" : "good"}><b>{spots.length} of {plural(picked.length, what)} {picked.length === 1 ? "has" : "have"} a spot.</b>{spots.length < picked.length && " The map only shows those. The official sheet doesn't say where shots came from, so spots come from film."}{hand && ` ${handed.length} of ${plural(his.length, "shot")} ${his.length === 1 ? "has" : "have"} a hand marked.`}{guarded && ` ${his.filter((x) => x.r.t.contested).length} of ${plural(his.length, "shot")} ${his.length === 1 ? "has" : "have"} contested or not marked.`}</p>
            <Field label={`Season shot map, ${plural(spots.length, what)}`}>
              {dots ? [...spots].sort((a, b) => Number(a.r.t.result === "Goal") - Number(b.r.t.result === "Goal")).map((s) => <g key={s.r.id}><title>{`${s.who}, ${s.r.t.result}, ${label(s.game)}`}</title><ShotDot x={s.r.t.x!} y={s.r.t.y!} result={s.r.t.result} /></g>)
                : <HeatLayer tone={tone} spots={spots.map((s) => ({ x: s.r.t.x!, y: s.r.t.y!, goal: s.r.t.result === "Goal" }))} />}
            </Field>
            {dots ? <p className="legend"><span><svg viewBox="-1 -1 2 2"><ShotDot x={0} y={0} result="Goal" /></svg>Goal</span><span><svg viewBox="-1 -1 2 2"><ShotDot x={0} y={0} result="Saved" /></svg>Saved</span><span><svg viewBox="-1 -1 2 2"><ShotDot x={0} y={0} result="Missed" /></svg>Missed, pipe, blocked or not listed</span></p>
              : tone === "split" ? <p className="legend"><span><i className="key goal" />Goals</span><span><i className="key red" />Didn't score</span><span>Blue is drawn over red. Each color has its own scale: the darkest blue is where the most goals came from, the darkest red where the most misses and saves came from. There are fewer goals, so don't compare blue to red by darkness.</span></p>
              : <p className="legend"><span>Fewer {show === "no" ? "shots that didn't score" : `${what}s`}<i className={tone === "blue" ? "ramp blue" : "ramp"} />More</span><span>Darkest = the busiest spot in this view</span></p>}
          </div>
          <div className="cagemap">
            <h2>Where they went</h2>
            <p className={boxed.length + unsure < onCage.length ? "warnbox" : "good"}><b>{boxed.length} of {plural(onCage.length, show === "goal" ? "goal" : "shot")} on cage {onCage.length === 1 ? "has" : "have"} a box marked.</b>{unsure > 0 && ` ${unsure} more couldn't be seen on film.`}</p>
            <Cage show={cell} shade={(c) => (isMiss(c) ? 0 : inBox(c).length / busiest)} />
            <p className="hint">As the shooter sees it. {show === "goal" ? "Each number is goals to that box." : show ? "Each number is saved shots to that box." : "The big number is shots on cage to that box (goals and saves), then how many were goals and what % of them scored."} Darker means more {show === "goal" ? "goals" : "shots"} there.{wide.length > 0 && ` Outside the cage: misses that way (${wideMarked.length} of ${wide.length} marked).`}</p>
          </div>
        </div>
        </>}
        {!VIEW && <><h2>Games to mark</h2>
        <ul className="rows gamelist">{games.map((g) => { const list = all.filter((s) => s.game.id === g.id), n = list.filter((s) => s.r.t.x !== null).length, on = list.filter((s) => onGoal(s.r)), todo = list.filter((s) => needsMark(s.r.t)).length; return list.length > 0 && (
          <li key={g.id}><span><b>{label(g)}</b><br /><small>{niceDate(g.date)}<br />Field {n} of {list.length}, cage {on.filter((s) => s.r.t.cage && !isMiss(s.r.t.cage)).length} of {on.length}</small></span><a className="button" href={`#/game/${g.id}/shots`} onClick={() => openQuick(g.id)}>{todo ? "Mark shots" : "Open"}</a></li>); })}</ul></>}
        <Table title="By spot on the field" note="Only shots with a spot marked, so games still being marked can make these lean one way. Left and right are as the shooter sees it, facing the cage." head={["Spot", "Shooting %", "On-Goal %"]} rows={byArea.map((g) => line(g.name, g.rows.map((s) => s.r)))} />
        <Table title="By shooting hand" note={`The top hand on his stick. ${handed.length} of ${plural(his.length, "shot")} ${his.length === 1 ? "has" : "have"} one marked, so games still being marked can make these lean one way.`} head={["Hand", "Shooting %", "On-Goal %"]} rows={HANDS.map((h) => [h, handed.filter((s) => s.r.t.hand === h).map((s) => s.r)] as const).filter(([, l]) => l.length).map(([h, l]) => line(h, l))} />
        <section><h2>{player || "Every shot"}{gameId ? ", this game" : ", all season"}</h2><p className="hint">From the official play-by-play, plus fixes from film. These don't need a spot.</p><StatList stats={BASIC.map((s) => ({ ...s, text: s.value(rows) }))} /></section>
        {!player && <Table title="By shooter" note="Every shot, with or without a spot." head={["Player", "Shooting %", "On-Goal %"]} rows={players.map((g) => line(g.name, g.rows.map((s) => s.r)))} />}
      </>}
    </>
  );
}
