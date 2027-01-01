import { useEffect, useState } from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { db, getMeta, setMeta } from "./lib/db";
import { listFaceoffs, playerNumbers } from "./lib/faceoffs";
import { loadPossessions } from "./lib/gamePlays";
import { fetchLocked } from "./lib/github";
import { showShared, unlock, WrongPassword } from "./lib/share";
import { loadShots } from "./lib/shots";
import { FaceoffStats } from "./screens/FaceoffStats";
import { vs } from "./screens/Games";
import { Glossary } from "./screens/Glossary";
import { Opponent } from "./screens/Opponent";
import { isTeamId } from "./lib/teamScout";
import { GoaliePage, Scout } from "./screens/Scout";
import { SeasonMap } from "./screens/SeasonMap";
import { CriticalMoments } from "./screens/Critical";
import { Division } from "./screens/Division";
import { SeasonStats } from "./screens/SeasonStats";
import { ShotStats } from "./screens/ShotStats";
import { AskHost, ToastHost, ago, niceDate, useRoute } from "./ui";

/** Where the locked stats live, from the link the coach sent: view.html?from=owner/folder */
const FROM = new URLSearchParams(location.search).get("from") ?? "";
const PASSWORD = `staff-password-${FROM}`;

/** Fetch the newest locked copy and open it. Keeps what's here if the internet is down. */
async function refresh(password: string) {
  const s = await unlock(await fetchLocked(FROM), password);
  await showShared(db, s);
  await setMeta("sharedAt", s.madeAt);
}

function Unlock({ onOpen, error }: { onOpen: () => void; error: string }) {
  const [password, setPassword] = useState(""), [busy, setBusy] = useState(false), [msg, setMsg] = useState(error);
  const open = async () => {
    if (!password || busy) return;
    setBusy(true); setMsg("");
    try { await refresh(password); localStorage.setItem(PASSWORD, password); onOpen(); }
    catch (e) { setMsg((e as Error).message); }
    setBusy(false);
  };
  return (
    <main className="unlock">
      <h1>DU Lacrosse Stats</h1>
      <p>Staff view. You can look at everything, but nothing here can be changed.</p>
      {msg && <p className="error" role="alert">{msg}</p>}
      <form onSubmit={(e) => { e.preventDefault(); void open(); }}>
        <label className="field"><span className="label">Team password</span><input type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" autoFocus /></label>
        <button className="primary" disabled={busy || !password}>{busy ? "Opening…" : "Open the stats"}</button>
      </form>
      <p className="hint">This device remembers the password, so you only type it once.</p>
    </main>
  );
}

/** One game: our shots and the faceoffs, the same tables as in the app. */
function GameStats({ id }: { id: string }) {
  const [tab, setTab] = useState<"shots" | "faceoffs">("shots");
  const data = useLiveQuery(async () => {
    const game = await db.games.get(id);
    if (!game) return null;
    const views = await loadPossessions(id), nums = await playerNumbers(game);
    return { game, opponent: (await db.teams.get(game.opponentId))?.name ?? "Opponent", ...nums, shots: await loadShots(id), faceoffs: listFaceoffs(id, views, await db.faceoffs.where({ gameId: id }).toArray()) };
  }, [id]);
  if (data === undefined) return null;
  if (!data) return <p className="empty">That game isn't in the shared stats. <a href="#/games">Back to games</a></p>;
  const { game, opponent, us, them, number } = data;
  const name = (x: string, fallback = "") => { const p = us.find((y) => y.id === x); return p ? `#${p.number} ${p.name}` : fallback || "Unknown"; };
  return (
    <>
      <header className="top"><div><a className="back" href="#/games">All games</a><h1>{vs(game.site)} {opponent}</h1><p>{niceDate(game.date)}</p></div>
        <div className="choices tabs"><button aria-pressed={tab === "shots"} onClick={() => setTab("shots")}>Our shots</button><button aria-pressed={tab === "faceoffs"} onClick={() => setTab("faceoffs")}>Faceoffs</button></div></header>
      {tab === "shots" ? <ShotStats rows={data.shots} name={name} /> : <FaceoffStats rows={data.faceoffs} data={{ game, opponent, number, us, them }} />}
    </>
  );
}

function GameList() {
  const data = useLiveQuery(async () => ({ games: await db.games.orderBy("date").reverse().toArray(), names: new Map((await db.teams.toArray()).map((t) => [t.id, t.name])) }));
  if (!data) return null;
  return (
    <>
      <header className="top"><div><h1>Games</h1><p>Our shots and faceoffs, game by game.</p></div></header>
      {!data.games.length ? <p className="empty">No games shared yet.</p>
        : <ul className="rows gamelist">{data.games.map((g) => <li key={g.id}><span><b>{vs(g.site)} {data.names.get(g.opponentId) ?? "Unknown team"}</b><br /><small>{niceDate(g.date)}</small></span><a className="button" href={`#/game/${g.id}`}>Open</a></li>)}</ul>}
    </>
  );
}

export function View() {
  const [screen, id] = useRoute();
  const [state, setState] = useState<"start" | "locked" | "open">("start"), [error, setError] = useState("");
  const [updating, setUpdating] = useState(false);
  const at = useLiveQuery(() => getMeta<number>("sharedAt"));
  const update = async (quiet = false) => {
    const password = localStorage.getItem(PASSWORD);
    if (!password) { setState("locked"); return; }
    setUpdating(true);
    try { await refresh(password); setError(""); setState("open"); }
    catch (e) {
      if (e instanceof WrongPassword) { localStorage.removeItem(PASSWORD); setError("The coach changed the team password. Ask for the new one."); setState("locked"); }
      else { const had = !!(await getMeta<number>("sharedAt")); setError(had && quiet ? "" : (e as Error).message); setState(had ? "open" : "locked"); }
    }
    setUpdating(false);
  };
  useEffect(() => { if (!FROM) setState("locked"); else void update(true); }, []);
  if (!FROM) return <main className="unlock"><h1>DU Lacrosse Stats</h1><p className="error">This link is missing part of its address. Ask the coach to send it again.</p></main>;
  if (state === "start") return <main className="unlock"><p>Opening the stats…</p></main>;
  if (state === "locked") return <Unlock error={error} onOpen={() => { setError(""); setState("open"); }} />;
  const tab = (name: string, label: string) => <a href={`#/${name}`} aria-current={screen === name || (name === "games" && screen === "game") ? "page" : undefined}>{label}</a>;
  return (
    <>
      <nav>
        <strong>DU Lacrosse Stats</strong>
        {tab("season", "Season stats")}{tab("division", "Division I")}{tab("critical", "Critical Moment Theorem")}{tab("map", "Shot map")}{tab("games", "Games")}{tab("scout", "Scouting")}{tab("glossary", "Glossary")}
        <span className="navnote">{at ? `Stats from ${ago(at)}` : ""}</span><button className="chip ok" disabled={updating} onClick={() => void update()}>{updating ? "Checking…" : "Check for newer stats"}</button>
      </nav>
      {error && <div className="banner">{error} You're seeing the last stats you opened.</div>}
      <main>
        {screen === "game" && id ? <GameStats key={id} id={id} /> : screen === "games" ? <GameList /> : screen === "scout" ? (id && isTeamId(id) ? <Opponent key={id} id={id} /> : id ? <GoaliePage key={id} id={id} /> : <Scout />) : screen === "glossary" ? <Glossary /> : screen === "season" ? <SeasonStats /> : screen === "division" ? <Division /> : screen === "critical" ? <CriticalMoments /> : <SeasonMap />}
      </main>
      <ToastHost /><AskHost />
    </>
  );
}
