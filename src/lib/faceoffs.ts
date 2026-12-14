import type { Faceoff, FaceoffTags, Game, Play, Player, Side } from "../types";
import { db, inOrder, type StatsDB } from "./db";
import { applyChange, faceoffId, loadPossessions, officialFaceoffs, rosters } from "./gamePlays";
import { seconds } from "./playbyplay";
import { flip, type PossessionView } from "./possessions";

// These lists match the dropdowns in the DU FO Analysis sheet, so the export lines up.
export const CALLS = ["Colorado", "Kansas", "Montana", "Texas"] as const;
export const CALL_NOTE: Record<string, string> = { Colorado: "Base", Kansas: "Box", Montana: "Double Up", Texas: "Double Behind" };
export const MOVES = ["Clamp", "Rake", "Hand Grab", "Counter", "Shovel", "Reverse Shovel", "DTL", "Pinch and pop", "Jump", "Other"] as const;
/** Left and Right aren't in the sheet's list. The coach asked for them here. */
export const DIRECTIONS = ["Forward", "Back", "Left", "Right", "To wing", "Down the line", "To self"] as const;
export const OUTCOMES = ["Clean win", "Won clamp - lost exit", "Scrum won", "Scrum lost", "Lost clamp", "Beat clean", "Violation (us)", "Violation (opp)"] as const;
export const NEXT = ["Settled O", "Fast break for us", "Goal for", "FO Back Clear", "Settled D", "Fast break against", "Goal against", "Turnover", "Timeout"] as const;
export const WHO = ["FOGO", "Draw Wing", "Non-Draw Wing", "Wings", "Whole Unit", "Other"] as const;
export const WING_TAGS = ["40", "45", "50", "55", "60", "Friction/Travel", "Power", "Irish", "Foul on the wing", "Man-up", "Man-down"] as const;
export const NO_WING = "none";

export const blankTags: FaceoffTags = {
  fogo: "", theirFogo: "", draw: "", nonDraw: "", theirDraw: "", theirNonDraw: "", call: "", moves: [], theirMoves: [], first: "", direction: "",
  gbSide: "", gb: "", firstTry: "", chances: [], toAttack: "", outcome: "", next: "", on: "", won: "", wingTags: [], seconds: 0, notes: "",
};

export interface FaceoffRow {
  id: string;
  /** 1, 2, 3... through the game. 0 when it wasn't a real faceoff. */
  number: number;
  period: number; clock: string;
  /** sheet = on the official play-by-play. film = the coach found it on film. */
  source: "sheet" | "film";
  /** Who the official sheet (or the coach, for one it missed) says won it. */
  winner: Side | "";
  /** Who won it once his film fixes are counted. */
  filmWinner: Side | "";
  violation: Side | "";
  real: boolean;
  /** Score when it was taken, to help find it on film. */
  score: [number, number];
  /** What the coach tagged, with the official play filling anything not tagged yet. */
  t: FaceoffTags;
  rec?: Faceoff;
  /** FOGO names from the sheet, for anyone who isn't on a roster. */
  names: { us: string; them: string };
  started: boolean; done: boolean;
  missing: string[];
  warnings: { code: string; text: string }[];
  /** We scored on the possession that came right after it. */
  goalAfter: boolean;
}
export const isViolation = (t: FaceoffTags) => t.outcome.startsWith("Violation");

/** The same answer his sheet's Result column gives. */
export function result(t: FaceoffTags) {
  if (isViolation(t)) return t.outcome;
  if (!t.first || !t.toAttack) return "";
  return t.first === "Y" ? (t.toAttack === "Y" ? "Won both" : "Won move, lost ball") : t.toAttack === "Y" ? "Lost move, won ball" : "Lost both";
}

