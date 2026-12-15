import { SPOTS } from "./lib/faceoffs";

const R = 100, IN = 34;
const at = (deg: number, r: number) => { const a = ((deg - 90) * Math.PI) / 180; return `${(r * Math.cos(a)).toFixed(2)} ${(r * Math.sin(a)).toFixed(2)}`; };
const slice = (deg: number) => `M${at(deg - 22.5, IN)}L${at(deg - 22.5, R)}A${R} ${R} 0 0 1 ${at(deg + 22.5, R)}L${at(deg + 22.5, IN)}A${IN} ${IN} 0 0 0 ${at(deg - 22.5, IN)}Z`;

/**
 * Where the ball came out, always from our view: up is toward their goal, whoever got it.
 * With `onPick` it's eight buttons and a middle one. With `counts` it's a picture of how often.
 */
export function Wheel({ label, value, onPick, counts }: { label: string; value?: string; onPick?: (spot: string) => void; counts?: (spot: string) => number }) {
  const most = counts ? Math.max(1, ...SPOTS.map(counts)) : 1;
  return (
    <div className="wheel"><span>Their goal</span>
      <svg viewBox="-102 -102 204 204" role="group" aria-label={label}>
        {SPOTS.map((s, i) => {
          const middle = i === 8, n = counts?.(s) ?? 0, on = value === s;
          const name = counts ? `${s}: ${n}` : s;
          return (
            <g key={s} aria-label={name} className={on ? "on" : undefined} {...(onPick ? { role: "button", tabIndex: 0, "aria-pressed": on, onClick: () => onPick(s), onKeyDown: (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); onPick(s); } } } : { role: "img" })}>
              {middle ? <circle r={IN} /> : <path className="slice" d={slice(i * 45)} />}
              {counts && n > 0 && (middle ? <circle r={IN} className="shade" style={{ opacity: 0.15 + (0.65 * n) / most }} /> : <path className="shade" d={slice(i * 45)} style={{ opacity: 0.15 + (0.65 * n) / most }} />)}
              {counts ? <text transform={middle ? undefined : `translate(${at(i * 45, 68)})`} className={n / most > 0.5 ? "light" : undefined}>{n || ""}</text>
                : middle ? <text className="small">To self</text>
                : <path className="arrow" transform={`rotate(${i * 45}) translate(0 -68)`} d="M0 15V-13M-10 -3L0 -14L10 -3" />}
            </g>
          );
        })}
      </svg><span>Our goal</span></div>
  );
}
