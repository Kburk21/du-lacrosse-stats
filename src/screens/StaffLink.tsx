import { useState } from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { db, getMeta, setMeta } from "../lib/db";
import { updateStaffLink, type GitHubLink } from "../lib/github";
import { MIN_PASSWORD, SHARE_REPO } from "../lib/share";
import { ago, toast } from "../ui";

/** A look-only link for the staff: everything locked with a team password. */
export function StaffLink() {
  const s = useLiveQuery(async () => ({
    link: await getMeta<GitHubLink>("github"), password: await getMeta<string>("staffPassword"),
    at: await getMeta<number>("staffLinkAt"), sharedCount: await getMeta<number>("staffLinkCount"), changes: (await getMeta<number>("changeCount")) ?? 0,
  }));
  const [password, setPassword] = useState(""), [changing, setChanging] = useState(false), [shown, setShown] = useState(false);
  const [busy, setBusy] = useState(false), [msg, setMsg] = useState<{ bad: boolean; text: string } | null>(null);
  if (!s) return null;
  const url = s.link && new URL(`view.html?from=${encodeURIComponent(s.link.owner)}/${SHARE_REPO}`, location.href.split("#")[0]).href;
  const send = async () => {
    const pw = changing || !s.password ? password : s.password;
    if (busy) return;
    if (pw.length < MIN_PASSWORD) return setMsg({ bad: true, text: `Use a password of at least ${MIN_PASSWORD} letters. A few words together is easiest, like "pioneers win faceoffs".` });
    setBusy(true); setMsg(null);
    try {
      const count = s.changes;
      await updateStaffLink(db, pw);
      await setMeta("staffPassword", pw); await setMeta("staffLinkCount", count);
      setPassword(""); setChanging(false);
      setMsg({ bad: false, text: "Sent. Staff get it the next time they open the link, or when they tap \"Check for newer stats\" at the top. It can take a minute." });
    } catch (e) { setMsg({ bad: true, text: (e as Error).message }); }
    setBusy(false);
  };
  const copy = async () => { try { await navigator.clipboard.writeText(url!); toast("Copied the staff link."); } catch { toast("Copying didn't work. Try again."); } };
  const behind = s.at && s.sharedCount !== undefined && s.changes > s.sharedCount;
  return (
    <section>
      <h2>Staff link</h2>
      <p>A link the other coaches can open to look at the shot map, 3D view, game stats and goalie scout. They can't tag or change anything. Everything is locked with a team password before it leaves this device, so the link alone shows nothing.</p>
      {!s.link ? <p className="hint">Turn on online backup above first. The staff link uses the same GitHub key.</p> : <>
        {!s.at && <ol className="steps"><li>On GitHub, make a new <b>public</b> repository named <b>{SHARE_REPO}</b>. It will only ever hold the locked copy.</li><li>Edit your GitHub key (Settings, Developer settings, Fine-grained tokens). Under Repository access, add {SHARE_REPO}, with Contents set to "Read and write." Save.</li><li>Pick a team password below and tap <b>Update the staff link</b>.</li></ol>}
        {msg && <p className={msg.bad ? "error" : "good"} role="alert">{msg.text}</p>}
        <p>{s.at ? `Last updated ${ago(s.at)}.` : "Not shared yet."}{behind ? " You've changed things since then, so staff don't see your newest work yet." : ""} Staff see what's on this device when you tap Update, so tap it on the device you tag on (your laptop), after you tag.</p>
        {(!s.password || changing) && <label className="field"><span className="label">{s.password ? "New team password" : "Team password"} (at least {MIN_PASSWORD} letters and spaces)</span><input type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="new-password" /></label>}
        <div className="actions">
          <button className="primary" disabled={busy} onClick={send}>{busy ? "Locking and sending…" : "Update the staff link"}</button>
          {s.at && <button onClick={copy}>Copy the link</button>}
          {s.password && !changing && <button onClick={() => setShown(!shown)}>{shown ? "Hide the password" : "Show the password"}</button>}
          {s.password && !changing && <button onClick={() => setChanging(true)}>Change the password</button>}
        </div>
        {shown && s.password && <p>Team password: <b>{s.password}</b></p>}
        {s.at && <p className="hint">Send staff the link and, separately, the password (in person or a text, not in the same message). Changing the password locks out anyone with the old one until you give them the new one.</p>}
      </>}
    </section>
  );
}
