import { useState } from "react";
import { Cage, Field, ShotDot } from "../Field";
import { groups, percent, tally } from "../lib/counts";
import { BASIC, assisted, EXTRAS, FILM, counts, onGoal, place, type ShotRow } from "../lib/shots";
import { StatList, Table } from "../tagging";
import { plural } from "../ui";

export function ShotStats({ rows, name }: { rows: ShotRow[]; name: (id: string, fallback?: string) => string }) {
  const [only, setOnly] = useState("");
  const real = rows.filter((r) => r.real), done = real.filter((r) => r.done);
  const shooter = (r: ShotRow) => name(r.t.shooter, r.names.shooter);
  const sheet = rows.filter((r) => r.source === "sheet"), saves = (w: string) => sheet.filter((r) => r.official === w).length;
  const changed = real.some((r) => r.source === "film" || r.t.result !== r.official) || real.length < rows.length;
  const line = (name: string, list: ShotRow[]) => [name, percent(counts.shooting(list)), percent(counts.onGoal(list))];
  const split = (key: (r: ShotRow) => string) => groups(done, key).map((g) => line(g.name, g.rows));
  const shown = done.filter((r) => !only || shooter(r) === only);
  // Everyone who shot, then anyone who only had assists.
  const assists = groups(real.filter((r) => r.t.result === "Goal" && assisted(r)), (r) => name(r.t.assist, r.names.assist));
  const shooters = groups(real, shooter), feeders = assists.filter((a) => !shooters.some((s) => s.name === a.name));
  const byShooter = <Table title="By shooter" head={["Player", "Shooting %", "On-Goal %", "Assists"]} rows={[...shooters, ...feeders.map((f) => ({ name: f.name, rows: [] }))].map((g) => [g.name, ...(g.rows.length ? line(g.name, g.rows).slice(1) : ["No shots", "No shots"]), String(assists.find((a) => a.name === g.name)?.rows.length ?? 0)])} />;
  return (
    <>
      <section><h2>Every shot</h2>
        <p className="hint">Every shot from the official play-by-play, plus any fixes you made. You don't have to finish tagging first.</p>
        <StatList stats={BASIC.map((s) => ({ ...s, text: s.value(real) }))} />
        {changed && <p>The official sheet has {plural(sheet.length, "shot")}, {saves("Goal") + saves("Saved")} on goal.</p>}
      </section>
      {done.length < real.length && <p className="warnbox">{done.length ? `Not finished. Everything below uses only the ${done.length} of ${real.length} shots you've tagged.` : `The chart and the rest show up as you tag. None of the ${real.length} shots are finished yet.`}</p>}
      {done.length > 0 && <>
        <section><h2>Shot chart</h2>
          <div className="filters"><select aria-label="Whose shots" value={only} onChange={(e) => setOnly(e.target.value)}><option value="">Everyone ({done.length})</option>{groups(done, shooter).map((g) => <option key={g.name} value={g.name}>{g.name} ({g.rows.length})</option>)}</select></div>
          <div className="spots chart">
            <div><span className="label">Where they came from</span><Field label={`Shot chart, ${plural(shown.length, "shot")}`}>{[...shown].sort((a, b) => Number(a.t.result === "Goal") - Number(b.t.result === "Goal")).map((r) => <ShotDot key={r.id} x={r.t.x!} y={r.t.y!} result={r.t.result} />)}</Field>
              <p className="legend"><span><svg viewBox="-1 -1 2 2"><ShotDot x={0} y={0} result="Goal" /></svg>Goal</span><span><svg viewBox="-1 -1 2 2"><ShotDot x={0} y={0} result="Saved" /></svg>Saved</span><span><svg viewBox="-1 -1 2 2"><ShotDot x={0} y={0} result="Missed" /></svg>Missed, pipe or blocked</span></p></div>
            <div><span className="label">Where they went <small>Goals of shots on goal, as the shooter sees it</small></span>
              <Cage show={(c) => { const n = tally(shown, (r) => r.t.result === "Goal", (r) => onGoal(r) && r.t.cage === c); return n.of ? <b>{n.top} of {n.of}</b> : null; }} /></div>
          </div>
        </section>
        {byShooter}
        <section><h2>From your tags</h2><StatList stats={FILM.map((s) => ({ ...s, text: s.value(done) }))} /><p className="hint">Tap any number to see what it means.</p></section>
        <Table title="By spot on the field" note="Left and right are as the shooter sees it, facing the cage. A wing is a sharp angle, more than 40 degrees off the middle, past 6 yards." head={["Spot", "Shooting %", "On-Goal %"]} rows={split(place)} />
        <Table title="How he got it" head={["How", "Shooting %", "On-Goal %"]} rows={split((r) => r.t.how)} />
        <Table title="Defender's stick" head={["Stick", "Shooting %", "On-Goal %"]} rows={split((r) => r.t.stick)} />
        <Table title="By type of shot" note="One shot can be in more than one row." head={["Type", "Shooting %", "On-Goal %"]} rows={EXTRAS.map((x) => [x, done.filter((r) => r.t.extras.includes(x))] as const).filter(([, l]) => l.length).map(([x, l]) => line(x, l))} />
        <Table title="By shooting hand" note="The top hand on his stick. If he shot one-handed, the hand on the stick." head={["Hand", "Shooting %", "On-Goal %"]} rows={split((r) => r.t.hand)} />
        <Table title="By arm angle" head={["Arm angle", "Shooting %", "On-Goal %"]} rows={split((r) => r.t.arm)} />
        <Table title="Settled or not" head={["Offense was", "Shooting %", "On-Goal %"]} rows={split((r) => r.t.setting)} />
        <Table title="By situation" head={["Situation", "Shooting %", "On-Goal %"]} rows={split((r) => r.t.situation)} />
      </>}
      {!done.length && byShooter}
    </>
  );
}
