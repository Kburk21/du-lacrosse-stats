import { useEffect, useRef, useState } from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { Cage, Field, HeatLayer, ShotDot } from "../Field";
import { Fold } from "../Fold";
import { groups, percent, tally } from "../lib/counts";
import { db } from "../lib/db";
import { addScout, goalieRows, readScout, saveGoalie, type ScoutFile, type ScoutRow } from "../lib/scout";
import { AREAS, FEET, HANDS, HOW, UNSURE, cageMarked, needsMark, place, tagShot, yardsOut } from "../lib/shots";
import { Row, Table, useTagger } from "../tagging";
import type { ScoutGoalie, ShotTags } from "../types";
import { niceDate, plural } from "../ui";
import { quarterName } from "./ImportPlays";
import { VIEW } from "../lib/view";

/** Other schools' pages don't say home or away reliably, so only our own games say "at". */
const vsAt = (r: ScoutRow) => `${r.ours && r.site === "Away" ? "at" : "vs."} ${r.against}`;
const hasSpot = (r: ScoutRow) => r.r.t.x !== null && r.r.t.y !== null;
/** Saves and shots on goal from his box scores, so the card can show a save percentage. */
const line = (g: ScoutGoalie) => g.last.games ? `${g.season - 1}: ${plural(g.last.games, "game")}, ${g.last.minutes} played, ${plural(g.last.goalsAgainst, "goal")} against, saved ${g.last.saves} of ${plural(g.last.saves + g.last.goalsAgainst, "shot")} on goal (${Math.round((100 * g.last.saves) / Math.max(1, g.last.saves + g.last.goalsAgainst))}%)` : "";
/** "Film is from Ohio State", unless his status already says so. */
const about = (g: ScoutGoalie) => `${g.status}${g.filmTeam && g.filmTeam !== g.team && !g.status.includes(g.filmTeam) ? `. Film is from ${g.filmTeam}` : ""}`;
/** Fewer than this, and a share is a hint, not a pattern. */
const FEW = 15;

/** Opens the scout file: the goalies we'll face and the goals they gave up last season. */
function ScoutLoader({ first }: { first: boolean }) {
  const [file, setFile] = useState<ScoutFile | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ bad: boolean; text: string } | null>(null);
  const open = async (f?: File) => {
    if (!f) return;
    setMsg(null); setFile(null);
    try { const s = readScout(await f.text()); if (s) setFile(s); else setMsg({ bad: true, text: "That isn't a goalie scout file. A season file goes on the Games page, and a backup on the Backup page." }); }
    catch (e) { setMsg({ bad: true, text: (e as Error).message }); }
  };
  const add = async () => {
    if (!file || busy) return;
    setBusy(true);
    try {
      const n = await addScout(file, db);
      setFile(null);
      setMsg({ bad: false, text: n.goalies + n.games + n.updated ? [n.goalies && `Added ${plural(n.goalies, "goalie")}.`, n.games && `Added ${plural(n.games, "game")}.`, n.updated && `Updated ${plural(n.updated, "goalie")}. Your marks and notes are kept.`].filter(Boolean).join(" ") : "You already had everything in that file. Nothing was changed." });
    } catch { setMsg({ bad: true, text: "That didn't work. Nothing was changed. Try again." }); }
    setBusy(false);
  };
  return (
    <section>
      <h2>{first ? "Start the goalie scout" : "Add a scout file"}</h2>
      <p>The scout file has the goalies we'll face and every goal they gave up the season before, from each team's official play-by-play. It's called "goalie scout 2027.json". {!first && "Goalies you already have keep your marks and notes."}</p>
      {msg && <p className={msg.bad ? "error" : "good"} role="alert">{msg.text}</p>}
      {!file ? <label className="filebtn">Open the scout file<input type="file" accept=".json,application/json" onChange={(e) => { void open(e.target.files?.[0]); e.target.value = ""; }} /></label>
        : <div className="preview"><p><b>{file.season} goalie scout:</b> {plural(file.goalies.length, "goalie")}, {plural(file.games.length, "game")} from {file.season - 1}.</p>
          <div className="actions"><button className="primary" disabled={busy} onClick={add}>{busy ? "Adding…" : "Add it"}</button><button disabled={busy} onClick={() => setFile(null)}>Cancel</button></div></div>}
    </section>
  );
}

