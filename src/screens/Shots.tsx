import { useEffect, useRef, useState } from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { Cage, Field } from "../Field";
import { db } from "../lib/db";
import { playerNumbers } from "../lib/faceoffs";
import { loadPossessions } from "../lib/gamePlays";
import { isMiss, UNSURE, needsMark, onGoal, AFTER, ARMS, CONTESTED, FEET, GRADES, NO_ASSIST, assisted, BOUNCE, EXTRAS, HANDS, HOW, RESULTS, SETTINGS, SITUATIONS, addShot, listShots, place, tagShot, yardsOut, type ShotRow } from "../lib/shots";
import { Notes, Numbers, RosterPick, Row, useTagger } from "../tagging";
import type { Player, ShotTags } from "../types";
import { Choice, ClockPad, Modal, ask, readClock } from "../ui";
import { quarterName } from "./ImportPlays";
import { ShotStats } from "./ShotStats";
import { STEP } from "../lib/teamStats";

/** Set by the shot map, to open a game right on Quick spots. */
let quickNext = "";
export const openQuick = (id: string) => { quickNext = id; };

const MISSES = RESULTS.filter((r) => r !== "Goal");

function AddForm({ gameId, players, start, quarters, taken, onAdded, onClose }: { gameId: string; players: Player[]; start: number; quarters: number[]; taken: (period: number, clock: string) => boolean; onAdded: (id: string, undo: () => Promise<void>) => void; onClose: () => void }) {
  const names = quarters.map(quarterName);
  const [quarter, setQuarter] = useState(quarterName(start));
  const [clock, setClock] = useState("");
  const [result, setResult] = useState("");
  const [shooter, setShooter] = useState("");
  const [error, setError] = useState("");
  const [sure, setSure] = useState(false);
  const save = async () => {
    const c = readClock(clock), period = quarters[names.indexOf(quarter)];
    if (c === null) return setError("That isn't a clock time. Use something like 9:58, up to 15:00.");
    if (!quarter || !c || !result || !shooter) return setError("Pick the quarter, type the clock, and pick what happened and who shot it.");
    if (taken(period, c) && !sure) { setSure(true); return setError(`There's already a shot at ${c}. If there were really two, tap Add it again.`); }
    const r = await addShot(gameId, "us", period, c, shooter, result);
    onAdded(r.id, r.undo);
    onClose();
  };
  return (
    <Modal title="Add a shot" onClose={onClose} save={{ label: "Add it", run: save }}>
      {error && <p className="error" role="alert">{error}</p>}
      <p className="hint">For a shot the official sheet missed. Goals always come from the play-by-play.</p>
      <div className="twocol"><div>
        <Choice label="Quarter" options={names} value={quarter} onChange={setQuarter} />
        <Choice label="What happened?" options={MISSES} value={result as "Saved"} onChange={setResult} />
      </div><ClockPad value={clock} onChange={(c) => { setClock(c); setSure(false); setError(""); }} /></div>
      <h3>Who shot it?</h3><Numbers players={players} value={shooter} onPick={setShooter} />
    </Modal>
  );
}

