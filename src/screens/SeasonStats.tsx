import { useState } from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { percent } from "../lib/counts";
import { db } from "../lib/db";
import { STATS as FACEOFF, officialWins } from "../lib/faceoffs";
import { POSSESSION, TEAM, byQuarter, endings, hadShot, loadGame, team, type GameData } from "../lib/teamStats";
import { StatList, Table } from "../tagging";
import type { Game } from "../types";
import { niceDate, plural } from "../ui";
import { VIEW } from "../lib/view";
import { vs } from "./Games";
import { ShotStats } from "./ShotStats";

/** Season numbers, for every game or one. Everything adds up as games are tagged, with nothing to paste. */
export function SeasonStats() {
  const [season, setSeason] = useState(0), [gameId, setGame] = useState("");
  const data = useLiveQuery(async () => {
    const games = (await db.games.orderBy("date").toArray()).filter((g) => !g.deleted);
    const names = new Map((await db.teams.toArray()).map((t) => [t.id, t.name]));
    const players = new Map((await db.players.toArray()).map((p) => [p.id, `#${p.number} ${p.name}`]));
    return { games: await Promise.all(games.map((g) => loadGame(g))), names, players };
  });
  if (!data) return <p className="empty">Adding up every game…</p>;
  const seasons = [...new Set(data.games.map((g) => g.game.season))].sort((a, b) => b - a), year = seasons.includes(season) ? season : seasons[0];
  const inYear = data.games.filter((g) => g.game.season === year && g.views.length);
  const picked = inYear.filter((g) => !gameId || g.game.id === gameId);
  const label = (g: Game) => `${vs(g.site)} ${data.names.get(g.opponentId) ?? "Unknown team"}`;
  const one = gameId ? picked[0] : undefined, them = one ? data.names.get(one.game.opponentId) ?? "Them" : "Opponents";
  if (!inYear.length) return <><header className="top"><div><h1>Season stats</h1></div></header><p className="empty">{VIEW ? "No games shared yet." : <>No games with a play-by-play yet. Add the season file at the bottom of the <a href="#/games">Games</a> page.</>}</p></>;

  const us = team(picked, "us"), opp = team(picked, "them");
  const both = (list: typeof POSSESSION) => list.map((s) => [s.name, s.value(us), s.value(opp)]);
  const ends = { us: endings(us), them: endings(opp) };
  const endNames = [...new Set([...ends.us.keys(), ...ends.them.keys()])].sort((a, b) => (ends.us.get(b) ?? 0) + (ends.them.get(b) ?? 0) - (ends.us.get(a) ?? 0) - (ends.them.get(a) ?? 0));
  const share = (m: Map<string, number>, k: string, n: number) => { const top = m.get(k) ?? 0; return top && Math.round((100 * top) / n) === 0 ? `Under 1% (${top} of ${n})` : percent({ top, of: n }); };
  const quarter = byQuarter(picked);
  const fo = picked.flatMap((g) => g.faceoffs), foReal = fo.filter((r) => r.real), foDone = foReal.filter((r) => r.done);
  const ours = picked.flatMap((g) => g.ours);
  const name = (id: string, fallback = "") => data.players.get(id) ?? (fallback || "Unknown");
  const goalsPer = (t: ReturnType<typeof team>) => POSSESSION.find((s) => s.id === "goalsPer")!.value(t).replace(/ \(.*/, "");
  const gameRow = (g: GameData) => {
    const u = team([g], "us"), t = team([g], "them");
    return [`${label(g.game)}, ${niceDate(g.game.date)}`, `${u.own.goals}–${t.own.goals}`, String(u.all.length), percent({ top: u.counted.filter((v) => !hadShot(v)).length, of: u.counted.length }), goalsPer(u), goalsPer(t), percent({ top: u.own.goals, of: u.own.shots }), percent({ top: u.own.faceoffs, of: u.own.faceoffs + t.own.faceoffs })];
  };
  return (
    <div className="seasonstats">
      <header className="top"><div><h1>Season stats</h1><p>{one ? `${label(one.game)}, ${niceDate(one.game.date)}` : `${plural(picked.length, "game")} with a play-by-play`}</p></div></header>
      <div className="filters left">
        {seasons.length > 1 && <select aria-label="Season" value={year} onChange={(e) => { setSeason(Number(e.target.value)); setGame(""); }}>{seasons.map((s) => <option key={s} value={s}>{s} season</option>)}</select>}
        <select aria-label="Which games" value={gameId} onChange={(e) => setGame(e.target.value)}><option value="">Every game</option>{inYear.map((g) => <option key={g.game.id} value={g.game.id}>{label(g.game)}, {niceDate(g.game.date)}</option>)}</select>
      </div>
      <p className="hint">Possessions and the box score come from the official play-by-play, plus fixes from film, so they need no tagging. Every number is explained on the <a href="#/glossary">Glossary</a> page.</p>
      <Table title="Possessions" note="A possession that starts at 0:00, with the ball at the horn, is counted but left out of the rates." head={["", "Denver", them]} rows={both(POSSESSION)} />
      <Table title="How possessions ended" note="Share of each team's possessions. A shot we got back stays in the same possession, so this is how it finally ended." head={["Ended with", "Denver", them]} rows={endNames.map((k) => [k, share(ends.us, k, us.all.length), share(ends.them, k, opp.all.length)])} />
      <Table title="Team numbers" note="Turnovers is the box score count. It won't match Possessions Lost to a Turnover exactly, because that one counts how each possession ended, failed clears and shot clock violations included. Step downs come from the feet set answer on our shots." head={["", "Denver", them]} rows={both(TEAM)} />
      <Table title="By quarter" head={["Quarter", "Denver goals", `${them} goals`, "Denver shooting %", `${them} shooting %`]} rows={quarter.map((q) => [q.name, String(q.us.goals), String(q.them.goals), percent({ top: q.us.goals, of: q.us.shots }), percent({ top: q.them.goals, of: q.them.shots })])} />
      {!one && <Table title="Game by game" head={["Game", "Score", "Our possessions", "Without a shot", "Our goals per possession", "Their goals per possession", "Shooting %", "Faceoff Win %"]} rows={picked.map(gameRow)} />}
      <section><h2>Faceoffs</h2>
        <p>Faceoff Win % (official): <b>{percent(officialWins(fo).official)}</b></p>
        {foDone.length ? <><p className="hint">From film, using the {plural(foDone.length, "faceoff")} tagged so far, out of {foReal.length}.</p><StatList stats={FACEOFF.map((s) => ({ ...s, text: s.value(foDone) }))} /></> : <p className="hint">The film numbers show up as faceoffs are tagged.</p>}
      </section>
      <h2 className="part">Our shots</h2>
      <ShotStats rows={ours} name={name} />
    </div>
  );
}