function needs(t: FaceoffTags) {
  const out: string[] = [];
  const need = (ok: unknown, what: string) => { if (!ok) out.push(what); };
  need(t.call, "wing call"); need(t.draw && t.nonDraw, "our wings");
  if (!isViolation(t)) {
    need(t.moves.length, "our move"); need(t.first, "first move"); need(t.direction, "direction");
    need(t.firstTry, "first try"); need(t.firstTry === "N/A" || t.toAttack !== "Y" || t.gb, "ground ball");
  }
  need(t.toAttack, "to our attack"); need(t.outcome, "how it ended"); need(t.next, "what it led to");
  return out;
}

/** Tags that don't fit together. They may be right, so the coach can say so. */
function odd(t: FaceoffTags) {
  const w: { code: string; text: string }[] = [];
  const add = (code: string, text: string) => w.push({ code: [code, t.toAttack, t.first, t.outcome, t.next].join(":"), text });
  if (t.toAttack === "N" && ["Settled O", "Fast break for us", "Goal for"].includes(t.next)) add("next", `You said it didn't get to our attack, but it led to "${t.next}". If they won it and gave it right back, that counts as Yes.`);
  if (t.toAttack === "Y" && ["Settled D", "Fast break against", "Goal against"].includes(t.next)) add("next", `You said it got to our attack, but it led to "${t.next}".`);
  if (t.first === "N" && ["Clean win", "Won clamp - lost exit"].includes(t.outcome)) add("first", `You said we lost the first move, but it ended "${t.outcome}".`);
  if (t.first === "Y" && ["Lost clamp", "Beat clean"].includes(t.outcome)) add("first", `You said we won the first move, but it ended "${t.outcome}".`);
  if (t.toAttack === "Y" && ["Won clamp - lost exit", "Scrum lost"].includes(t.outcome)) add("attack", `You said it got to our attack, but it ended "${t.outcome}".`);
  if (t.wingTags.includes("Foul on the wing") && !isViolation(t)) add("wingFoul", "You tagged a foul on the wing. A push or hold on the faceoff counts as a violation, so pick Ours or Theirs next to Violation.");
  if (t.draw && t.draw !== NO_WING && t.draw === t.nonDraw) add("wings", "The same player is tagged at both wings.");
  return w;
}

/** Answers that always go with how it ended, so he doesn't tap them twice. He can still change them. */
const GOES_WITH: Record<string, Partial<FaceoffTags>> = {
  "Clean win": { first: "Y" }, "Won clamp - lost exit": { first: "Y", toAttack: "N" },
  "Lost clamp": { first: "N" }, "Beat clean": { first: "N" }, "Scrum lost": { toAttack: "N" },
};
/** On a violation these are never up for debate. His sheet counts theirs as a won first move and ours as a lost one. */
const VIOLATION: Record<string, Partial<FaceoffTags>> = { "Violation (opp)": { first: "Y", toAttack: "Y" }, "Violation (us)": { first: "N", toAttack: "N" } };

const tagged = (r: Faceoff) => Object.values(r.tags).some((x) => (Array.isArray(x) ? x.length : x));

