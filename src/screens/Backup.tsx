import { useState } from "react";
import { useBackupStatus } from "../App";
import { mergeIn, readSnapshot, takeSnapshot, type Snapshot } from "../lib/backup";
import { db, save, setMeta } from "../lib/db";
import { checkLink, sync } from "../lib/github";
import { ago, ask, plural, toast } from "../ui";

async function saveFile() {
  const { snap, changeCount } = await takeSnapshot(db);
  const name = `du-lacrosse-backup-${new Date().toLocaleDateString("en-CA")}.json`;
  const file = new File([JSON.stringify(snap, null, 1)], name, { type: "application/json" });
  if (navigator.canShare?.({ files: [file] }) && navigator.maxTouchPoints > 0) {
    try { await navigator.share({ files: [file] }); } catch (e) { if ((e as Error).name === "AbortError") return; throw e; }
  } else {
    const a = document.createElement("a");
    a.href = URL.createObjectURL(file); a.download = name; a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 60000);
  }
  await setMeta("fileBackupCount", changeCount);
  await setMeta("fileBackupAt", Date.now());
}

export function Backup() {
  const s = useBackupStatus();
  const [owner, setOwner] = useState("");
  const [repo, setRepo] = useState("du-lacrosse-data");
  const [token, setToken] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ bad: boolean; text: string } | null>(null);
  const [incoming, setIncoming] = useState<Snapshot | null>(null);
  if (!s) return null;

  const run = async (work: () => Promise<string>) => {
    setBusy(true); setMsg(null);
    try { setMsg({ bad: false, text: await work() }); } catch (e) { setMsg({ bad: true, text: (e as Error).message }); }
    setBusy(false);
  };
  const connect = () => run(async () => {
    const link = { owner: owner.trim(), repo: repo.trim(), token: token.trim() };
    if (!link.owner || !link.repo || !link.token) throw new Error("Fill in all three boxes.");
    await checkLink(link);
    await setMeta("github", link);
    setToken("");
    await sync(db);
    return "Connected and backed up. From now on this happens by itself when you have internet.";
  });

  return (
    <>
      <header className="top"><h1>Backup</h1></header>
      <p>Your work is saved on this device after every change. A backup is a second copy somewhere else, in case this device is lost or broken.</p>
      {msg && <p className={msg.bad ? "error" : "good"} role="alert">{msg.text}</p>}

      <section>
        <h2>Backup file</h2>
        <p>Saves one file with everything in it. Keep it in iCloud Drive. {s.fileAt ? `Last saved ${ago(s.fileAt)}.` : "You haven't saved one yet."}</p>
        <div className="actions">
          <button onClick={() => saveFile().catch((e) => setMsg({ bad: true, text: (e as Error).message }))}>Save a backup file</button>
          <label className="filebtn">Open a backup file
            <input type="file" accept=".json,application/json" onChange={async (e) => {
              const f = e.target.files?.[0]; e.target.value = ""; setMsg(null); setIncoming(null);
              if (!f) return;
              try { setIncoming(readSnapshot(await f.text())); } catch (x) { setMsg({ bad: true, text: (x as Error).message }); }
            }} /></label>
        </div>
        {incoming && (
          <div className="preview">
            <p>This file has {plural(incoming.games.filter((g) => !g.deleted).length, "game")} and {plural(incoming.players.filter((p) => !p.deleted).length, "player")}. It will be combined with what's on this device. If something is in both places, the newest version is kept. Nothing on this device is erased.</p>
            <div className="actions">
              <button className="primary" onClick={async () => {
                const n = await mergeIn(db, incoming);
                await save("teams", []); // marks that the online copy needs these too
                setIncoming(null);
                toast(n.games + n.players + n.teams + n.plays + n.possessions ? `Added or updated ${plural(n.games, "game")} and ${plural(n.players, "player")}.` : "You already had everything in that file.");
              }}>Add to this device</button>
              <button onClick={() => setIncoming(null)}>Cancel</button>
            </div>
          </div>
        )}
      </section>

      <section>
        <h2>Online backup</h2>
        {s.link ? (
          <>
            <p>Connected to <b>{s.link.owner}/{s.link.repo}</b>. {s.at ? `Last backed up ${ago(s.at)}.` : "Not backed up yet."} {s.online ? "Everything is backed up." : "You have changes waiting."}</p>
            {s.error && !msg && <p className="error">{s.error}</p>}
            <div className="actions">
              <button className="primary" disabled={busy} onClick={() => run(async () => { await sync(db); return "Backed up."; })}>{busy ? "Working…" : "Back up now"}</button>
              </div>
            <button className="plain danger" onClick={() => ask("Stop online backup on this device? You'll need your GitHub key to turn it back on.", "Stop online backup", () =>
              run(async () => { await setMeta("github", undefined); await setMeta("backupError", null); return "Online backup is off. Your games are still here and online."; }))}>Stop online backup</button>
          </>
        ) : (
          <>
            <p>Not set up yet. Once it is, the app backs itself up whenever you have internet, and your laptop and iPad stay in step.</p>
            <details><summary>Set up online backup</summary>
            <div className="pair">
              <label className="field"><span className="label">GitHub username</span><input value={owner} onChange={(e) => setOwner(e.target.value)} autoCapitalize="off" autoCorrect="off" autoComplete="off" /></label>
              <label className="field"><span className="label">Private folder name (GitHub calls it a repository)</span><input value={repo} onChange={(e) => setRepo(e.target.value)} autoCapitalize="off" autoCorrect="off" autoComplete="off" /></label>
            </div>
            <label className="field"><span className="label">GitHub key (a long password GitHub makes for this app)</span><input type="password" value={token} onChange={(e) => setToken(e.target.value)} autoComplete="off" /></label>
            <p className="hint">The key stays on this device and is never put in a backup.</p>
            <button className="primary" disabled={busy} onClick={connect}>{busy ? "Checking…" : "Connect"}</button>
            </details>
          </>
        )}
      </section>
    </>
  );
}
