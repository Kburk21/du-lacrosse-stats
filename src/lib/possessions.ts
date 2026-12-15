import { COUNTS, type OfficialTotals, type Play, type Player, type Possession, type Side, type Totals } from "../types";
import { seconds, type PlayByPlay, type RawPlay } from "./playbyplay";
import { findPlayer } from "./roster";

type New<T> = Omit<T, "updatedAt">;
export const flip = (s: Side): Side => (s === "us" ? "them" : "us");

/** These plays prove a team had the ball. Penalties, timeouts and goalie changes don't. */
const HAS_BALL = new Set(["faceoff", "goal", "shot", "turnover", "shotClock", "groundBall", "clear"]);
const isTurnover = (p?: { type: string }) => p?.type === "turnover" || p?.type === "shotClock";
const failedClear = (p?: { type: string; detail: string }) => p?.type === "clear" && p.detail === "Failed";

/**
 * Sort the plays into possessions. The rule: it stays one possession until the other team gets the ball.
 * A shot we get back is the same possession. A goal or the end of a quarter also closes it.
 */
export function groupPlays(plays: RawPlay[]): { side: Side; period: number; plays: RawPlay[] }[] {
  const out: { side: Side; period: number; plays: RawPlay[] }[] = [];
  let waiting: RawPlay[] = []; // things before the first possession of a quarter, like the goalies
  let cur: (typeof out)[number] | undefined;
  let over = false;
  for (const p of plays) {
    if (cur && cur.period !== p.period) { cur.plays.push(...waiting); waiting = []; cur = undefined; }
    if (!HAS_BALL.has(p.type) || !p.side) { (cur ? cur.plays : waiting).push(p); continue; }
    const balls = cur?.plays.filter((x) => HAS_BALL.has(x.type)) ?? [];
    const last = balls[balls.length - 1];
    // The sheet often lists one lost ball twice: a turnover plus a failed clear or a shot clock violation, in either order.
    const sameLoss = over && cur?.side === p.side && last?.type !== p.type && isTurnover(last) && (isTurnover(p) || failedClear(p));
    if (!cur || p.type === "faceoff" || cur.side !== p.side || (over && !sameLoss)) {
      cur = { side: p.side, period: p.period, plays: waiting };
      waiting = [];
      out.push(cur);
      over = false;
    }
    cur.plays.push(p);
    if (p.type === "goal" || isTurnover(p)) over = true;
  }
  cur?.plays.push(...waiting);
  return out;
}

/** Turn what was read into saved records for one game. The ids repeat, so importing on two devices can't make doubles. */
export function buildGame(gameId: string, pbp: PlayByPlay, us: Player[], them: Player[]) {
  const plays: New<Play>[] = [], possessions: New<Possession>[] = [];
  const id = (side: Side | "", name: string) => (side ? findPlayer(side === "us" ? us : them, name)?.id ?? "" : "");
  const count: Record<number, number> = {};
  groupPlays(pbp.plays).forEach((g) => {
    const n = possessions.filter((x) => x.period === g.period).length + 1;
    const possessionId = `pos-${gameId}-${g.period}-${n}`;
    possessions.push({ id: possessionId, gameId, period: g.period, order: n, side: g.side, startClock: "", checked: [] });
    for (const p of g.plays) {
      const order = (count[p.period] = (count[p.period] ?? 0) + 1);
      const s = p.side, o = s && flip(s);
      plays.push({
        ...p, id: `play-${gameId}-${p.period}-${order}`, gameId, possessionId, order,
        playerId: id(p.type === "faceoff" ? "us" : s, p.player),
        // An assist is a teammate. A save, a caused turnover or the other FOGO is an opponent.
        otherId: id(p.type === "faceoff" ? "them" : p.type === "goal" ? s : o, p.other),
        groundId: id(s, p.ground),
      });
    }
  });
  return { plays, possessions };
}

/** Names on the official sheet that aren't on either roster. */
export function missingPlayers(plays: New<Play>[]) {
  const out = { us: new Set<string>(), them: new Set<string>() };
  for (const p of plays) {
    if (!p.side) continue;
    const fo = p.type === "faceoff";
    if (p.player && !p.playerId) out[fo ? "us" : p.side].add(p.player);
    if (p.other && !p.otherId) out[fo ? "them" : p.type === "goal" ? p.side : flip(p.side)].add(p.other);
    if (p.ground && !p.groundId) out[p.side].add(p.ground);
  }
  return { us: [...out.us].sort(), them: [...out.them].sort() };
}