/** Every faceoff in the game: the official ones, plus ones the coach found on film. */
export function listFaceoffs(gameId: string, views: PossessionView[], recs: Faceoff[]): FaceoffRow[] {
  type Base = Pick<FaceoffRow, "id" | "period" | "clock" | "source" | "winner" | "violation" | "real"> & { play?: Play; view?: PossessionView };
  const bases: Base[] = [];
  const used = new Set<string>();
  const home = new Map(views.flatMap((v) => v.plays.map((p) => [p.id, v] as const)));
  for (const { id, play: p } of officialFaceoffs(gameId, views.flatMap((v) => v.plays))) {
    const v = home.get(p.id)!;
    const given = (v.pos.startHow === "Penalty" && v.plays.find((x) => x.type === "faceoff") === p) || v.pos.checked.includes("notFaceoff-" + p.id);
    used.add(id);
    bases.push({ id, period: p.period, clock: p.clock, source: "sheet", winner: p.side, violation: p.detail === "Violation" && p.side ? flip(p.side) : "", real: !given, play: p, view: v });
  }
  // Answered on the possession screen: the sheet left this one out.
  views.forEach((v, i) => {
    const how = v.pos.startHow;
    if (!how || v.plays.some((p) => p.type === "faceoff")) return;
    const prev = views[i - 1];
    const clock = prev?.pos.period === v.pos.period && prev.end === "Goal" ? prev.endClock : v.startClock;
    if (!clock) return;
    let n = 1;
    while (used.has(faceoffId(gameId, v.pos.period, clock, n))) n++;
    const id = faceoffId(gameId, v.pos.period, clock, n), real = how === "Faceoff win" || how === "Faceoff violation";
    // He changed his mind and it wasn't a faceoff. Keep it in the list only if it was already tagged.
    if (!real && !recs.some((r) => r.id === id && !r.deleted && tagged(r))) return;
    used.add(id);
    bases.push({ id, period: v.pos.period, clock, source: "film", winner: v.pos.side, violation: how === "Faceoff violation" ? flip(v.pos.side) : "", real, view: v });
  });
  // The possession going on when one he added was taken.
  const viewAt = (r: Faceoff) => views.filter((v) => v.pos.period === r.period && v.startClock && seconds(v.startClock) >= seconds(r.clock)).pop();
  const live = recs.filter((r) => !r.deleted);
  for (const r of live) if (!used.has(r.id) && (r.added || tagged(r))) bases.push({ id: r.id, period: r.period, clock: r.clock, source: "film", winner: r.winner, violation: r.violation, real: true, view: viewAt(r) });

  const goals = views.flatMap((v) => v.plays).filter((p) => p.type === "goal");
  const before = (b: Base, side: Side) => goals.filter((g) => g.side === side && (g.period < b.period || (g.period === b.period && seconds(g.clock) >= seconds(b.clock)))).length;
  const byId = new Map(live.map((r) => [r.id, r]));
  const place = (b: Base) => (b.view ? views.indexOf(b.view) : views.length);
  let number = 0;
  return bases.sort((a, b) => a.period - b.period || seconds(b.clock) - seconds(a.clock) || place(a) - place(b)).map((b): FaceoffRow => {
    const rec = byId.get(b.id), p = b.play, tags = rec?.tags ?? {};
    const outcome = tags.outcome ?? (b.violation ? (b.violation === "us" ? "Violation (us)" : "Violation (opp)") : "");
    const t: FaceoffTags = {
      ...blankTags, fogo: p?.playerId ?? "", theirFogo: p?.otherId ?? "",
      ...(p?.groundId && p.side ? { gbSide: p.side, gb: p.groundId } : {}),
      ...(outcome in VIOLATION ? { firstTry: "N/A", gbSide: "" as const, gb: "" } : GOES_WITH[outcome]),
      ...tags, outcome, ...VIOLATION[outcome],
    };
    const real = rec?.notReal === undefined ? b.real : !rec.notReal;
    const missing = needs(t);
    // If the sheet gave them the win but we ended up with it, ours is the next possession.
    const at = b.view ? views.indexOf(b.view) : -1;
    const after = at < 0 ? undefined : views[at].pos.side === "us" ? views[at] : views[at + 1];
    const goalAfter = after?.pos.side === "us" && after.pos.period === b.period && after.end === "Goal";
    const warnings = odd(t);
    const filmWinner: Side | "" = outcome === "Violation (us)" ? "them" : outcome === "Violation (opp)" ? "us" : t.won || b.winner;
    if (b.source === "sheet" && isViolation(t) && filmWinner !== b.winner) warnings.push({ code: "winner:" + outcome, text: `The official sheet gives this one to the team you say violated.` });
    if (t.next === "Goal for" && b.view && !goalAfter) warnings.push({ code: "goal", text: `You said it led to a goal for us, but the play-by-play has no Denver goal on that possession.` });
    return {
      id: b.id, number: real ? ++number : 0, period: b.period, clock: b.clock, source: b.source, winner: b.winner, violation: b.violation, real,
      score: [before(b, "us"), before(b, "them")], t, rec, names: { us: p?.player ?? "", them: p?.other ?? "" },
      filmWinner, started: !!rec && tagged(rec), done: !missing.length, missing,
      warnings: warnings.filter((w) => !rec?.checked.includes(w.code)),
      goalAfter,
    };
  });
}

