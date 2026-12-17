import type { Play, Shot, ShotTags, Side } from "../types";
import { percent, tally, type Stat } from "./counts";
import { db, type StatsDB } from "./db";
import { filmShotId, loadPossessions, officialShots, shotWord } from "./gamePlays";
import { seconds } from "./playbyplay";
import type { PossessionView } from "./possessions";
import { isTagged, removeAdded, saveTags } from "./tags";

export const RESULTS = ["Goal", "Saved", "Missed", "Pipe", "Blocked"] as const;
export const CONTESTED = ["Contested", "Not contested"] as const;
export const FEET = ["Feet set", "On the run"] as const;
export const GRADES = ["A shot", "B shot"] as const;
export const ARMS = ["Overhand", "Sidearm", "Underhand", "Behind the back", "Shovel", "Other"] as const;
/** The hand he shot with: the one at the top of the stick. */
export const HANDS = ["Right", "Left"] as const;
export const HOW = ["Dodging", "Catch-and-shoot", "Ground ball or rebound"] as const;
export const EXTRAS = ["Bounce", "Inside finish", "Empty net"] as const;
/** The goalie scout asks bounce yes or no. "No bounce" is saved in extras too, and no stat counts it as a type. */
export const BOUNCE: string[] = ["Bounce", "No bounce"];
export const SETTINGS = ["Settled", "Transition", "Odd-man break"] as const;
export const SITUATIONS = ["6v6", "Man-up", "Man-down", "Both short"] as const;
export const AFTER = [["us", "Us"], ["them", "Them"], ["end", "Quarter ended"]] as const;
/** The nine boxes of the cage as the shooter sees it, top row first. */
export const CAGE = ["High left", "High middle", "High right", "Middle left", "Middle", "Middle right", "Low left", "Low middle", "Low right"] as const;
/** Where a miss went, around the outside. Saved in the same answer as the nine boxes (`cage`), since a shot only goes one place. */
export const MISSES = ["Missed high", "Missed left", "Missed right"] as const;
/** On cage, but film doesn't show where. Saved as the cage answer so the shot can be finished, and never counted in a box. */
export const UNSURE = "Can't tell";
export const isMiss = (spot: string) => (MISSES as readonly string[]).includes(spot);

/* ---------- The field ---------- */

/** Yards. x runs across from the left sideline, y runs out from the end line behind the cage we're attacking. */
export const GOAL = { x: 30, y: 15 };
export const yardsOut = (x: number, y: number) => Math.hypot(x - GOAL.x, y - GOAL.y);
export const AREAS = ["Inside (6 yards or closer)", "In front (6 to 12 yards)", "Up top (past 12 yards)", "Left wing", "Right wing", "Behind the cage"] as const;
/** Saved as the assist when the sheet gives one and film shows there wasn't. */
export const NO_ASSIST = "none";
/** Which part of the field a spot is in. Left and right are as the shooter sees it, facing the cage. */
export function area(x: number, y: number): string {
  if (y < GOAL.y) return AREAS[5];
  const out = yardsOut(x, y);
  if (out <= 6) return AREAS[0];
  const angle = (Math.atan2(Math.abs(x - GOAL.x), y - GOAL.y) * 180) / Math.PI; // 0 = straight out from the cage
  if (angle > 40) return x < GOAL.x ? AREAS[3] : AREAS[4];
  return out <= 12 ? AREAS[1] : AREAS[2];
}

/* ---------- The list ---------- */

export const blankShot: ShotTags = {
  shooter: "", result: "", x: null, y: null, cage: "", contested: "", feet: "", grade: "", hand: "", arm: "", how: "", extras: [], stick: "", setting: "", situation: "", after: "", assist: "", before: "", notes: "",
};
export interface ShotRow {
  id: string;
  /** 1, 2, 3... for this team through the game. 0 when it wasn't a real shot. */
  number: number;
  side: Side; period: number; clock: string;
  source: "sheet" | "film";
  /** What the official sheet says happened, or "" when it isn't on the sheet. */
  official: string;
  /** Names as the sheet has them, for players who aren't on a roster. */
  names: { shooter: string; assist: string };
  t: ShotTags;
  score: [number, number];
  real: boolean; started: boolean; done: boolean;
  missing: string[];
  warnings: { code: string; text: string }[];
  rec?: Shot;
}
export const onGoal = (r: ShotRow) => r.t.result === "Goal" || r.t.result === "Saved";

