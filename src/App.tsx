import { useEffect, useState } from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { useRegisterSW } from "virtual:pwa-register/react";
import { db, getMeta } from "./lib/db";
import { sync, type GitHubLink } from "./lib/github";
import { Games } from "./screens/Games";
import { ImportPlays } from "./screens/ImportPlays";
import { Possessions } from "./screens/Possessions";
import { Faceoffs } from "./screens/Faceoffs";
import { Shots } from "./screens/Shots";
import { SeasonMap } from "./screens/SeasonMap";
import { CriticalMoments } from "./screens/Critical";
import { Division } from "./screens/Division";
import { SeasonStats } from "./screens/SeasonStats";
import { Opponent } from "./screens/Opponent";
import { isTeamId } from "./lib/teamScout";
import { GoaliePage, Scout } from "./screens/Scout";
import { Glossary } from "./screens/Glossary";
import { GamePage } from "./screens/GamePage";
import { Rosters } from "./screens/Rosters";
import { Backup } from "./screens/Backup";
import { AskHost, ToastHost, ago, go, useRoute } from "./ui";

export function useBackupStatus() {
  return useLiveQuery(async () => {
    const [link, changes, done, at, fileAt, error] = await Promise.all([
      getMeta<GitHubLink>("github"), getMeta<number>("changeCount"), getMeta<number>("backedUpCount"),
      getMeta<number>("backedUpAt"), getMeta<number>("fileBackupAt"), getMeta<string | null>("backupError"),
    ]);
    const fileCount = await getMeta<number>("fileBackupCount");
    const n = changes ?? 0;
    return { link, at, fileAt, error, changes: n, online: !!link && (done ?? -1) >= n, file: (fileCount ?? -1) >= n };
  });
}

function StatusChip() {
  const s = useBackupStatus();
  const [, tick] = useState(0);
  useEffect(() => {
    const f = () => tick((n) => n + 1);
    const t = setInterval(f, 60000);
    addEventListener("online", f); addEventListener("offline", f);
    return () => { clearInterval(t); removeEventListener("online", f); removeEventListener("offline", f); };
  }, []);
  if (!s) return null;
  const [tone, text] =
    s.changes === 0 && !s.link ? ["ok", "Nothing to back up yet"]
    : s.link && s.error && navigator.onLine ? ["warn", "Online backup stopped. Tap to fix"]
    : s.online && s.at ? ["ok", `Backed up ${ago(s.at)}`]
    : s.link ? ["ok", navigator.onLine ? "Saved. Backing up soon" : "Saved here. No internet"]
    : s.file && s.fileAt ? ["ok", `Backed up to a file ${ago(s.fileAt)}`]
    : ["warn", "Saved here. Not backed up yet"];
  return <button className={"chip " + tone} onClick={() => go("/backup")}>{text}</button>;
}

/** Safari and the Home Screen icon keep separate data on an iPad, so warn before any work goes in the wrong one. */
const inSafariTab = navigator.maxTouchPoints > 1 && !matchMedia("(display-mode: standalone)").matches && !(navigator as { standalone?: boolean }).standalone;

/** Backs up 15 seconds after your last change, when you leave the app, when you open it, and when the internet comes back. */
function useAutoBackup() {
  const changes = useLiveQuery(() => getMeta<number>("changeCount"));
  useEffect(() => {
    const run = () => { if (navigator.onLine) sync(db).catch(() => { /* shown on the Backup screen */ }); };
    run();
    addEventListener("online", run);
    document.addEventListener("visibilitychange", run);
    return () => { removeEventListener("online", run); document.removeEventListener("visibilitychange", run); };
  }, []);
  useEffect(() => {
    if (!changes) return;
    const t = setTimeout(() => { if (navigator.onLine) sync(db).catch(() => {}); }, 15000);
    return () => clearTimeout(t);
  }, [changes]);
}

export function App() {
  const [screen, id, part] = useRoute();
  const { needRefresh: [updateReady], updateServiceWorker } = useRegisterSW();
  useAutoBackup();
  useEffect(() => { void navigator.storage?.persist?.(); }, []);
  const tab = (name: string, label: string) =>
    <a href={`#/${name}`} aria-current={screen === name || (name === "games" && screen === "game") ? "page" : undefined}>{label}</a>;
  return (
    <>
      <nav>
        <strong>DU Lacrosse Stats</strong>
        {tab("games", "Games")}{tab("season", "Season stats")}{tab("division", "Division I")}{tab("critical", "Critical Moment Theorem")}{tab("map", "Shot map")}{tab("scout", "Scouting")}{tab("rosters", "Rosters")}{tab("glossary", "Glossary")}{tab("backup", "Backup")}
        <StatusChip />
      </nav>
      {updateReady && <div className="banner">A new version of the app is ready. <button onClick={() => updateServiceWorker(true)}>Update now</button></div>}
      {inSafariTab && <div className="banner">Before you start: tap Share, then <b>Add to Home Screen</b>, and open the app from that icon. Games entered here in Safari won't show up there.</div>}
      <main>
        {screen === "game" && id ? (part === "import" ? <ImportPlays key={id} id={id} /> : part === "possessions" ? <Possessions key={id} id={id} /> : part === "faceoffs" ? <Faceoffs key={id} id={id} /> : part === "shots" ? <Shots key={id} id={id} /> : <GamePage id={id} />) : screen === "map" ? <SeasonMap /> : screen === "season" ? <SeasonStats /> : screen === "division" ? <Division /> : screen === "critical" ? <CriticalMoments /> : screen === "scout" ? (id && isTeamId(id) ? <Opponent key={id} id={id} /> : id ? <GoaliePage key={id} id={id} /> : <Scout />) : screen === "rosters" ? <Rosters /> : screen === "backup" ? <Backup /> : screen === "glossary" ? <Glossary /> : <Games />}
      </main>
      <ToastHost /><AskHost />
    </>
  );
}