export async function loadFaceoffs(gameId: string, d: StatsDB = db) {
  return listFaceoffs(gameId, await loadPossessions(gameId, d), await d.faceoffs.where({ gameId }).toArray());
}

const stamp = (old: Faceoff | undefined, patch: object) => {
  const when = { ...old?.when }, now = Date.now();
  for (const k of Object.keys(patch) as (keyof FaceoffTags)[]) when[k] = Math.max(now, (when[k] ?? 0) + 1);
  return inOrder(when);
};

type Key = Pick<FaceoffRow, "id" | "period" | "clock" | "winner" | "violation" | "t">;
/** Save tags on one faceoff. `change` gets what's there now, so quick taps can't overwrite each other. */
export async function tagFaceoff(gameId: string, row: Key, change: (t: FaceoffTags) => Partial<FaceoffTags>, d: StatsDB = db, extra: Partial<Faceoff> = {}) {
  const found = await d.faceoffs.get(row.id);
  const old = found && !found.deleted ? found : undefined;
  const tags = old?.tags ?? {};
  const patch = change({ ...row.t, ...tags });
  await applyChange({ faceoffs: [{
    id: row.id, gameId, period: row.period, clock: row.clock, winner: row.winner, violation: row.violation,
    checked: old?.checked ?? [], notReal: old?.notReal, added: old?.added, ...extra, tags: inOrder({ ...tags, ...patch }), when: stamp(old, patch),
  }] }, d);
  // Undo puts back only what this change touched, so a note typed since then is safe.
  return async () => {
    const now = await d.faceoffs.get(row.id);
    if (!now) return;
    const back: Record<string, unknown> = { ...now.tags };
    for (const k of Object.keys(patch) as (keyof FaceoffTags)[]) if (k in tags) back[k] = tags[k]; else delete back[k];
    const rec: Faceoff = { ...now, tags: inOrder(back), when: stamp(now, patch) };
    if ("notReal" in extra) rec.notReal = old?.notReal;
    if ("checked" in extra) rec.checked = old?.checked ?? [];
    await applyChange({ faceoffs: [rec] }, d);
  };
}

/** Add one the official sheet doesn't have. */
export async function addFaceoff(gameId: string, period: number, clock: string, winner: Side, violation: Side | "", d: StatsDB = db) {
  const taken = new Set((await loadFaceoffs(gameId, d)).map((r) => r.id));
  let n = 1;
  while (taken.has(faceoffId(gameId, period, clock, n))) n++;
  const id = faceoffId(gameId, period, clock, n);
  await tagFaceoff(gameId, { id, period, clock, winner, violation, t: blankTags }, () => ({}), d, { added: true });
  return { id, undo: async () => { const now = await d.faceoffs.get(id); if (now) await applyChange({ faceoffs: [{ ...now, deleted: true }] }, d); } };
}

/* ---------- Stats ---------- */

export interface Count { top: number; of: number }
export const percent = (c: Count) => (c.of ? `${Math.round((100 * c.top) / c.of)}% (${c.top} of ${c.of})` : "None yet");
const tally = (rows: FaceoffRow[], top: (r: FaceoffRow) => boolean, of: (r: FaceoffRow) => boolean = () => true): Count => {
  const all = rows.filter(of);
  return { top: all.filter(top).length, of: all.length };
};
const won = (r: FaceoffRow) => r.t.toAttack === "Y";
const move = (r: FaceoffRow) => r.t.first === "Y";
const earned = (r: FaceoffRow) => r.t.outcome !== "Violation (opp)";
const stolen = (r: FaceoffRow) => result(r.t) === "Lost move, won ball";
const gaveBack = (r: FaceoffRow) => result(r.t) === "Won move, lost ball";
export const counts = {
  toAttack: (r: FaceoffRow[]) => tally(r, won),
  first: (r: FaceoffRow[]) => tally(r, move),
  firstToAttack: (r: FaceoffRow[]) => tally(r, won, move),
  noVio: (r: FaceoffRow[]) => tally(r, won, earned),
};