/** A goal or save with its box in the cage marked. */
export const cageMarked = (r: ShotRow) => onGoal(r) && !!r.t.cage && !isMiss(r.t.cage) && r.t.cage !== UNSURE;
/** What Quick spots asks for: where he shot from, and where it went if it was on cage. */
export const needsMark = (t: ShotTags) => t.x === null || ((t.result === "Goal" || t.result === "Saved") && (!t.cage || isMiss(t.cage)));

function needs(t: ShotTags, name: string) {
  const out: string[] = [];
  const need = (ok: unknown, what: string) => { if (!ok) out.push(what); };
  need(t.shooter || name, "shooter"); need(t.result, "result"); need(t.x !== null, "spot on the field");
  if (t.result === "Goal" || t.result === "Saved") need(t.cage && !isMiss(t.cage), "spot in the cage");
  need(t.contested, "contested or not"); need(t.feet, "feet set or on the run");
  return out;
}
function odd(t: ShotTags, p: Play | undefined, was: string) {
  const assisted = t.assist !== NO_ASSIST && !!(t.assist || (p?.type === "goal" && p.other)), manUp = !!p?.manUp;
  const w: { code: string; text: string }[] = [];
  const add = (code: string, text: string) => w.push({ code: [code, t.how, t.contested, t.situation, t.extras.join("+"), t.result, t.assist].join(":"), text });
  if ((was === "Goal") !== (t.result === "Goal") && t.result) add("sheet", p ? `The official sheet says ${was === "Goal" ? "this was a goal" : `this was ${was.toLowerCase() || "not a goal"}`}, but you have it as ${t.result.toLowerCase()}. Check the film. You can fix it under Extra tags and fixes.` : "The official sheet doesn't have this goal, so it isn't in the score.");
  if (assisted && t.how === "Ground ball or rebound") add("assist", "You said he got it off a ground ball, but there's an assist on it. You can fix the assist under Extra tags and fixes.");
  if (t.result === "Goal" && !assisted && t.how === "Catch-and-shoot") add("noAssist", "You said catch-and-shoot, but there's no assist. You can add one under Extra tags and fixes.");
  if (t.x !== null && t.y !== null && yardsOut(t.x, t.y) > 20 && !t.extras.includes("Empty net")) add("far", `That's ${Math.round(yardsOut(t.x, t.y))} yards out. If nobody was in goal, mark it under Extra tags and fixes.`);
  if (p?.type === "goal" && !manUp && t.situation === "Man-up") add("notManUp", "You said man-up, but the official sheet doesn't mark this goal as man-up.");
  if (t.extras.includes("Inside finish") && t.x !== null && t.y !== null && yardsOut(t.x, t.y) > 10) add("inside", `You said inside finish, but the spot is ${Math.round(yardsOut(t.x, t.y))} yards out.`);
  if (manUp && t.situation && t.situation !== "Man-up") add("manup", `The official sheet calls this a man-up goal, but you said ${t.situation}.`);
  if (t.before && t.before === t.assist) add("pass", "The same player has the assist and the pass before it.");
  return w;
}

/** Seconds played since the opening faceoff. */
const elapsed = (period: number, clock: string) => (period > 4 ? 3600 + (period - 5) * 240 + 240 : period * 900) - seconds(clock);
/** Could a penalty still have been running? Only then does the app ask for the situation instead of filling in 6v6. */
function penaltyOn(plays: Play[], period: number, clock: string) {
  if (!clock) return true;
  const now = elapsed(period, clock);
  const length = (p: Play) => { const m = p.detail.match(/(\d+):(\d\d)/); return m ? Number(m[1]) * 60 + Number(m[2]) : 60; };
  const calls = plays.filter((p) => p.type === "penalty" && p.clock);
  return calls.some((p) => {
    const since = now - elapsed(p.period, p.clock);
    // Two on the same player at once are served one after the other.
    const total = calls.filter((x) => x.period === p.period && x.clock === p.clock && x.side === p.side && x.player === p.player).reduce((n, x) => n + length(x), 0);
    return since >= 0 && since <= total + 10;
  });
}
const LIVE = new Set(["faceoff", "goal", "shot", "turnover", "groundBall", "clear"]);
/** Who the play-by-play shows with the ball after a shot that didn't score. "" when it doesn't say. */
function ballAfter(p: Play, v: PossessionView, next?: PossessionView): ShotTags["after"] {
  if (v.plays.some((x) => x.order > p.order && x.side === p.side && LIVE.has(x.type))) return p.side as Side;
  if (v.plays.some((x) => x.order > p.order && (x.type === "shotClock" || (x.type === "penalty" && x.side === p.side)))) return "";
  if (v.pos.endHow && !/shot/i.test(v.pos.endHow.replace("Shot clock", ""))) return ""; // he said they lost it some other way
  if (next && next.pos.period === v.pos.period) return next.pos.side;
  return p.clock && seconds(p.clock) <= 5 ? "end" : ""; // any earlier and somebody probably got it
}

