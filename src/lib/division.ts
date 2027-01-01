import type { Play, Side } from "../types";
import { percent } from "./counts";
import { seconds } from "./playbyplay";
import { countTotals, flip, sum, type PossessionView } from "./possessions";
import { LOST, hadShot } from "./teamStats";

/**
 * Comparing a team with the rest of Division I. Every number comes from the play-by-play alone, and every team,
 * Denver included, is counted by the same rules here. Other teams' files hold only these counts, no player names.
 */
export const QUICK = 20;
export const KEYS = ["goals", "shots", "onGoal", "saves", "faceoffs", "groundBalls", "turnovers", "caused", "clearsGood", "clears", "assisted", "manUp",
  "possessions", "withShot", "lost", "possessionGoals", "afterFaceoff", "afterTimeout", "afterTurnover", "runs"] as const;
export type Counts = Record<(typeof KEYS)[number], number>;
export interface Sheet { us: Counts; them: Counts }

/** One game, counted for both teams. */
export function countGame(views: PossessionView[]): Sheet {
  const plays = views.flatMap((v) => v.plays), totals = countTotals(plays), of = (type: Play["type"]) => plays.filter((p) => p.type === type);
  const quick = { us: [0, 0, 0], them: [0, 0, 0] }, runs = { us: 0, them: 0 };
  /** A goal counts after the last faceoff (or team timeout) before it, in the same quarter. */
  const soon = (from: Play | undefined, goal: Play) => {
    const gap = from?.clock && goal.clock && from.period === goal.period ? seconds(from.clock) - seconds(goal.clock) : -1;
    return gap >= 0 && gap <= QUICK ? 1 : 0;
  };
  let faceoff: Play | undefined, timeout: Play | undefined, run = 0, last = "";
  for (const p of plays) {
    if (p.type === "faceoff") faceoff = p;
    if (p.type === "timeout" && p.side) timeout = p;
    if (p.type !== "goal" || !p.side) continue;
    quick[p.side][0] += soon(faceoff, p);
    quick[p.side][1] += soon(timeout, p);
    faceoff = timeout = undefined;
    run = p.side === last ? run + 1 : 1;
    last = p.side;
    if (run === 3) runs[p.side]++;
  }
  for (const v of views) {
    const goal = v.plays.find((p) => p.type === "goal" && p.side === v.pos.side);
    // A finished clear comes some time after they got the ball, so it can't show how quick the goal was.
    if (!goal?.clock || !v.startClock || v.startAbout || !["Turnover", "Failed clear", "Shot clock violation", "Penalty"].includes(v.start)) continue;
    const gap = seconds(v.startClock) - seconds(goal.clock);
    if (gap >= 0 && gap <= QUICK) quick[v.pos.side][2]++;
  }
  const side = (s: Side): Counts => {
    const t = totals[s], mine = views.filter((v) => v.pos.side === s && v.startClock !== "0:00"), goals = of("goal").filter((p) => p.side === s);
    return {
      goals: sum(t.goals), shots: sum(t.shots), onGoal: sum(t.onGoal), saves: sum(t.saves), faceoffs: sum(t.faceoffs), groundBalls: sum(t.groundBalls), turnovers: sum(t.turnovers),
      caused: of("turnover").filter((p) => p.side === flip(s) && !!p.other).length, clearsGood: sum(t.clearsGood), clears: sum(t.clears),
      assisted: goals.filter((p) => !!p.other).length, manUp: goals.filter((p) => p.manUp).length,
      possessions: mine.length, withShot: mine.filter(hadShot).length, lost: mine.filter((v) => LOST.includes(v.end)).length,
      possessionGoals: mine.filter((v) => v.plays.some((p) => p.type === "goal" && p.side === s)).length,
      afterFaceoff: quick[s][0], afterTimeout: quick[s][1], afterTurnover: quick[s][2], runs: runs[s],
    };
  };
  return { us: side("us"), them: side("them") };
}
export const swap = (g: Sheet): Sheet => ({ us: g.them, them: g.us });
const BLANK = () => Object.fromEntries(KEYS.map((k) => [k, 0])) as Counts;
/** Saved as plain lists in the order of KEYS, to keep the app small. */
export const pack = (c: Counts) => KEYS.map((k) => c[k]);
export const unpack = (n: number[]) => Object.fromEntries(KEYS.map((k, i) => [k, n[i]])) as Counts;

