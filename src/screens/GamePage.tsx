import { useState } from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { db } from "../lib/db";
import { DU_ID } from "../types";
import { ask, go, niceDate, plural, toast } from "../ui";
import { loadFaceoffs } from "../lib/faceoffs";
import { asTabs, faceoffLines, gameLine, shotLines } from "../lib/sheet";
import { loadShots } from "../lib/shots";
import { loadPossessions, rosters } from "../lib/gamePlays";
import { GameForm, deleteGame, vs } from "./Games";

/** Sections turn on as they're built. */
const SECTIONS = [
  "Goalie", "Clears", "Rides", "Defense", "Dodges, picks and passes",
];

export function GamePage({ id }: { id: string }) {
  const [editing, setEditing] = useState(false);
  const data = useLiveQuery(async () => {
    const game = await db.games.get(id);
    if (!game || game.deleted) return { game: undefined };
    const count = (teamId: string) => db.players.where({ teamId, season: game.season }).filter((p) => !p.deleted).count();
    const both = await rosters(game);
    return { game, players: [...both.us, ...both.them], opponent: (await db.teams.get(game.opponentId))?.name ?? "Unknown team", us: await count(DU_ID), them: await count(game.opponentId), list: await loadPossessions(id), fo: (await loadFaceoffs(id)).filter((x) => x.real), shots: (await loadShots(id)).filter((x) => x.real) };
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
  const shots = data.shots ?? [], shotsDone = shots.filter((x) => x.done).length;
  const status = (list: { done: boolean; started: boolean }[], n: number) => (!list.length ? "Not started. Filled in from the play-by-play" : n === list.length ? `Done. ${n} tagged` : list.some((x) => x.started) ? `Partly done: ${n} of ${list.length} tagged` : `Not started. ${list.length} to tag`);
  const copy = async (rows: string[][], what: string) => {
    try { await navigator.clipboard.writeText(asTabs(rows)); toast(`Copied ${what}.`); }
    catch { toast("Copying didn't work. Try again."); }
  };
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
        <a className="tile" href={`#/game/${id}/faceoffs`}><b>Faceoffs</b><span>{status(fo, foDone)}</span></a>
        <a className="tile" href={`#/game/${id}/shots`}><b>Our shots</b><span>{status(shots, shotsDone)}</span></a>
      </div>
      <ul className="rows below">{SECTIONS.map((name) => <li key={name} className="soon"><span>{name}</span><span>Coming later</span></li>)}</ul>
      {started && <section>
        <h2>Send it to your stats sheet</h2>
        <ol className="steps">
          <li>Open <b>DU Lacrosse Stats 2026</b> in Google Sheets.</li>
          <li>Tap <b>Copy the game line</b>. In the <b>Games</b> tab, paste it in the first empty row of column A. Skip this if the game is already there.</li>
          <li>Tap <b>Copy the faceoffs</b>. In the <b>Faceoff Data</b> tab, paste them in the first empty row of column A.</li>
          <li>Tap <b>Copy our shots</b>. In the <b>Shot Data</b> tab, paste them in the first empty row of column A.</li>
        </ol>
        {foDone + shotsDone < fo.length + shots.length && <p>Not finished yet: {fo.length - foDone} of {plural(fo.length, "faceoff")} and {shots.length - shotsDone} of {plural(shots.length, "shot")}. Your Google Sheet leaves those out of any number that needs your tags.</p>}
        <div className="actions">
          <button className="primary" onClick={() => copy([gameLine(game, data.opponent!, data.list!.flatMap((v) => v.plays))], "the game line")}>Copy the game line</button>
          <button className="primary" disabled={!fo.length} onClick={() => copy(faceoffLines(fo, game, data.opponent!, data.players!), plural(fo.length, "faceoff"))}>Copy the faceoffs</button>
          <button className="primary" disabled={!shots.length} onClick={() => copy(shotLines(shots, game, data.opponent!, data.players!), plural(shots.length, "shot"))}>Copy our shots</button>
        </div>
        <p className="hint">Sending a game again? Delete its old rows in the sheet first, so nothing counts twice.</p>
      </section>}
      {editing && <GameForm game={game} onClose={() => setEditing(false)} />}
    </>
  );
}
