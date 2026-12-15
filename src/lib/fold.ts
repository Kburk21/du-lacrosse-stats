import { CAGE, GOAL } from "./shots";

// The fold-up scout page: the field lies flat and a big cage stands up on the goal line.
// Yards, measured from the middle of the goal: x to the shooter's right, up off the ground, out toward midfield.
export type Spot = [x: number, up: number, out: number];
/** How we're looking at it, in degrees. Turn 0 is from behind the shooters, 180 from behind the cage. Tilt 0 is eye level, 90 straight down. */
export interface Look { turn: number; tilt: number }

/** The cage is drawn much bigger than real (2 yards), like on the paper scout, so you can read it. */
export const BIG = { wide: 22, high: 17 };
const FAR = 75, MIDDLE: Spot = [0, 5, 4];

export const onGround = (x: number, y: number): Spot => [x - GOAL.x, 0, y - GOAL.y];

/** Where a point lands on the screen, with y going down like the screen does. */
export function project([x, up, out]: Spot, { turn, tilt }: Look): [number, number] {
  const a = (turn * Math.PI) / 180, b = (tilt * Math.PI) / 180;
  const X = x - MIDDLE[0], U = up - MIDDLE[1], O = out - MIDDLE[2];
  const across = X * Math.cos(a) - O * Math.sin(a), near = X * Math.sin(a) + O * Math.cos(a);
  const size = FAR / (FAR - (U * Math.sin(b) + near * Math.cos(b)));
  return [across * size, -(U * Math.cos(b) - near * Math.sin(b)) * size];
}

/** The same, sized so the whole page fills a screen `w` by `h`, whichever way it's turned. */
export function fitted(look: Look, w: number, h: number) {
  const half = BIG.wide / 2 + 1, all = [onGround(5, 0), onGround(55, 0), onGround(5, 40), onGround(55, 40), [-half, BIG.high + 1, 0] as Spot, [half, BIG.high + 1, 0] as Spot, [-half, 0, 0] as Spot, [half, 0, 0] as Spot].map((p) => project(p, look));
  const xs = all.map((p) => p[0]), ys = all.map((p) => p[1]), left = Math.min(...xs), right = Math.max(...xs), top = Math.min(...ys), low = Math.max(...ys), k = Math.min(w / (right - left), h / (low - top));
  return (p: Spot): [number, number] => { const [x, y] = project(p, look); return [(x - (left + right) / 2) * k, (y - (top + low) / 2) * k]; };
}

/** Where shot number `i` of `n` to this box ends. We only know the box, so they're spread out inside it to keep them from stacking up. */
export function inBox(box: string, i: number, n: number): Spot {
  const at = CAGE.indexOf(box as never), col = at % 3, row = Math.floor(at / 3), w = BIG.wide / 3, h = BIG.high / 3;
  const r = Math.sqrt(i / n) * 0.42, a = i * 2.39996;
  return [(col - 1) * w + Math.cos(a) * r * w, BIG.high - (row + 0.5) * h + Math.sin(a) * r * h, 0];
}

/** The line from his spot to the cage. Shots from behind the goal line bend around the post, because the ball has to go in the front. */
export function path(from: Spot, to: Spot, steps = 16): Spot[] {
  const curve = (a: Spot, bend: Spot, b: Spot, t: number) => [0, 1, 2].map((j) => (1 - t) ** 2 * a[j] + 2 * (1 - t) * t * bend[j] + t * t * b[j]) as Spot;
  const half: Spot = [(from[0] + to[0]) / 2, (from[1] + to[1]) / 2, (from[2] + to[2]) / 2];
  const wide = Math.sign(from[0] || to[0] || 1) * (BIG.wide / 2 + 3), post: Spot = [wide, to[1] * 0.4, 0]; // just outside the post
  return Array.from({ length: steps + 1 }, (_, k) => {
    const t = k / steps;
    if (from[2] >= 0.5) return curve(from, half, to, t);
    return t <= 0.5 ? curve(from, [wide, to[1] * 0.1, from[2] / 2], post, t * 2) : curve(post, [wide, to[1] * 0.7, 8], to, t * 2 - 1);
  });
}
