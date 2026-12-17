import { VIEW } from "../lib/view";
import { STATS, NO_WING, spotName, counts, gotIt, groups, officialWins, percent, type FaceoffRow, type Numbers } from "../lib/faceoffs";
import type { Game, Player } from "../types";
import { StatList, Table } from "../tagging";
import { plural } from "../ui";
import { Wheel } from "../Wheel";

interface Data { game: Game; opponent: string; number: Numbers; us: Player[]; them: Player[] }

export function FaceoffStats({ rows, data }: { rows: FaceoffRow[]; data: Data }) {
  const { game, opponent, number, us, them } = data;
  const real = rows.filter((r) => r.real), done = real.filter((r) => r.done);
  const official = officialWins(rows);
  const missed = real.filter((r) => r.source === "film").length, dropped = rows.filter((r) => !r.real).length;
  const changed = real.filter((r) => r.source === "sheet" && r.filmWinner !== r.winner).length;
  const name = (id: string) => { const p = [...us, ...them].find((x) => x.id === id); return p ? `#${p.number} ${p.name}` : ""; };
  const split = (key: (r: FaceoffRow) => string) => groups(done, key).map((g) => [g.name, percent(counts.toAttack(g.rows)), percent(counts.first(g.rows))]);
  const most = (list: FaceoffRow[], key: (r: FaceoffRow) => string) => { const g = groups(list, key)[0]; return g ? `${g.name}, ${g.rows.length} of ${list.length}` : "–"; };

  const wing = (x: string) => (x === NO_WING ? "nobody" : number(x) && `#${number(x)}`);
  const exits = (side: "us" | "them") => { const list = done.filter((r) => gotIt(r) === side && r.t.out); return groups(list, (r) => spotName(r.t.out)).map((g) => [g.name, percent({ top: g.rows.length, of: list.length }), percent(counts.toAttack(g.rows))]); };

  const wheel = (side: "us" | "them", title: string) => { const list = done.filter((r) => gotIt(r) === side && r.t.out); return <div><span className="label">{title} <small>{plural(list.length, "faceoff")}</small></span><Wheel label={title} counts={(s) => list.filter((r) => r.t.out === s).length} /></div>; };
  const noSpot = done.filter((r) => !r.t.out && r.t.direction).length;

  return (
    <>
      <section>
        <h2>Faceoff Win % (official)</h2>
        <p><b className="big">{percent(official.official)}</b></p>
        <p>From the official play-by-play. Whoever gets the first clear possession wins it, even if they lose it right after.</p>
        {(missed > 0 || dropped > 0 || changed > 0) && <p>With film fixes: <b>{percent(official.film)}</b>. {missed > 0 && `${plural(missed, "faceoff")} added that the sheet missed. `}{dropped > 0 && `${plural(dropped, "faceoff")} taken out. `}{changed > 0 && `${plural(changed, "winner")} corrected.`}</p>}
      </section>
      {done.length < real.length && <p className="warnbox">{done.length ? `Not finished. Everything below uses only the ${done.length} of ${real.length} faceoffs tagged so far.` : `The numbers below show up as faceoffs are tagged. None of the ${real.length} faceoffs are finished yet.`}</p>}
      {done.length > 0 && <>
        <section><h2>From film tags</h2>
          <StatList stats={STATS.map((s) => ({ ...s, text: s.value(done) }))} /><p className="hint">Tap any number to see what it means.</p></section>
        <Table title="Our FOGOs" head={["FOGO", "To attack", "First move", "Without their violations"]} rows={groups(done, (r) => name(r.t.fogo) || r.names.us).map((g) => [g.name, percent(counts.toAttack(g.rows)), percent(counts.first(g.rows)), percent(counts.noVio(g.rows))])} />
        <Table title={`${opponent} FOGOs`} note="These are their numbers: how often they won the first move, and how often we didn't get it to our attack. Our violations count as wins for them. Where the ball goes is from our view." head={["FOGO", "Won first move", "Kept it from our attack", "Top first move", "Top second move", "Ball usually goes"]}
          rows={groups(done, (r) => name(r.t.theirFogo) || r.names.them).map((g) => {
            const first = counts.first(g.rows), attack = counts.toAttack(g.rows);
            return [g.name, percent({ top: first.of - first.top, of: first.of }), percent({ top: attack.of - attack.top, of: attack.of }), most(g.rows, (r) => r.t.theirMoves[0] ?? ""), most(g.rows, (r) => r.t.theirMoves[1] ?? ""), most(g.rows.filter((r) => gotIt(r) === "them"), (r) => spotName(r.t.out))];
          })} />
        <Table title="By wing call" head={["Call", "To attack", "First move"]} rows={split((r) => r.t.call)} />
        <Table title="By our wings" note="Draw wing first, then non-draw wing." head={["Wings", "To attack", "First move"]} rows={split((r) => (wing(r.t.draw) && wing(r.t.nonDraw) ? `${wing(r.t.draw)} and ${wing(r.t.nonDraw)}` : ""))} />
        <Table title="By our first move" head={["Move", "To attack", "First move"]} rows={split((r) => r.t.moves[0] ?? "")} />
        <Table title="When we went to a second move" head={["Moves", "To attack", "First move"]} rows={split((r) => (r.t.moves.length > 1 ? r.t.moves.join(", then ") : ""))} />
        <Table title="By their first move" note="How we did against it." head={["Their move", "Got to our attack", "We won first move"]} rows={split((r) => r.t.theirMoves[0] || "Not tagged")} />
        <Table title="When they went to a second move" note="How we did against it." head={["Their moves", "Got to our attack", "We won first move"]} rows={split((r) => (r.t.theirMoves.length > 1 ? r.t.theirMoves.join(", then ") : ""))} />
        <section><h2>Where the ball came out</h2>
          <p className="hint">Always from our view. Up is toward their goal. Darker means more often.{noSpot > 0 && ` ${plural(noSpot, "older faceoff")} left out because no spot on the wheel is marked.`}</p>
          <div className="wheels">{wheel("us", "When we got it")}{wheel("them", `When ${opponent} got it`)}</div></section>
        <Table title="Where the ball came out when we got it" note="From our view." head={["Direction", "How often", "To attack"]} rows={exits("us")} />
        <Table title={`Where the ball came out when ${opponent} got it`} note="From our view. Shows where we got beat." head={["Direction", "How often", "Got to our attack"]} rows={exits("them")} />
        <Table title="How they ended" head={["Ending", "Faceoffs"]} rows={groups(done, (r) => r.t.outcome).map((g) => [g.name, percent({ top: g.rows.length, of: done.length })])} />
        <Table title="What they led to" head={["Next", "Faceoffs"]} rows={groups(done, (r) => r.t.next).map((g) => [g.name, percent({ top: g.rows.length, of: done.length })])} />
      </>}
      {!VIEW && <section>
        <h2>Send it to your stats sheet</h2>
        <p>The copy buttons are on <a href={`#/game/${game.id}`}>this game's page</a>.</p>
      </section>}
    </>
  );
}
