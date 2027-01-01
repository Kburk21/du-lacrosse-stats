import { DIVISION, average, rankOf, swap, unpack, valueOf, type DivisionStat, type Sheet } from "./division";

export interface Row extends Sheet { id: string; season: number; date: string; label: string }
export const US = "Denver", YEAR = 2026;
const files = Object.values(import.meta.glob("../data/division-2026/*.json", { eager: true, import: "default" })) as { team: string; games: { date: string; opponent: string; us: number[]; them: number[] }[] }[];
export const GAMES = files.flatMap((f) => f.games.map((g) => ({ team: f.team, them: g.opponent, date: g.date, sheet: { us: unpack(g.us), them: unpack(g.them) } as Sheet })));
/** Denver's 2026 games as the sheets have them, read from the other side of each opponent's file. */
export const SEASONS = new Map<string, Row[]>([
  ...files.map((f): [string, Row[]] => [f.team, GAMES.filter((g) => g.team === f.team).map((g) => ({ ...g.sheet, id: `${g.team} ${g.date}`, season: YEAR, date: g.date, label: `vs. ${g.them}` }))]),
  [US, GAMES.filter((g) => g.them === US).map((g) => ({ ...swap(g.sheet), id: `${US} ${g.date}`, season: YEAR, date: g.date, label: `vs. ${g.team}` }))],
]);

export interface Standing { s: DivisionStat; mine: { n: number | null; text: string }; avg: string; rank: number; tied: boolean }
/** Every stat for these games next to the other teams' seasons. Rank 0 means there's nothing to rank. */
export function standing(team: string, games: Sheet[]): Standing[] {
  const others = [...SEASONS].filter(([name]) => name !== team).map(([, g]) => g);
  return DIVISION.map((s) => {
    const mine = valueOf(s, games), rest = others.map((g) => valueOf(s, g).n).filter((n): n is number => n !== null);
    return { s, mine, avg: s.show(average(rest)), rank: mine.n === null ? 0 : rankOf(s, mine.n, rest), tied: mine.n !== null && rest.some((n) => Math.abs(n - mine.n!) < 1e-9) };
  });
}
export const TOTAL = SEASONS.size;
/** These say how a team plays, not how well: pace, and passing or dodging to score. */
export const STYLE_ONLY = ["dPossessions", "dAssisted"];
/** Top or bottom quarter, best or worst first. Quick goals are too rare, so they don't count either. */
export function standouts(list: Standing[]) {
  const ranked = list.filter((x) => x.rank && x.s.group !== "Quick goals" && !STYLE_ONLY.includes(x.s.id));
  return { best: ranked.filter((x) => x.rank <= TOTAL / 4).sort((a, b) => a.rank - b.rank), worst: ranked.filter((x) => x.rank > (TOTAL * 3) / 4).sort((a, b) => b.rank - a.rank) };
}
