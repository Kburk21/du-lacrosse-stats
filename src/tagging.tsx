import { useEffect, useRef, useState, type ReactNode } from "react";
import { byNumber } from "./lib/roster";
import type { Player, Side } from "./types";
import { Modal, toast } from "./ui";

/** Changes made on each tagging screen, newest last, so Undo can step back through them. */
const undos = new Map<string, { undo: () => Promise<void>; done: string; pick: string }[]>();

/** What every tagging screen shares: saves in order, double-tap protection, and Undo. */
export function useTagger(screen: string, choose: (id: string) => void) {
  const [, redraw] = useState(0);
  const queue = useRef<Promise<unknown>>(Promise.resolve());
  const last = useRef({ what: "", at: 0, hold: 0 });
  const add = (work: () => Promise<unknown>, failed = "That didn't save. Try again.") => { queue.current = queue.current.then(work).catch(() => toast(failed)); };
  /** Saves happen one after another, so fast taps all count. The same button twice in a row quickly is a double tap. */
  const once = (what: string, work: () => Promise<void>) => {
    const now = Date.now();
    if ((last.current.what === what && now - last.current.at < 400) || now < last.current.hold) return false;
    last.current = { ...last.current, what, at: now };
    add(work);
    return true; // false = ignored as a double tap
  };
  const remember = (undo: () => Promise<void>, done: string, pick: string) => { undos.set(screen, [...(undos.get(screen) ?? []), { undo, done, pick }]); redraw((n) => n + 1); };
  const undoLast = () => once("undo", async () => {
    const list = undos.get(screen) ?? [], x = list[list.length - 1];
    if (!x) return;
    await x.undo();
    undos.set(screen, list.slice(0, -1));
    choose(x.pick); redraw((n) => n + 1);
  });
  /** The form is about to get shorter or taller, so ignore taps for a moment. The button under his finger may have changed. */
  const moving = (wait = 350) => { last.current.hold = Date.now() + wait; };
  return { add, once, remember, undoLast, moving, history: undos.get(screen) ?? [] };
}

/** `need` marks a question that still has no answer. */
export function Row({ label, hint, need, children }: { label: string; hint?: string; need?: boolean; children: ReactNode }) {
  return <div className={need ? "tagrow need" : "tagrow"} role="group" aria-label={label}><span className="label">{label}{hint && <small>{hint}</small>}</span><div className="chips">{children}</div></div>;
}

/** The whole roster as jersey numbers, for anyone who isn't on the quick buttons. */
export function RosterPick({ title, sides, onPick, onClose }: { title: string; sides: { side: Side; name: string; players: Player[] }[]; onPick: (side: Side, id: string) => void; onClose: () => void }) {
  return (
    <Modal title={title} onClose={onClose} save={{ label: "Done", run: onClose }}>
      {sides.map((s) => (
        <div key={s.side}>
          {sides.length > 1 && <h3>{s.name}</h3>}
          {s.players.length === 0 && <p>No players on the {s.name} roster yet. Add them from the game page.</p>}
          <Numbers players={s.players} onPick={(id) => { onPick(s.side, id); onClose(); }} />
        </div>
      ))}
    </Modal>
  );
}
export function Numbers({ players, value, onPick }: { players: Player[]; value?: string; onPick: (id: string) => void }) {
  return <div className="numbers">{[...players].sort(byNumber).map((p) => <button key={p.id} aria-pressed={value === undefined ? undefined : value === p.id} onClick={() => onPick(p.id)}><b>{p.number}</b><small>{p.name.split(" ").slice(-1)[0]}</small></button>)}</div>;
}

/** Typed notes save when you pause, and when you leave the box. */
export function Notes({ value, onSave }: { value: string; onSave: (s: string) => void }) {
  const [text, setText] = useState(value);
  const latest = useRef({ text, saved: value, onSave });
  latest.current.text = text; latest.current.onSave = onSave;
  const flush = () => { const l = latest.current; if (l.text !== l.saved) { l.saved = l.text; l.onSave(l.text); } };
  useEffect(() => { const t = setTimeout(flush, 800); return () => clearTimeout(t); }, [text]);
  useEffect(() => {
    document.addEventListener("visibilitychange", flush); // the iPad can close the app right after this
    return () => { document.removeEventListener("visibilitychange", flush); flush(); };
  }, []);
  // Show a change made somewhere else, unless he's in the middle of typing.
  useEffect(() => { const l = latest.current; if (l.text === l.saved && l.saved !== value) { l.saved = value; setText(value); } }, [value]);
  return <textarea rows={2} aria-label="Notes" value={text} onChange={(e) => setText(e.target.value)} onBlur={flush} placeholder="Notes" />;
}

export function Table({ title, note, head, rows }: { title: string; note?: string; head: string[]; rows: string[][] }) {
  if (!rows.length) return null;
  return (
    <section><h2>{title}</h2>{note && <p className="hint">{note}</p>}
      <table className="check wide"><thead><tr>{head.map((h) => <th key={h}>{h}</th>)}</tr></thead>
        <tbody>{rows.map((r) => <tr key={r[0]}>{r.map((c, i) => <td key={i}>{i ? c : <b>{c}</b>}</td>)}</tr>)}</tbody></table>
    </section>
  );
}

/** A list of numbers. Tap one to see what it means. */
export const StatList = ({ stats }: { stats: { id: string; name: string; what: string; how: string; why: string; text?: string }[] }) => (
  <ul className="stats">{stats.map((s) => (
    <li key={s.id}><details><summary><span>{s.name}</span><b>{s.text}</b></summary><p>{s.what}</p><p><b>How it's figured:</b> {s.how}</p><p><b>Why it matters:</b> {s.why}</p></details></li>
  ))}</ul>
);

/** A notes box that saves a moment after typing stops, and when he leaves the box or the page. A newer note from another device shows up unless he's in the middle of typing. */
export function useNotes(value: string, save: (text: string) => void) {
  const [text, setText] = useState(value), timer = useRef(0), typed = useRef(value), saved = useRef(value), run = useRef(save);
  run.current = save;
  const keep = () => { clearTimeout(timer.current); if (typed.current !== saved.current) { saved.current = typed.current; run.current(typed.current); } };
  useEffect(() => { if (typed.current === saved.current) { typed.current = saved.current = value; setText(value); } }, [value]);
  useEffect(() => {
    const away = () => { if (document.visibilityState === "hidden") keep(); };
    document.addEventListener("visibilitychange", away);
    return () => { document.removeEventListener("visibilitychange", away); keep(); };
  }, []);
  const onChange = (e: { target: { value: string } }) => { typed.current = e.target.value; setText(e.target.value); clearTimeout(timer.current); timer.current = window.setTimeout(keep, 800); };
  return { value: text, onChange, onBlur: keep };
}
