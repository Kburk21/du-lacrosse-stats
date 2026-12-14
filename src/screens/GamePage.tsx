import { useState } from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { db } from "../lib/db";
import { DU_ID } from "../types";
import { ask, go, niceDate, plural } from "../ui";
import { loadFaceoffs } from "../lib/faceoffs";
import { loadPossessions } from "../lib/gamePlays";
import { GameForm, deleteGame, vs } from "./Games";

/** Sections turn on as they're built. */
const SECTIONS = [
  ["Offense: shots", "Step 1D"],
  ["Goalie", "Phase 2"], ["Clears", "Phase 2"], ["Rides", "Phase 2"], ["Defense", "Phase 3"],
] as const;

export function GamePage({ id }: { id: string }) {
  const [editing, setEditing] = useState(false);
  const data = useLiveQuery(async () => {
    const game = await db.games.get(id);
    if (!game || game.deleted) return { game: undefined };
    const count = (teamId: string) => db.players.where({ teamId, season: game.season }).filter((p) => !p.deleted).count();
    return { game, opponent: (await db.teams.get(game.opponentId))?.name ?? "Unknown team", us: await count(DU_ID), them: await count(game.opponentId), list: await loadPossessions(id), fo: (await loadFaceoffs(id)).filter((x) => x.real) };
  }, [id]);
  if (!data) return null;
  const { game } = data;
  if (!game) return <p className="empty">This game was deleted. <a href="#/games">Back to games</a></p>;
  const roster = (teamId: string, name: string, n = 0) => (
    <a className="tile" href={`#/rosters/${teamId}/${game.season}`}><b>{name} roster</b>
      <span>{n ? plural(n, "player") : "Empty. Tap to add players"}</span></a>
  );
  const started = !!data.list?.length;
  const toCheck = data.list?.reduce((n, v) => n + v.review.length, 0) ?? 0;
  const fo = data.fo ?? [], foDone = fo.filter((x) => x.done).length;
  return (
    <>
      <header className="top">
        <div><a className="back" href="#/games">All games</a><h1>{vs(game.site)} {data.opponent}</h1><p>{niceDate(game.date)}, {game.site}</p></div>
        <div className="actions">
          <button onClick={() => setEditing(true)}>Edit</button>
          <button className="danger" onClick={() => ask(`Delete the ${data.opponent} game?`, "Delete", () => { void deleteGame(game); go("/games"); })}>Delete</button>
        </div>
      </header>
      {game.notes && <p className="notes">{game.notes}</p>}
      <h2>Rosters, {game.season} season</h2>
      <div className="tiles">{roster(DU_ID, "Denver", data.us)}{roster(game.opponentId, data.opponent ?? "", data.them)}</div>
      <h2>Sections</h2>
      <div className="tiles">
        {started
          ? <a className="tile" href={`#/game/${id}/possessions`}><b>Possessions</b><span>{data.list!.length} in the game. {toCheck ? `Partly done: ${plural(toCheck, "thing")} to check` : "Done"}</span></a>
          : <a className="tile" href={`#/game/${id}/import`}><b>Bring in the play-by-play</b><span>Not started. This builds the list of possessions</span></a>}
        <a className="tile" href={`#/game/${id}/faceoffs`}><b>Faceoffs</b><span>{!fo.length ? "Not started. Filled in from the play-by-play" : foDone === fo.length ? `Done. ${fo.length} tagged` : fo.some((x) => x.started) ? `Partly done: ${foDone} of ${fo.length} tagged` : `Not started. ${fo.length} to tag`}</span></a>
      </div>
      <ul className="rows below">{SECTIONS.map(([name, when]) => <li key={name} className="soon"><span>{name}</span><span>Coming in {when}</span></li>)}</ul>
      {editing && <GameForm game={game} onClose={() => setEditing(false)} />}
    </>
  );
}