/** Where he shot from, and where it went if it was on cage, then straight on to the next. For filling in the season shot map fast. */
function QuickSpots({ rows, name, opponent, onSpot, r, choose, last, onHand, onCage }: { onCage: (r: ShotRow, c: string) => void; onHand: (r: ShotRow, hand: string) => void; last?: string; rows: ShotRow[]; name: (id: string, fallback?: string) => string; opponent: string; onSpot: (r: ShotRow, x: number, y: number) => void; r: ShotRow; choose: (id: string) => void }) {
  const real = rows.filter((x) => x.real), at = real.indexOf(r), left = real.filter((x) => needsMark(x.t)).length, onCageShot = onGoal(r);
  const spot = r.t.x === null || r.t.y === null ? null : { x: r.t.x, y: r.t.y };
  const after = nextToMark(real, r), skipTo = after ?? real[at + 1], marked = !needsMark(r.t), boxLeft = onCageShot && needsMark({ ...r.t, x: 0 });
  return (
    <div className="quick">
      <div className="quickhead">
        <h2>{quarterName(r.period)}, {r.clock}</h2>
        <p className="who">{name(r.t.shooter, r.names.shooter)}</p>
        <p><b>{r.t.result || "The sheet doesn't say what happened. You can fix that under Tag"}</b>. Score before it: Denver {r.score[0]}, {opponent} {r.score[1]}.</p>
        <Row label="Shooting hand" hint="Pick first. Optional">{HANDS.map((h) => <button key={h} aria-pressed={r.t.hand === h} onClick={() => onHand(r, h)}>{h}</button>)}</Row>
        <div className={boxLeft ? "wherewent left" : "wherewent"}><span className="label">Where it went <small>{onCageShot ? (spot && boxLeft ? "Now pick the box" : "Shooter's view") : r.t.result === "Missed" ? "Pick first. Optional" : "Optional"}</small></span>
          <Cage value={r.t.cage} off={(c) => !!r.t.result && isMiss(c) !== (r.t.result === "Missed")} onPick={(c) => onCage(r, c)} />
          {onCageShot && <button className="unsure" aria-pressed={r.t.cage === UNSURE} onClick={() => onCage(r, UNSURE)}>Can't tell where it went</button>}</div>
        <div className="actions"><button disabled={at <= 0} onClick={() => choose(real[at - 1].id)}>Back one</button><button disabled={!skipTo} className={marked && after ? "primary" : undefined} onClick={() => skipTo && choose(skipTo.id)}>{marked ? (after ? "Next to mark" : "Next") : "Skip"}</button></div>
        {last && <p className="good" role="status">Last saved: {last}</p>}
        <p>{left ? `${left} of ${real.length} left to mark.` : <>Every shot is marked. <a href="#/map">See the shot map</a></>}</p>
        <p className="hint">{onCageShot ? "Pick the box, then the spot on the field. Then it goes to the next shot." : r.t.result === "Missed" ? "Pick high, left or right, then the spot on the field. The spot goes to the next shot." : "Tap where he shot from. Then it goes to the next shot."}</p>
      </div>
      <div className={spot ? "quickfield" : "quickfield left"}><Field label="Where he shot from" spot={spot} onSpot={(x, y) => onSpot(r, x, y)} /></div>
    </div>
  );
}
/** The next one down the list, then any skipped earlier. */
const nextToMark = (real: ShotRow[], r: ShotRow) => { const i = real.indexOf(r); return [...real.slice(i + 1), ...real.slice(0, Math.max(0, i))].find((x) => needsMark(x.t)); };

export function Shots({ id }: { id: string }) {
  const [picked, setPicked] = useState(() => localStorage.getItem(`shot-${id}`) ?? "");
  const [view, setView] = useState<"tag" | "spots" | "stats">(() => (quickNext === id || localStorage.getItem("shot-tab") === "spots" ? "spots" : "tag"));
  useEffect(() => { if (view !== "stats") localStorage.setItem("shot-tab", view); }, [view]); // come back to the same tab
  useEffect(() => { quickNext = ""; }, []);
  const [adding, setAdding] = useState(false);
  const [pick, setPick] = useState<{ title: string; run: (id: string) => void } | null>(null);
  const [more, setMore] = useState(() => localStorage.getItem("shot-more") === "1");
  const showMore = (x: boolean) => { setMore(x); localStorage.setItem("shot-more", x ? "1" : ""); }; // stays open or shut from shot to shot
  const waiting = useRef(""); // one just added, not in the list yet
  const rowRef = useRef<HTMLButtonElement>(null), form = useRef<HTMLDivElement>(null);
  const choose = (x: string) => { setPicked(x); localStorage.setItem(`shot-${id}`, x); };
  const { add, once, remember, undoLast, moving, history } = useTagger(`shots-${id}`, choose);
  const data = useLiveQuery(async () => {
    const game = await db.games.get(id);
    if (!game || game.deleted) return null;
    const views = await loadPossessions(id);
    return {
      game, opponent: (await db.teams.get(game.opponentId))?.name ?? "Opponent", ...(await playerNumbers(game)),
      rows: listShots(id, "us", views, await db.shots.where({ gameId: id }).toArray()), quarters: Math.max(4, ...views.map((v) => v.pos.period)),
    };
  }, [id]);
  const rows = data?.rows ?? [];
  const found = rows.find((x) => x.id === picked);
  if (found) waiting.current = "";
  const r = found ?? rows.find((x) => x.real && !x.done) ?? rows[0];
  const at = r?.id;
  useEffect(() => { rowRef.current?.scrollIntoView({ block: "nearest" }); form.current?.scrollTo(0, 0); }, [at, view]);
  // Opening Quick spots goes straight to a shot that needs one.
  const ready = !!rows.length;
  useEffect(() => { if (view === "spots" && r && (!needsMark(r.t) || !r.real)) { const to = nextToMark(rows.filter((x) => x.real), r); if (to) choose(to.id); } }, [view, ready]);
  // Stay on the one being tagged, even once it's finished.
  useEffect(() => { if (at && at !== picked && !waiting.current) setPicked(at); }, [at, picked]);

  if (data === undefined) return null;
  if (!data) return <p className="empty">This game was deleted. <a href="#/games">Back to games</a></p>;
  const { opponent, number, us } = data;
  const real = rows.filter((x) => x.real), done = real.filter((x) => x.done).length;
  const save = (row: ShotRow, what: string, change: (t: ShotTags) => Partial<ShotTags>, extra = {}) =>
    once(row.id + what.replace("cleared ", ""), async () => remember(await tagShot(id, row, change, db, extra), `${row.number ? `Shot ${row.number}` : row.clock}: ${what}`, row.id));
  const header = (
    <header className="slim stick"><a className="back" href={`#/game/${id}`}>Back to the game</a><h1>Our shots</h1><p>{view === "spots" ? `${real.filter((x) => !needsMark(x.t)).length} of ${real.length} marked` : `${done} of ${real.length} tagged`}</p>
      <div className="choices tabs"><button aria-pressed={view === "tag"} onClick={() => setView("tag")}>Tag</button><button aria-pressed={view === "spots"} onClick={() => setView("spots")}>Quick spots</button><button aria-pressed={view === "stats"} onClick={() => setView("stats")}>Stats</button></div>
      <span className="did" role="status">{view === "tag" && history[history.length - 1]?.done}</span>
      {view !== "stats" && <><button disabled={!history.length} onClick={undoLast}>Undo</button><button onClick={() => setAdding(true)}>Add a shot</button></>}</header>
  );
  const addForm = adding && <AddForm gameId={id} players={us} start={r?.period ?? 1} taken={(p, c) => rows.some((x) => x.period === p && x.clock === c)} quarters={Array.from({ length: data.quarters }, (_, i) => i + 1)} onClose={() => setAdding(false)} onAdded={(x, undo) => { remember(undo, "Added a shot", at ?? ""); waiting.current = x; choose(x); }} />;
  if (!r) return <div>{header}<p className="empty">No shots yet. <a href={`#/game/${id}/import`}>Bring in the play-by-play</a> to fill them in.</p>{addForm}</div>;
  const name = (x: string, fallback = "") => { const p = us.find((y) => y.id === x); return p ? `#${p.number} ${p.name}` : fallback || "Unknown"; };
  if (view === "stats") return <div>{header}<ShotStats rows={rows} name={name} /></div>;
  if (waiting.current) return <div className="fit">{header}</div>;

  if (view === "spots") {
    const here = r.real && (found || needsMark(r.t)) ? r : real.find((x) => needsMark(x.t)) ?? real[0];
    if (!here) return <div>{header}<p className="empty">No shots to mark.</p></div>;
    /** Moves on once a shot has everything Quick spots asks for. Fixing one that was already marked stays put. */
    const mark = (row: ShotRow, what: string, patch: Partial<ShotTags>) => {
      const to = nextToMark(real, row);
      if (save(row, what, () => patch) && needsMark(row.t) && !needsMark({ ...row.t, ...patch }) && to) { choose(to.id); moving(600); /* the second half of a double click must not mark the next shot */ }
    };
    return <div className="fit">{header}<QuickSpots key="quick" last={history[history.length - 1]?.done} rows={rows} r={here} name={name} opponent={opponent} choose={(x) => once("step", async () => choose(x)) /* a double click moves one shot */} onHand={(row, h) => { const c = row.t.hand === h; save(row, `${c ? "cleared " : ""}Hand: ${h}`, () => ({ hand: c ? "" : h })); }} onSpot={(row, x, y) => mark(row, `${Math.round(yardsOut(x, y))} yards out`, { x, y })} onCage={(row, v) => { const c = row.t.cage === v; mark(row, `${c ? "cleared " : ""}${v}`, { cage: c ? "" : v }); }} /></div>;
  }

  const t = r.t, own = r.rec?.tags ?? {}, scored = t.result === "Goal";
  const who = (x: string, fallback: string) => (number(x) ? `#${number(x)}` : fallback || "?");
  /** Tapping a filled-in answer confirms it. Tapping your own answer again clears it. */
  const clears = (key: keyof ShotTags, v: string) => t[key] === v && own[key] !== undefined;
  const one = (key: "contested" | "feet" | "grade" | "hand" | "arm" | "how" | "setting" | "situation" | "after", label: string, options: readonly (string | readonly [string, string])[]) =>
    options.map((o) => { const [v, text] = typeof o === "string" ? [o, o] : o; return <button key={v} aria-pressed={t[key] === v} onClick={() => { const c = clears(key, v); save(r, `${c ? "cleared " : ""}${label}: ${text}`, () => ({ [key]: c ? "" : v })); }}>{text}</button>; });
  const nextUp = [...rows.slice(rows.indexOf(r) + 1), ...rows.slice(0, rows.indexOf(r))].find((x) => x.real && !x.done);
  const takeOut = () => ask(r.source === "film" ? "Delete this shot? You can bring it back from the list." : "Take this shot out? It won't count in any of your shot numbers. The official sheet's count won't change. You can bring it back from the list.", r.source === "film" ? "Delete" : "Take it out", () => save(r, "not a shot", () => ({}), { notReal: true }));
  const spot = t.x === null || t.y === null ? null : { x: t.x, y: t.y };
  const needCage = scored || t.result === "Saved";
  const missed = t.result === "Missed";
  /** Misses go around the outside. Every other result goes in the boxes. With no result yet, anything goes. */
  const off = (c: string) => !!t.result && isMiss(c) !== missed;
  const went = missed ? (t.cage && !isMiss(t.cage) ? "Tap where it missed" : "High, left or right. Optional") : needCage ? "Shooter's view" : "Optional";
  const assist = assisted(r) ? name(t.assist, r.names.assist) : "";
  const need = (what: string) => r.missing.includes(what);

  const extra = (x: string, text = x) => { const on = t.extras.includes(x); return <button key={x} aria-pressed={on} onClick={() => save(r, `${on ? "cleared " : ""}${x}`, (now) => ({ extras: now.extras.includes(x) ? now.extras.filter((y) => y !== x) : [...now.extras.filter((y) => !(BOUNCE.includes(x) && BOUNCE.includes(y)) && !(STEP.includes(x) && STEP.includes(y))), x] }))}>{text}</button>; };

  return (
    <div className="fit">
      {header}
      <div className="split shots">
        <ul className="poss sh">
          {rows.map((x, n) => (
            <li key={x.id}>
              {x.period !== rows[n - 1]?.period && <h3>{quarterName(x.period)}</h3>}
              <button ref={x === r ? rowRef : undefined} aria-pressed={x === r} onClick={() => choose(x.id)}>
                <span className="t">{x.clock}</span>
                <span><b>{who(x.t.shooter, x.names.shooter)} {x.t.result === "Goal" ? <span className="tag goal">Goal</span> : x.t.result}</b><small>{!x.real ? "Not a shot" : x.done ? "Tagged" : x.started ? "Partly done" : "Not tagged"}</small></span>
                <span>{x.real && (x.warnings.length > 0 ? <span className="tag look">Check</span> : x.done && <span className="ok">✓</span>)}</span>
              </button>
            </li>
          ))}
        </ul>
        <div className="detail form" key={r.id} ref={form}>
          <div className="formhead"><div><h2>{quarterName(r.period)}, {r.clock}: {name(t.shooter, r.names.shooter)}</h2>
            <p>{scored ? `Goal${assist ? `, assist by ${assist}` : ", no assist"}` : t.result || "The sheet doesn't say what happened"}. Score before it: Denver {r.score[0]}, {opponent} {r.score[1]}.{r.source === "film" ? " Not on the official sheet." : ""}</p>
            {r.real && <p>{r.warnings.length ? <b className="warned">Something to check at the bottom.</b> : r.done ? "Everything is tagged." : r.missing.length ? `${r.missing.length} left. They have a dot.` : "Tap any answer to confirm it."}{!r.missing.length && !t.situation && " A penalty may have been on. Mark the situation under Extra tags for Man-Up Shooting %."}</p>}</div>
            <button className="primary" disabled={!nextUp} onClick={() => nextUp && once("next", async () => choose(nextUp.id))}>{nextUp ? "Next shot" : done === real.length ? "All tagged" : "Last one"}</button></div>
          {!r.real ? <div className="warnbox"><p>You took this one out, so it isn't counted.</p><div className="actions"><button onClick={() => save(r, "counted again", () => ({}), { notReal: false })}>It was a shot</button></div></div> : <>
            <div className="shotform"><div className="spots">
              <div className={need("spot on the field") ? "need" : undefined}><span className="label">Where he shot from <small>{spot ? `${Math.round(yardsOut(spot.x, spot.y))} yards out. ${place(r).replace(/ \(.*/, "")}` : "Tap the field. Slide to adjust"}</small></span>
                <Field label="Where he shot from" spot={spot} onSpot={(x, y) => save(r, `${Math.round(yardsOut(x, y))} yards out`, () => ({ x, y }))} /></div>
              <div className={need("spot in the cage") ? "need" : undefined}><span className="label">Where it went <small>{went}</small></span>
                <Cage value={t.cage} off={off} onPick={(v) => { const c = clears("cage", v); save(r, `${c ? "cleared " : ""}${v}`, () => ({ cage: c ? "" : v })); }} />
                {needCage && <button className="unsure" aria-pressed={t.cage === UNSURE} onClick={() => { const c = clears("cage", UNSURE); save(r, `${c ? "cleared " : ""}${UNSURE}`, () => ({ cage: c ? "" : UNSURE })); }}>Can't tell where it went</button>}</div>
            </div><div className="answers">
              <Row label="Contested?" hint="Someone on his gloves" need={need("contested or not")}>{one("contested", "Contested?", CONTESTED)}</Row>
              <Row label="His feet" need={need("feet set or on the run")}>{one("feet", "Feet", FEET)}</Row>
              <Row label="Shooting hand" hint="Top hand. Optional">{one("hand", "Hand", HANDS)}</Row>
              <Row label="A or B shot" hint="Optional until it's defined">{one("grade", "Grade", GRADES)}</Row>
              {t.result === "Blocked" && <Row label="Step down?" hint="Optional">{STEP.map((x) => extra(x, x === "Step down" ? "Yes" : "No"))}</Row>}
              <Row label="Notes"><Notes value={t.notes} onSave={(notes) => add(() => tagShot(id, r, () => ({ notes })), "That note didn't save. Try again.")} /></Row>
              <details open={more || !t.result}><summary onClick={(e) => { e.preventDefault(); if (t.result) showMore(!more); }}>Extra tags and fixes</summary>
                <p className="hint">All optional. Skip any you don't want.</p>
                <Row label="How he got it">{one("how", "Got it", HOW.map((x) => [x, x === HOW[2] ? "GB or rebound" : x] as const))}</Row>
                <Row label="Arm angle">{one("arm", "Arm", ARMS)}</Row>
                <Row label="Also" hint="Any that fit">{[EXTRAS[0], "No bounce", ...EXTRAS.slice(1)].map((x) => extra(x, x === "Empty net" ? "Nobody in goal" : x === "No bounce" ? "Not a bounce" : x))}</Row>
                <Row label="Offense was">{one("setting", "Offense", SETTINGS)}</Row>
                <Row label="Situation">{one("situation", "Situation", SITUATIONS.map((x) => [x, x === "Both short" ? "Both a man down" : x] as const))}</Row>
                {!scored && <Row label="Who got it after?">{one("after", "Got it after", AFTER.map(([v, x]) => [v, v === "them" ? opponent : v === "us" ? "Denver" : x] as const))}</Row>}
                {scored && <Row label="Assist" hint={r.names.assist || r.official !== "Goal" ? undefined : "Starts with the official one"}><b>{assist || "No assist"}</b><button onClick={() => setPick({ title: "Who had the assist?", run: (p) => save(r, `Assist: ${who(p, "")}`, () => ({ assist: p })) })}>{assist ? "Change" : "Add one"}</button>{assist && <button onClick={() => save(r, "no assist", () => ({ assist: NO_ASSIST, before: "" }))}>No assist</button>}</Row>}
                {assist && scored && <Row label="Pass before the assist"><b>{t.before && name(t.before)}</b><button onClick={() => setPick({ title: "Who threw the pass before the assist?", run: (p) => save(r, `Pass before: ${who(p, "")}`, () => ({ before: p })) })}>{t.before ? "Change" : "Choose player"}</button>{t.before && <button onClick={() => save(r, "cleared pass before", () => ({ before: "" }))}>Clear</button>}</Row>}
                <Row label="Who shot it"><b>{name(t.shooter, r.names.shooter)}</b><button onClick={() => setPick({ title: "Who shot it?", run: (p) => save(r, `Shooter: ${who(p, "")}`, () => ({ shooter: p })) })}>Change</button></Row>
                {(!scored || own.result !== undefined) && <Row label="What happened" need={need("result")} hint={r.official && `Official sheet says ${r.official.toLowerCase()}`}>{(r.official === "Goal" ? RESULTS : MISSES).map((x) => <button key={x} aria-pressed={t.result === x} onClick={() => { if (t.result !== x) { save(r, `Result: ${x}`, () => ({ result: x })); moving(); } }}>{x}</button>)}</Row>}
              </details>
            </div></div>
            {r.warnings.map((w) => <div className="warnbox" key={w.code}><p>{w.text}</p><div className="actions"><button onClick={() => save(r, "checked", () => ({}), { checked: [...(r.rec?.checked ?? []), w.code] })}>That's right</button></div></div>)}
            {!scored && <div className="formfoot"><button className="plain danger" onClick={takeOut}>{r.source === "film" ? "Delete this shot" : "This wasn't a shot"}</button></div>}
          </>}
        </div>
      </div>
      {pick && <RosterPick title={pick.title} sides={[{ side: "us", name: "Denver", players: us }]} onPick={(_, p) => pick.run(p)} onClose={() => setPick(null)} />}
      {addForm}
    </div>
  );
}