/** A number with what it was made from. `n` is null when there's nothing to divide by. */
interface Value { n: number | null; text: string }
export interface DivisionStat {
  id: string; group: string; name: string; what: string; how: string; why: string;
  /** False when a lower number is better. */
  high: boolean;
  /** How the Division I average is written. */
  show: (n: number) => string;
  value: (own: Counts, other: Counts, games: number) => Value;
  /** The same number for the other team, so it's left out of the winning table. */
  mirror?: boolean;
}
const one = (n: number) => n.toFixed(1), two = (n: number) => n.toFixed(2), pct = (n: number) => `${Math.round(100 * n)}%`;
type Pick = (own: Counts, other: Counts) => number;
const rate = (top: Pick, of: Pick) => ({ show: pct, value: (a: Counts, b: Counts) => { const c = { top: top(a, b), of: of(a, b) }; return { n: c.of ? c.top / c.of : null, text: percent(c) }; } });
const perGame = (f: Pick, show = one) => ({ show, value: (a: Counts, b: Counts, games: number) => { const t = f(a, b); return { n: games ? t / games : null, text: games === 1 ? String(t) : games ? `${show(t / games)} (${t} in ${games})` : "None yet" }; } });
/** Written like Season stats does: 0.26 (139 goals in 535). */
const perPossession = (top: Pick, of: Pick) => ({ show: two, value: (a: Counts, b: Counts) => { const t = top(a, b), n = of(a, b); return { n: n ? t / n : null, text: n ? `${two(t / n)} (${t} goals in ${n})` : "None yet" }; } });
const SPLIT = "A possession that starts at 0:00 is left out.";
const ANY = "Any goal inside the time counts, whoever won the faceoff. It uses the clock on the sheet, and overtime counts.";