/** Every goalie we'll face, with how far along the marking is. */
export function Scout() {
  const data = useLiveQuery(async () => {
    const goalies = (await db.scoutGoalies.toArray()).filter((g) => !g.deleted).sort((a, b) => a.team.localeCompare(b.team) || b.last.games - a.last.games);
    return Promise.all(goalies.map(async (g) => { const rows = await goalieRows(g); return { g, all: rows.length, done: rows.filter((r) => !needsMark(r.r.t)).length }; }));
  });
  if (!data) return null;
  const seasons = [...new Set(data.map((x) => x.g.season))];
  return (
    <>
      <header className="top"><div><h1>Goalie scout</h1><p>{seasons.length ? `${seasons.join(", ")} opponents. ` : ""}{VIEW ? "Where" : "Mark where"} each goal these goalies gave up{seasons.length ? ` in ${seasons[0] - 1}` : ""} came from and where it went.</p></div></header>
      {data.length > 0 && <ul className="rows gamelist">{data.map(({ g, all, done }) => (
        <li key={g.id}><span><b>{g.team}: {g.number && `#${g.number} `}{g.name}</b><br />
          <small>{about(g)}<br />
            {line(g)}{line(g) && <br />}
            {all ? `${done} of ${plural(all, "goal")} marked` : g.last.games ? "No goals to mark" : ""}</small></span>
          <a className="button" href={`#/scout/${g.id}`} onClick={() => !VIEW && all && done < all && localStorage.setItem(`goalie-tab-${g.id}`, "mark")}>{all && done < all && !VIEW ? "Mark goals" : "Open"}</a></li>))}</ul>}
      {VIEW ? !data.length && <p className="empty">No goalie scout shared yet.</p> : <ScoutLoader first={!data.length} />}
    </>
  );
}

const nextToMark = (rows: ScoutRow[], r: ScoutRow) => { const i = rows.indexOf(r); return [...rows.slice(i + 1), ...rows.slice(0, Math.max(0, i))].find((x) => needsMark(x.r.t)); };
type Tab = "mark" | "map";