export interface Stat { id: string; name: string; what: string; how: string; why: string; value: (rows: FaceoffRow[]) => string }
/** Every faceoff number in the app, with its plain explanation. `rows` are finished faceoffs. */
export const STATS: Stat[] = [
  { id: "toAttack", name: "Faceoff to Attack %", what: "How often we got the ball to our attack.", how: "Faceoffs that got to our attack ÷ all faceoffs. It counts if they won it, gave it right back, and we settled in. Violations count too: theirs as a yes, ours as a no.", why: "The main number. A win only helps if the offense gets the ball. Your sheet calls it Win %.", value: (r) => percent(counts.toAttack(r)) },
  { id: "noVio", name: "Win % Without Their Violations", what: "How often we got it to our attack when they didn't hand it to us on a violation.", how: "Take out every faceoff where they violated. Then divide the ones that got to our attack by the ones left.", why: "Shows what we earned, next to the main number.", value: (r) => percent(counts.noVio(r)) },
  { id: "first", name: "First Move %", what: "How often our FOGO won the first move.", how: "First moves won ÷ all faceoffs. Their violation counts as won, ours as lost.", why: "Judges the FOGO apart from the wings.", value: (r) => percent(counts.first(r)) },
  { id: "firstToAttack", name: "First Move to Attack %", what: "When we won the first move, how often it got to our attack.", how: "Won the first move and got it to our attack ÷ first moves won.", why: "A low number means the exit or the wings are the problem, not the FOGO's first move.", value: (r) => percent(counts.firstToAttack(r)) },
  { id: "gaveBack", name: "Won Move, Lost Ball %", what: "How often we won the first move but didn't get it to our attack.", how: "Those faceoffs ÷ all faceoffs. A violation is never counted as one of these.", why: "These are wins we gave back.", value: (r) => percent(tally(r, gaveBack)) },
  { id: "stole", name: "Lost Move, Won Ball %", what: "How often we lost the first move but still got it to our attack.", how: "Those faceoffs ÷ all faceoffs. A violation is never counted as one of these.", why: "This is wing effort and scrapping.", value: (r) => percent(tally(r, stolen)) },
  { id: "scrap", name: "Scrap Ratio", what: "Whether we steal more faceoffs than we give back.", how: "Lost Move, Won Ball % minus Won Move, Lost Ball %.", why: "Above zero means scrapping is helping us.", value: (r) => {
    if (!r.length) return "None yet";
    const a = r.filter(stolen).length, b = r.filter(gaveBack).length, n = Math.round((100 * (a - b)) / r.length);
    return `${n > 0 ? "+" : ""}${n}% (stole ${a}, gave back ${b}, of ${r.length})`;
  } },
  { id: "firstTry", name: "First Try on Ground Balls We Won", what: "When we got the ground ball, how often we got it on the first try.", how: "Our first-try pickups ÷ ground balls we picked up.", why: "A habit you can coach. It doesn't count ones we missed and they picked up.", value: (r) => percent(tally(r, (x) => x.t.firstTry === "Y", (x) => x.t.gbSide === "us" && (x.t.firstTry === "Y" || x.t.firstTry === "N"))) },
  { id: "goals", name: "Goals After Faceoff Wins", what: "How often we scored on the possession right after getting it to our attack.", how: "Goals on those possessions ÷ faceoffs that got to our attack.", why: "Shows if winning faceoffs turns into goals.", value: (r) => percent(tally(r, (x) => x.goalAfter, won)) },
  { id: "violations", name: "Violations", what: "Faceoffs given away on a violation, including a push or hold by a wing.", how: "Count them for each team.", why: "They're free possessions.", value: (r) => (r.length ? `Us ${r.filter((x) => x.t.outcome === "Violation (us)").length}, them ${r.filter((x) => !earned(x)).length}` : "None yet") },
];

