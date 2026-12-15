import { COUNTS, type CountName, type Game, type Play, type Player, type Side } from "../types";
import { NO_WING, gotIt, isViolation, result, type FaceoffRow } from "./faceoffs";
import { countTotals, sum } from "./possessions";
import { UNSURE, assisted, onGoal, place, yardsOut, type ShotRow } from "./shots";

// Rows for the coach's DU Lacrosse Stats Google Sheet. The column order must match the Games and Faceoff Data tabs.

/** Names the game in both tabs, so it has to come out the same every time. Two games with one team get different dates. */
export const gameLabel = (opponent: string, date: string) =>
  `${opponent}, ${new Date(date + "T12:00:00").toLocaleDateString("en-US", { month: "short", day: "numeric" })}`;

/** One line, and never something the sheet would read as a formula. */
const clean = (s: string) => { const x = s.replace(/[\s ]+/g, " ").trim(); return /^[=+]/.test(x) ? "'" + x : x; };
export const asTabs = (rows: string[][]) => rows.map((r) => r.map(clean).join("\t")).join("\n");

const ORDER: CountName[] = ["goals", "shots", "onGoal", "saves", "turnovers", "groundBalls", "clearsGood", "clears", "faceoffs"];
export const GAME_COLUMNS = 3 + COUNTS.length * 2;
/** One line for the Games tab. Uses the official totals, or the play-by-play's own count if only the plays were pasted in. */
export function gameLine(game: Game, opponent: string, plays: Play[]): string[] {
  const ours = countTotals(plays);
  const total = (s: Side, c: CountName) => String(sum(game.official?.[s][c] ?? ours[s][c]));
  return [gameLabel(opponent, game.date), game.date, opponent, ...ORDER.flatMap((c) => [total("us", c), total("them", c)])];
}

export const FACEOFF_COLUMNS = 38;
/** One line per faceoff for the Faceoff Data tab. */
export function faceoffLines(rows: FaceoffRow[], game: Game, opponent: string, players: Player[]): string[][] {
  const who = new Map(players.map((p) => [p.id, `#${p.number} ${p.name}`]));
  const name = (id: string) => (id === NO_WING ? "Nobody" : who.get(id) ?? "");
  const pair = (a: string, b: string) => (name(a) && name(b) ? `${name(a)} and ${name(b)}` : name(a) || name(b));
  const yes = (s: string) => (s === "Y" ? "Yes" : s === "N" ? "No" : s);
  const side = (s: Side | "") => (s === "us" ? "DU" : s ? "Opponent" : "");
  return rows.filter((r) => r.real).map((r) => {
    const t = r.t;
    return [
      gameLabel(opponent, game.date), opponent, r.period > 4 ? "OT" : String(r.period), String(r.number), r.clock, String(r.score[0]), String(r.score[1]), r.done ? "Yes" : "No",
      name(t.fogo) || r.names.us, name(t.theirFogo) || r.names.them, t.call, pair(t.draw, t.nonDraw), t.moves[0] ?? "", t.theirMoves[0] ?? "",
      yes(t.first), yes(t.toAttack), t.outcome, isViolation(t) ? (t.outcome === "Violation (us)" ? "DU" : "Opponent") : "", t.next,
      t.out || t.direction ? side(gotIt(r)) : "", t.out || t.direction, side(t.gbSide), name(t.gb), yes(t.firstTry), t.toAttack ? (r.goalAfter ? "Yes" : "No") : "",
      t.moves.join(", "), t.theirMoves.join(", "), t.chances.map(name).join(", "), pair(t.theirDraw, t.theirNonDraw), t.wingTags.join(", "), t.seconds ? String(t.seconds) : "", t.on,
      r.source === "sheet" ? "Yes" : "No", r.source === "sheet" ? side(r.winner) : "", side(r.filmWinner), result(t), t.notes, t.theirMoves[1] ?? "",
    ];
  });
}

export const SHOT_COLUMNS = 34;
/** One line per shot for the Shot Data tab. The Team column leaves room for the other team's shots later. */
export function shotLines(rows: ShotRow[], game: Game, opponent: string, players: Player[]): string[][] {
  const who = new Map(players.map((p) => [p.id, `#${p.number} ${p.name}`]));
  const name = (id: string, fallback = "") => who.get(id) ?? fallback;
  return rows.filter((r) => r.real).map((r) => {
    const t = r.t, has = (x: string) => (t.extras.includes(x) ? "Yes" : "");
    return [
      gameLabel(opponent, game.date), opponent, r.period > 4 ? "OT" : String(r.period), String(r.number), r.clock, String(r.score[0]), String(r.score[1]), r.done ? "Yes" : "No",
      r.side === "us" ? "DU" : "Opponent", name(t.shooter, r.names.shooter), t.result, onGoal(r) ? "Yes" : "No", t.result === "Goal" && assisted(r) ? name(t.assist, r.names.assist) : "", name(t.before),
      place(r), t.x === null ? "" : yardsOut(t.x, t.y!).toFixed(1), t.x === null ? "" : String(t.x), t.y === null ? "" : String(t.y), t.cage === UNSURE ? "" : t.cage, t.how, t.arm, t.contested,
      has("Bounce"), t.feet, t.grade, has("Inside finish"), has("Empty net"), t.setting, t.situation, t.result === "Goal" ? "" : t.after === "end" ? "Quarter ended" : t.after ? (t.after === r.side ? "Shooting team" : "Defense") : "",
      r.source === "sheet" ? "Yes" : "No", r.official, t.notes, t.hand,
    ];
  });
}
