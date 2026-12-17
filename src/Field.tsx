import { useMemo, useRef, useState, type PointerEvent, type ReactNode } from "react";
import { BLUE, RED, heat, rampColor, splitColors } from "./lib/heat";
import { CAGE, MISSES } from "./lib/shots";

// The part of the field shots come from: 50 yards wide and 40 yards out from the end line, with the cage at the top.
const LEFT = 5, WIDE = 50, DEEP = 40;
const keep = (n: number, low: number, high: number) => Math.round(Math.min(high, Math.max(low, n)) * 2) / 2;

/** Our half of the field in yards. Touch to drop the dot, slide to adjust it, and lift to save. */
export function Field({ spot, onSpot, children, label }: { spot?: { x: number; y: number } | null; onSpot?: (x: number, y: number) => void; children?: ReactNode; label: string }) {
  const box = useRef<SVGSVGElement>(null);
  const [moving, setMoving] = useState<{ x: number; y: number } | null>(null);
  const down = useRef({ x: 0, y: 0, at: 0 });
  const at = (e: PointerEvent) => {
    const r = box.current!.getBoundingClientRect();
    return { x: keep(LEFT + ((e.clientX - r.left) / r.width) * WIDE, LEFT, LEFT + WIDE), y: keep(((e.clientY - r.top) / r.height) * DEEP, 0, DEEP) };
  };
  const dot = moving ?? spot;
  return (
    <svg ref={box} className={onSpot ? "field-map live" : "field-map"} viewBox={`${LEFT} 0 ${WIDE} ${DEEP}`} role="img" aria-label={label}
      onPointerDown={onSpot && ((e) => { if (!e.isPrimary) return; e.currentTarget.setPointerCapture(e.pointerId); down.current = { x: e.clientX, y: e.clientY, at: Date.now() }; setMoving(at(e)); })}
      onPointerMove={onSpot && ((e) => { if (moving && e.isPrimary) setMoving(at(e)); })}
      onPointerUp={onSpot && ((e) => { if (!moving || !e.isPrimary) return; const p = at(e), d = down.current; setMoving(null); if (Date.now() - d.at < 250 && Math.hypot(e.clientX - d.x, e.clientY - d.y) > 40) return; /* a quick swipe is someone trying to scroll */ onSpot(p.x, p.y); })}
      onPointerCancel={onSpot && (() => setMoving(null))}>
      <rect x={LEFT} y="0" width={WIDE} height={DEEP} className="grass" />
      <Guides />
      <path className="lines" d="M10 0V35H50V0M5 35H55M5 15H27M33 15H55" />
      <circle className="lines" cx="30" cy="15" r="3" />
      <path className="cage" d="M29 15H31L30 12.7Z" />
      <text x="30" y="5" className="mark">X</text><text x="30" y="38.6" className="mark">Restraining line</text>
      {children}
      {dot && <><path className="cross" d={`M${LEFT} ${dot.y}H${LEFT + WIDE}M${dot.x} 0V${DEEP}`} /><circle className="spot" cx={dot.x} cy={dot.y} r="1.3" /></>}
    </svg>
  );
}

/*
 * Light blue guide lines, drawn under the men's lines (coach asked, Dec 17, 2026).
 * Women's markings (NFHS girls rules, Rule 1, Diagram 3): everything is measured from the center of the goal line,
 * which sits 5 yards behind our goal line on a shared field. Goal circle 2.6 m. The 8-meter arc is 10.6 m from that center (8 m from the circle),
 * closed by straight lines from the circle at 45 degrees, with hash marks every 4 m and two on the goal line extended.
 * The 12-meter fan is a half circle 14.6 m from the center, closed along the goal line extended.
 * Football lines assume our 110-yard field sits in the middle of a 120-yard football field: midfield is the 50,
 * our goal line is the 10, the restraining line is the 30. College hashes are 40 feet apart.
 */
/** Women's goal line: 5 yards behind ours (their goals 90 yards apart, ours 80), as on a shared college field. Coach: "the women's crease is behind the men's crease." */
const M = 1 / 0.9144, GX = 30, GY = 10;
const out = (r: number, deg: number) => { const a = (deg * Math.PI) / 180; return `${(GX + r * Math.sin(a)).toFixed(2)} ${(GY + r * Math.cos(a)).toFixed(2)}`; };
const CIRCLE = 2.6 * M, ARC = 10.6 * M, FAN = 14.6 * M, TICK = 0.17;
const arcTicks = [0, 4, -4, 8, -8].map((m) => (m / 10.6) * (180 / Math.PI)).map((d) => `M${out(ARC - TICK, d)}L${out(ARC + TICK, d)}`).join("");
const WOMEN = [
  `M${out(CIRCLE, -45)}L${out(ARC, -45)}A${ARC} ${ARC} 0 0 0 ${out(ARC, 45)}L${out(CIRCLE, 45)}`, // 8-meter arc
  arcTicks, `M${GX - ARC} ${GY - TICK}V${GY + TICK}M${GX + ARC} ${GY - TICK}V${GY + TICK}`,
  `M${GX - CIRCLE} ${GY}H${GX - FAN}A${FAN} ${FAN} 0 0 0 ${GX + FAN} ${GY}H${GX + CIRCLE}`, // 12-meter fan
].join("");
const HASH = 20 / 3; // college hash marks: 40 feet apart, so 6.67 yards each side of the middle
const YARDS = Array.from({ length: 8 }, (_, i) => 5 + i * 5);
const FOOTBALL = YARDS.map((y) => `M${LEFT} ${y}H${LEFT + WIDE}`).join("") +
  Array.from({ length: DEEP }, (_, y) => y).filter((y) => y % 5).map((y) => `M${GX - HASH - 0.35} ${y}h.7M${GX + HASH - 0.35} ${y}h.7M${LEFT} ${y}h.7M${LEFT + WIDE - 0.7} ${y}h.7`).join("");
