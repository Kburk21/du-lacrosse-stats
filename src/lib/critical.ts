import type { Play, Side } from "../types";
import { tally, type Count } from "./counts";
import { seconds } from "./playbyplay";
import { flip, type PossessionView } from "./possessions";

/**
 * Critical Moment Theorem (the coach's, Jan 1, 2027). Three goal plus/minuses and who wins the first possession after a timeout.
 * Overtime is left out. The windows never overlap: the start of the 3rd quarter counts once, with the starts of halves.
 */
export type Quality = "start" | "end" | "quarter" | "timeout";
export const QUALITIES: { id: Quality; name: string; when: string }[] = [
  { id: "start", name: "First 4 minutes of halves", when: "First 4:00 of the 1st and 3rd" },
  { id: "end", name: "Last 4 minutes of halves", when: "Last 4:00 of the 2nd and 4th" },
  { id: "quarter", name: "First 3 minutes of quarters", when: "First 3:00 of the 2nd and 4th" },
  { id: "timeout", name: "First possession after a timeout", when: "Ours and theirs, not media" },
];
/** `from` and `to` are the quarter's own clock, counting down. A goal right on either line counts. */
export const WINDOWS: { id: string; quality: Quality; period: number; from: string; to: string; minutes: number; say: string }[] = [
  { id: "0–4", quality: "start", period: 1, from: "15:00", to: "11:00", minutes: 4, say: "1st quarter, first 4:00" },
  { id: "15–18", quality: "quarter", period: 2, from: "15:00", to: "12:00", minutes: 3, say: "2nd quarter, first 3:00" },
  { id: "26–30", quality: "end", period: 2, from: "4:00", to: "0:00", minutes: 4, say: "2nd quarter, last 4:00" },
  { id: "30–34", quality: "start", period: 3, from: "15:00", to: "11:00", minutes: 4, say: "3rd quarter, first 4:00" },
  { id: "45–48", quality: "quarter", period: 4, from: "15:00", to: "12:00", minutes: 3, say: "4th quarter, first 3:00" },
  { id: "56–60", quality: "end", period: 4, from: "4:00", to: "0:00", minutes: 4, say: "4th quarter, last 4:00" },
];
export const WINDOW_MINUTES = WINDOWS.reduce((n, w) => n + w.minutes, 0);

export interface Score { us: number; them: number }
export const net = (s: Score) => s.us - s.them;
export const addUp = (list: Score[]): Score => list.reduce((a, b) => ({ us: a.us + b.us, them: a.them + b.them }), { us: 0, them: 0 });
export const signed = (n: number) => (n > 0 ? `+${n}` : n < 0 ? `−${-n}` : "0");

export const windowOf = (p: { period: number; clock: string }) => !p.clock ? undefined
  : WINDOWS.find((w) => w.period === p.period && seconds(p.clock) <= seconds(w.from) && seconds(p.clock) >= seconds(w.to));

/** One possession that came out of a timeout, and who won it. */
export interface TimeoutPlay { period: number; clock: string; caller: Side; ball: Side; end: string; winner: Side;
  /** True when the sheet skips who had the ball in between, so film could change the point. */
  check: boolean }

const BALL = new Set(["faceoff", "goal", "shot", "turnover", "shotClock", "groundBall", "clear"]);
const ends = (p?: Play) => !!p && (p.type === "goal" || p.type === "turnover" || p.type === "shotClock" || (p.type === "clear" && p.detail === "Failed"));

