import { useEffect, useRef, useState } from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { db } from "../lib/db";
import { applyChange, connectPlayers, fixes, loadPossessions, type Change } from "../lib/gamePlays";
import { END_ANSWERS, START_ANSWERS, missingPlayers, flip, type PossessionView, type ReviewItem } from "../lib/possessions";
import { seconds } from "../lib/playbyplay";
import { DU_ID } from "../types";
import { Modal, ask, plural, toast } from "../ui";
import { quarterName } from "./ImportPlays";

/** "958" and "9:58" both work. Blank goes back to the time on the sheet. */
function readClock(s: string): string | null {
  const t = s.trim();
  if (!t) return "";
  const m = t.match(/^(\d{1,2}):?(\d{2})$/);
  if (!m || Number(m[2]) > 59 || seconds(`${m[1]}:${m[2]}`) > 900) return null;
  return `${Number(m[1])}:${m[2]}`;
}

function TimeForm({ v, onSave, onClose }: { v: PossessionView; onSave: (c: string) => void; onClose: () => void }) {
  const [text, setText] = useState(v.startClock);
  const [fresh, setFresh] = useState(true); // the first tap replaces the old time
  const [error, setError] = useState("");
  const tap = (k: string) => { setError(""); setText(((fresh ? "" : text) + k).replace(":", "").replace(/^(\d+)(\d\d)$/, "$1:$2")); setFresh(false); };
  const save = () => { const c = readClock(text); if (c === null) return setError("Type the game clock, like 9:58."); onSave(c); onClose(); };
  return (
    <Modal title="When did it start?" onClose={onClose} save={{ label: "Save", run: save }}>
      <p>Look between {v.look[0]} and {v.look[1]}. Clear the box to go back to the official time.</p>
      {error && <p className="error" role="alert">{error}</p>}
      {/* The pad is on screen, so the iPad keyboard stays down. A real keyboard still works. */}
      <div className="clockpad">
        <input data-first aria-label="Game clock" inputMode="none" value={text} onChange={(e) => { setText(e.target.value); setFresh(false); }} placeholder="9:58" />
        {"123456789".split("").map((k) => <button key={k} onClick={() => tap(k)}>{k}</button>)}
        <button onClick={() => { setText(""); setFresh(false); }}>Clear</button><button onClick={() => tap("0")}>0</button>
        <button onClick={() => { setText(text.replace(":", "").slice(0, -1).replace(/^(\d+)(\d\d)$/, "$1:$2")); setFresh(false); }}>Delete</button>
      </div>
    </Modal>
  );
}

type Show = number | "review";
/** Where you were in a game: the tab, and the possession picked in each tab. */
interface Place { show?: Show; picks: Record<string, string> }
const readPlace = (id: string): Place => { try { return { picks: {}, ...JSON.parse(localStorage.getItem(`place-${id}`) ?? "{}") }; } catch { return { picks: {} }; } };

/** Changes made on this screen, newest last, so Undo can step back through them. */
const undos = new Map<string, { undo: () => Promise<void>; done: string; place: Place }[]>();
/** Old changes can't be undone once the play-by-play has been replaced. */
export const forgetUndo = (id: string) => { undos.delete(id); };

const AFTER_GOAL = ["Faceoff win", "Faceoff violation", "Penalty", "Other"];

