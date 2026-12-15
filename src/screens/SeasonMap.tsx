import { useState } from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { Field, HeatLayer, ShotDot } from "../Field";
import { groups, percent } from "../lib/counts";
import { db } from "../lib/db";
import { playerNumbers } from "../lib/faceoffs";
import { BASIC, AREAS, HANDS, counts, loadShots, place, type ShotRow } from "../lib/shots";
import { StatList, Table } from "../tagging";
import type { Game } from "../types";
import { niceDate, plural } from "../ui";
import { vs } from "./Games";
import { openQuick } from "./Shots";

interface SeasonShot { r: ShotRow; game: Game; who: string }
const SHOW = [["", "All shots"], ["goal", "Goals only"], ["no", "Shots that didn't score"]] as const;

/** Every shot from every game. The map uses any shot with a spot, even if the rest of it isn't tagged yet. */
export function SeasonMap() {
  const [season, setSeason] = useState(0), [gameId, setGame] = useState(""), [player, setPlayer] = useState(""), [show, setShow] = useState(""), [hand, setHand] = useState(""), [dots, setDots] = useState(false);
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
  const inGame = all.filter((s) => !gameId || s.game.id === gameId), his = inGame.filter((s) => !player || s.who === player), mine = his.filter((s) => !hand || s.r.t.hand === hand);
  const handed = his.filter((s) => s.r.t.hand);
  const picked = mine.filter((s) => !show || (s.r.t.result === "Goal") === (show === "goal"));
  const spots = picked.filter((s) => s.r.t.x !== null && s.r.t.y !== null), marked = mine.filter((s) => s.r.t.x !== null && s.r.t.y !== null);
  const rows = his.map((s) => s.r), players = groups(inGame, (s) => s.who);
  const line = (name: string, list: ShotRow[]) => [name, percent(counts.shooting(list)), percent(counts.onGoal(list))];
  const byArea = groups(marked, (s) => place(s.r)).sort((a, b) => AREAS.indexOf(a.name as never) - AREAS.indexOf(b.name as never));
  const what = show === "goal" ? "goal" : "shot";
  return (
    <>
      <header className="top"><div><h1>Season shot map</h1><p>{plural(games.length, "game")}, {plural(all.length, "Denver shot")}</p></div></header>
      {!all.length ? <p className="empty">No shots yet. Add the season file at the bottom of the <a href="#/games">Games</a> page.</p> : <>
        <div className="filters left">
          {seasons.length > 1 && <select aria-label="Season" value={year} onChange={(e) => { setSeason(Number(e.target.value)); setGame(""); setPlayer(""); }}>{seasons.map((s) => <option key={s} value={s}>{s} season</option>)}</select>}
          <select aria-label="Game" value={gameId} onChange={(e) => { setGame(e.target.value); setPlayer(""); }}><option value="">Every game</option>{games.map((g) => <option key={g.id} value={g.id}>{label(g)}, {niceDate(g.date)}</option>)}</select>
          <select aria-label="Player" value={player} onChange={(e) => setPlayer(e.target.value)}><option value="">Everyone</option>{players.map((p) => <option key={p.name} value={p.name}>{p.name} ({plural(p.rows.length, "shot")})</option>)}</select>
          <select aria-label="Which shots" value={show} onChange={(e) => setShow(e.target.value)}>{SHOW.map(([v, t]) => <option key={v} value={v}>{t}</option>)}</select>
          <select aria-label="Shooting hand" value={hand} onChange={(e) => setHand(e.target.value)}><option value="">Either hand</option>{HANDS.map((h) => <option key={h} value={h}>{h} hand</option>)}</select>
          <div className="choices tabs"><button aria-pressed={!dots} onClick={() => setDots(false)}>Heat map</button><button aria-pressed={dots} onClick={() => setDots(true)}>Every shot</button></div>
        </div>
        <div className="seasonmap">
          <div>
            <p className={spots.length < picked.length ? "warnbox" : "good"}><b>{spots.length} of {plural(picked.length, what)} {picked.length === 1 ? "has" : "have"} a spot.</b>{spots.length < picked.length && " The map only shows those. The official sheet doesn't say where shots came from, so spots come from film."}{hand && ` ${handed.length} of ${plural(his.length, "shot")} ${his.length === 1 ? "has" : "have"} a hand marked.`}</p>
            <Field label={`Season shot map, ${plural(spots.length, what)}`}>
              {dots ? [...spots].sort((a, b) => Number(a.r.t.result === "Goal") - Number(b.r.t.result === "Goal")).map((s) => <g key={s.r.id}><title>{`${s.who}, ${s.r.t.result}, ${label(s.game)}`}</title><ShotDot x={s.r.t.x!} y={s.r.t.y!} result={s.r.t.result} /></g>)
                : <HeatLayer spots={spots.map((s) => ({ x: s.r.t.x!, y: s.r.t.y! }))} />}
            </Field>
            {dots ? <p className="legend"><span><svg viewBox="-1 -1 2 2"><ShotDot x={0} y={0} result="Goal" /></svg>Goal</span><span><svg viewBox="-1 -1 2 2"><ShotDot x={0} y={0} result="Saved" /></svg>Saved</span><span><svg viewBox="-1 -1 2 2"><ShotDot x={0} y={0} result="Missed" /></svg>Missed, pipe, blocked or not listed</span></p>
              : <p className="legend"><span>Fewer {what}s<i className="ramp" />More {what}s</span><span>Darkest = the busiest spot in this view</span></p>}
          </div>
          <div>
            <h2>Games to mark</h2>
            <ul className="rows">{games.map((g) => { const list = all.filter((s) => s.game.id === g.id), n = list.filter((s) => s.r.t.x !== null).length; return list.length > 0 && (
              <li key={g.id}><span><b>{label(g)}</b><br /><small>{niceDate(g.date)}. {n} of {list.length} have a spot</small></span><a className="button" href={`#/game/${g.id}/shots`} onClick={() => openQuick(g.id)}>{n === list.length ? "Open" : "Mark spots"}</a></li>); })}</ul>
          </div>
        </div>
        <Table title="By spot on the field" note="Only shots with a spot marked, so finish a game's spots before you trust its numbers. Left and right are as the shooter sees it, facing the cage." head={["Spot", "Shooting %", "On-Goal %"]} rows={byArea.map((g) => line(g.name, g.rows.map((s) => s.r)))} />
        <Table title="By shooting hand" note={`The top hand on his stick. ${handed.length} of ${plural(his.length, "shot")} ${his.length === 1 ? "has" : "have"} one marked, so finish a game before you trust its numbers.`} head={["Hand", "Shooting %", "On-Goal %"]} rows={HANDS.map((h) => [h, handed.filter((s) => s.r.t.hand === h).map((s) => s.r)] as const).filter(([, l]) => l.length).map(([h, l]) => line(h, l))} />
        <section><h2>{player || "Every shot"}{gameId ? ", this game" : ", all season"}</h2><p className="hint">From the official play-by-play, plus your fixes. These don't need a spot.</p><StatList stats={BASIC.map((s) => ({ ...s, text: s.value(rows) }))} /></section>
        {!player && <Table title="By shooter" note="Every shot, with or without a spot." head={["Player", "Shooting %", "On-Goal %"]} rows={players.map((g) => line(g.name, g.rows.map((s) => s.r)))} />}
      </>}
    </>
  );
}
