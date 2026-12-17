import { mergeIn, readSnapshot, takeSnapshot, toFiles } from "./backup";
import { getMeta, setMeta, type StatsDB } from "./db";

export interface GitHubLink { owner: string; repo: string; token: string }
type Fetch = typeof fetch;

const enc = (s: string) => { let b = ""; for (const c of new TextEncoder().encode(s)) b += String.fromCharCode(c); return btoa(b); };
const dec = (s: string) => new TextDecoder().decode(Uint8Array.from(atob(s.replace(/\s/g, "")), (c) => c.charCodeAt(0)));

/** The online copy changed under us. Safe to start over once. */
class Conflict extends Error {}

function client(link: GitHubLink, f: Fetch) {
  const base = `https://api.github.com/repos/${encodeURIComponent(link.owner)}/${encodeURIComponent(link.repo)}`;
  return async (path: string, init: RequestInit = {}) => {
    let res: Response;
    try {
      res = await f(base + path, { ...init, cache: "no-store", headers: { Authorization: `Bearer ${link.token}`, Accept: "application/vnd.github+json" } });
    } catch { throw new Error("Couldn't reach GitHub. Your work is still saved on this device, and the app will try again."); }
    if (res.status === 401) throw new Error("GitHub didn't accept the key. It may have expired. Make a new one and paste it in below.");
    if (res.status === 403 || res.status === 429) throw new Error("GitHub said no. Either the key isn't allowed to save to that folder, or GitHub wants us to wait a few minutes.");
    if (res.status === 409 || res.status === 422) throw new Conflict("The online copy changed while we were saving. The app will try again.");
    if (res.status !== 404 && !res.ok) throw new Error(`GitHub had a problem (${res.status}). Your work is still saved on this device.`);
    return res;
  };
}

/** Make sure the repository exists and is private before any player information goes near it. */
export async function checkLink(link: GitHubLink, f: Fetch = fetch) {
  const res = await client(link, f)("");
  if (res.status === 404) throw new Error("Couldn't find that folder on GitHub. Check the username and folder name, and that the key was given access to it.");
  const r = await res.json();
  if (r.private !== true) throw new Error("That GitHub folder is public, so anyone could read your player information. Make it private on GitHub first.");
}

async function syncOnce(d: StatsDB, link: GitHubLink, f: Fetch) {
  await checkLink(link, f);
  const api = client(link, f);
  // 1. Get what's online.
  const shas: Record<string, string> = {};
  for (const dir of ["/contents", "/contents/games"]) {
    const r = await api(dir);
    if (r.status === 404) continue; // brand-new repository
    for (const x of (await r.json()) as { path: string; sha: string; type: string }[])
      if (x.type === "file" && (x.path === "shared.json" || x.path === "scout.json" || /^games\/[^/]+\.json$/.test(x.path))) shas[x.path] = x.sha;
  }
  const remote: Record<string, string> = {};
  for (const [p, sha] of Object.entries(shas)) {
    const r = await api(`/git/blobs/${sha}`);
    if (r.status === 404) throw new Conflict("The online copy changed while we were reading it.");
    remote[p] = dec((await r.json()).content);
  }
  // 2. Check every file before using any of them, then combine. Newest wins.
  const snaps = Object.values(remote).map(readSnapshot);
  for (const s of snaps) await mergeIn(d, s);
  // 3. Send back only the files that are different.
  const { snap, changeCount } = await takeSnapshot(d);
  for (const [p, text] of Object.entries(toFiles(snap))) {
    if (remote[p] === text) continue;
    const r = await api(`/contents/${p}`, { method: "PUT", body: JSON.stringify({ message: "Backup", content: enc(text), sha: shas[p] }) });
    if (r.status === 404) throw new Error('The key can read your backup but can\'t save to it. On GitHub, set the key\'s Contents permission to "Read and write."');
  }
  await setMeta("backedUpCount", changeCount, d);
  await setMeta("backedUpAt", Date.now(), d);
  await setMeta("backupError", null, d);
}

let running: Promise<void> | null = null;
/** Back up, and pick up changes from your other devices. Only one runs at a time. */
export function sync(d: StatsDB, f: Fetch = fetch): Promise<void> {
  running ??= (async () => {
    const link = await getMeta<GitHubLink>("github", d);
    if (!link) return;
    try {
      try { await syncOnce(d, link, f); }
      catch (e) { if (!(e instanceof Conflict)) throw e; await syncOnce(d, link, f); }
    } catch (e) {
      await setMeta("backupError", (e as Error).message, d);
      throw e;
    }
  })().finally(() => { running = null; });
  return running;
}

/* ---------- The staff link ---------- */

/** Locks everything with the team password and puts it in the public staff folder. Uses the same GitHub key as online backup. */
export async function updateStaffLink(d: StatsDB, password: string, f: Fetch = fetch): Promise<{ owner: string; repo: string }> {
  const { forStaff, lock, SHARE_REPO, SHARE_FILE } = await import("./share");
  const saved = await getMeta<GitHubLink>("github", d);
  if (!saved) throw new Error("Turn on online backup first. The staff link uses the same GitHub key.");
  const link = { ...saved, repo: SHARE_REPO }, api = client(link, f);
  const res = await api("");
  if (res.status === 404) throw new Error(`There's no "${SHARE_REPO}" repository on GitHub yet, or your key can't reach it. Make it as a public repository, then add it to your key with Contents set to "Read and write."`);
  if ((await res.json()).private !== false) throw new Error(`Make ${SHARE_REPO} public on GitHub (its Settings, then Change visibility). Anyone could find the file, but it's locked with your team password. Without the password it's unreadable.`);
  const text = await lock(await forStaff(d), password);
  const now = await api(`/contents/${SHARE_FILE}`);
  const sha = now.status === 404 ? undefined : ((await now.json()) as { sha: string }).sha;
  const put = await api(`/contents/${SHARE_FILE}`, { method: "PUT", body: JSON.stringify({ message: "Update the staff link", content: enc(text), sha }) });
  if (put.status === 404) throw new Error(`Your key can read ${SHARE_REPO} but can't save to it. On GitHub, set the key's Contents permission to "Read and write."`);
  await setMeta("staffLinkAt", Date.now(), d);
  return { owner: link.owner, repo: SHARE_REPO };
}

/** For the staff page: the locked copy, straight from GitHub. Nobody needs a key to fetch it; only the password opens it. */
export async function fetchLocked(from: string, f: Fetch = fetch): Promise<string> {
  const { SHARE_FILE } = await import("./share");
  if (!/^[\w.-]+\/[\w.-]+$/.test(from)) throw new Error("This link is missing part of its address. Ask the coach to send it again.");
  let res: Response;
  try { res = await f(`https://api.github.com/repos/${from}/contents/${SHARE_FILE}`, { cache: "no-store", headers: { Accept: "application/vnd.github.raw+json" } }); }
  catch { throw new Error("Couldn't reach the shared stats. Check your internet."); }
  if (res.status === 404) throw new Error("The shared stats aren't online right now. Ask the coach to update the staff link.");
  if (res.status === 403 || res.status === 429) throw new Error("Too many checks for now. Try again in a few minutes.");
  if (!res.ok) throw new Error("The stats couldn't load right now. Try again in a few minutes.");
  return res.text();
}