/** Which possession was played right after this timeout. */
function after(views: PossessionView[], i: number, t: Play): { view: PossessionView; unsure: boolean } | undefined {
  const v = views[i], balls = v.plays.filter((p) => BALL.has(p.type)), next = views[i + 1];
  const before = balls.filter((p) => p.order < t.order), last = before[before.length - 1];
  const later = balls.filter((p) => p.order > t.order), more = later.length > 0;
  // After a lost ball the sheet can list the same loss twice. Anything else later means they really kept it, like two possessions the coach joined.
  const playedOn = later.some((p) => ["faceoff", "goal", "shot", "groundBall"].includes(p.type));
  const penalty = !more && v.end === "Penalty" && v.plays.some((p) => p.type === "penalty" && p.side === v.pos.side && p.order < t.order);
  // The ball was still theirs if that possession goes on, or if nothing had ended it and they called the timeout. Only the team with the ball can call one while play is live.
  const same = ends(last) ? playedOn : !penalty && (more || !before.length || t.side === v.pos.side);
  const found = same ? v : next;
  // A quarter that ran out first leaves nothing to win.
  if (!found || found.pos.period !== v.pos.period || (found !== v && found.startClock === "0:00")) return undefined;
  // They shot, called timeout, and the sheet shows nothing more from them: they may have kept it, or the other team may have had it all along.
  return { view: found, unsure: same && !more && last?.type === "shot" };
}

/** Every possession after a team timeout in regulation. Two timeouts in one possession count once, under the last one called. `none` counts timeouts with no possession after them. */
export function timeoutPlays(views: PossessionView[]): { plays: TimeoutPlay[]; none: number } {
  const found = new Map<PossessionView, TimeoutPlay>();
  let none = 0;
  views.forEach((v, i) => {
    for (const t of v.plays) {
      if (t.type !== "timeout" || !t.side || t.period > 4) continue;
      const hit = after(views, i, t);
      if (!hit) { none++; continue; }
      const play = hit.view;
      const ball = play.pos.side, scored = play.plays.some((p) => p.type === "goal" && p.side === ball);
      found.set(play, { period: t.period, clock: t.clock, caller: t.side, ball, end: play.end, winner: scored ? ball : flip(ball), check: hit.unsure || play.review.some((r) => r.code === "sameTeam") });
    }
  });
  return { plays: [...found.values()], none };
}

/** A goal counts as scored in a close game when neither team led by more than this before it. */
export const CLOSE = 3;

export interface Critical {
  /** Goals in each window, in the order of WINDOWS. */
  windows: Score[];
  /** The same, but only goals scored while the game was within CLOSE goals. */
  close: Score[];
  /** Goals in regulation outside every window. */
  rest: Score;
  timeouts: TimeoutPlay[]; none: number;
  /** Every possession each team had and how many scored, the same way Season stats counts them (not ones that start at 0:00). */
  trips: Record<Side, Count>;
  final: Score;
}
export function critical(views: PossessionView[]): Critical {
  const goals = views.flatMap((v) => v.plays).filter((p) => p.type === "goal" && p.side);
  const count = (list: Play[]): Score => ({ us: list.filter((p) => p.side === "us").length, them: list.filter((p) => p.side === "them").length });
  const close = goals.filter((_, i) => Math.abs(net(count(goals.slice(0, i)))) <= CLOSE);
  const { plays, none } = timeoutPlays(views);
  const trips = (side: Side) => tally(views.filter((v) => v.pos.side === side && v.startClock !== "0:00"), (v) => v.plays.some((p) => p.type === "goal" && p.side === side));
  return {
    windows: WINDOWS.map((w) => count(goals.filter((p) => windowOf(p) === w))),
    close: WINDOWS.map((w) => count(close.filter((p) => windowOf(p) === w))),
    rest: count(goals.filter((p) => p.period <= 4 && !windowOf(p))),
    timeouts: plays, none, trips: { us: trips("us"), them: trips("them") }, final: count(goals),
  };
}
export const timeoutScore = (list: TimeoutPlay[]): Score => ({ us: list.filter((t) => t.winner === "us").length, them: list.filter((t) => t.winner === "them").length });
/** One game's score in one of the four parts. */
export const quality = (c: Critical, q: Quality): Score => q === "timeout" ? timeoutScore(c.timeouts) : addUp(c.windows.filter((_, i) => WINDOWS[i].quality === q));

/** How many of the four moments were won in one game. */
export const momentsWon = (c: Critical) => QUALITIES.filter((q) => net(quality(c, q.id)) > 0).length;

/** Goals in the three time moments, and all four moments added up (each timeout possession is a point). */
export const goalMargin = (c: Critical) => net(addUp(c.windows));
export const fourMargin = (c: Critical) => goalMargin(c) + net(timeoutScore(c.timeouts));

