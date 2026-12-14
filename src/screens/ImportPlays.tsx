import { useMemo, useState } from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { db, slug } from "../lib/db";
import { loadPossessions, rosters, saveImport } from "../lib/gamePlays";
import { pageFromFile, readPage, readPasted, type PlayByPlay } from "../lib/playbyplay";
import { buildGame, compareTotals, countTotals, missingPlayers, sum, viewPossessions } from "../lib/possessions";
import type { Game, Play, Possession } from "../types";
import { ask, go, plural, toast } from "../ui";
import { forgetUndo } from "./Possessions";

export const quarterName = (n: number) => (n > 4 ? (n === 5 ? "Overtime" : `Overtime ${n - 4}`) : ["1st", "2nd", "3rd", "4th"][n - 1] + " quarter");

/** Warn if the saved page looks like a different game. */
function wrongGame(title: string, game: Game, opponent: string) {
  const m = title.match(/on (\d{1,2})\/(\d{1,2})\/(\d{4})/);
  const date = m && `${m[3]}-${m[1].padStart(2, "0")}-${m[2].padStart(2, "0")}`;
  return title && ((date && date !== game.date) || !slug(title).includes(slug(opponent)));
}

export function ImportPlays({ id }: { id: string }) {
  const draft = `paste-${id}`;
  const [texts, setTexts] = useState<Record<number, string>>(() => { try { return JSON.parse(localStorage.getItem(draft) ?? "{}"); } catch { return {}; } });
  const [quarter, setQuarter] = useState(1);
  const [pasting, setPasting] = useState(() => !!localStorage.getItem(draft));
  const [read, setRead] = useState<PlayByPlay | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const data = useLiveQuery(async () => {
    const game = await db.games.get(id);
    return game && !game.deleted ? { game, opponent: (await db.teams.get(game.opponentId))?.name ?? "Opponent", r: await rosters(game), old: (await loadPossessions(id)).length } : null;
  }, [id]);
  const preview = useMemo(() => {
    if (!read || !data) return null;
    const b = buildGame(id, read, data.r.us, data.r.them);
    const views = viewPossessions(b.possessions as Possession[], b.plays as Play[], { us: "Denver", them: data.opponent });
    return { views, missing: missingPlayers(b.plays), counts: countTotals(b.plays), check: read.official && compareTotals(b.plays, read.official) };
  }, [read, data, id]);
  if (data === undefined) return null;
  if (!data) return <p className="empty">This game was deleted. <a href="#/games">Back to games</a></p>;
  const { game, opponent } = data;

  const tryRead = (work: () => PlayByPlay) => { setError(""); setRead(null); try { setRead(work()); } catch (e) { setError((e as Error).message); } };
  const pickFile = async (f?: File) => {
    if (!f) return;
    const html = pageFromFile(await f.text());
    tryRead(() => readPage(new DOMParser().parseFromString(html, "text/html")));
  };
  const paste = (q: number, text: string) => {
    const next = { ...texts, [q]: text };
    if (!text.trim()) delete next[q];
    setTexts(next); setRead(null); setError("");
    // Kept on the device, because the iPad can close this app while you're copying the next quarter in Safari.
    if (Object.keys(next).length) localStorage.setItem(draft, JSON.stringify(next)); else localStorage.removeItem(draft);
  };
  const filled = Object.keys(texts).map(Number);
  const slots = Array.from({ length: Math.max(4, ...filled) }, (_, i) => i + 1);
  const missingQuarter = [1, 2, 3, 4].find((q) => !texts[q]);

  const commit = async () => {
    if (!read || busy) return;
    setBusy(true);
    try {
      const undo = await saveImport(game, read);
      forgetUndo(id);
      localStorage.removeItem(draft);
      go(`/game/${id}/possessions`);
      toast("Play-by-play saved.", () => void undo());
    } catch (e) { setError(`Nothing was saved. ${(e as Error).message}`); }
    setBusy(false);
  };
  const goals = preview && [sum(preview.counts.us.goals), sum(preview.counts.them.goals)];
  const off = preview?.check?.filter((r) => r.where.length) ?? [];
  const toCheck = preview?.views.reduce((n, v) => n + v.review.length, 0) ?? 0;

  return (
    <>
      <header className="top"><div><a className="back" href={`#/game/${id}`}>Back to the game</a><h1>{data.old ? "Replace" : "Bring in"} the play-by-play</h1><p>{opponent}, {game.date}</p></div></header>
      {data.old > 0 && !read && <p className="warnbox">This game already has its play-by-play. Replacing it loses any fixes you made to its possessions.</p>}
      {error && <p className="error" role="alert">{error}</p>}
      {read && preview && goals && (
        <section>
          <h2>Is this the right game?</h2>
          <p><b>Denver {goals[0]}, {opponent} {goals[1]}</b>. {plural(read.plays.length, "play")} and {plural(preview.views.length, "possession")}. The sheet calls them "{read.themName}".</p>
          {wrongGame(read.title, game, opponent) && <p className="warnbox"><b>This may be a different game.</b> The page says "{read.title}".</p>}
          {read.problems.length > 0 && <div className="warnbox"><b>Lines I couldn't read</b><ul>{read.problems.map((p) => <li key={p}>{p}</li>)}</ul></div>}
          {(["us", "them"] as const).map((s) => preview.missing[s].length > 0 && (
            <p className="warnbox" key={s}><b>Not on the {s === "us" ? "Denver" : opponent} {game.season} roster:</b> {preview.missing[s].join(", ")}. You can save now. They'll connect by themselves once you add them to the roster.</p>
          ))}
          {toCheck > 0 && <p>{plural(toCheck, "thing")} to check on film. You can do that after saving.</p>}
          {preview.check && (off.length === 0 ? <p className="good">Every total matches the official box score, in every quarter.</p> : <p className="error">{plural(off.length, "total doesn't", "totals don't")} match the official box score.</p>)}
          <div className="actions">
            <button className="primary" disabled={busy} onClick={() => (data.old ? ask("Replace the play-by-play already in this game? Any fixes you made to its possessions will be lost.", "Replace it", commit) : void commit())}>{busy ? "Saving…" : "Save play-by-play"}</button>
            <button onClick={() => setRead(null)}>Cancel</button>
          </div>
          <details open={off.length > 0}><summary>See the totals</summary>
            <table className="check"><thead><tr><th>Denver, {opponent}</th><th>From the plays</th>{preview.check && <th>Official</th>}<th /></tr></thead>
              <tbody>{(preview.check ?? compareTotals(read.plays as never, preview.counts)).map((r) => (
                <tr key={r.label}><td>{r.label}</td><td>{r.ours.join(", ")}</td>{preview.check && <td>{r.official.join(", ")}</td>}
                  <td className={r.where.length ? "bad" : "ok"}>{preview.check && (r.where.length ? `Off in ${r.where.map(quarterName).join(", ")}` : "Matches")}</td></tr>
              ))}</tbody></table>
          </details>
        </section>
      )}
      <section>
        <h2>Easiest: use a saved page</h2>
        <ol className="steps">
          <li>On your laptop, open the game's box score page on denverpioneers.com.</li>
          <li>In the browser menu, choose <b>File</b>, then <b>Save Page As</b>.</li>
          <li>Using the iPad? Send it the file with AirDrop, and save it to Files.</li>
          <li>Choose that file here. It has every quarter and the official totals.</li>
        </ol>
        <label className="filebtn">Choose the saved page
          <input type="file" onChange={(e) => { void pickFile(e.target.files?.[0]); e.target.value = ""; }} /></label>
      </section>
      <section>
        <h2>Or copy and paste each quarter</h2>
        {!pasting ? <button onClick={() => setPasting(true)}>Paste quarters instead</button> : (
          <>
            <p>On the game page, tap <b>Play-by-play</b> and pick a quarter. Select everything, copy it, and paste it under the same quarter here.</p>
            <div className="choices">
              {slots.map((q) => <button key={q} aria-pressed={q === quarter} onClick={() => setQuarter(q)}>{quarterName(q)}{texts[q] ? " ✓" : ""}</button>)}
              {slots.length < 8 && <button onClick={() => { const q = slots.length + 1; setTexts({ ...texts, [q]: "" }); setQuarter(q); }}>Add overtime</button>}
            </div>
            <label className="field"><span className="label">{quarterName(quarter)}</span>
              <textarea rows={5} value={texts[quarter] ?? ""} onChange={(e) => paste(quarter, e.target.value)} placeholder="Paste here" /></label>
            <div className="actions">
              <button className="primary" disabled={!!missingQuarter} onClick={() => tryRead(() => readPasted(texts))}>{missingQuarter ? `Still needs the ${quarterName(missingQuarter)}` : "Read the plays"}</button>
              {texts[quarter] && <button onClick={() => paste(quarter, "")}>Clear this quarter</button>}
            </div>
          </>
        )}
      </section>
    </>
  );
}