/** Every shot by one team: the official ones, plus any the coach found on film. Official plays are never changed. */
export function listShots(gameId: string, side: Side, views: PossessionView[], recs: Shot[]): ShotRow[] {
  const plays = views.flatMap((v) => v.plays);
  const home = new Map(views.flatMap((v, i) => v.plays.map((p) => [p.id, i] as const)));
  const live = new Map(recs.filter((r) => !r.deleted && r.side === side).map((r) => [r.id, r]));
  type Base = { id: string; period: number; clock: string; play?: Play; place: number };
  const bases: Base[] = [];
  let place = 0, known = "15:00", period = 0;
  const official = new Map(officialShots(gameId, plays).map((x) => [x.play.id, x.id]));
  for (const p of plays) {
    if (p.period !== period) { period = p.period; known = period > 4 ? "4:00" : "15:00"; }
    if (p.clock) known = p.clock;
    if ((p.type === "shot" || p.type === "goal") && p.side === side) bases.push({ id: official.get(p.id)!, period: p.period, clock: p.clock || known, play: p, place: ++place });
  }
  const used = new Set(bases.map((b) => b.id));
  for (const r of live.values()) if (!used.has(r.id) && (r.added || isTagged(r))) bases.push({ id: r.id, period: r.period, clock: r.clock, place: Infinity });
  let number = 0;
  return bases.sort((a, b) => a.period - b.period || seconds(b.clock) - seconds(a.clock) || (a.place === b.place ? 0 : a.place - b.place)).map((b): ShotRow => {
    const p = b.play, rec = live.get(b.id), tags = rec?.tags ?? {};
    const real = !rec?.notReal, i = p ? home.get(p.id)! : -1;
    const was = p ? shotWord(p) : "", result = tags.result || was;
    const t: ShotTags = {
      ...blankShot, shooter: p?.playerId ?? "", assist: p?.type === "goal" ? p.otherId : "",
      situation: p?.manUp ? "Man-up" : penaltyOn(plays, b.period, b.clock) ? "" : "6v6",
      after: p && result !== "Goal" ? ballAfter(p, views[i], views[i + 1]) : "",
      contested: tags.stick ? (tags.stick === "On his hands" ? "Contested" : "Not contested") : "", // the old stick question, by the coach's definition: someone on his gloves
      feet: tags.extras?.includes("On the run") ? "On the run" : "", // where it was tagged before it had its own question
      ...tags, result,
    };
    const names = { shooter: t.shooter ? "" : p?.player ?? "", assist: t.assist || p?.type !== "goal" ? "" : p.other };
    const missing = needs(t, names.shooter);
    const at = elapsed(b.period, b.clock), score: [number, number] = [0, 0];
    for (const g of plays) if (g.type === "goal" && g !== p && (p ? g.period < p.period || (g.period === p.period && g.order < p.order) : g.clock && elapsed(g.period, g.clock) < at)) score[g.side === "us" ? 0 : 1]++;
    const started = !!rec && isTagged(rec);
    return {
      id: b.id, number: real ? ++number : 0, side, period: b.period, clock: b.clock, source: p ? "sheet" : "film", official: was, names, t, score, real, started,
      done: real && started && !missing.length, missing,
      warnings: odd(t, p, was).filter((w) => !rec?.checked.includes(w.code)), rec,
    };
  });
}
export async function loadShots(gameId: string, side: Side = "us", d: StatsDB = db) {
  return listShots(gameId, side, await loadPossessions(gameId, d), await d.shots.where({ gameId }).toArray());
}

type Key = Pick<ShotRow, "id" | "side" | "period" | "clock" | "t">;
export const tagShot = (gameId: string, row: Key, change: (t: ShotTags) => Partial<ShotTags>, d: StatsDB = db, extra: Partial<Shot> = {}) =>
  saveTags("shots", { id: row.id, gameId, side: row.side, period: row.period, clock: row.clock } as { id: string }, row.t, change, d, extra);

/** Add one the official sheet doesn't have. Goals can't be added here, because the score comes from the official sheet. */
export async function addShot(gameId: string, side: Side, period: number, clock: string, shooter: string, result: string, d: StatsDB = db) {
  const id = filmShotId(); // never shares a name with one from the sheet
  await tagShot(gameId, { id, side, period, clock, t: blankShot }, () => ({ shooter, result }), d, { added: true });
  return { id, undo: removeAdded("shots", id, d) };
}

