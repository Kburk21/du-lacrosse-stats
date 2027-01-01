import { readSnapshot, takeSnapshot, type Snapshot } from "./backup";
import type { StatsDB } from "./db";
import { inOrder } from "./db";

/**
 * The staff link. Everything is locked with the team password on the coach's device before it goes online,
 * and unlocked only in the staff member's browser. The online copy is unreadable without the password.
 */
export const SHARE_REPO = "du-lacrosse-share";
export const SHARE_FILE = "stats.locked.json";
const ROUNDS = 600_000; // slows down anyone guessing passwords
export const MIN_PASSWORD = 10;

interface Locked { app: "du-lacrosse-stats"; kind: "locked"; version: 1; rounds: number; salt: string; iv: string; data: string }
export interface Shared { madeAt: number; snap: Snapshot }

const b64 = (u: Uint8Array) => { let s = ""; for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode(...u.subarray(i, i + 0x8000)); return btoa(s); };
const unb64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
const squeeze = async (u: Uint8Array, how: "gzip", back = false) => new Uint8Array(await new Response(new Blob([u as BlobPart]).stream().pipeThrough(back ? new DecompressionStream(how) : new CompressionStream(how))).arrayBuffer());

async function keyFor(password: string, salt: Uint8Array, rounds: number) {
  const base = await crypto.subtle.importKey("raw", new TextEncoder().encode(password.normalize("NFKC")), "PBKDF2", false, ["deriveKey"]);
  return crypto.subtle.deriveKey({ name: "PBKDF2", salt: salt as BufferSource, iterations: rounds, hash: "SHA-256" }, base, { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
}

export async function lock(shared: Shared, password: string): Promise<string> {
  if (password.length < MIN_PASSWORD) throw new Error(`Use a password of at least ${MIN_PASSWORD} letters and spaces. A few words together is easiest, like "pioneers win faceoffs".`);
  const salt = crypto.getRandomValues(new Uint8Array(16)), iv = crypto.getRandomValues(new Uint8Array(12));
  const plain = await squeeze(new TextEncoder().encode(JSON.stringify(shared)), "gzip");
  const data = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv }, await keyFor(password, salt, ROUNDS), plain as BufferSource));
  const out: Locked = { app: "du-lacrosse-stats", kind: "locked", version: 1, rounds: ROUNDS, salt: b64(salt), iv: b64(iv), data: b64(data) };
  return JSON.stringify(out);
}

/** Throws "wrong password" or "damaged". Never returns anything it couldn't fully check. */
export async function unlock(text: string, password: string): Promise<Shared> {
  let x: Locked;
  try { x = JSON.parse(text); } catch { throw new Error("The shared stats are damaged. Ask the coach to update the staff link."); }
  if (x?.app !== "du-lacrosse-stats" || x.kind !== "locked") throw new Error("That isn't the shared stats file.");
  if (x.version !== 1) throw new Error("The shared stats need a newer version of this page. Reload it.");
  let plain: Uint8Array;
  try { plain = new Uint8Array(await crypto.subtle.decrypt({ name: "AES-GCM", iv: unb64(x.iv) as BufferSource }, await keyFor(password, unb64(x.salt), x.rounds), unb64(x.data) as BufferSource)); }
  catch { throw new WrongPassword("That password didn't work. Check it with the coach."); }
  const shared = JSON.parse(new TextDecoder().decode(await squeeze(plain, "gzip", true)));
  return { madeAt: Number(shared.madeAt) || 0, snap: readSnapshot(JSON.stringify(shared.snap)) };
}
export class WrongPassword extends Error {}

/** What staff see: everything except deleted things. */
export async function forStaff(d: StatsDB): Promise<Shared> {
  const { snap } = await takeSnapshot(d);
  const live = <T extends { deleted?: boolean }>(l: T[]) => l.filter((r) => !r.deleted);
  return { madeAt: Date.now(), snap: inOrder({ ...snap, teams: live(snap.teams), players: live(snap.players), games: live(snap.games), plays: live(snap.plays), possessions: live(snap.possessions), faceoffs: snap.faceoffs, shots: snap.shots, scoutGoalies: live(snap.scoutGoalies), scoutGames: live(snap.scoutGames), scoutTeams: live(snap.scoutTeams) }) };
}

/** Puts what's in the staff link on this device, replacing what was there before. Only used on the staff page. */
export async function showShared(d: StatsDB, s: Shared) {
  const t = ["teams", "players", "games", "plays", "possessions", "faceoffs", "shots", "scoutGoalies", "scoutGames", "scoutTeams"] as const;
  await d.transaction("rw", t.map((x) => d.table(x)), async () => {
    for (const x of t) { await d.table(x).clear(); await d.table(x).bulkPut(s.snap[x]); }
  });
}