/** Our count of each official stat, by quarter. */
export function countTotals(plays: New<Play>[]): Record<Side, Totals> {
  const n = Math.max(4, ...plays.map((p) => p.period));
  const blank = () => Object.fromEntries(COUNTS.map((c) => [c, Array(n).fill(0)])) as Totals;
  const t = { us: blank(), them: blank() };
  for (const [i, p] of plays.entries()) {
    if (!p.side) continue;
    const next = plays[i + 1], mine = t[p.side], q = p.period - 1;
    if (p.type === "goal") { mine.goals[q]++; mine.shots[q]++; mine.onGoal[q]++; }
    if (p.type === "shot") { mine.shots[q]++; if (p.detail === "Saved") { mine.onGoal[q]++; if (p.other) t[flip(p.side)].saves[q]++; /* a team save isn't in the official saves */ } }
    // Sheets that say "Shot clock violation" count it as a turnover without writing a turnover line.
    // Sheets that say "30-second clock violation" only count the ones with a turnover line.
    if (p.type === "turnover" || (p.type === "shotClock" && /^shot clock/i.test(p.raw) && !(next?.type === "turnover" && next.side === p.side))) mine.turnovers[q]++;
    if (p.type === "clear") { mine.clears[q]++; if (p.detail === "Good") mine.clearsGood[q]++; }
    if (p.type === "groundBall" || (p.type === "faceoff" && p.ground)) mine.groundBalls[q]++;
    if (p.type === "faceoff") mine.faceoffs[q]++;
  }
  return t;
}
export const sum = (a: number[] = []) => a.reduce((x, y) => x + y, 0);
export const COUNT_LABEL: Record<(typeof COUNTS)[number], string> = {
  goals: "Goals", shots: "Shots", onGoal: "Shots on goal", saves: "Saves", turnovers: "Turnovers",
  clearsGood: "Good clears", clears: "Clear attempts", groundBalls: "Ground balls", faceoffs: "Faceoff wins",
};
/** Every official total next to ours. `where` lists the quarters that disagree. */
export function compareTotals(plays: New<Play>[], official: OfficialTotals) {
  const ours = countTotals(plays);
  return COUNTS.filter((c) => official.us[c] && official.them[c]).map((c) => ({
    label: COUNT_LABEL[c],
    ours: [sum(ours.us[c]), sum(ours.them[c])], official: [sum(official.us[c]), sum(official.them[c])],
    where: ours.us[c].map((_, q) => q + 1).filter((q) => (["us", "them"] as const).some((s) => ours[s][c][q - 1] !== (official[s][c]![q - 1] ?? 0))),
  }));
}

export interface ReviewItem {
  code: string; text: string;
  /** join = offer to join with the one before, between = or to add the other team's. time = type a time. start / end = pick what happened. */
  fix?: "join" | "between" | "time" | "start" | "end" | "secondFaceoff";
}
export const START_ANSWERS = ["Faceoff win", "Faceoff violation", "Ground ball", "Turnover", "Penalty", "Other"] as const;
export const END_ANSWERS = ["Turnover", "Failed clear", "Saved shot", "Missed shot", "Shot clock violation", "Penalty", "Other"] as const;
export interface PossessionView {
  pos: Possession; plays: Play[];
  /** 1, 2, 3... through the whole game. */
  number: number;
  start: string; end: string;
  /** Clock at each end, or "" when the sheet doesn't say. */
  startClock: string; endClock: string;
  /** True when the only time is a finished clear, so the ball was won a little before it. */
  startAbout: boolean;
  /** Where on the clock to look when there's no start time: [earliest, latest]. */
  look: [string, string];
  /** Score after this possession, if there was a goal in it. */
  score?: [number, number];
  /** No faceoff is on the sheet after the goal before this. */
  faceoffMissing: boolean;
  review: ReviewItem[];
}

const shotWord = (detail: string) =>
  detail === "Saved" ? "Saved shot" : detail === "Blocked" ? "Blocked shot" : /^hit /i.test(detail) ? "Shot off the pipe" : "Missed shot";

const openingClock = (period: number) => (period > 4 ? "4:00" : "15:00");