/** Each game once, even when both teams' seasons are in the list. */
export function onceEach<T extends { team: string; them: string; date: string }>(games: T[]): T[] {
  const seen = new Set<string>();
  return games.filter((g) => { const key = [g.date, ...[g.team, g.them].sort()].join("|"); return !seen.has(key) && !!seen.add(key); });
}
/** Of the games where either team was ahead by `n` (or more), how many that team won. */
export function aheadWon(cs: Critical[], margin: (c: Critical) => number, n: number, exactly = false): Count {
  const list = cs.filter((c) => { const m = Math.abs(margin(c)); return m > 0 && (exactly ? m === n : m >= n); });
  return tally(list, (c) => Math.sign(margin(c)) === Math.sign(net(c.final)));
}

/** Our record, like "5–1", in the games that pass. */
export const record = (games: Critical[]) => { const w = games.filter((g) => net(g.final) > 0).length; return games.length ? `${w}–${games.length - w}` : "No games"; };

/**
 * Is this window's plus/minus further from our usual than chance normally puts it?
 * `minutes` and `played` are added up over the same games. Usual = our regulation plus/minus spread evenly over every minute played. The swing chance normally allows is about 2 times the square root of the goals in the window.
 */
export const usualFor = (minutes: number, all: Score, played: number) => (played ? (net(all) * minutes) / played : 0);
export function standsOut(s: Score, minutes: number, all: Score, played: number): "better" | "worse" | "" {
  const goals = s.us + s.them, usual = usualFor(minutes, all, played);
  if (goals < 5) return "";
  const gap = net(s) - usual;
  return Math.abs(gap) < 2 * Math.sqrt(goals) ? "" : gap > 0 ? "better" : "worse";
}

/** For the Glossary. */
export const CRITICAL_STATS = [
  { id: "criticalPlusMinus", name: "Critical moment plus/minus", what: "Our goals minus theirs in the minutes the theorem says decide games. When another team is picked, it's that team's goals minus their opponents'.", how: "Game minutes 0–4, 15–18, 26–30, 30–34, 45–48 and 56–60, from the official goal times. A goal right on the line counts. Overtime is left out.", why: "Shows whether we start and finish halves and quarters well, and which stretch hurts us." },
  { id: "criticalTimeouts", name: "First possession after a timeout", what: "Who won the first possession after our timeouts and theirs.", how: "The team with the ball gets a point if it scores. If not, the defense gets the point. It lasts until the other team gets the ball, so a shot we get back is still going. Media timeouts and overtime don't count.", why: "Shows how well we use a timeout. Stops are more common than goals, so look at our ball and their ball separately." },
  { id: "criticalClose", name: "Plus/minus while close", what: "Plus/minus in a stretch, counting only goals that came while the game was still close.", how: "Counts a goal only if neither team led by more than 3 just before it.", why: "Late goals in a game that's already decided can make a stretch look better or worse than it was." },
  { id: "criticalPer60", name: "Plus/minus per 60 minutes", what: "How much a team outscores its opponents, stretched to a full game's worth of minutes.", how: "Goals minus opponents' goals, divided by the minutes counted, times 60.", why: "Lets you compare the 22 critical minutes with the other 38 fairly." },
  { id: "criticalNumber", name: "The number to hit", what: "+4 in the four critical moments added together. In the 232 games from 2026 in the app, teams that finished at +4 or more won 109 of 118.", how: "Add up a team's goals minus the opponent's goals in the six stretches, plus timeout possessions won minus lost. Then count how often the team that was ahead by that much won the game. A goal right after a timeout can count as both. Each game counts once.", why: "Gives the team one simple target. It doesn't mean those minutes matter more: the same lead in the rest of the game wins just as often, and teams can win without reaching +4." },
  { id: "criticalUsual", name: "Compared with usual", what: "Whether one stretch of the game is different from how we normally play.", how: "Usual is what our full-game plus/minus would give in that many minutes. It stands out when the gap is bigger than luck normally explains. The more goals scored, the bigger the gap has to be. It needs at least 5 goals.", why: "Goals bounce around by luck. This keeps a small run from looking like a trend." },
];
