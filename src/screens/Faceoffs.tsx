import { useEffect, useRef, useState, type ReactNode } from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { db } from "../lib/db";
import { loadPossessions } from "../lib/gamePlays";
import {
  CALLS, CALL_NOTE, DIRECTIONS, MOVES, NEXT, NO_WING, OUTCOMES, WHO, WING_TAGS, addFaceoff, isViolation, listFaceoffs, playerNumbers, result, tagFaceoff,
  type FaceoffRow,
} from "../lib/faceoffs";
import { flip } from "../lib/possessions";
import { byNumber } from "../lib/roster";
import type { FaceoffTags, Player, Side } from "../types";
import { Choice, ClockPad, Modal, ask, plural, readClock, toast } from "../ui";
import { FaceoffStats } from "./FaceoffStats";
import { quarterName } from "./ImportPlays";

/** Changes made on this screen, newest last, so Undo can step back through them. */
const undos = new Map<string, { undo: () => Promise<void>; done: string; pick: string }[]>();
const YES_NO = [["Y", "Yes"], ["N", "No"]] as const;

function Row({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return <div className="tagrow" role="group" aria-label={label}><span className="label">{label}{hint && <small>{hint}</small>}</span><div className="chips">{children}</div></div>;
}

/** The whole roster as jersey numbers, for anyone who isn't on the quick buttons. */
function RosterPick({ title, sides, onPick, onClose }: { title: string; sides: { side: Side; name: string; players: Player[] }[]; onPick: (side: Side, id: string) => void; onClose: () => void }) {
  return (
    <Modal title={title} onClose={onClose} save={{ label: "Done", run: onClose }}>
      {sides.map((s) => (
        <div key={s.side}>
          {sides.length > 1 && <h3>{s.name}</h3>}
          {s.players.length === 0 && <p>No players on the {s.name} roster yet. Add them from the game page.</p>}
          <div className="numbers">{[...s.players].sort(byNumber).map((p) => <button key={p.id} onClick={() => { onPick(s.side, p.id); onClose(); }}><b>{p.number}</b><small>{p.name.split(" ").slice(-1)[0]}</small></button>)}</div>
        </div>
      ))}
    </Modal>
  );
}

function AddForm({ gameId, opponent, quarters, taken, onAdded, onClose }: { gameId: string; taken: (period: number, clock: string) => boolean; opponent: string; quarters: number[]; onAdded: (id: string, undo: () => Promise<void>) => void; onClose: () => void }) {
  const names = quarters.map(quarterName);
  const [quarter, setQuarter] = useState("");
  const [clock, setClock] = useState("");
  const [who, setWho] = useState("");
  const [how, setHow] = useState("Normal win");
  const [error, setError] = useState("");
  const [sure, setSure] = useState(false);
  const save = async () => {
    const c = readClock(clock), period = quarters[names.indexOf(quarter)];
    if (c === null) return setError("That isn't a clock time. Use something like 9:58, up to 15:00.");
    if (!quarter || !c || !who) return setError("Pick the quarter, type the clock, and pick who won it.");
    if (taken(period, c) && !sure) { setSure(true); return setError(`There's already a faceoff at ${c}. If there were really two, tap Add it again.`); }
    const side: Side = who === "Denver" ? "us" : "them";
    const r = await addFaceoff(gameId, period, c, side, how === "Normal win" ? "" : flip(side));
    onAdded(r.id, r.undo);
    onClose();
  };
  return (
    <Modal title="Add a faceoff" onClose={onClose} save={{ label: "Add it", run: save }}>
      {error && <p className="error" role="alert">{error}</p>}
      <div className="twocol"><div>
        <Choice label="Quarter" options={names} value={quarter} onChange={setQuarter} />
        <Choice label="Who won it?" options={["Denver", opponent]} value={who} onChange={setWho} />
        <Choice label="How?" options={["Normal win", "Other team's violation"]} value={how} onChange={setHow} />
      </div><ClockPad value={clock} onChange={(c) => { setClock(c); setSure(false); setError(""); }} /></div>
    </Modal>
  );
}

/** Typed notes save when you pause, and when you leave the box. */
function Notes({ value, onSave }: { value: string; onSave: (s: string) => void }) {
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

function Timer({ value, onSave }: { value: number; onSave: (n: number) => void }) {
  const [from, setFrom] = useState(0);
  const [, tick] = useState(0);
  useEffect(() => { if (!from) return; const t = setInterval(() => tick((n) => n + 1), 100); return () => clearInterval(t); }, [from]);
  const now = from ? (Date.now() - from) / 1000 : value;
  return <>
    <button aria-pressed={!!from} onClick={() => { if (from) { onSave(Math.round((Date.now() - from) / 100) / 10); setFrom(0); } else setFrom(Date.now()); }}>{from ? "Stop" : value ? "Time it again" : "Start"}</button>
    <span className="secs">{now ? `${now.toFixed(1)} seconds` : "Not timed"}</span>
    {value > 0 && !from && <button onClick={() => onSave(0)}>Clear</button>}
  </>;
}

export function Faceoffs({ id }: { id: string }) {
  const [picked, setPicked] = useState(() => localStorage.getItem(`faceoff-${id}`) ?? "");
  const [view, setView] = useState<"tag" | "stats">("tag");
  const [adding, setAdding] = useState(false);
  const [fogos, setFogos] = useState(false);
  const [wings, setWings] = useState(false);
  const waiting = useRef(""); // one just added, not in the list yet
  const [pick, setPick] = useState<{ title: string; sides: Side[]; run: (side: Side, id: string) => void } | null>(null);
  const [, redraw] = useState(0);
  const queue = useRef<Promise<unknown>>(Promise.resolve());
  const last = useRef({ what: "", at: 0, hold: 0 });
  const rowRef = useRef<HTMLButtonElement>(null), form = useRef<HTMLDivElement>(null);
  const data = useLiveQuery(async () => {
    const game = await db.games.get(id);
    if (!game || game.deleted) return null;
    const views = await loadPossessions(id);
    const recs = await db.faceoffs.toArray();
    return {
      game, opponent: (await db.teams.get(game.opponentId))?.name ?? "Opponent", ...(await playerNumbers(game)),
      rows: listFaceoffs(id, views, recs.filter((r) => r.gameId === id)),
      // Wings from every game, so the ones he uses most are one tap away.
      all: recs.filter((r) => !r.deleted && !r.notReal),
      unanswered: views.filter((v) => v.faceoffMissing && !v.pos.startHow && !v.pos.checked.includes("noFaceoff")).length,
      quarters: Math.max(4, ...views.map((v) => v.pos.period)),
    };
  }, [id]);
  const rows = data?.rows ?? [];
  const found = rows.find((x) => x.id === picked);
  if (found) waiting.current = "";
  const r = found ?? rows.find((x) => x.real && !x.done) ?? rows[0];
  const at = r?.id;
  useEffect(() => { rowRef.current?.scrollIntoView({ block: "nearest" }); form.current?.scrollTo(0, 0); }, [at, view]);
  // Stay on the one being tagged, even once it's finished.
  useEffect(() => { if (at && at !== picked && !waiting.current) setPicked(at); }, [at, picked]);

  if (data === undefined) return null;
  if (!data) return <p className="empty">This game was deleted. <a href="#/games">Back to games</a></p>;
  const { opponent, game, number, us, them } = data;
  const people = { us, them };
  const choose = (x: string) => { setPicked(x); setFogos(false); setWings(false); localStorage.setItem(`faceoff-${id}`, x); };
  const history = undos.get(id) ?? [];

  /** Saves happen one after another, so fast taps all count. The same button twice in a row quickly is a double tap. */
  const once = (what: string, work: () => Promise<void>) => {
    const now = Date.now();
    if ((last.current.what === what && now - last.current.at < 400) || now < last.current.hold) return;
    last.current = { ...last.current, what, at: now };
    queue.current = queue.current.then(work).catch(() => toast("That didn't save. Try again."));
  };
  const remember = (undo: () => Promise<void>, done: string, pickId: string) => { undos.set(id, [...(undos.get(id) ?? []), { undo, done, pick: pickId }]); redraw((n) => n + 1); };
  const undoLast = () => once("undo", async () => {
    const list = undos.get(id) ?? [], x = list[list.length - 1];
    if (!x) return;
    await x.undo();
    undos.set(id, list.slice(0, -1));
    choose(x.pick); redraw((n) => n + 1);
  });
  const save = (row: FaceoffRow, what: string, change: (t: FaceoffTags) => Partial<FaceoffTags>, extra = {}) =>
    once(row.id + what.replace("cleared ", ""), async () => remember(await tagFaceoff(id, row, change, db, extra), `#${row.number || "–"}: ${what}`, row.id));
  /** The form is about to get shorter or taller, so ignore taps for a moment. The button under his finger may have changed. */
  const moving = () => { last.current.hold = Date.now() + 350; };

  const real = rows.filter((x) => x.real), done = real.filter((x) => x.done).length;
  const header = (
    <header className="slim"><a className="back" href={`#/game/${id}`}>Back to the game</a><h1>Faceoffs</h1><p>{done} of {real.length} tagged</p>
      <div className="choices tabs"><button aria-pressed={view === "tag"} onClick={() => setView("tag")}>Tag</button><button aria-pressed={view === "stats"} onClick={() => setView("stats")}>Stats</button></div>
      <span className="did" role="status">{view === "tag" && history[history.length - 1]?.done}</span>
      {view === "tag" && <><button disabled={!history.length} onClick={undoLast}>Undo</button><button onClick={() => setAdding(true)}>Add a faceoff</button></>}</header>
  );
  const addForm = adding && <AddForm gameId={id} opponent={opponent} taken={(p, c) => rows.some((x) => x.period === p && x.clock === c)} quarters={Array.from({ length: data.quarters + 1 }, (_, i) => i + 1)} onClose={() => setAdding(false)} onAdded={(x, undo) => { remember(undo, "Added a faceoff", at ?? ""); waiting.current = x; choose(x); }} />;
  if (!r) return <div>{header}<p className="empty">No faceoffs yet. <a href={`#/game/${id}/import`}>Bring in the play-by-play</a> to fill them in, or add them one at a time.</p>{addForm}</div>;
  if (view === "stats") return <div>{header}<FaceoffStats rows={rows} data={{ game, opponent, number, us, them }} /></div>;

  const t = r.t, vio = isViolation(t);
  const who = (x: string, fallback = "") => (x === NO_WING ? "no one" : number(x) ? `#${number(x)}` : fallback || "?");
  const lastName = (x: string) => [...us, ...them].find((p) => p.id === x)?.name.split(" ").slice(-1)[0] ?? "";
  const face = (x: string) => <>{who(x)}&nbsp;<small>{lastName(x)}</small></>;
  const own = r.rec?.tags ?? {};
  /** Tapping a filled-in answer confirms it. Tapping your own answer again clears it. */
  const clears = (key: keyof FaceoffTags, v: string) => t[key] === v && own[key] !== undefined;
  const set = (what: string, patch: Partial<FaceoffTags>) => save(r, what, () => patch);
  /** One choice. Tapping it again clears it. */
  const one = (key: "call" | "first" | "direction" | "firstTry" | "toAttack" | "outcome" | "next" | "on", label: string, options: readonly (string | readonly [string, string])[]) =>
    options.map((o) => { const [v, text] = typeof o === "string" ? [o, o] : o; return <button key={v} aria-pressed={t[key] === v} onClick={() => save(r, `${clears(key, v) ? "cleared " : ""}${label}: ${text}`, () => ({ [key]: clears(key, v) ? "" : v }))}>{text}{key === "call" && <small className="under">{CALL_NOTE[v]}</small>}</button>; });
  /** Several, kept in the order they were tapped. */
  const many = (key: "moves" | "theirMoves" | "wingTags" | "chances", label: string, options: readonly string[], show: (o: string) => ReactNode = (o) => o) =>
    options.map((o) => { const n = t[key].indexOf(o); return <button key={o} aria-pressed={n >= 0} onClick={() => save(r, `${n >= 0 ? "cleared " : ""}${label}: ${key === "chances" ? who(o) : o}`, (now) => ({ [key]: now[key].includes(o) ? now[key].filter((x) => x !== o) : [...now[key], o] }))}>{n >= 0 && key !== "wingTags" && t[key].length > 1 && <i>{n + 1}</i>}{show(o)}</button>; });

  /** The players used most in a spot, then whoever is picked now. */
  const common = (keys: ("draw" | "nonDraw" | "theirDraw" | "theirNonDraw" | "fogo" | "theirFogo")[], side: Side, most: number, now: string) => {
    const n = new Map<string, number>();
    const here = new Set(people[side].map((p) => p.id));
    for (const x of data.all) for (const k of keys) { const p = x.tags[k]; if (p && here.has(p)) n.set(p, (n.get(p) ?? 0) + 1); }
    if (keys[0] === "fogo" || keys[0] === "theirFogo") for (const x of rows) { const p = x.t[keys[0]]; if (p) n.set(p, (n.get(p) ?? 0) + 1); }
    const top = [...n].sort((a, b) => b[1] - a[1]).slice(0, most).map(([p]) => p);
    if (now && !top.includes(now)) top.push(now);
    return top.sort((a, b) => Number(number(a)) - Number(number(b)));
  };
  const player = (key: "draw" | "nonDraw" | "theirDraw" | "theirNonDraw" | "fogo" | "theirFogo", label: string, side: Side) => {
    const other: typeof key = key === "draw" ? "nonDraw" : key === "nonDraw" ? "draw" : key === "theirDraw" ? "theirNonDraw" : key === "theirNonDraw" ? "theirDraw" : key;
    const quick = common([key], side, 6, t[key]);
    return <>{quick.map((p) => <button key={p} aria-pressed={t[key] === p} disabled={other !== key && t[other] === p} onClick={() => { const c = clears(key, p); save(r, `${c ? "cleared " : ""}${label}: ${who(p)}`, () => ({ [key]: c ? "" : p })); if (!c && other !== key && t[other]) moving(); }}>{face(p)}</button>)}
      {(key === "draw" || key === "nonDraw") && <button aria-pressed={t[key] === NO_WING} onClick={() => { const c = t[key] === NO_WING; save(r, `${c ? "cleared " : ""}${label}: no one`, () => ({ [key]: c ? "" : NO_WING })); if (!c && t[other]) moving(); }}>No wing</button>}
      <button onClick={() => setPick({ title: label, sides: [side], run: (_, p) => set(`${label}: ${who(p)}`, { [key]: p }) })}>{quick.length ? "More" : "Pick"}</button></>;
  };
  // The last faceoff with wings on it, to repeat them in one tap.
  const before = rows.slice(0, rows.indexOf(r)).reverse().find((x) => x.real && x.t.draw && x.t.nonDraw)?.t;
  const onField = [...new Set([t.fogo, t.draw, t.nonDraw])].filter((x) => x && x !== NO_WING), theirs = [...new Set([t.theirFogo, t.theirDraw, t.theirNonDraw])].filter(Boolean);
  const gbOurs = t.gbSide === "us" && t.gb && !onField.includes(t.gb) ? [...onField, t.gb] : onField, gbTheirs = t.gbSide === "them" && t.gb && !theirs.includes(t.gb) ? [...theirs, t.gb] : theirs;
  const gb = (side: Side) => (p: string) => <button key={p} className={side} aria-pressed={t.gb === p} onClick={() => { const c = clears("gb", p); save(r, `${c ? "cleared " : ""}Ground ball: ${who(p)}`, () => (c ? { gb: "", gbSide: "" } : { gb: p, gbSide: side })); }}>{face(p)}</button>;
  const nextUp = [...rows.slice(rows.indexOf(r) + 1), ...rows.slice(0, rows.indexOf(r))].find((x) => x.real && !x.done);
  const team = (x: Side) => (x === "us" ? "Denver" : opponent);
  const officialLine = r.source === "film" ? "Not on the official sheet." : r.winner ? `Official sheet: ${team(r.winner)} won it${r.violation ? " on a violation" : ""}.` : "";
  const next = () => { if (nextUp) once("next", async () => choose(nextUp.id)); };
  const violation = (side: "us" | "opp") => { const v = `Violation (${side})`, c = clears("outcome", v); return (
    <button aria-pressed={t.outcome === v} onClick={() => { save(r, `${c ? "cleared " : ""}${v}`, () => ({ outcome: c ? "" : v })); if (vio === c) moving(); }}>{side === "us" ? "Ours" : "Theirs"}</button>); };
  const takeOut = () => ask(r.source === "film" ? "Delete this faceoff? You can bring it back from the list." : "Take this one out? It won't count in any numbers. You can bring it back from the list.", r.source === "film" ? "Delete" : "Take it out", () => save(r, "not a faceoff", () => ({}), { notReal: true }));
  const bothWings = t.draw && t.nonDraw && !wings;

  const moveRows = <>
    <Row label="Our moves" hint="In order">{many("moves", "Our move", MOVES)}</Row>
    <Row label="Their moves" hint="In order">{many("theirMoves", "Their move", MOVES)}</Row>
  </>;
  const ballRows = <>
    <Row label="Ball came out" hint="As the team that got it sees it">{one("direction", "Direction", DIRECTIONS)}</Row>
    <Row label="Our chances" hint="In order, optional">{many("chances", "Chance", [...new Set([...onField, ...t.chances])], face)}<button onClick={() => setPick({ title: "Who had a chance at the ground ball?", sides: ["us"], run: (_, p) => save(r, `Chance: ${who(p)}`, (now) => ({ chances: [...now.chances.filter((x) => x !== p), p] })) })}>More</button></Row>
    <Row label="Who got it">{gbOurs.map(gb("us"))}{gbTheirs.map(gb("them"))}<button onClick={() => setPick({ title: "Who got the ground ball?", sides: ["us", "them"], run: (side, p) => set(`Ground ball: ${who(p)}`, { gb: p, gbSide: side }) })}>More</button></Row>
    <Row label="First try?" hint="Whoever got it">{one("firstTry", "First try", [...YES_NO, ["N/A", "No ground ball"]])}</Row>
  </>;
  if (waiting.current) return <div className="fit">{header}</div>;

  return (
    <div className="fit">
      {header}
      <div className="split narrow">
        <ul className="poss fo">
          {data.unanswered > 0 && <li className="listnote">{plural(data.unanswered, "goal has", "goals have")} no faceoff listed after {data.unanswered === 1 ? "it" : "them"}. <a href={`#/game/${id}/possessions`}>Answer in Possessions</a> and real ones show up here.</li>}
          {rows.map((x, n) => (
            <li key={x.id}>
              {x.period !== rows[n - 1]?.period && <h3>{quarterName(x.period)}</h3>}
              <button ref={x === r ? rowRef : undefined} aria-pressed={x === r} onClick={() => choose(x.id)}>
                <span className="n">{x.number || "–"}</span><span className="t">{x.clock}</span>
                <span><b>{who(x.t.fogo, x.names.us)} v {who(x.t.theirFogo, x.names.them)}</b><small>{!x.real ? "Not a faceoff" : x.done ? result(x.t) : x.started ? "Partly done" : x.violation ? "Violation, not tagged" : "Not tagged"}</small></span>
                <span>{x.real && (x.warnings.length > 0 ? <span className="tag look">Check</span> : x.done && <span className="ok">✓</span>)}</span>
              </button>
            </li>
          ))}
        </ul>
        <div className="detail form" key={r.id} ref={form}>
          <div className="formhead"><div><h2>{quarterName(r.period)}, {r.clock}</h2><p>Score {r.score.join("–")}. {officialLine}</p>
            {r.real && <p>{r.warnings.length ? <b className="warned">Something to check at the bottom.</b> : r.done ? "Everything is tagged." : `Still needs: ${r.missing.join(", ")}.`}</p>}</div>
            <button className="primary" disabled={!nextUp} onClick={next}>{nextUp ? "Next faceoff" : done === real.length ? "All tagged" : "Last one"}</button></div>
          {!r.real ? <div className="warnbox"><p>You took this one out, so it isn't counted.</p><div className="actions"><button onClick={() => save(r, "counted again", () => ({}), { notReal: false })}>It was a faceoff</button></div></div> : <>
            {t.fogo && t.theirFogo && !fogos
              ? <Row label="FOGOs"><b>{face(t.fogo)} v {face(t.theirFogo)}</b><button onClick={() => setFogos(true)}>Change</button></Row>
              : <><Row label="Our FOGO">{player("fogo", "Our FOGO", "us")}</Row><Row label="Their FOGO">{player("theirFogo", "Their FOGO", "them")}</Row></>}
            <Row label="Wing call">{one("call", "Call", CALLS)}</Row>
            {bothWings
              ? <Row label="Our wings" hint="Draw, non-draw"><b>{t.draw === NO_WING ? "No wing" : face(t.draw)} and {t.nonDraw === NO_WING ? "no wing" : face(t.nonDraw)}</b><button onClick={() => setWings(true)}>Change</button></Row>
              : <>
                {before && !t.draw && !t.nonDraw && <Row label="Our wings"><button onClick={() => { set("Same wings", { draw: before.draw, nonDraw: before.nonDraw }); moving(); }}>Same as last: {who(before.draw)} and {who(before.nonDraw)}</button></Row>}
                <Row label="Draw wing">{player("draw", "Draw wing", "us")}</Row>
                <Row label="Non-draw wing">{player("nonDraw", "Non-draw wing", "us")}</Row>
              </>}
            <Row label="Violation?" hint="Wing push or hold counts. Skip if none">{violation("us")}{violation("opp")}</Row>
            {vio && <Row label="What it led to">{one("next", "Led to", NEXT)}</Row>}
            {vio ? <details><summary>Moves and ground ball (optional on a violation)</summary>{moveRows}{ballRows}</details> : <>
              {moveRows}
              <Row label="How it ended">{one("outcome", "Ended", OUTCOMES.filter((o) => !o.startsWith("Violation")))}</Row>
              <div className="sidebyside"><Row label="Won the first move?">{one("first", "First move", YES_NO)}</Row><Row label="Got to our attack?" hint="Yes if they gave it right back">{one("toAttack", "To our attack", YES_NO)}</Row></div>
              {ballRows}
              <Row label="What it led to">{one("next", "Led to", NEXT)}</Row>
            </>}
            <Row label="Notes"><Notes value={t.notes} onSave={(notes) => { queue.current = queue.current.then(() => tagFaceoff(id, r, () => ({ notes }))).catch(() => toast("That note didn't save. Try again.")); }} /></Row>
            {r.warnings.map((w) => <div className="warnbox" key={w.code}><p>{w.text}</p><div className="actions"><button onClick={() => save(r, "checked", () => ({}), { checked: [...(r.rec?.checked ?? []), w.code] })}>That's right</button></div></div>)}
            <details open={!!(t.on || t.theirDraw || t.theirNonDraw || t.wingTags.length || t.seconds || t.won)}><summary>Extra tags</summary>
              <Row label="Who it's on">{one("on", "It's on", WHO)}</Row>
              <Row label="Their draw wing">{player("theirDraw", "Their draw wing", "them")}</Row>
              <Row label="Their non-draw wing">{player("theirNonDraw", "Their non-draw wing", "them")}</Row>
              <Row label="Wing play">{many("wingTags", "Wing play", WING_TAGS)}</Row>
              <Row label="Whistle to control"><Timer value={t.seconds} onSave={(seconds) => set("time", { seconds })} /></Row>
              {!vio && r.winner && <Row label="Who won it on film"><button aria-pressed={!!t.won} onClick={() => set("winner", { won: t.won ? "" : flip(r.winner as Side) })}>{r.source === "sheet" ? "The sheet is wrong" : "I had it wrong"}: {team(flip(r.winner))} won it</button></Row>}
            </details>
            <div className="formfoot"><button className="plain danger" onClick={takeOut}>{r.source === "film" ? "Delete this faceoff" : "This wasn't a faceoff"}</button></div>
          </>}
        </div>
      </div>
      {pick && <RosterPick title={pick.title} sides={pick.sides.map((s) => ({ side: s, name: s === "us" ? "Denver" : opponent, players: people[s] }))} onPick={pick.run} onClose={() => setPick(null)} />}
      {addForm}
    </div>
  );
}