/** Football's numbers count down to its goal line, which is 10 yards behind ours. */
const yardNumber = (y: number) => y - 5;

export function Guides() {
  return <g className="guides" aria-hidden="true">
    <path d={FOOTBALL} />
    {YARDS.filter((y) => yardNumber(y) % 10 === 0 && yardNumber(y) > 0).map((y) => [GX - 18.7, GX + 18.7].map((x) => <text key={`${x}-${y}`} x={x} y={y}>{yardNumber(y)}</text>))}
    <circle cx={GX} cy={GY} r={CIRCLE} /><path d={WOMEN} /><path d={`M${GX - 1} ${GY}H${GX + 1}L${GX} ${GY - 2.3}Z`} />
  </g>;
}

/** One colour, light to dark: darker means more shots from there. */
export const heatColor = (n: number) => rampColor(RED, n);
/**
 * The heat map, drawn over the field. `tone`: red (the old one-colour map), blue (goals only),
 * or split, where goals are blue and shots that didn't score are red on the same map.
 */
export function HeatLayer({ spots, tone = "red" }: { spots: { x: number; y: number; goal?: boolean }[]; tone?: "red" | "blue" | "split" }) {
  const key = tone + spots.map((s) => `${s.x},${s.y},${s.goal ? 1 : 0}`).join(" ");
  const url = useMemo(() => {
    if (!spots.length) return "";
    const h = heat(spots, LEFT, WIDE, DEEP), c = document.createElement("canvas"), g = c.getContext("2d");
    c.width = h.across; c.height = h.down;
    if (!g) return "";
    const part = (goal: boolean) => { const list = spots.filter((s) => !!s.goal === goal); return list.length ? heat(list, LEFT, WIDE, DEEP).cells : h.cells.map(() => 0); };
    const colors = tone === "split" ? splitColors(part(true), part(false)) : h.cells.map((n) => rampColor(tone === "blue" ? BLUE : RED, n));
    const img = g.createImageData(h.across, h.down);
    colors.forEach(([r, gr, b, a], i) => img.data.set([r, gr, b, a * 255], i * 4));
    g.putImageData(img, 0, 0);
    return c.toDataURL();
  }, [key]);
  return url ? <><image href={url} x={LEFT} y="0" width={WIDE} height={DEEP} preserveAspectRatio="none" /><Guides /><path className="lines" d="M10 0V35H50V0M5 35H55M5 15H27M33 15H55" /><circle className="lines" cx="30" cy="15" r="3" /><path className="cage" d="M29 15H31L30 12.7Z" /></> : null;
}

/** The same colours as the field's heat map, with white writing on the dark ones. */
const shadeBox = (n: number) => { const [r, g, b] = heatColor(0.12 + 0.88 * n); return { background: `rgb(${[r, g, b].map(Math.round).join(" ")})`, color: n > 0.45 ? "#fff" : undefined }; };

/** The nine boxes of the cage as the shooter sees it, with the misses around the outside. `off` greys out spots that don't fit the result. */
export function Cage({ value, onPick, show, off, shade, goalsOnly }: { /** Just the nine boxes: for goals, which can't miss. */ goalsOnly?: boolean; /** 0 to 1, how dark to colour a box. */ shade?: (c: string) => number; value?: string; onPick?: (c: string) => void; show?: (c: string) => ReactNode; off?: (c: string) => boolean }) {
  const cell = (c: string, className?: string, text?: string) => onPick
    ? <button key={c} className={className} aria-label={c} aria-pressed={value === c} disabled={off?.(c) && value !== c} onClick={() => onPick(c)}>{text}</button>
    : <div key={c} className={className} aria-label={c} style={shade?.(c) ? shadeBox(shade(c)) : undefined}>{text && <small>{text}</small>}{show?.(c)}</div>;
  return (
    goalsOnly ? <div className="goal-area only" role="group" aria-label="Where the goal went in"><div className="cage-grid">{CAGE.map((c) => cell(c))}</div></div> :
    <div className="goal-area" role="group" aria-label="Where the shot went">
      {cell(MISSES[0], "wide high", "Missed high")}{cell(MISSES[1], "wide", "Left")}
      <div className="cage-grid">{CAGE.map((c) => cell(c))}</div>
      {cell(MISSES[2], "wide", "Right")}
    </div>
  );
}

/** One shot on the chart. Filled = goal, ring = saved, X = missed, pipe or blocked. */
export function ShotDot({ x, y, result }: { x: number; y: number; result: string }) {
  if (result === "Goal") return <circle className="dot goal" cx={x} cy={y} r="0.85" />;
  if (result === "Saved") return <circle className="dot saved" cx={x} cy={y} r="0.75" />;
  return <path className="dot miss" d={`M${x - 0.6} ${y - 0.6}l1.2 1.2m0 -1.2l-1.2 1.2`} />;
}
