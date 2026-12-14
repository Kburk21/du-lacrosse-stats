import { useRef, useState, type PointerEvent, type ReactNode } from "react";
import { CAGE } from "./lib/shots";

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
      <path className="lines" d="M10 0V35H50V0M5 35H55M5 15H27M33 15H55" />
      <circle className="lines" cx="30" cy="15" r="3" />
      <path className="cage" d="M29 15H31L30 12.7Z" />
      <text x="30" y="5" className="mark">X</text><text x="30" y="38.6" className="mark">Restraining line</text>
      {children}
      {dot && <><path className="cross" d={`M${LEFT} ${dot.y}H${LEFT + WIDE}M${dot.x} 0V${DEEP}`} /><circle className="spot" cx={dot.x} cy={dot.y} r="1.3" /></>}
    </svg>
  );
}

/** The nine boxes of the cage as the shooter sees it. */
export function Cage({ value, onPick, show }: { value?: string; onPick?: (c: string) => void; show?: (c: string) => ReactNode }) {
  return (
    <div className="cage-grid" role="group" aria-label="Spot in the cage">
      {CAGE.map((c) => onPick
        ? <button key={c} aria-label={c} aria-pressed={value === c} onClick={() => onPick(c)}>{show?.(c)}</button>
        : <div key={c} aria-label={c}>{show?.(c)}</div>)}
    </div>
  );
}

/** One shot on the chart. Filled = goal, ring = saved, X = missed, pipe or blocked. */
export function ShotDot({ x, y, result }: { x: number; y: number; result: string }) {
  if (result === "Goal") return <circle className="dot goal" cx={x} cy={y} r="0.85" />;
  if (result === "Saved") return <circle className="dot saved" cx={x} cy={y} r="0.75" />;
  return <path className="dot miss" d={`M${x - 0.6} ${y - 0.6}l1.2 1.2m0 -1.2l-1.2 1.2`} />;
}