export const DIVISION: DivisionStat[] = [
  { id: "dGoals", group: "Scoring", name: "Goals per Game", high: true, what: "Goals the team scored in a usual game.", how: "Goals ÷ games.", why: "The simplest look at the offense, but a fast game gives both teams more goals.", ...perGame((a) => a.goals) },
  { id: "dShots", group: "Scoring", name: "Shots per Game", high: true, what: "Shots the team took in a usual game.", how: "Shots ÷ games, from the official sheets.", why: "More shots usually means more time on offense and more second chances.", ...perGame((a) => a.shots) },
  { id: "dShooting", group: "Scoring", name: "Shooting %", high: true, what: "How many shots went in.", how: "Goals ÷ shots.", why: "In 2026, the team that shot the better percentage won more often than the team that took more shots.", ...rate((a) => a.goals, (a) => a.shots) },
  { id: "dOnGoal", group: "Scoring", name: "On-Goal %", high: true, what: "How many shots made the goalie work.", how: "(Goals + saves) ÷ shots.", why: "A shot that misses the cage can't go in.", ...rate((a) => a.onGoal, (a) => a.shots) },
  { id: "dAssisted", group: "Scoring", name: "Assisted Goal %", high: true, what: "How many goals came off a pass the sheet credits as an assist.", how: "Goals with an assist ÷ goals.", why: "Shows how much the offense scores by moving the ball.", ...rate((a) => a.assisted, (a) => a.goals) },
  { id: "dManUp", group: "Scoring", name: "Man-Up Goals per Game", high: true, what: "Goals the sheet marks as man-up.", how: "Man-up goals ÷ games. The sheets don't give a clean count of man-up chances, so this isn't a percentage.", why: "Shows how much scoring comes from the man-up.", ...perGame((a) => a.manUp) },
  { id: "dRuns", group: "Scoring", name: "Runs of 3 or More", high: true, what: "Times the team scored at least 3 goals in a row.", how: "Counted once per run, however long it gets. Runs can carry over a quarter.", why: "Runs are where leads come from. Good teams have more of them, so this also just shows who's good.", ...perGame((a) => a.runs) },
  { id: "dAllowed", group: "Defense", name: "Goals Allowed per Game", high: false, mirror: true, what: "Goals opponents scored in a usual game.", how: "Opponents' goals ÷ games.", why: "Lower is better.", ...perGame((_, b) => b.goals) },
  { id: "dShotsAllowed", group: "Defense", name: "Shots Allowed per Game", high: false, mirror: true, what: "Shots opponents took in a usual game.", how: "Opponents' shots ÷ games.", why: "Lower is better. A high number means the defense and goalie have a lot to do.", ...perGame((_, b) => b.shots) },
  { id: "dManUpAllowed", group: "Defense", name: "Man-Up Goals Allowed per Game", high: false, mirror: true, what: "Man-up goals opponents scored in a usual game.", how: "Opponents' goals marked man-up ÷ games. The sheets don't give a clean count of man-down chances, so this isn't a percentage.", why: "Lower is better. A high number can mean a weak man-down or too many penalties.", ...perGame((_, b) => b.manUp) },
  { id: "dSave", group: "Defense", name: "Save %", high: true, what: "How many shots on goal the goalies stopped.", how: "Saves ÷ the other team's shots on goal.", why: "The main goalie number.", ...rate((a) => a.saves, (_, b) => b.onGoal) },
  { id: "dGoalsPerAllowed", group: "Defense", name: "Opponents' Goals per Possession", high: false, mirror: true, what: "Opponents' goals for every time they had the ball. 0.26 means 26% of their possessions scored.", how: `Opponents' possessions with a goal ÷ their possessions. ${SPLIT}`, why: "Lower is better. It's a fairer look at a defense than goals allowed per game, because it doesn't depend on how fast the game was.", ...perPossession((_, b) => b.possessionGoals, (_, b) => b.possessions) },
  { id: "dForced", group: "Defense", name: "Opponents' Possessions Without a Shot", high: true, mirror: true, what: "How often the other team never got a shot off.", how: `Opponents' possessions with no shot ÷ their possessions. ${SPLIT}`, why: "Higher is better. These are stops the goalie never had to make.", ...rate((_, b) => b.possessions - b.withShot, (_, b) => b.possessions) },
  { id: "dPossessions", group: "Having the ball", name: "Possessions per Game", high: true, what: "How many times the team had the ball.", how: `Possessions ÷ games. ${SPLIT}`, why: "Compare it with the other team's in the same game. Having the ball more often is an edge. A high number by itself can just mean fast games.", ...perGame((a) => a.possessions) },
  { id: "dGoalsPer", group: "Having the ball", name: "Goals per Possession", high: true, what: "Goals for every time the team had the ball. 0.26 means 26% of possessions scored.", how: `Possessions with a goal ÷ possessions. ${SPLIT}`, why: "A fairer look at an offense than goals per game, because it doesn't depend on how fast the game was.", ...perPossession((a) => a.possessionGoals, (a) => a.possessions) },
  { id: "dNoShot", group: "Having the ball", name: "Possessions Without a Shot", high: false, what: "How often the team never got a shot off.", how: `Possessions with no shot ÷ possessions. ${SPLIT}`, why: "Lower is better. These trips never tested the goalie.", ...rate((a) => a.possessions - a.withShot, (a) => a.possessions) },
  { id: "dLost", group: "Having the ball", name: "Possessions Lost to a Turnover", high: false, what: "How often a possession ended with the ball given away.", how: `Possessions that ended in a turnover, failed clear, shot clock violation or a penalty on the team with the ball ÷ possessions. ${SPLIT}`, why: "Lower is better.", ...rate((a) => a.lost, (a) => a.possessions) },
  { id: "dFaceoff", group: "Winning the ball", name: "Faceoff Win %", high: true, what: "Faceoffs won, from the official sheets.", how: "Faceoff wins ÷ all faceoffs.", why: "Extra possessions. Winning faceoffs helps, but shooting and saves go with winning more.", ...rate((a) => a.faceoffs, (a, b) => a.faceoffs + b.faceoffs) },
  { id: "dGround", group: "Winning the ball", name: "Ground Ball Share", high: true, what: "Out of every ground ball, how many this team got.", how: "This team's ground balls ÷ both teams' ground balls.", why: "Loose balls turn into possessions.", ...rate((a) => a.groundBalls, (a, b) => a.groundBalls + b.groundBalls) },
  { id: "dTurnovers", group: "Winning the ball", name: "Turnovers per Game", high: false, what: "Times the team gave the ball away.", how: "Turnovers ÷ games.", why: "Lower is better.", ...perGame((a) => a.turnovers) },
  { id: "dCaused", group: "Winning the ball", name: "Caused Turnovers per Game", high: true, what: "Turnovers where the sheet names who on this team caused it.", how: "Caused turnovers ÷ games.", why: "Shows how much a defense takes the ball away. Each school's scorekeeper decides who gets credit, so small gaps don't mean much.", ...perGame((a) => a.caused) },
  { id: "dClearing", group: "Winning the ball", name: "Clearing %", high: true, what: "How often a clear worked.", how: "Good clears ÷ clear attempts.", why: "A failed clear is a free possession for the other team.", ...rate((a) => a.clearsGood, (a) => a.clears) },
  { id: "dRiding", group: "Winning the ball", name: "Riding %", high: true, mirror: true, what: "How often the team stopped the other team's clear.", how: "The other team's failed clears ÷ their clear attempts.", why: "Every failed clear is an extra possession.", ...rate((_, b) => b.clears - b.clearsGood, (_, b) => b.clears) },
  { id: "dAfterFaceoff", group: "Quick goals", name: `Goals Within ${QUICK} Seconds of a Faceoff`, high: true, what: "Goals right off a faceoff, per game.", how: `Goals scored ${QUICK} seconds or less after the last faceoff ÷ games. ${ANY}`, why: "A fast break off the faceoff. These are rare, so a few games can swing it.", ...perGame((a) => a.afterFaceoff, two) },
  { id: "dAfterFaceoffAllowed", group: "Quick goals", name: `Goals Allowed Within ${QUICK} Seconds of a Faceoff`, high: false, mirror: true, what: "Goals opponents scored right off a faceoff, per game.", how: `Opponents' goals ${QUICK} seconds or less after the last faceoff ÷ games. ${ANY}`, why: "Lower is better. These goals come before the defense is set.", ...perGame((_, b) => b.afterFaceoff, two) },
  { id: "dAfterTimeout", group: "Quick goals", name: `Goals Within ${QUICK} Seconds of a Timeout`, high: true, what: "Goals right after a timeout, per game.", how: `Goals scored ${QUICK} seconds or less after the last timeout, whichever team called it, ÷ games. Media timeouts don't count.`, why: "Shows who scores right out of a timeout. It isn't always a drawn-up play, because the other team may have called it or lost the ball. There are only a few a season.", ...perGame((a) => a.afterTimeout, two) },
  { id: "dAfterTimeoutAllowed", group: "Quick goals", name: `Goals Allowed Within ${QUICK} Seconds of a Timeout`, high: false, mirror: true, what: "Goals opponents scored right after a timeout, per game.", how: `Opponents' goals ${QUICK} seconds or less after the last timeout, whichever team called it, ÷ games. Media timeouts don't count.`, why: "Lower is better. There are only a few a season.", ...perGame((_, b) => b.afterTimeout, two) },
  { id: "dAfterTurnover", group: "Quick goals", name: `Goals Within ${QUICK} Seconds of Getting a Turnover`, high: true, what: "Goals right after getting the ball off the other team's mistake, per game.", how: `Goals scored ${QUICK} seconds or less after getting the ball off a turnover, failed clear, shot clock violation or penalty ÷ games. If the sheet lists a ground ball, the 20 seconds start there. In about 1 of every 4 goals after a turnover, the sheet doesn't show when they got the ball. Those aren't counted, so the real number is higher.`, why: "Shows some of the quick goals that come from the other team's mistakes. Breaks off a save aren't in here.", ...perGame((a) => a.afterTurnover, two) },
  { id: "dAfterTurnoverAllowed", group: "Quick goals", name: `Goals Allowed Within ${QUICK} Seconds of Losing the Ball`, high: false, mirror: true, what: "Goals opponents scored right after getting the ball off this team's mistake, per game.", how: `The same count as Goals Within ${QUICK} Seconds of Getting a Turnover, for the other team.`, why: "Lower is better. These are the turnovers that cost a goal right away.", ...perGame((_, b) => b.afterTurnover, two) },
];
/** How the page names it, so nobody has to guess which way is good. */
export const label = (s: DivisionStat) => (s.high ? s.name : `${s.name} (lower is better)`);
export const GROUP_NAMES = [...new Set(DIVISION.map((s) => s.group))];

