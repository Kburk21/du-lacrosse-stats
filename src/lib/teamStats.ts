import { COUNTS, type Game, type Play, type Side, type Totals } from "../types";
import { percent, tally } from "./counts";
import { db, type StatsDB } from "./db";
import { listFaceoffs, type FaceoffRow } from "./faceoffs";
import { loadPossessions } from "./gamePlays";
import { seconds } from "./playbyplay";
import { countTotals, flip, type PossessionView } from "./possessions";
import { listShots, type ShotRow } from "./shots";

/** Everything the season page needs from one game, loaded once. Shots and faceoffs include ones marked not real, so official counts stay whole. */
export interface GameData { game: Game; views: PossessionView[]; ours: ShotRow[]; theirs: ShotRow[]; faceoffs: FaceoffRow[] }

export async function loadGame(game: Game, d: StatsDB = db): Promise<GameData> {
  const views = await loadPossessions(game.id, d), shots = await d.shots.where({ gameId: game.id }).toArray();
  return {
    game, views,
    ours: listShots(game.id, "us", views, shots),
    theirs: listShots(game.id, "them", views, shots),
    faceoffs: listFaceoffs(game.id, views, await d.faceoffs.where({ gameId: game.id }).toArray()),
  };
}

/** One team's side of a set of games. "them" means every opponent added together. */
export interface Team {
  side: Side;
  /** Every possession, and the ones used in the rates (a possession that starts at 0:00 is left out, decision 10). */
  all: PossessionView[]; counted: PossessionView[];
  /** Official counts added up: [this team, the other team]. */
  own: Record<(typeof COUNTS)[number], number>; other: Record<(typeof COUNTS)[number], number>;
  shots: ShotRow[];
  caused: number;
}
const add = (list: Totals[]) => Object.fromEntries(COUNTS.map((c) => [c, list.reduce((n, t) => n + t[c].reduce((a, b) => a + b, 0), 0)])) as Team["own"];
const playsOf = (g: GameData) => g.views.flatMap((v) => v.plays);

export function team(games: GameData[], side: Side): Team {
  const all = games.flatMap((g) => g.views.filter((v) => v.pos.side === side));
  const totals = games.map((g) => countTotals(playsOf(g)));
  return {
    side, all, counted: all.filter((v) => v.startClock !== "0:00"),
    own: add(totals.map((t) => t[side])), other: add(totals.map((t) => t[flip(side)])),
    shots: games.flatMap((g) => (side === "us" ? g.ours : g.theirs)).filter((r) => r.real),
    // A turnover by the other team with a name on who caused it.
    caused: games.flatMap(playsOf).filter((p) => p.type === "turnover" && p.side === flip(side) && !!p.other).length,
  };
}

const own = (v: PossessionView) => v.plays.filter((p) => p.side === v.pos.side);
export const hadShot = (v: PossessionView) => own(v).some((p) => p.type === "shot" || p.type === "goal");
const goalsIn = (v: PossessionView) => own(v).filter((p) => p.type === "goal").length;
const shotsIn = (v: PossessionView) => own(v).filter((p) => p.type === "shot" || p.type === "goal").length;
export const LOST = ["Turnover", "Failed clear", "Shot clock violation", "Turnover on a penalty", "Penalty"];
/** Seconds from getting the ball to losing it, when the sheet (or the coach) gives both times. */
export const length = (v: PossessionView) => {
  if (!v.startClock || !v.endClock) return null;
  const n = seconds(v.startClock) - seconds(v.endClock);
  return n >= 0 ? n : null;
};
const clock = (s: number) => `${Math.floor(s / 60)}:${String(Math.round(s % 60)).padStart(2, "0")}`;
const per = (top: number, of: number, what: string) => (of ? `${(top / of).toFixed(2)} (${top} ${what} in ${of})` : "None yet");

export const blocked = (r: ShotRow) => r.t.result === "Blocked";

export interface TeamStat { id: string; name: string; what: string; how: string; why: string; value: (t: Team) => string }
const ZERO = "A possession that starts at 0:00 (ball at the horn) is left out.";

