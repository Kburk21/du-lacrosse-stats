import { STATS, asCsv, asTabs, NO_WING, counts, extraRows, gotIt, groups, officialWins, percent, sheetRows, type FaceoffRow, type Numbers } from "../lib/faceoffs";
import type { Game, Player } from "../types";
import { giveFile, plural, toast } from "../ui";

interface Data { game: Game; opponent: string; number: Numbers; us: Player[]; them: Player[] }

function Table({ title, note, head, rows }: { title: string; note?: string; head: string[]; rows: string[][] }) {
  if (!rows.length) return null;
  return (
    <section><h2>{title}</h2>{note && <p className="hint">{note}</p>}
      <table className="check wide"><thead><tr>{head.map((h) => <th key={h}>{h}</th>)}</tr></thead>
        <tbody>{rows.map((r) => <tr key={r[0]}>{r.map((c, i) => <td key={i}>{i ? c : <b>{c}</b>}</td>)}</tr>)}</tbody></table>
    </section>
  );
}

export function FaceoffStats({ rows, data }: { rows: FaceoffRow[]; data: Data }) {
  const { game, opponent, number, us, them } = data;
  const real = rows.filter((r) => r.real), done = real.filter((r) => r.done);
  const official = officialWins(rows);
  const missed = real.filter((r) => r.source === "film").length, dropped = rows.filter((r) => !r.real).length;
  const changed = real.filter((r) => r.source === "sheet" && r.filmWinner !== r.winner).length;
  const name = (id: string) => { const p = [...us, ...them].find((x) => x.id === id); return p ? `#${p.number} ${p.name}` : ""; };
  const split = (key: (r: FaceoffRow) => string) => groups(done, key).map((g) => [g.name, percent(counts.toAttack(g.rows)), percent(counts.first(g.rows))]);
  const most = (list: FaceoffRow[], key: (r: FaceoffRow) => string) => groups(list, key)[0]?.name ?? "–";

  const wing = (x: string) => (x === NO_WING ? "no wing" : number(x) && `#${number(x)}`);
  const exits = (side: "us" | "them") => { const list = done.filter((r) => gotIt(r) === side && r.t.direction); return groups(list, (r) => r.t.direction).map((g) => [g.name, percent({ top: g.rows.length, of: list.length }), percent(counts.toAttack(g.rows))]); };

  const copy = async () => {
    try { await navigator.clipboard.writeText(asTabs(sheetRows(rows, number))); toast(`Copied ${plural(real.length, "faceoff")}.`); }
    catch { toast("Copying didn't work. Try again."); }
  };
  const extra = () => giveFile(new File([asCsv(extraRows(rows, opponent))], `faceoff details ${opponent} ${game.date}.csv`, { type: "text/csv" })).catch(() => toast("That file didn't save. Try again."));

  return (
    <>
      <section>
        <h2>Faceoff Win % (official)</h2>
        <p><b className="big">{percent(official.official)}</b></p>
        <p>From the official play-by-play. Whoever gets the first clear possession wins it, even if they lose it right after.</p>
        {(missed > 0 || dropped > 0 || changed > 0) && <p>With your film fixes: <b>{percent(official.film)}</b>. {missed > 0 && `${plural(missed, "faceoff")} added that the sheet missed. `}{dropped > 0 && `${plural(dropped, "faceoff")} taken out. `}{changed > 0 && `${plural(changed, "winner")} corrected.`}</p>}
      </section>
      {done.length < real.length && <p className="warnbox">{done.length ? `Not finished. Everything below uses only the ${done.length} of ${real.length} faceoffs you've tagged.` : `The numbers below show up as you tag. None of the ${real.length} faceoffs are finished yet.`}</p>}
      {done.length > 0 && <>
        <section><h2>From your tags</h2>
          <ul className="stats">{STATS.map((s) => (
            <li key={s.id}><details><summary><span>{s.name}</span><b>{s.value(done)}</b></summary><p>{s.what}</p><p><b>How it's figured:</b> {s.how}</p><p><b>Why it matters:</b> {s.why}</p></details></li>
          ))}</ul><p className="hint">Tap any number to see what it means.</p></section>
        <Table title="Our FOGOs" head={["FOGO", "To attack", "First move", "Without their violations"]} rows={groups(done, (r) => name(r.t.fogo) || r.names.us).map((g) => [g.name, percent(counts.toAttack(g.rows)), percent(counts.first(g.rows)), percent(counts.noVio(g.rows))])} />
        <Table title={`${opponent} FOGOs`} note="These are their numbers: how often they won the first move, and how often we didn't get it to our attack." head={["FOGO", "Won first move", "Kept it from our attack", "Top first move", "Ball usually goes"]}
          rows={groups(done, (r) => name(r.t.theirFogo) || r.names.them).map((g) => {
            const first = counts.first(g.rows), attack = counts.toAttack(g.rows);
            return [g.name, percent({ top: first.of - first.top, of: first.of }), percent({ top: attack.of - attack.top, of: attack.of }), most(g.rows, (r) => r.t.theirMoves[0] ?? ""), most(g.rows.filter((r) => gotIt(r) === "them"), (r) => r.t.direction)];
          })} />
        <Table title="By wing call" head={["Call", "To attack", "First move"]} rows={split((r) => r.t.call)} />
        <Table title="By our wings" note="Draw wing first, then non-draw wing." head={["Wings", "To attack", "First move"]} rows={split((r) => (wing(r.t.draw) && wing(r.t.nonDraw) ? `${wing(r.t.draw)} and ${wing(r.t.nonDraw)}` : ""))} />
        <Table title="By our first move" head={["Move", "To attack", "First move"]} rows={split((r) => r.t.moves[0] ?? "")} />
        <Table title="When we went to a second move" head={["Moves", "To attack", "First move"]} rows={split((r) => (r.t.moves.length > 1 ? r.t.moves.join(", then ") : ""))} />
        <Table title="Where the ball came out when we got it" note="As our FOGO sees it." head={["Direction", "How often", "To attack"]} rows={exits("us")} />
        <Table title={`Where the ball came out when ${opponent} got it`} note="As their FOGO sees it. Use it to set your wings." head={["Direction", "How often", "To attack"]} rows={exits("them")} />
        <Table title="How they ended" head={["Ending", "Faceoffs"]} rows={groups(done, (r) => r.t.outcome).map((g) => [g.name, percent({ top: g.rows.length, of: done.length })])} />
        <Table title="What they led to" head={["Next", "Faceoffs"]} rows={groups(done, (r) => r.t.next).map((g) => [g.name, percent({ top: g.rows.length, of: done.length })])} />
      </>}
      <section>
        <h2>Send it to your faceoff sheet</h2>
        <ol className="steps">
          <li>In DU FO Analysis, make a copy of the <b>Copy Sheet</b> tab and name it for this game.</li>
          <li>Tap <b>Copy for the sheet</b> here.</li>
          <li>In the new tab, tap cell <b>A3</b> and paste. The Result column fills in by itself.</li>
        </ol>
        {done.length < real.length && <p>{plural(real.length - done.length, "faceoff isn't", "faceoffs aren't")} finished. They'll have blanks.</p>}
        <div className="actions"><button className="primary" onClick={copy}>Copy for the sheet</button><button onClick={extra}>Save the extra details</button></div>
        <p className="hint">Your sheet has room for the first move only. Second moves, the direction when we win, clock times and wing play tags are in the extra details file.</p>
      </section>
    </>
  );
}