const add = (list: Counts[]) => list.reduce((a, c) => { for (const k of KEYS) a[k] += c[k]; return a; }, BLANK());
/** One stat over a set of games. */
export const valueOf = (s: DivisionStat, games: Sheet[]) => s.value(add(games.map((g) => g.us)), add(games.map((g) => g.them)), games.length);
/** Where `n` would sit among the other teams. 1 is best. Ties share the better place. */
export const rankOf = (s: DivisionStat, n: number, others: number[]) => 1 + others.filter((o) => (s.high ? o > n + 1e-9 : o < n - 1e-9)).length;
export const average = (list: number[]) => list.reduce((a, b) => a + b, 0) / list.length;

/** How often the team that was better at this in a game won it. Ties in the stat are left out. */
export function betterWon(s: DivisionStat, games: Sheet[]) {
  let top = 0, of = 0;
  for (const g of games) {
    const a = s.value(g.us, g.them, 1).n, b = s.value(g.them, g.us, 1).n;
    if (a === null || b === null || Math.abs(a - b) < 1e-9) continue;
    of++;
    if ((a > b) === s.high ? g.us.goals > g.them.goals : g.them.goals > g.us.goals) top++;
  }
  return { top, of };
}
/** The winners' season and the losers' season, as if each were one team. */
export const winners = (games: Sheet[]) => games.map((g) => (g.us.goals > g.them.goals ? g : swap(g)));
export const ordinal = (n: number) => `${n}${n % 100 >= 11 && n % 100 <= 13 ? "th" : ["th", "st", "nd", "rd"][n % 10] ?? "th"}`;