/** One goalie: mark his goals, then see where he gets beaten. */
export function GoaliePage({ id }: { id: string }) {
  const [tab, setTab] = useState<Tab>(() => (localStorage.getItem(`goalie-tab-${id}`) as Tab) || "mark");
  const go = (t: Tab) => { setTab(t); localStorage.setItem(`goalie-tab-${id}`, t); };
  const [picked, setPicked] = useState(() => localStorage.getItem(`goalie-${id}`) ?? "");
  const choose = (x: string) => { setPicked(x); localStorage.setItem(`goalie-${id}`, x); };
  const { once, remember, undoLast, moving, history } = useTagger(`goalie-${id}`, choose);
  const data = useLiveQuery(async () => {
    const g = await db.scoutGoalies.get(id);
    return g && !g.deleted ? { g, rows: await goalieRows(g) } : null;
  }, [id]);
  if (data === undefined) return null;
  if (!data) return <p className="empty">This goalie isn't here. <a href="#/scout">Back to the goalie scout</a></p>;
  const { g, rows } = data;
  const r = rows.find((x) => x.r.id === picked) ?? rows.find((x) => needsMark(x.r.t)) ?? rows[0];
  const left = rows.filter((x) => needsMark(x.r.t)).length;
  const header = (
    <header className="slim stick goaliehead"><a className="back" href="#/scout">Goalie scout</a><h1 title={`${g.name}, ${g.team}`}>{g.name}</h1><p className="count">{rows.length ? `${rows.length - left} of ${rows.length} marked` : ""}</p>
      <div className="choices tabs"><button aria-pressed={tab === "mark"} onClick={() => go("mark")}>Mark goals</button><button aria-pressed={tab === "map"} onClick={() => go("map")}>Where he gets beaten</button></div>
      <span className="did" role="status">{tab === "mark" && history[history.length - 1]?.done}</span>
      {tab === "mark" && <button disabled={!history.length} onClick={undoLast}>Undo</button>}</header>
  );
  if (VIEW) return <div><header className="slim stick goaliehead"><a className="back" href="#/scout">Goalie scout</a><h1 title={`${g.name}, ${g.team}`}>{g.name}, {g.team}</h1><p className="count">{rows.length ? `${rows.length - left} of ${rows.length} goals marked` : ""}</p></header><GoalieMaps g={g} rows={rows} /></div>;
  if (tab === "map" || !r) return <div>{header}<GoalieMaps g={g} rows={rows} /></div>;

  /** The double-tap guard goes by the question, so a second tap can't clear what the first one picked. */
  const saveTag = (row: ScoutRow, what: string, patch: Partial<ShotTags>) =>
    once(row.r.id + Object.keys(patch).join(), async () => remember(await tagShot(row.gameId, row.r, () => patch), `${vsAt(row)}, ${row.r.clock}: ${what}`, row.r.id));
  /** Moves on once a goal has its field spot and its box. Fixing one that was already marked stays put. */
  const mark = (row: ScoutRow, what: string, patch: Partial<ShotTags>) => {
    const to = nextToMark(rows, row);
    if (saveTag(row, what, patch) && needsMark(row.r.t) && !needsMark({ ...row.r.t, ...patch }) && to) { choose(to.r.id); moving(600); }
  };
  const toggle = (row: ScoutRow, key: "hand" | "feet" | "how", v: string, what: string) => saveTag(row, row.r.t[key] === v ? `cleared ${what}` : `${what} ${v}`, { [key]: row.r.t[key] === v ? "" : v });
  const at = rows.indexOf(r), after = nextToMark(rows, r), skipTo = after ?? rows[at + 1], done = !needsMark(r.r.t);
  const t = r.r.t, spot = t.x === null || t.y === null ? null : { x: t.x, y: t.y }, boxLeft = !t.cage;
  const game = rows.filter((x) => x.gameId === r.gameId);
  return (
    <div className="fit">{header}
      <div className="quick">
        <div className="quickhead">
          <h2>{vsAt(r)}, {niceDate(r.date)}</h2>
          <p className="who">{quarterName(r.r.period)}, {r.r.clock || "no clock time"}{r.r.t.situation === "Man-up" ? ", their man-up (he was man-down)" : ""}</p>
          <p>Goal by <b>{r.ours ? "Denver's " : ""}{r.r.names.shooter || "Unknown"}</b>{r.r.names.assist ? `, assist ${r.r.names.assist}` : ", no assist"}. Goal {game.indexOf(r) + 1} of {game.length} on him this game.</p>
          <div className="actions"><select aria-label="Go to a game" value={r.gameId} onChange={(e) => { const l = rows.filter((x) => x.gameId === e.target.value); const to = l.find((x) => needsMark(x.r.t)) ?? l[0]; if (to) choose(to.r.id); }}>{groups(rows, (x) => x.gameId).map((x) => x.rows[0]).sort((a, b) => (a.date < b.date ? -1 : 1)).map((x) => { const l = rows.filter((y) => y.gameId === x.gameId); return <option key={x.gameId} value={x.gameId}>{vsAt(x)}, {niceDate(x.date)} ({l.filter((y) => !needsMark(y.r.t)).length} of {l.length})</option>; })}</select><button disabled={at <= 0} onClick={() => once("step", async () => choose(rows[at - 1].r.id))}>Back one</button><button disabled={!skipTo} className={done && after ? "primary" : undefined} onClick={() => skipTo && once("step", async () => choose(skipTo.r.id))}>{done ? (after ? "Next to mark" : "Next") : "Skip"}</button></div>
          <Row label="Shooting hand" hint="Top hand. Optional">{HANDS.map((h) => <button key={h} aria-pressed={t.hand === h} onClick={() => toggle(r, "hand", h, "hand")}>{h}</button>)}</Row>
          <Row label="Feet" hint="Optional">{FEET.map((h) => <button key={h} aria-pressed={t.feet === h} onClick={() => toggle(r, "feet", h, "feet")}>{h}</button>)}</Row>
          <Row label="How he got it" hint="Optional">{HOW.map((h) => <button key={h} aria-pressed={t.how === h} onClick={() => toggle(r, "how", h, "how")}>{h === "Ground ball or rebound" ? "GB or rebound" : h === "Catch-and-shoot" ? "Catch & shoot" : h}</button>)}</Row>
          <div className={boxLeft ? "wherewent left" : "wherewent"}><span className="label">Where it went <small>{boxLeft ? (spot ? "Now pick the box" : "Shooter's view") : "Shooter's view"}</small></span>
            <Cage goalsOnly value={t.cage} onPick={(c) => mark(r, `box ${c}`, { cage: c })} />
            <button className="unsure" aria-pressed={t.cage === UNSURE} onClick={() => mark(r, "can't tell where it went", { cage: UNSURE })}>Can't tell where it went</button></div>
          {r.ours && <p className="hint">We scored this one on him. Marking it here also marks it in our shot tagging for that game. Contested and feet still need tagging there.</p>}
          {r.note && <p className="warnbox">{r.note}</p>}
          <p>{left ? `${left} of ${rows.length} left to mark.` : <>Every goal is marked. <button className="link" onClick={() => go("map")}>See where he gets beaten</button></>}</p>
          <p className="hint">Do the optional ones first. Then the box and where the shooter was, in either order. It moves on when both are in.</p>
        </div>
        <div className={spot || boxLeft ? "quickfield" : "quickfield left"}><Field label="Where the shooter was" spot={spot} onSpot={(x, y) => mark(r, "field spot", { x, y })} /></div>
      </div>
    </div>
  );
}