/** The official box score number, and the same thing with the coach's film fixes. */
export function officialWins(rows: FaceoffRow[]) {
  return { official: tally(rows, (r) => r.winner === "us", (r) => r.source === "sheet"), film: tally(rows, (r) => r.filmWinner === "us", (r) => r.real && !!r.filmWinner) };
}

/** Who came up with the ball first, which is whose exit the direction describes. */
export const gotIt = (r: FaceoffRow): Side => r.t.gbSide || r.filmWinner || (r.t.toAttack === "Y" ? "us" : "them");

/** Split faceoffs into groups, biggest first. */
export function groups(rows: FaceoffRow[], key: (r: FaceoffRow) => string): { name: string; rows: FaceoffRow[] }[] {
  const m = new Map<string, FaceoffRow[]>();
  for (const r of rows) { const k = key(r); if (k) m.set(k, [...(m.get(k) ?? []), r]); }
  return [...m].map(([name, list]) => ({ name, rows: list })).sort((a, b) => b.rows.length - a.rows.length || (a.name < b.name ? -1 : 1));
}

/* ---------- Export ---------- */

export type Numbers = (playerId: string) => string;
export async function playerNumbers(game: Game, d: StatsDB = db): Promise<{ us: Player[]; them: Player[]; number: Numbers }> {
  const r = await rosters(game, d);
  const m = new Map([...r.us, ...r.them].map((p) => [p.id, p.number]));
  return { ...r, number: (id) => m.get(id) ?? "" };
}
/** One line, and never something the sheet would read as a formula. */
const clean = (s: string) => { const x = s.replace(/[\s ]+/g, " ").trim(); return /^[=+]/.test(x) ? "'" + x : x; };
const quarter = (n: number) => (n > 4 ? "OT" : String(n));

/** Columns A to V of his sheet, starting at row 3. W is a formula, so it's left alone. */
export function sheetRows(rows: FaceoffRow[], num: Numbers): string[][] {
  return rows.filter((r) => r.real).map((r) => [r, r.t] as const).map(([r, t]) => [
    quarter(r.period), String(r.number), num(t.fogo), num(t.draw), num(t.nonDraw), t.call, t.moves[0] ?? "",
    num(t.theirFogo), num(t.theirDraw), num(t.theirNonDraw), t.theirMoves[0] ?? "",
    t.first, t.chances.map(num).join(", "), t.gbSide === "us" ? num(t.gb) : "", t.gbSide === "them" ? num(t.gb) : "", t.firstTry,
    t.toAttack, !isViolation(t) && gotIt(r) === "them" ? t.direction : "", t.outcome, t.next, t.on, clean(t.notes),
  ]);
}
export const asTabs = (rows: string[][]) => rows.map((r) => r.join("\t")).join("\n");

const EXTRA = ["Qtr", "#", "Clock", "Score (DU-Opp)", "On the official sheet", "Official winner", "Winner on film", "All our moves in order", "All their moves in order", "Direction the ball came out", "Wing tags", "Seconds to win the ball", "Result"];
/** Everything the app tracks that his sheet has no column for. */
export function extraRows(rows: FaceoffRow[], them: string): string[][] {
  const team = (s: Side | "") => (s === "us" ? "Denver" : s ? them : "");
  return [EXTRA, ...rows.filter((r) => r.real).map((r) => [
    quarter(r.period), String(r.number), r.clock, r.score.join("-"), r.source === "sheet" ? "Yes" : "No, found on film", r.source === "sheet" ? team(r.winner) : "", team(r.filmWinner),
    r.t.moves.join(", "), r.t.theirMoves.join(", "), r.t.direction, r.t.wingTags.join(", "), r.t.seconds ? String(r.t.seconds) : "", result(r.t),
  ])];
}
export const asCsv = (rows: string[][]) => rows.map((r) => r.map((c) => (/[",\n]/.test(c) ? '"' + c.replace(/"/g, '""') + '"' : c)).join(",")).join("\r\n");
