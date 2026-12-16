import { useEffect, useMemo, useRef, useState } from "react";
import { BIG, fitted, inBox, onGround, path, type Look, type Spot } from "./lib/fold";
import { plural } from "./ui";

export interface FoldShot { id: string; x: number; y: number; box: string; goal: boolean; who: string; about: string }
const VIEWS: [string, Look][] = [["Folded page", { turn: 0, tilt: 24 }], ["Eye level", { turn: 0, tilt: 7 }], ["From the side", { turn: 55, tilt: 18 }], ["Behind the cage", { turn: 180, tilt: 22 }], ["Overhead", { turn: 0, tilt: 80 }]];
const FLY = 900, HOLD = 450; // thousandths of a second for each shot when playing

/** The paper scout, folded up: the field lies flat, the cage stands, and a line joins where each shot came from to where it went. */
export function Fold({ shots }: { shots: FoldShot[] }) {
  const [look, setLook] = useState<Look>(VIEWS[0][1]), [on, setOn] = useState(""), [zoom, setZoom] = useState(1), [play, setPlay] = useState<{ i: number; t: number } | null>(null);
  const box = useRef<SVGSVGElement>(null), drag = useRef<{ x: number; y: number; look: Look; moved: boolean } | null>(null), glide = useRef(0);
  const key = shots.map((s) => `${s.id}${s.x},${s.y}${s.box}${s.goal}`).join();

  const lines = useMemo(() => {
    const seen = new Map<string, number>(), total = new Map<string, number>();
    for (const s of shots) total.set(s.box, (total.get(s.box) ?? 0) + 1);
    return shots.map((s) => { const i = seen.get(s.box) ?? 0; seen.set(s.box, i + 1); return { s, pts: path(onGround(s.x, s.y), inBox(s.box, i, total.get(s.box)!)) }; });
  }, [key]);
  useEffect(() => { setPlay(null); setOn(""); }, [key]);
  useEffect(() => () => cancelAnimationFrame(glide.current), []);

  const goTo = (to: Look) => {
    cancelAnimationFrame(glide.current);
    const from = look, turn = nearest(look.turn, to.turn), start = performance.now();
    const step = (now: number) => {
      const t = Math.min(1, Math.max(0, (now - start) / 450)), e = t * t * (3 - 2 * t);
      setLook({ turn: from.turn + (turn - from.turn) * e, tilt: from.tilt + (to.tilt - from.tilt) * e });
      if (t < 1) glide.current = requestAnimationFrame(step);
    };
    glide.current = requestAnimationFrame(step);
  };

  const playing = play !== null;
  useEffect(() => {
    if (!playing) return;
    let id = 0; const start = performance.now();
    const step = (now: number) => {
      const ms = Math.max(0, now - start), i = Math.floor(ms / (FLY + HOLD));
      if (i >= lines.length) { setPlay(null); return; }
      setPlay({ i, t: Math.min(1, (ms % (FLY + HOLD)) / FLY) });
      id = requestAnimationFrame(step);
    };
    id = requestAnimationFrame(step);
    return () => cancelAnimationFrame(id);
  }, [playing, lines]);

  const whole = fitted(look, VB[2] - 4, VB[3] - 3), [cx, cy] = whole([0, BIG.high / 2, 2]), pull = 1 - (zoom - 1) / (ZOOMS[ZOOMS.length - 1] - 1);
  /** Zooming in closes in on the cage. */
  const see = (p: Spot): [number, number] => { const [x, y] = whole(p); return [(x - cx) * zoom + cx * pull, (y - cy) * zoom + cy * pull]; };
  const flat = (p: Spot) => see(p).map((n) => n.toFixed(2)).join(" ");
  const draw = (pts: Spot[], close = false) => `M${pts.map(flat).join("L")}${close ? "Z" : ""}`;
  const g = (x: number, y: number) => onGround(x, y);
  const { wide, high } = BIG, half = wide / 2;
  const crease = Array.from({ length: 33 }, (_, i) => g(30 + 3 * Math.cos((i / 16) * Math.PI), 15 + 3 * Math.sin((i / 16) * Math.PI)));
  const word = (p: Spot, text: string) => { const [x, y] = see(p); return <text x={x} y={y} className="mark">{text}</text>; };

  const at = play ? play.i : lines.findIndex((l) => l.s.id === on), chosen = play ? lines[play.i]?.s : lines[at]?.s;
  const step = (d: number) => { setPlay(null); setOn(lines[at < 0 ? (d > 0 ? 0 : lines.length - 1) : (at + d + lines.length) % lines.length].s.id); };
  const tap = (cx: number, cy: number) => {
    const r = box.current!.getBoundingClientRect(), k = Math.max(VB[2] / r.width, VB[3] / r.height); // same scale both ways, centred
    const x = VB[0] + VB[2] / 2 + (cx - r.left - r.width / 2) * k, y = VB[1] + VB[3] / 2 + (cy - r.top - r.height / 2) * k;
    let best = "", near = 22 * k;
    for (const { s, pts } of lines) {
      const p = pts.map((q) => see(q));
      for (let i = 1; i < p.length; i++) {
        const [ax, ay] = p[i - 1], [bx, by] = p[i], l = (bx - ax) ** 2 + (by - ay) ** 2, t = l ? Math.min(1, Math.max(0, ((x - ax) * (bx - ax) + (y - ay) * (by - ay)) / l)) : 0;
        const d = Math.hypot(x - ax - t * (bx - ax), y - ay - t * (by - ay));
        if (d < near) { near = d; best = s.id; }
      }
    }
    setPlay(null); setOn(best === on ? "" : best);
  };

  const order = lines.map((l, i) => ({ ...l, i })).filter(({ i }) => !play || i <= play.i).sort((a, b) => Number(a.s.id === chosen?.id) - Number(b.s.id === chosen?.id) || Number(a.s.goal) - Number(b.s.goal));
  const faint = lines.length > 120 ? 0.35 : lines.length > 40 ? 0.55 : 0.85;
  const goals = shots.filter((s) => s.goal).length;
  // From the front, anything behind the goal line is behind the cage, so it's drawn first and shows faintly through it.
  const front = Math.cos((look.turn * Math.PI) / 180) > 0;
  const flights = (under: boolean) => order.map(({ s, pts, i }) => {
    const cross = front && pts[0][2] < 0 ? pts.findIndex((p) => p[2] >= 0) : 0;
    if (under && !cross) return null;
    const cut = play?.i === i ? Math.max(1, Math.round(play.t * (pts.length - 1))) : pts.length - 1, part = under ? pts.slice(0, Math.min(cut, cross) + 1) : pts.slice(cross, cut + 1);
    if (!part.length) return null;
    const end = see(pts[cut]), start = see(pts[0]), lit = chosen?.id === s.id;
    return <g key={s.id} className={`flight ${s.goal ? "goal" : "saved"}${lit ? " lit" : ""}`} opacity={lit ? 1 : chosen ? Math.min(faint, play ? 0.45 : 0.18) : faint}>
      <path d={draw(part)} />{(under || !cross) && <circle className="from" cx={start[0]} cy={start[1]} r={lit ? 0.45 : 0.3} />}{!(under && cut > cross) && <circle className="end" cx={end[0]} cy={end[1]} r={lit ? 0.8 : 0.5} />}</g>;
  });
  return (
    <div className="fold">
      <div className="foldbar">
        <div className="choices">{VIEWS.map(([name, v]) => <button key={name} aria-pressed={Math.abs(nearest(look.turn, v.turn) - look.turn) < 0.5 && Math.abs(look.tilt - v.tilt) < 0.5} onClick={() => goTo(v)}>{name}</button>)}</div>
        <div className="choices"><button disabled={!lines.length} onClick={() => step(-1)}>Back one</button><button disabled={!lines.length} onClick={() => step(1)}>Next shot</button>
          <button className="primary" disabled={!lines.length} onClick={() => { setOn(""); setPlay(play ? null : { i: 0, t: 0 }); }}>{play ? "Stop" : "Play them"}</button></div>
      </div>
      <p className="foldnote" role={play ? undefined : "status"}>{chosen ? <span><i className={chosen.goal ? "key goal" : "key saved"} /><b>{chosen.who}, {chosen.goal ? "goal" : "saved"}.</b> {chosen.about}{play && ` (${play.i + 1} of ${lines.length})`}</span>
        : <><span><i className="key goal" />{plural(goals, "goal")}</span><span><i className="key saved" />{shots.length - goals} saved</span><span className="soft">Drag to spin or tilt it. Tap a line to see whose shot it was. Small dot = where he shot. Big dot = where it went.</span></>}</p>
      <div className="foldpic"><div className="zoom"><button aria-label="Zoom in" disabled={zoom === ZOOMS[ZOOMS.length - 1]} onClick={() => setZoom(ZOOMS[ZOOMS.indexOf(zoom) + 1])}>+</button><button aria-label="Zoom out" disabled={zoom === 1} onClick={() => setZoom(ZOOMS[ZOOMS.indexOf(zoom) - 1])}>−</button></div>
      <svg ref={box} viewBox={VB.join(" ")} role="img" aria-label={`${plural(shots.length, "shot")} on cage, ${plural(goals, "goal")}, drawn from the field to the cage`}
        onPointerDown={(e) => { if (!e.isPrimary || e.button) return; e.currentTarget.setPointerCapture(e.pointerId); cancelAnimationFrame(glide.current); drag.current = { x: e.clientX, y: e.clientY, look, moved: false }; }}
        onPointerMove={(e) => { const d = drag.current; if (!d || !e.isPrimary) return; const dx = e.clientX - d.x, dy = e.clientY - d.y; if (!d.moved && Math.hypot(dx, dy) < 6) return; d.moved = true;
          setLook({ turn: ((((d.look.turn - dx * 0.35 + 180) % 360) + 360) % 360) - 180, tilt: Math.min(88, Math.max(2, d.look.tilt + dy * 0.3)) }); }}
        onPointerUp={(e) => { const d = drag.current; drag.current = null; if (d && !d.moved) tap(e.clientX, e.clientY); }}
        onPointerCancel={() => { drag.current = null; }}>
        <path className="grass" d={draw([g(5, 0), g(55, 0), g(55, 40), g(5, 40)], true)} />
        <path className="lines" d={[draw([g(10, 0), g(10, 35), g(50, 35), g(50, 0)]), draw([g(5, 35), g(55, 35)]), draw([g(5, 15), g(55, 15)]), draw(crease)].join("")} />
        {word(g(30, 4), "X")}{word(g(30, 38.4), "Restraining line")}
        {flights(true)}
        <path className="panel" d={draw([[-half, 0, 0], [half, 0, 0], [half, high, 0], [-half, high, 0]], true)} />
        <path className="boxes" d={[1, 2].map((n) => draw([[-half + (n * wide) / 3, 0, 0], [-half + (n * wide) / 3, high, 0]]) + draw([[-half, (n * high) / 3, 0], [half, (n * high) / 3, 0]])).join("")} />
        <path className="posts" d={draw([[-half, 0, 0], [-half, high, 0], [half, high, 0], [half, 0, 0]])} />
        {flights(false)}
      </svg></div>
    </div>
  );
}
/** The same direction as `to`, reached the short way around. */
const nearest = (from: number, to: number) => from + ((((to - from + 180) % 360) + 360) % 360) - 180;
const ZOOMS = [1, 1.6, 2.5];
/** The slice of the drawing on screen: left, top, width, height. */
const VB = [-50, -22, 100, 44];