export function Possessions({ id }: { id: string }) {
  const [place, setPlaceNow] = useState(() => readPlace(id));
  const [splitting, setSplitting] = useState(false);
  const [timing, setTiming] = useState(false);
  const busy = useRef(false);
  const row = useRef<HTMLButtonElement>(null);
  const setPlace = (p: Place) => { setPlaceNow(p); setSplitting(false); localStorage.setItem(`place-${id}`, JSON.stringify(p)); };
  const data = useLiveQuery(async () => {
    const game = await db.games.get(id);
    if (!game || game.deleted) return null;
    return { game, opponent: (await db.teams.get(game.opponentId))?.name ?? "Opponent", views: await loadPossessions(id) };
  }, [id]);
  useEffect(() => { void db.games.get(id).then((g) => g && connectPlayers(g)); }, [id]);

  const views = data?.views ?? [];
  const toCheck = views.reduce((n, v) => n + v.review.length, 0);
  const periods = [...new Set(views.map((v) => v.pos.period))];
  const show: Show = place.show === "review" || periods.includes(place.show as number) ? place.show! : toCheck ? "review" : 1;
  const picked = place.picks[show] ?? "";
  const list = views.filter((v) => (show === "review" ? v.review.length || v.pos.id === picked : v.pos.period === show));
  const v = list.find((x) => x.pos.id === picked) ?? list[0];
  const at = v?.pos.id;
  useEffect(() => { row.current?.scrollIntoView({ block: "nearest" }); }, [at, show]);

  if (data === undefined) return null;
  if (!data) return <p className="empty">This game was deleted. <a href="#/games">Back to games</a></p>;
  const { opponent, game } = data;
  if (!views.length) return <p className="empty">No possessions yet. <a href={`#/game/${id}/import`}>Bring in the play-by-play</a></p>;

  const name = { us: "Denver", them: opponent };
  const i = v ? views.indexOf(v) : -1;
  const same = (x?: PossessionView) => (x && v && x.pos.period === v.pos.period ? x : undefined);
  const prev = same(views[i - 1]), next = same(views[i + 1]);
  const missing = missingPlayers(views.flatMap((x) => x.plays));
  const noFaceoff = views.filter((x) => x.faceoffMissing).length;
  const done = undos.get(id) ?? [];
  const choose = (x: string, tab: Show = show) => setPlace({ show: tab, picks: { ...place.picks, [tab]: x } });

  /** One change at a time. A second tap within half a second is a double tap, and the button under it may have changed. */
  const once = async (work: () => Promise<void>) => {
    if (busy.current) return;
    busy.current = true;
    try { await work(); } catch { toast("That didn't save. Try again."); }
    setTimeout(() => { busy.current = false; }, 500);
  };
  const run = (c: Change, what: string, then: { pick?: string; answer?: boolean } = {}) => once(async () => {
    const before: Place = { show, picks: { ...place.picks, [show]: at ?? "" } };
    const undo = await applyChange(c);
    undos.set(id, [...(undos.get(id) ?? []), { undo, done: what, place: before }]);
    let pick = then.pick ?? at ?? "";
    if (show === "review" && then.answer) {
      // Answered everything here, so move on to the next one that needs a look.
      const now = await loadPossessions(id), n = now.findIndex((x) => x.pos.id === pick);
      if (!now[n]?.review.length) pick = [...now.slice(n + 1), ...now.slice(0, Math.max(n, 0))].find((x) => x.review.length)?.pos.id ?? "";
    }
    choose(pick);
  });
  const undoLast = () => once(async () => {
    const last = done[done.length - 1];
    if (!last) return;
    await last.undo();
    undos.set(id, done.slice(0, -1));
    setPlace(last.place);
  });
  const join = (answer = false) => {
    if (!prev || !v) return;
    const go = () => void run(fixes.joinPrevious(prev, v), "Joined", { pick: prev.pos.id, answer });
    if (prev.pos.side !== v.pos.side) ask(`${name[prev.pos.side]} had the ball before this. Join it into one ${name[prev.pos.side]} possession anyway?`, "Join", go);
    else if (prev.end === "Goal") ask("The one before ended in a goal. Join them anyway?", "Join", go);
    else go();
  };
  const count = (s: "us" | "them") => views.filter((x) => x.pos.side === s).length;
  const other = v ? name[flip(v.pos.side)] : "";
  const line = (x: PossessionView) => `${name[x.pos.side]}, ${x.startClock || "no time"} to ${x.endClock || "no time"}, ${x.end === "Unknown" ? "not sure how it ended" : x.end.toLowerCase()}`;

  const answers = (r: ReviewItem) => {
    if (!v) return null;
    const ok = (label: string) => <button onClick={() => run(fixes.looksRight(v, r.code), "Checked", { answer: true })}>{label}</button>;
    switch (r.fix) {
      case "start": return <>{(r.code === "lostFaceoff" ? START_ANSWERS : AFTER_GOAL).map((a) => <button key={a} onClick={() => run(fixes.startedWith(v, a), a, { answer: true })}>{a}</button>)}{ok("Can't tell")}</>;
      case "end": return <>{END_ANSWERS.map((a) => <button key={a} onClick={() => run(fixes.endedWith(v, a), a, { answer: true })}>{a}</button>)}{ok("Can't tell")}</>;
      case "time": return <><button onClick={() => setTiming(true)}>Type the time</button>{ok(r.code === "noTime" ? "Can't find it" : "Looks right")}</>;
      case "secondFaceoff": return <>{ok("Real faceoff")}<button onClick={() => run(fixes.startedWith(v, "Penalty"), "No faceoff", { answer: true })}>No faceoff, given the ball</button></>;
      case "join": case "between": return <><button onClick={() => join(true)}>Join these two</button>
        {r.fix === "between" && <button onClick={() => run(fixes.addBefore(v, prev), `Added a ${other} possession`)}>Add {other} in between</button>}{ok("Looks right")}</>;
      default: return ok("Looks right");
    }
  };

  return (
    <div className="fit">
      <header className="slim"><a className="back" href={`#/game/${id}`}>Back to the game</a><h1>Possessions</h1><p>Denver {count("us")}, {opponent} {count("them")}</p>
        <span className="did" role="status">{done[done.length - 1]?.done}</span>
        <button disabled={!done.length} onClick={undoLast}>Undo</button>
        <a className="linkbtn" href={`#/game/${id}/import`}>Replace the play-by-play</a></header>
      {(["us", "them"] as const).map((s) => missing[s].length > 0 && (
        <details className="warnbox slimnote" key={s}><summary>{plural(missing[s].length, "player")} on the sheet {missing[s].length === 1 ? "isn't" : "aren't"} on the {name[s]} roster</summary>
          {missing[s].join(", ")}. <a href={`#/rosters/${s === "us" ? DU_ID : game.opponentId}/${game.season}`}>Open the roster</a></details>
      ))}
      {noFaceoff > 0 && <p className="note">{plural(noFaceoff, "goal has", "goals have")} no faceoff listed after {noFaceoff === 1 ? "it" : "them"}, so the official faceoff total may be low.</p>}
      <div className="choices">
        {periods.map((q) => <button key={q} aria-pressed={show === q} onClick={() => setPlace({ ...place, show: q })}>{quarterName(q)}</button>)}
        <button aria-pressed={show === "review"} onClick={() => setPlace({ ...place, show: "review" })}>{toCheck ? `Needs review (${toCheck})` : "Nothing to review"}</button>
      </div>
      {!v ? <p className="empty">Everything has been checked. Pick a quarter to see its possessions.</p> : (
        <div className="split">
          <ul className="poss">
            {list.map((x, n) => (
              <li key={x.pos.id}>
                {show === "review" && x.pos.period !== list[n - 1]?.pos.period && <h3>{quarterName(x.pos.period)}</h3>}
                <button ref={x === v ? row : undefined} aria-pressed={x === v} onClick={() => choose(x.pos.id)}>
                  <span className="n">{x.number}</span><span className="t">{x.startClock || "No time"}</span>
                  <span><b className={x.pos.side}>{name[x.pos.side]}</b><small>{x.start === "Unknown" ? "Not sure how it started" : x.start}, then {x.end === "Unknown" ? "not sure" : x.end.toLowerCase()}</small></span>
                  <span>{x.score && <span className="tag goal">{x.score.join("–")}</span>} {x.review.length > 0 && <span className="tag look">Check</span>}</span>
                </button>
              </li>
            ))}
          </ul>
          <div className="detail" key={v.pos.id}>
            <h2>{name[v.pos.side]} ball</h2>
            <p>{quarterName(v.pos.period)}, {v.startAbout && "about "}{v.startClock || "no time"} to {v.endClock || "no time"}</p>
            {v.review.map((r) => <div className="warnbox" key={r.code}><p>{r.text}</p><div className="actions">{answers(r)}</div></div>)}
            {splitting && <p className="warnbox">Tap the first play of the new possession.</p>}
            {prev && <p className="around">Before: {line(prev)}</p>}
            <ul className="plays">
              {v.plays.map((p, n) => (
                <li key={p.id}><span className="t">{p.clock || "–"}</span><span>{p.raw.replace(/\[\d+:\d+\] /, "")}</span>
                  {splitting && n > 0 && <button onClick={() => run(fixes.split(v, p, views[i + 1]), "Split")}>Starts here</button>}</li>
              ))}
              {v.plays.length === 0 && <li><span /><span>You added this one. The official sheet has no plays for it.</span></li>}
            </ul>
            {next && <p className="around">After: {line(next)}</p>}
            <div className="actions">
              <button onClick={() => run(fixes.switchTeam(v), `Changed to ${other}`)}>Change to {other}</button>
              <button onClick={() => setTiming(true)}>Fix the time</button>
              {v.plays.length > 1 && <button aria-pressed={splitting} onClick={() => setSplitting(!splitting)}>Split</button>}
              <button onClick={() => run(fixes.addBefore(v, prev), `Added a ${other} possession`)}>Add one before</button>
              {(v.pos.checked.length > 0 || v.pos.startHow || v.pos.endHow) && <button onClick={() => run(fixes.checkAgain(v), "Back on the review list")}>Check again</button>}
              {prev && v.plays.length > 0 && <button className="apart" onClick={() => join()}>Join with the one before</button>}
              {v.plays.length === 0 && <button className="danger apart" onClick={() => ask("Remove this possession?", "Remove", () => void run(fixes.remove(v), "Removed", { pick: prev?.pos.id ?? "" }))}>Remove</button>}
            </div>
          </div>
        </div>
      )}
      {timing && v && <TimeForm v={v} onClose={() => setTiming(false)} onSave={(c) => void run(fixes.setTime(v, c), "Time saved", { answer: true })} />}
    </div>
  );
}