/* ---------- Stats ---------- */

export const assisted = (r: ShotRow) => r.t.assist !== NO_ASSIST && !!(r.t.assist || r.names.assist);
const goal = (r: ShotRow) => r.t.result === "Goal";
export const counts = {
  shooting: (r: ShotRow[]) => tally(r, goal),
  onGoal: (r: ShotRow[]) => tally(r, onGoal),
  contested: (r: ShotRow[]) => tally(r, (x) => x.t.contested === "Contested"),
  gotBack: (r: ShotRow[]) => tally(r, (x) => x.t.after === r[0]?.side, (x) => !goal(x) && !!x.t.after && x.t.after !== "end"),
};
/** From every real shot, tagged or not. */
export const BASIC: Stat<ShotRow>[] = [
  { id: "shooting", name: "Shooting %", what: "How often our shots went in.", how: "Goals ÷ shots. Blocked shots, pipes and wide shots count as shots.", why: "Shows if we're getting good looks and finishing them.", value: (r) => percent(counts.shooting(r)) },
  { id: "onGoal", name: "On-Goal %", what: "How often our shots made the goalie work.", how: "(Goals + saved shots) ÷ shots. Pipes, misses and blocks don't count as on goal.", why: "A shot that misses the cage can't go in.", value: (r) => percent(counts.onGoal(r)) },
  { id: "assisted", name: "Assisted Goal %", what: "How many of our goals came off a pass.", how: "Goals with an assist ÷ goals.", why: "Shows how much ball movement is making our goals.", value: (r) => percent(tally(r, assisted, goal)) },
];
/** From finished shots only, because they need your tags. */
export const FILM: Stat<ShotRow>[] = [
  { id: "contested", name: "Contested Shot %", what: "How often a defender was on the shooter's gloves.", how: "Contested shots ÷ shots. Contested means someone was on his gloves.", why: "Lower is better. A high number means we're forcing shots.", value: (r) => percent(counts.contested(r)) },
  { id: "feetSet", name: "Feet Set %", what: "How often the shooter had his feet set.", how: "Shots you marked feet set ÷ shots. The rest were on the run.", why: "Check it next to the Shooting % for each one to see which we finish better.", value: (r) => percent(tally(r, (x) => x.t.feet === "Feet set")) },
  { id: "aShots", name: "A Shot %", what: "How many of our shots were A shots.", how: "A shots ÷ shots you marked A or B. The coaches haven't defined A and B yet.", why: "Shows if we're getting the shots we want.", value: (r) => percent(tally(r, (x) => x.t.grade === "A shot", (x) => !!x.t.grade)) },
  { id: "gotBack", name: "Shots We Got Back", what: "When we shot and didn't score, how often we kept the ball.", how: "Shots we got back ÷ shots that didn't score. Left out: shots where the quarter ran out, and shots where nobody is marked as getting it.", why: "This is backing up the cage and chasing rebounds.", value: (r) => percent(counts.gotBack(r)) },
  { id: "inside", name: "Shots From 6 Yards or Closer", what: "How many of our shots came from 6 yards or closer.", how: "Shots from 6 yards or closer, in front of the cage ÷ shots.", why: "Closer looks usually go in more often.", value: (r) => percent(tally(r, (x) => place(x) === AREAS[0])) },
  { id: "distance", name: "Average Shot Distance", what: "How far out our usual shot is.", how: "Add up the yards from the cage on every shot, then divide by the number of shots. Shots you marked Nobody in goal are left out.", why: "A bigger number can mean we're settling for long shots. Check it next to Shooting %.", value: (r) => { const d = r.filter((x) => x.t.x !== null && !x.t.extras.includes("Empty net")).map((x) => yardsOut(x.t.x!, x.t.y!)); return d.length ? `${(d.reduce((a, b) => a + b, 0) / d.length).toFixed(1)} yards (${d.length} shots)` : "None yet"; } },
  { id: "manUp", name: "Man-Up Shooting %", what: "How often our man-up shots went in.", how: "Man-up goals ÷ man-up shots. This is shots, not man-up chances. If a penalty was on, the app needs the situation on that shot first.", why: "Shows if the man-up unit is finishing its looks.", value: (r) => { const n = r.filter((x) => !x.t.situation).length; return n ? `Not ready. ${n} ${n === 1 ? "shot needs" : "shots need"} a situation` : percent(tally(r, goal, (x) => x.t.situation === "Man-up")); } },
];
export const place = (r: ShotRow) => (r.t.x === null || r.t.y === null ? "" : area(r.t.x, r.t.y));
