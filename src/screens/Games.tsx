import { useState } from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { db, findOrAddTeam, save, slug } from "../lib/db";
import { addSeason, readSeason, type SeasonFile } from "../lib/season";
import { DU_ID, type Game, type Site } from "../types";
import { Choice, Modal, go, nameBox, niceDate, plural, toast } from "../ui";

export const vs = (site: Site) => (site === "Away" ? "at" : "vs.");

export function GameForm({ game, onClose }: { game?: Game; onClose: () => void }) {
  const teams = useLiveQuery(() => db.teams.filter((t) => !t.deleted && t.id !== DU_ID).sortBy("name")) ?? [];
  const opponentNow = useLiveQuery(async () => (game ? (await db.teams.get(game.opponentId))?.name : ""), [game]);
  const [typed, setTyped] = useState<string>();
  const opponent = typed ?? opponentNow ?? "";
  const [date, setDate] = useState(game?.date ?? "");
  const [site, setSite] = useState<Site>(game?.site ?? "Home");
  const [notes, setNotes] = useState(game?.notes ?? "");
  const [error, setError] = useState("");

  const isNew = /[a-z0-9]/i.test(opponent) && slug(opponent) !== "denver" && !teams.some((t) => slug(t.name) === slug(opponent));

  const submit = async () => {
    if (!/[a-z0-9]/i.test(opponent)) return setError("Enter the opponent.");
    if (!date) return setError("Pick the date of the game.");
    const opponentId = await findOrAddTeam(opponent);
    if (opponentId === DU_ID) return setError("Denver can't play itself. Enter the other team.");
    const id = game?.id ?? crypto.randomUUID();
    const match = await db.games.filter((g) => !g.deleted && g.id !== id && g.date === date && g.opponentId === opponentId).first();
    if (match) return setError("You already have a game against this team on this date.");
    await save("games", [{ ...game, id, opponentId, date, season: Number(date.slice(0, 4)), site, notes }]);
    onClose();
    if (!game) setTimeout(() => go(`/game/${id}`));
  };
  return (
    <Modal title={game ? "Edit game" : "New game"} onClose={onClose} save={{ label: "Save", run: submit }}>
      {error && <p className="error" role="alert">{error}</p>}
      <label className="field"><span className="label">Opponent</span>
        <input value={opponent} onChange={(e) => setTyped(e.target.value)} {...nameBox} placeholder="Syracuse" /></label>
      {isNew && <p className="hint">This adds a new team: {opponent.trim()}. Check the spelling.</p>}
      {teams.length > 0 && <div className="choices small">{teams.map((t) => <button key={t.id} aria-pressed={t.name === opponent} onClick={() => setTyped(t.name)}>{t.name}</button>)}</div>}
      <label className="field"><span className="label">Date</span>
        <input type="date" value={date} onChange={(e) => setDate(e.target.value)} /></label>
      <Choice label="Where" options={["Home", "Away", "Neutral"] as const} value={site} onChange={setSite} />
      <label className="field"><span className="label">Notes (optional)</span>
        <textarea rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} /></label>
    </Modal>
  );
}

export const restoreGame = (g: Game) => save("games", [{ ...g, deleted: undefined }]);
export async function deleteGame(g: Game) {
  await save("games", [{ ...g, deleted: true }]);
  toast("Game deleted.", () => void restoreGame(g));
}

/** Opens the season file: every roster and every game's play-by-play at once. */
function SeasonLoader() {
  const [file, setFile] = useState<SeasonFile | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ bad: boolean; text: string } | null>(null);
  const open = async (f?: File) => {
    if (!f) return;
    setMsg(null); setFile(null);
    try { const s = readSeason(await f.text()); if (s) setFile(s); else setMsg({ bad: true, text: "That isn't a season file. If it's a backup, open it on the Backup page." }); }
    catch (e) { setMsg({ bad: true, text: (e as Error).message }); }
  };
  const add = async () => {
    if (!file || busy) return;
    setBusy(true);
    try {
      const n = await addSeason(file, db);
      setFile(null);
      setMsg({ bad: false, text: [n.games && `Added ${plural(n.games, "game")}.`, n.players && `Added ${plural(n.players, "player")}.`, n.filled && `Filled in the play-by-play for ${plural(n.filled, "game")} you already had.`, n.kept && `Left ${plural(n.kept, "game")} you already had alone.`, n.deleted && `Skipped ${plural(n.deleted, "game")} you deleted.`].filter(Boolean).join(" ") });
    } catch { setMsg({ bad: true, text: "That didn't work. Nothing was changed. Try again." }); }
    setBusy(false);
  };
  return (
    <section>
      <h2>Add a whole season</h2>
      <p>One season file brings in every game, both rosters and the official play-by-play. Games you already have keep all your tags.</p>
      {msg && <p className={msg.bad ? "error" : "good"} role="alert">{msg.text}</p>}
      {!file ? <label className="filebtn">Open a season file<input type="file" accept=".json,application/json" onChange={(e) => { void open(e.target.files?.[0]); e.target.value = ""; }} /></label>
        : <div className="preview"><p><b>{file.season} season:</b> {plural(file.games.length, "game")} and {plural(file.rosters.length, "roster")}.</p>
          <div className="actions"><button className="primary" disabled={busy} onClick={add}>{busy ? "Adding…" : "Add the season"}</button><button disabled={busy} onClick={() => setFile(null)}>Cancel</button></div></div>}
    </section>
  );
}

export function Games() {
  const [adding, setAdding] = useState(false);
  const data = useLiveQuery(async () => ({
    games: (await db.games.orderBy("date").reverse().toArray()),
    names: new Map((await db.teams.toArray()).map((t) => [t.id, t.name])),
  }));
  if (!data) return null;
  const live = data.games.filter((g) => !g.deleted), gone = data.games.filter((g) => g.deleted && !g.putAway);
  const title = (g: Game) => `${vs(g.site)} ${data.names.get(g.opponentId) ?? "Unknown team"}`;
  return (
    <>
      <header className="top"><h1>Games</h1><button className="primary" onClick={() => setAdding(true)}>New game</button></header>
      {live.length === 0 && <p className="empty">No games yet. Tap <b>New game</b> to start with Syracuse. Already have games somewhere else? <a href="#/backup">Open a backup</a>.</p>}
      <ul className="cards">
        {live.map((g) => (
          <li key={g.id}><a href={`#/game/${g.id}`}><b>{title(g)}</b><span>{niceDate(g.date)}</span></a></li>
        ))}
      </ul>
      <SeasonLoader />
      {gone.length > 0 && (
        <details><summary>Deleted games ({gone.length})</summary>
          <ul className="rows">{gone.map((g) => <li key={g.id}><span>{title(g)}, {niceDate(g.date)}</span><button onClick={() => restoreGame(g)}>Bring back</button></li>)}</ul>
        </details>
      )}
      {adding && <GameForm onClose={() => setAdding(false)} />}
    </>
  );
}