/** Stick side is the side his stick is on. For a right-handed goalie that's the shooter's left. */
const side = (box: string, hand: string) => {
  const col = /left$/i.test(box) ? "left" : /right$/i.test(box) ? "right" : "middle";
  if (col === "middle" || !hand) return col === "middle" ? "Straight on (middle)" : "";
  return (col === "left") === (hand === "Right") ? "Stick side" : "Off side";
};

function GoalieMaps({ g, rows }: { g: ScoutGoalie; rows: ScoutRow[] }) {
  const [game, setGame] = useState(""), [view, setView] = useState<"heat" | "dots" | "3d">("heat");
  const [notes, setNotes] = useState(g.notes);
  // Notes save a moment after you stop typing, and when you leave the box.
  const timer = useRef(0), typed = useRef(g.notes);
  const keep = () => { clearTimeout(timer.current); if (typed.current !== g.notes) void setGoalie({ notes: typed.current }); };
  useEffect(() => {
    const away = () => { if (document.visibilityState === "hidden") keep(); };
    document.addEventListener("visibilitychange", away);
    return () => { document.removeEventListener("visibilitychange", away); keep(); };
  }, []);
  const games = groups(rows, (x) => x.gameId).map((x) => x.rows[0]).sort((a, b) => (a.date < b.date ? -1 : 1));
  const list = rows.filter((x) => !game || x.gameId === game);
  const spots = list.filter(hasSpot), boxed = list.filter((x) => cageMarked(x.r)), drawn = boxed.filter(hasSpot), unsure = list.filter((x) => x.r.t.cage === UNSURE).length;
  const busiest = Math.max(1, ...groups(boxed, (x) => x.r.t.cage).map((x) => x.rows.length)), inBox = (c: string) => boxed.filter((x) => x.r.t.cage === c).length;
  const share = (of: ScoutRow[], name: string, top: (x: ScoutRow) => boolean) => [name, percent(tally(of, top))];
  const table = (key: "hand" | "feet" | "how", opts: readonly string[]) => { const had = list.filter((x) => x.r.t[key]); return !had.length ? [] : opts.map((o) => share(had, o, (x) => x.r.t[key] === o)).filter((x) => !x[1].startsWith("0%")); };
  /** Reads what's saved first, so a note typed right after picking his hand can't undo the hand. */
  const setGoalie = (patch: Partial<Pick<ScoutGoalie, "hand" | "notes">>) => saveGoalie(g.id, patch);
  const marked = (key: "hand" | "feet" | "how") => { const n = list.filter((x) => x.r.t[key]).length; return `${n} of ${plural(list.length, "goal")} ${n === 1 ? "has" : "have"} it marked${n < list.length ? ", so treat this as a hint" : ""}.`; };
  const who = (x: ScoutRow) => `${x.r.names.shooter || "Unknown"} (${vsAt(x)})`;
  return (
    <>
      <section className="goalienote">
        <p>{about(g)}.{line(g) && ` ${line(g)}.`}</p>
        {VIEW ? <>{g.hand && <p>He's a {g.hand === "Right" ? "righty" : "lefty"}.</p>}{g.notes && <p className="notes">{g.notes}</p>}</> : <><Row label="Is he a righty or lefty?" hint="Optional. Splits goals into stick side and off side">{HANDS.map((h) => <button key={h} aria-pressed={g.hand === h} onClick={() => void setGoalie({ hand: g.hand === h ? "" : h })}>{h}</button>)}</Row>
        <label className="notes">Notes<textarea rows={3} value={notes} onChange={(e) => { setNotes(e.target.value); typed.current = e.target.value; clearTimeout(timer.current); timer.current = window.setTimeout(keep, 800); }} onBlur={keep} placeholder="What you see on film" /></label></>}
      </section>
      {!rows.length ? <p className="empty">No goals on film for him.</p> : <>
        <p className="hint">Goals only, no saves. A busy spot may just be where teams shoot most, not a spot he's bad at.</p>
        {Math.max(boxed.length, spots.length) < FEW && <p className="warnbox">Only {plural(Math.max(boxed.length, spots.length), "goal")} marked{game ? " in this game" : ""}. Treat this as a hint, not a pattern.</p>}
        <div className="filters left">
          <select aria-label="Game" value={game} onChange={(e) => setGame(e.target.value)}><option value="">Every game</option>{games.map((x) => <option key={x.gameId} value={x.gameId}>{vsAt(x)}, {niceDate(x.date)} ({plural(rows.filter((y) => y.gameId === x.gameId).length, "goal")})</option>)}</select>
          <div className="choices tabs"><button aria-pressed={view === "heat"} onClick={() => setView("heat")}>Heat map</button><button aria-pressed={view === "dots"} onClick={() => setView("dots")}>Every goal</button><button aria-pressed={view === "3d"} onClick={() => setView("3d")}>3D</button></div>
        </div>
        {view === "3d" ? <div className="foldbox">
          <Fold shots={drawn.map((x) => ({ id: x.r.id, x: x.r.t.x!, y: x.r.t.y!, box: x.r.t.cage, goal: true, who: who(x), about: `${niceDate(x.date)}. ${quarterName(x.r.period)}, ${x.r.clock}. ${x.r.t.cage}, from ${plural(Math.round(yardsOut(x.r.t.x!, x.r.t.y!)), "yard")}.` }))} />
          <p className={drawn.length + unsure < list.length ? "warnbox" : "good"}><b>{drawn.length} of {plural(list.length, "goal")} {drawn.length === 1 ? "is" : "are"} drawn.</b>{drawn.length + unsure < list.length && (VIEW ? " A goal needs its field spot and its box to be drawn." : " A goal needs its field spot and its box, so mark the rest first.")}</p>
        </div> : <div className="seasonmap">
          <div>
            <h2>Where the shooter was</h2>
            <p className={spots.length < list.length ? "warnbox" : "good"}><b>{spots.length} of {plural(list.length, "goal")} {spots.length === 1 ? "has" : "have"} a spot.</b></p>
            <Field label={`Goals on ${g.name}, ${plural(spots.length, "goal")}`}>
              {view === "dots" ? spots.map((x) => <g key={x.r.id}><title>{who(x)}</title><ShotDot x={x.r.t.x!} y={x.r.t.y!} result="Goal" /></g>) : <HeatLayer spots={spots.map((x) => ({ x: x.r.t.x!, y: x.r.t.y! }))} />}
            </Field>
            {view === "heat" && <p className="legend"><span>Fewer goals<i className="ramp" />More goals</span><span>Darkest = the busiest spot in this view</span></p>}
          </div>
          <div className="cagemap">
            <h2>Where they went in</h2>
            <p className={boxed.length + unsure < list.length ? "warnbox" : "good"}><b>{boxed.length} of {plural(list.length, "goal")} {boxed.length === 1 ? "has" : "have"} a box marked.</b>{unsure > 0 && ` ${unsure} more couldn't be seen on film.`}</p>
            <Cage goalsOnly show={(c) => (inBox(c) ? <b>{inBox(c)}</b> : null)} shade={(c) => inBox(c) / busiest} />
            <p className="hint">As the shooter sees it. Each number is goals to that box. Darker means more.</p>
          </div>
        </div>}
        {boxed.length > 0 && !g.hand && !VIEW && <p className="hint">Pick righty or lefty above to see stick side and off side.</p>}
        <Table title="Stick side or off side" note={`Of the ${plural(boxed.length, "goal")} with a box marked. He's a ${g.hand === "Right" ? "righty" : "lefty"}, so his stick side is the shooter's ${g.hand === "Right" ? "left" : "right"}.`}
          head={["Side", "Share of goals"]} rows={!boxed.length || !g.hand ? [] : ["Stick side", "Off side", "Straight on (middle)"].map((s) => share(boxed, s, (x) => side(x.r.t.cage, g.hand) === s))} />
        <Table title="How high" note={`Of the ${plural(boxed.length, "goal")} with a box marked.`} head={["Height", "Share of goals"]}
          rows={!boxed.length ? [] : ["High", "Middle", "Low"].map((h) => share(boxed, h, (x) => x.r.t.cage.startsWith(h)))} />
        <Table title="Where the shooter was" note={`Of the ${plural(spots.length, "goal")} with a spot marked. Left and right are as the shooter sees it, facing the cage.`} head={["Spot", "Share of goals"]}
          rows={spots.length ? AREAS.map((a) => share(spots, a, (x) => place(x.r) === a)).filter((x) => !x[1].startsWith("0%")) : []} />
        <Table title="Shooting hand" note={marked("hand")} head={["Top hand", "Share of goals"]} rows={table("hand", HANDS)} />
        <Table title="Feet" note={marked("feet")} head={["Feet", "Share of goals"]} rows={table("feet", FEET)} />
        <Table title="How the shooter got it" note={marked("how")} head={["How", "Share of goals"]} rows={table("how", HOW)} />
        <Table title="By game" head={["Game", "Goals", "Marked"]} rows={games.map((x) => { const l = rows.filter((y) => y.gameId === x.gameId); return [`${vsAt(x)}, ${niceDate(x.date)}`, String(l.length), `${l.filter((y) => !needsMark(y.r.t)).length} of ${l.length}`]; })} />
      </>}
    </>
  );
}
