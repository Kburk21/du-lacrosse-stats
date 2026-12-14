import type { Rec } from "../types";
import { db, inOrder, type StatsDB } from "./db";
import { applyChange, type Change } from "./gamePlays";

/** A record that holds only what the coach tagged, like one faceoff or one shot. */
export interface Tagged extends Rec {
  tags: object;
  /** When each tag was last changed, so two devices can be combined tag by tag. */
  when?: object;
  checked: string[];
  notReal?: boolean;
  added?: boolean;
  movedTo?: string;
}
export const isTagged = (r: Tagged) => Object.values(r.tags).some((x) => (Array.isArray(x) ? x.length : x));

/** Also remembers when "not a shot" and "that's right" were answered, next to the tags. */
const stamp = (old: Tagged | undefined, patch: object, extra: object = {}) => {
  const when: Record<string, number> = { ...old?.when }, now = Date.now();
  for (const k of [...Object.keys(patch), ...["notReal", "checked"].filter((x) => x in extra)]) when[k] = Math.max(now, (when[k] ?? 0) + 1);
  return inOrder(when);
};

/**
 * Save tags on one faceoff or shot. `shown` is what the screen had, filled-in answers included.
 * `change` gets what's there now, so quick taps can't overwrite each other.
 */
export async function saveTags<T extends object>(table: "faceoffs" | "shots", base: { id: string }, shown: T, change: (t: T) => Partial<T>, d: StatsDB = db, extra: Partial<Tagged> = {}) {
  const put = (r: Tagged) => applyChange({ [table]: [r] } as unknown as Change, d);
  /** A re-import can move a record while its Undo is still waiting, so follow it. */
  const get = async (id = base.id): Promise<Tagged | undefined> => { const x = await d.table<Tagged, string>(table).get(id); return x?.deleted && x.movedTo && x.movedTo !== id ? get(x.movedTo) : x; };
  const found = await d.table<Tagged, string>(table).get(base.id);
  const old = found && !found.deleted ? found : undefined;
  const tags = (old?.tags ?? {}) as Record<string, unknown>;
  const patch = change({ ...shown, ...tags });
  await put({ ...base, checked: old?.checked ?? [], notReal: old?.notReal, added: old?.added, ...extra, tags: inOrder({ ...tags, ...patch }), when: { ...stamp(old, patch, extra), ...(found && !old && { fresh: Date.now() }) } } as Tagged);
  // Undo puts back only what this change touched, so a note typed since then is safe.
  return async () => {
    const now = await get();
    if (!now) return;
    const back: Record<string, unknown> = { ...now.tags };
    for (const k of Object.keys(patch)) if (k in tags) back[k] = tags[k]; else delete back[k];
    const rec: Tagged = { ...now, tags: inOrder(back), when: stamp(now, patch, extra) };
    if ("notReal" in extra) rec.notReal = old?.notReal;
    if ("checked" in extra) rec.checked = old?.checked ?? [];
    await put(rec);
  };
}

/** Undo for one the coach added by hand. */
export const removeAdded = (table: "faceoffs" | "shots", id: string, d: StatsDB) => async () => {
  const now = await d.table<Tagged, string>(table).get(id);
  if (now) await applyChange({ [table]: [{ ...now, deleted: true }] } as unknown as Change, d);
};