/** Everything the screen shows about each possession, worked out fresh from the plays. */
export function viewPossessions(possessions: Possession[], plays: Play[], name: Record<Side, string>): PossessionView[] {
  const list = possessions.filter((p) => !p.deleted).sort((a, b) => a.period - b.period || a.order - b.order || (a.id < b.id ? -1 : 1));
  const byPos = new Map<string, Play[]>();
  for (const p of plays.filter((p) => !p.deleted).sort((a, b) => a.order - b.order)) byPos.set(p.possessionId, [...(byPos.get(p.possessionId) ?? []), p]);
  const score: [number, number] = [0, 0];
  const views = list.map((pos, i): PossessionView => {
    const mine = byPos.get(pos.id) ?? [];
    for (const p of mine) if (p.type === "goal") score[p.side === "us" ? 0 : 1]++;
    return {
      pos, plays: mine, number: i + 1, start: "", end: "", startClock: "", endClock: "", startAbout: false, look: ["", ""],
      score: mine.some((p) => p.type === "goal") ? [...score] : undefined, faceoffMissing: false, review: [],
    };
  });
  const near = (i: number, step: number) => (views[i + step]?.pos.period === views[i].pos.period ? views[i + step] : undefined);

  // 1. How each one ended, and the time it ended if the sheet gives one.
  const lostAt: string[] = [];
  views.forEach((v, i) => {
    const next = near(i, 1), side = v.pos.side;
    let balls = v.plays.filter((p) => HAS_BALL.has(p.type) && p.side === side);
    // A good clear listed right after a turnover is a slip on the sheet, so it doesn't change how the possession ended.
    const n = balls.length;
    if (n > 1 && balls[n - 1].type === "clear" && balls[n - 1].detail === "Good" && isTurnover(balls[n - 2])) balls = balls.slice(0, -1);
    const last = balls[balls.length - 1], before = balls[balls.length - 2];
    const loss = [last, before].filter((p) => p && (isTurnover(p) || failedClear(p)));
    const violation = loss.find((p) => p.type === "shotClock"), failed = loss.find(failedClear);
    const penalty = v.plays.find((p) => p.type === "penalty" && p.side === side && (!last || p.order > last.order));
    let end = "Unknown", at = "";
    if (last?.type === "goal") { end = "Goal"; at = last.clock; }
    else if (last && (isTurnover(last) || failedClear(last))) {
      if (violation) { end = "Shot clock violation"; at = violation.clock; }
      else if (failed) { end = "Failed clear"; at = failed.clock; }
      else if (!last.player && penalty) { end = "Turnover on a penalty"; at = penalty.clock; }
      else { end = "Turnover"; at = last.clock; }
    } else if (!next) end = "End of quarter";
    else if (penalty && last?.detail !== "Saved" && next.pos.side !== side) { end = "Penalty"; at = penalty.clock; }
    else if (last?.type === "shot") { end = shotWord(last.detail); at = last.clock; }
    v.end = v.pos.endHow || end;
    lostAt[i] = at;
  });

  // 2. How and when each one started.
  views.forEach((v, i) => {
    const prev = near(i, -1);
    const balls = v.plays.filter((p) => HAS_BALL.has(p.type));
    const faceoff = balls[0]?.type === "faceoff" ? balls[0] : undefined;
    const won = faceoff?.side === v.pos.side;
    const first = balls.find((p) => p.clock);
    const changed = prev && prev.pos.side !== v.pos.side;
    v.faceoffMissing = !faceoff && prev?.end === "Goal" && v.pos.startHow !== "Penalty";
    v.start = v.pos.startHow ? v.pos.startHow
      : faceoff ? (won ? (faceoff.detail === "Violation" ? "Faceoff violation" : "Faceoff win") : "Unknown")
      : !prev ? "Start of quarter"
      : prev.end === "Goal" || !changed ? "Unknown"
      : prev.end === "Saved shot" ? "Save" : prev.end === "Turnover on a penalty" ? "Penalty"
      : prev.end === "Unknown" && balls[0]?.type === "groundBall" ? "Ground ball"
      : prev.end;

    if (v.pos.startClock) v.startClock = v.pos.startClock;
    else if (faceoff) v.startClock = faceoff.clock;
    else if (!prev) v.startClock = openingClock(v.pos.period);
    else if (prev.end === "Goal") v.startClock = lostAt[i - 1]; // the clock stops on a goal
    else if (changed && prev.end === "Shot clock violation" && lostAt[i - 1]) v.startClock = lostAt[i - 1];
    else if (balls[0]?.type === "groundBall" && balls[0].clock) v.startClock = balls[0].clock;
    else if (changed && lostAt[i - 1]) v.startClock = lostAt[i - 1];
    else if (first?.type === "clear" && first === balls[0]) { v.startClock = first.clock; v.startAbout = true; } // the sheet times a clear when it's finished
    // Anything else, like a first time that's a shot, would be too late. Leave it blank and ask.
  });

  // 3. When each one ended, where to look for missing times, and what to ask.
  let known = "", period = 0;
  views.forEach((v, i) => {
    const prev = near(i, -1), next = near(i, 1);
    const ownEnd = v.end === "Goal" || v.end === "Shot clock violation" ? lostAt[i] : "";
    v.endClock = ownEnd || (next ? next.startClock : "0:00");
    if (v.pos.period !== period) { period = v.pos.period; known = openingClock(period); }

    const us = name[v.pos.side], them = name[flip(v.pos.side)];
    const ask = (code: string, text: string, fix?: ReviewItem["fix"]) => { if (!v.pos.checked.includes(code)) v.review.push({ code, text, fix }); };
    const balls = v.plays.filter((p) => HAS_BALL.has(p.type));
    const faceoff = balls[0]?.type === "faceoff" ? balls[0] : undefined;
    const late = views.slice(i).filter((x) => x.pos.period === v.pos.period).flatMap((x) => [x === v ? "" : x.startClock, ...x.plays.map((p) => p.clock)]).find(Boolean) ?? "0:00";
    v.look = [known, late];

    // A time that goes up instead of down is wrong somewhere.
    let up = "";
    for (const c of [v.pos.startClock, ...v.plays.map((p) => p.clock)]) {
      if (!c) continue;
      if (seconds(c) > seconds(known)) up ||= `The clock goes from ${known} up to ${c} here. One of those times is wrong.`;
      else known = c;
    }

    if (!faceoff && !prev && !v.pos.startHow)
      ask("noFaceoffStart", `No faceoff is listed to start this quarter. ${us} may have kept the ball from a penalty, or the sheet may have left it out. Check the film.`, "start");
    else if (!faceoff && prev?.end === "Goal" && !v.pos.startHow) {
      const penalty = [...prev.plays, ...v.plays].some((p) => p.type === "penalty" && p.clock === prev.endClock);
      ask("noFaceoff", `No faceoff is listed after the ${prev.endClock} goal, and ${us} has the next play. ${penalty ? `There was also a penalty at that time, so ${us} may have been given the ball.` : "The sheet probably left it out."} Check the film: how did ${us} get the ball?`, "start");
    } else if (prev && prev.pos.side === v.pos.side && !faceoff && prev.end !== "Goal") {
      const slip = balls.length === 1 && balls[0].type === "clear" && balls[0].detail === "Good" && next && next.pos.side !== v.pos.side;
      if (slip) ask("sameTeam", `The sheet lists a ${us} clear at ${balls[0].clock}, right after ${us} lost the ball. That looks like a mistake on the sheet. If so, join it to the one before.`, "join");
      else ask("sameTeam", `${us} lost the ball, but the next play is also ${us}. If ${them} never had it, join these two. If ${them} did, add their possession in between.`, "between");
    }
    if (faceoff && prev && prev.end !== "Goal" && !v.pos.startHow) {
      const penalty = [...prev.plays, ...v.plays].find((p) => p.type === "penalty" && p.clock === faceoff.clock && p.side);
      ask("secondFaceoff", `There's a faceoff at ${faceoff.clock}, but no goal right before it. ${penalty ? `${name[penalty.side as Side]} was called for a penalty at that same time. ` : ""}Check the film: was there really a faceoff, or was ${us} just given the ball?`, "secondFaceoff");
    }
    if (faceoff && faceoff.side !== v.pos.side && !v.pos.startHow) ask("lostFaceoff", `The sheet says ${them} won this faceoff. How did ${us} get the ball?`, "start");
    if (v.end === "Unknown" && next && next.pos.side !== v.pos.side && !v.review.some((x) => x.code === "sameTeam")) {
      const last = v.plays.filter((p) => p.clock).pop(), then = next.plays.find((p) => HAS_BALL.has(p.type) && p.clock);
      ask("unknownEnd", last && then
        ? `${us}'s last play is at ${last.clock}, then ${them} has the ball at ${then.clock}. The sheet doesn't say how ${us} lost it.`
        : `How did ${us} lose the ball?`, "end");
    }
    if (v.plays.some((p) => (p.type === "shot" || p.type === "goal") && p.side && p.side !== v.pos.side))
      ask("otherTeam", `${them} has a shot in this ${us} possession. Split it, or change the team.`);
    // One question at a time: joining these two would answer the missing time too.
    if (!v.startClock && !v.review.some((x) => x.code === "sameTeam")) ask("noTime", `No time is listed for when ${us} got the ball. Look between ${v.look[0]} and ${v.look[1]}.`, "time");
    if (up) ask("clock", up, "time");
    for (const p of v.plays) if (p.type === "unknown") ask("unread-" + p.id, `I couldn't read this line: "${p.raw}"`);
    for (const p of v.plays) if (p.type === "shot" && !p.detail) ask("shot-" + p.id, `The sheet doesn't say what happened to ${p.player}'s shot.`);
  });
  return views;
}