/** Possession numbers for Denver and for the other team. They come from the play-by-play plus your possession fixes, so nothing needs tagging. */
export const POSSESSION: TeamStat[] = [
  { id: "possessions", name: "Possessions", what: "How many times the team had the ball.", how: "A possession lasts until the other team gets the ball. A shot we get back is the same possession. Goals and the end of a quarter end it.", why: "Every rate below is out of this.", value: (t) => { const n = t.all.length - t.counted.length; return n ? `${t.all.length} (${n} started at 0:00, left out of the rates below)` : String(t.all.length); } },
  { id: "noShot", name: "Possessions Without a Shot", what: "How often we never got a shot off before losing the ball.", how: `Possessions with no shot at all ÷ possessions. A possession where we shot, got it back, then turned it over counts as having a shot. ${ZERO}`, why: "Lower is better on offense. These are trips that never tested the goalie.", value: (t) => percent(tally(t.counted, (v) => !hadShot(v))) },
  { id: "goalsPer", name: "Goals per Possession", what: "Goals for every time we had the ball. A goal ends the possession, so 0.26 also means 26% of possessions scored.", how: `Goals ÷ possessions. ${ZERO}`, why: "Compares games played at different speeds.", value: (t) => per(t.counted.reduce((n, v) => n + goalsIn(v), 0), t.counted.length, "goals") },
  { id: "shotsPer", name: "Shots per Possession", what: "How many shots we got each time we had the ball.", how: `Shots ÷ possessions. Shots we got back count, so it can be more than 1. ${ZERO}`, why: "More shots per trip means we're getting looks and backing up the cage.", value: (t) => per(t.counted.reduce((n, v) => n + shotsIn(v), 0), t.counted.length, "shots") },
  { id: "lost", name: "Possessions Lost to a Turnover", what: "How often a possession ended with the ball given away.", how: `Possessions that ended in a turnover, failed clear, shot clock violation or a penalty on the team with the ball ÷ possessions. ${ZERO}`, why: "Lower is better. Missed shots don't count as turnovers.", value: (t) => percent(tally(t.counted, (v) => LOST.includes(v.end))) },
  { id: "length", name: "Average Possession", what: "How long the team usually had the ball.", how: "Game clock from getting the ball to losing it, added up and divided by possessions with both times known. Possessions missing a time are left out.", why: "Shows the pace. Long possessions with few shots can mean we're stuck.", value: (t) => { const l = t.all.map(length).filter((n): n is number => n !== null); return l.length ? `${clock(l.reduce((a, b) => a + b, 0) / l.length)} (${l.length} of ${t.all.length} have both times)` : "None yet"; } },
];

