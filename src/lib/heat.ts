/** How far one shot's colour spreads, in yards. */
const SPREAD = 2.2;
export interface Heat { across: number; down: number; cells: number[] }

/** How thick the shots are in every part of the field: 0 = none close by, 1 = the busiest spot. */
export function heat(spots: { x: number; y: number }[], left: number, wide: number, deep: number, perYard = 2, raw = false): Heat {
  const across = wide * perYard, down = deep * perYard, cells = new Array<number>(across * down).fill(0);
  for (const s of spots)
    for (let j = 0; j < down; j++)
      for (let i = 0; i < across; i++) {
        const dx = left + (i + 0.5) / perYard - s.x, dy = (j + 0.5) / perYard - s.y, far = dx * dx + dy * dy;
        if (far < 9 * SPREAD * SPREAD) cells[j * across + i] += Math.exp(-far / (2 * SPREAD * SPREAD));
      }
  const top = Math.max(0, ...cells);
  if (raw) return { across, down, cells };
  return { across, down, cells: top ? cells.map((c) => c / top) : cells };
}

type Step = readonly [number, number, number, number, number];
/** Light to dark, with how see-through each step is. Red = didn't score, blue = goals (the app's colours). */
export const RED: readonly Step[] = [[0, 251, 226, 214, 0], [0.12, 247, 205, 188, 0.75], [0.4, 226, 130, 112, 0.85], [0.7, 183, 45, 55, 0.9], [1, 102, 8, 30, 0.95]];
export const BLUE: readonly Step[] = [[0, 222, 233, 250, 0], [0.12, 200, 218, 246, 0.75], [0.4, 112, 155, 222, 0.85], [0.7, 31, 95, 191, 0.9], [1, 12, 42, 110, 0.95]];
export const rampColor = (ramp: readonly Step[], n: number) => {
  const k = Math.max(1, ramp.findIndex((s) => n <= s[0])), a = ramp[k - 1], b = ramp[k], t = (n - a[0]) / (b[0] - a[0]);
  return [1, 2, 3, 4].map((i) => a[i] + (b[i] - a[i]) * t);
};
/**
 * Goals and shots that didn't score on one map: the red heat underneath, the blue goals heat on top.
 * Each is 0 to 1 on its own scale (darkest = its busiest spot), so where goals bunch up shows even though there are fewer of them.
 */
export function splitColors(goals: number[], misses: number[]): number[][] {
  return goals.map((g, i) => {
    const r = rampColor(RED, misses[i]), b = rampColor(BLUE, g), cover = b[3] * Math.min(1, g * 1.4); // blue paints over red, fully where goals are thick
    const a = cover + r[3] * (1 - cover);
    return a ? [0, 1, 2].map((k) => (b[k] * cover + r[k] * r[3] * (1 - cover)) / a).concat(a) : [0, 0, 0, 0];
  });
}
