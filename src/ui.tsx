import { useEffect, useRef, useState, type ReactNode } from "react";

export const go = (hash: string) => { location.hash = hash; };

/** Remembers the last screen, so reopening the app lands where you left off. */
export function useRoute() {
  const [route, setRoute] = useState(() => {
    if (!location.hash) history.replaceState(null, "", localStorage.getItem("lastScreen") ?? "#/games");
    return location.hash;
  });
  useEffect(() => {
    const f = () => { setRoute(location.hash); localStorage.setItem("lastScreen", location.hash); };
    f();
    addEventListener("hashchange", f);
    return () => removeEventListener("hashchange", f);
  }, []);
  return route.replace(/^#\//, "").split("/");
}

/** A form. Save sits at the top so the iPad keyboard never covers it. Leaving with something typed always asks first. */
export function Modal({ title, onClose, save, children }: {
  title: string; onClose: () => void; children: ReactNode;
  save: { label: string; run: () => Promise<unknown> | void; disabled?: boolean };
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const typed = useRef(false);
  const [busy, setBusy] = useState(false);
  const leave = () => (typed.current ? ask("Throw away what you typed?", "Throw away", onClose, "Keep editing") : onClose());
  const leaveNow = useRef(leave);
  leaveNow.current = leave;
  useEffect(() => {
    ref.current?.showModal();
    ref.current?.querySelector<HTMLElement>("[data-first]")?.focus(); // otherwise the browser picks Cancel
    // Give "back" (a swipe from the left edge) something to land on, so it closes the form instead of changing pages under it.
    const hold = () => { if (!history.state?.form) history.pushState({ form: true }, ""); };
    hold();
    const back = () => { if (typed.current) hold(); leaveNow.current(); };
    addEventListener("popstate", back);
    return () => removeEventListener("popstate", back);
  }, []);
  const run = async () => { if (busy || save.disabled) return; setBusy(true); try { await save.run(); } finally { setBusy(false); } };
  return (
    <dialog ref={ref} aria-label={title} onCancel={(e) => { if (e.target === ref.current) { e.preventDefault(); leave(); } }}
      onKeyDown={(e) => { if (e.key === "Enter" && (e.target as Element).matches("input[data-first]")) { e.preventDefault(); void run(); } }}
      onInput={() => { typed.current = true; }}
      onClickCapture={(e) => { if ((e.target as Element).closest("[aria-pressed]")) typed.current = true; }}>
      <header><button className="plain" onClick={leave}>Cancel</button><h2>{title}</h2>
        <button className="primary" disabled={busy || save.disabled} onClick={run}>{save.label}</button></header>
      {children}
    </dialog>
  );
}

interface Question { text: string; yes: string; no: string; run: () => void }
let pose: (q: Question) => void = () => {};
export const ask = (text: string, yes: string, run: () => void, no = "Cancel") => pose({ text, yes, no, run });
export function AskHost() {
  const [q, setQ] = useState<Question | null>(null);
  const ref = useRef<HTMLDialogElement>(null);
  pose = setQ;
  useEffect(() => { if (q) ref.current?.showModal(); }, [q]);
  if (!q) return null;
  return (
    <dialog ref={ref} className="ask" role="alertdialog" aria-label={q.text} onCancel={(e) => { e.preventDefault(); setQ(null); }}>
      <p>{q.text}</p>
      <div className="actions"><button onClick={() => setQ(null)}>{q.no}</button><button className="danger" onClick={() => { setQ(null); q.run(); }}>{q.yes}</button></div>
    </dialog>
  );
}

/** Stops the iPad from "correcting" players' and schools' names. */
export const nameBox = { autoCorrect: "off", spellCheck: false, autoCapitalize: "words", autoComplete: "off" } as const;

export function Choice<T extends string>({ label, options, value, onChange }: { label: string; options: readonly T[]; value: T | ""; onChange: (v: T) => void }) {
  return (
    <div className="field" role="group" aria-label={label}>
      <span className="label">{label}</span>
      <div className="choices">
        {options.map((o) => <button type="button" key={o} aria-pressed={o === value} onClick={() => onChange(o)}>{o}</button>)}
      </div>
    </div>
  );
}

interface Toast { text: string; undo?: () => void }
let show: (t: Toast) => void = () => {};
export const toast = (text: string, undo?: () => void) => show({ text, undo });
export function ToastHost() {
  const [t, setT] = useState<Toast | null>(null);
  const timer = useRef(0);
  show = (x) => { setT(x); clearTimeout(timer.current); timer.current = window.setTimeout(() => setT(null), x.undo ? 10000 : 4000); };
  if (!t) return null;
  return <div className="toast" role="status">{t.text}{t.undo && <button onClick={() => { t.undo!(); setT(null); }}>Undo</button>}</div>;
}

export const niceDate = (d: string) => new Date(d + "T12:00:00").toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric", year: "numeric" });
export const ago = (t: number) => {
  const m = Math.round((Date.now() - t) / 60000);
  if (m < 1) return "just now";
  if (m < 60) return `${m} min ago`;
  if (m < 1440) return `${Math.round(m / 60)} hr ago`;
  const days = Math.round(m / 1440);
  return `${days} day${days === 1 ? "" : "s"} ago`;
};
export const plural = (n: number, one: string, many = one + "s") => `${n} ${n === 1 ? one : many}`;