/** The box score added up, with a few numbers built from it. */
export const TEAM: TeamStat[] = [
  { id: "teamShooting", name: "Shooting % (box score)", what: "Goals out of shots, from the official sheets.", how: "Goals ÷ shots.", why: "The headline number for finishing.", value: (t) => percent({ top: t.own.goals, of: t.own.shots }) },
  { id: "teamOnGoal", name: "On-Goal % (box score)", what: "How many shots made the goalie work.", how: "(Goals + saves) ÷ shots.", why: "A shot that misses the cage can't go in.", value: (t) => percent({ top: t.own.onGoal, of: t.own.shots }) },
  { id: "save", name: "Save %", what: "How many shots on goal our goalie stopped (or theirs, in the other column).", how: "Saves ÷ the other team's shots on goal.", why: "The main goalie number.", value: (t) => percent({ top: t.own.saves, of: t.other.onGoal }) },
  { id: "faceoffWin", name: "Faceoff Win % (box score)", what: "Faceoffs won, from the official sheets.", how: "Faceoff wins ÷ all faceoffs.", why: "Who gets the ball more often to start a possession.", value: (t) => percent({ top: t.own.faceoffs, of: t.own.faceoffs + t.other.faceoffs }) },
  { id: "groundBalls", name: "Ground Ball Share", what: "Out of every ground ball in the game, how many this team got.", how: "This team's ground balls ÷ both teams' ground balls.", why: "Effort and hustle in one number.", value: (t) => percent({ top: t.own.groundBalls, of: t.own.groundBalls + t.other.groundBalls }) },
  { id: "turnovers", name: "Turnovers", what: "Times the team gave the ball away, from the official sheets.", how: "Count of turnovers. Failed clears and shot clock violations are turnovers too. Missed shots never are.", why: "Lower is better.", value: (t) => String(t.own.turnovers) },
  { id: "caused", name: "Caused Turnovers", what: "Turnovers the other team made where the sheet names who on this team caused it.", how: "Count of turnovers with a player listed as causing them.", why: "Shows how much a defense takes the ball away instead of waiting for mistakes.", value: (t) => String(t.caused) },
  { id: "clearing", name: "Clearing %", what: "How often the team got the ball over midfield on a clear.", how: "Good clears ÷ clear attempts.", why: "A failed clear is a free possession for the other team.", value: (t) => percent({ top: t.own.clearsGood, of: t.own.clears }) },
  { id: "riding", name: "Riding %", what: "How often the team stopped the other team's clear.", how: "The other team's failed clears ÷ their clear attempts.", why: "Every failed clear is an extra possession.", value: (t) => percent({ top: t.other.clears - t.other.clearsGood, of: t.other.clears }) },
  { id: "blocked", name: "Shots That Got Blocked", what: "How many of the team's shots got blocked by a defender.", how: "Blocked shots ÷ shots, from the sheet plus fixes from film. In the other team's column, these are their shots that our defense blocked.", why: "A lot of blocks can mean shooting through a set defense without time and room.", value: (t) => percent(tally(t.shots, blocked)) },
  { id: "stepDown", name: "Blocked Shots With Feet Set", what: "Out of our shots that got blocked, how many were step downs (feet set).", how: "Blocked shots marked Feet set ÷ blocked shots with feet marked. It uses the feet answer you already tag on every shot.", why: "Shows if our shots get blocked more when we set our feet or when we shoot on the run.", value: (t) => { if (t.side === "them") return "We don't tag their shots"; const b = t.shots.filter(blocked), c = tally(b, (r) => r.t.feet === "Feet set", (r) => !!r.t.feet); return c.of ? percent(c) : `Not tagged yet (0 of ${b.length} blocked shots have feet marked)`; } },
  { id: "blockedFeet", name: "Blocked When Feet Set vs On the Run", what: "How often a shot got blocked, by whether the shooter's feet were set.", how: "Blocked shots ÷ shots, for feet set and for on the run, out of shots with feet marked.", why: "A step down gives the defense time to get a stick in the lane. This shows if that's costing us.", value: (t) => { if (t.side === "them") return "We don't tag their shots"; const f = (k: string) => percent(tally(t.shots, blocked, (r) => r.t.feet === k)); return `Feet set ${f("Feet set")}. On the run ${f("On the run")}`; } },
];

/** Goals and shooting by quarter, overtime together. */
export function byQuarter(games: GameData[]) {
  const q = (p: number) => (p > 4 ? "Overtime" : ["1st", "2nd", "3rd", "4th"][p - 1]);
  const rows = ["1st", "2nd", "3rd", "4th", "Overtime"].map((name) => {
    const plays = games.flatMap(playsOf).filter((p) => q(p.period) === name && (p.type === "goal" || p.type === "shot"));
    const side = (s: Side) => { const l = plays.filter((p) => p.side === s); return { goals: l.filter((p) => p.type === "goal").length, shots: l.length }; };
    return { name, us: side("us"), them: side("them") };
  });
  return rows.filter((r) => r.name !== "Overtime" || r.us.shots + r.them.shots > 0);
}

/** How each possession ended, for one team, as counts. */
export function endings(t: Team) {
  const name = (e: string) => (e === "Unknown" ? "Sheet doesn't say" : e);
  const m = new Map<string, number>();
  for (const v of t.all) m.set(name(v.end), (m.get(name(v.end)) ?? 0) + 1);
  return m;
}

export const plays = (g: GameData): Play[] => playsOf(g);
