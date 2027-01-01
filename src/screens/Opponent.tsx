import { useState } from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { percent, type Count } from "../lib/counts";
import { db } from "../lib/db";
import { label, ordinal } from "../lib/division";
import { SEASONS, STYLE_ONLY, TOTAL, US, standing, standouts, type Standing } from "../lib/divisionData";
import { byPoints, goalieSeasons, pairs, playerSeasons, points, quarters, saveTeamNotes, type PlayerSeason } from "../lib/teamScout";
import { VIEW } from "../lib/view";
import { Table, useNotes } from "../tagging";
import type { ScoutTeam, TeamPlayer } from "../types";
import { niceDate, plural } from "../ui";

const name = (p: Pick<TeamPlayer, "number" | "name">) => `${p.number ? `#${p.number} ` : ""}${p.name}`;
const who = (p: TeamPlayer) => `${name(p)}${p.pos || p.year ? ` (${[p.pos, p.year].filter(Boolean).join(", ")})` : ""}`;
const now = (p: TeamPlayer) => (p.now === "Back" ? "Back" : p.now === "Gone" ? "Gone" : "Not known");
const add = (l: PlayerSeason[], f: (s: PlayerSeason) => number) => l.reduce((n, s) => n + f(s), 0);
const both = (top: number, of: number): string => (of ? percent({ top, of } as Count) : "None");
const minutes = (s: number) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
/** One season in a line, leaving out the zeros. */
const did = (l: number[]) => { const all = [l[1] + l[2] > 0 && `${plural(l[1], "goal")}, ${plural(l[2], "assist")}`, l[3] > 0 && plural(l[3], "shot"), l[8] + l[9] > 0 && `${percent({ top: l[8], of: l[8] + l[9] })} on faceoffs`, l[5] > 0 && plural(l[5], "ground ball"), l[7] > 0 && plural(l[7], "caused turnover")].filter(Boolean).join(", "); return all && `${plural(l[0], "game")}: ${all}`; };
/** The stats that say most about how a team plays, in the order a coach would read them. */
const STYLE = ["dGoalsPer", "dShooting", "dAssisted", "dManUp", "dManUpAllowed", "dLost", "dClearing", "dFaceoff", "dGround", "dGoalsPerAllowed", "dSave", "dCaused", "dRiding", "dPossessions"];
const SHOWN = 10;
/** Stats where lower is better read backwards after "Good at", so they get their own words here. */
const SAY: Record<string, (v: string) => string> = {
  dAllowed: (v) => `Keeping goals down: ${v.replace(/ \(.*/, "")} allowed per game`, dShotsAllowed: (v) => `Keeping shots down: ${v.replace(/ \(.*/, "")} allowed per game`,
  dManUpAllowed: (v) => `Man-down: ${v.replace(/ \(.*/, "")} goals allowed per game`, dGoalsPerAllowed: (v) => `Getting stops: ${v.replace(/ \(.*/, "")} goals allowed per possession`,
  dForced: (v) => `Keeping teams from shooting: no shot on ${v} possessions`, dNoShot: (v) => `Getting a shot off: no shot on ${v} possessions`,
  dLost: (v) => `Taking care of the ball: lost it on ${v} possessions`, dTurnovers: (v) => `Avoiding turnovers: ${v.replace(/ \(.*/, "")} per game`,
};
/** The best three, no more than one from each part of the game. */
const mixed = (l: Standing[]) => l.filter((x, i) => l.findIndex((y) => y.s.group === x.s.group) === i).slice(0, 3);

/** One team we'll face: what they did last season, and who's back. */
export function Opponent({ id }: { id: string }) {
  const data = useLiveQuery(async () => {
    const t = await db.scoutTeams.get(id);
    if (!t || t.deleted) return null;
    return { t, goalies: (await db.scoutGoalies.toArray()).filter((g) => !g.deleted && g.team === t.team && g.season === t.season) };
  }, [id]);
  if (data === undefined) return null;
  if (!data) return <p className="empty">This sheet isn't here. <a href="#/scout">Back to scouting</a></p>;
  return <Sheet t={data.t} goalies={data.goalies} />;
}

function Sheet({ t, goalies }: { t: ScoutTeam; goalies: { id: string; name: string; number: string }[] }) {
  const [last, setLast] = useState(false), [gone, setGone] = useState(false);
  const year = t.season - 1, posted = !!t.roster, games = last ? t.games.slice(-5) : t.games;
  const all = playerSeasons(t, games).sort(byPoints), shown = all.filter((s) => gone || s.p.now !== "Gone");
  const won = games.filter((g) => g.us > g.them).length, whole = playerSeasons(t).sort(byPoints), goals = add(whole, (s) => s.goals), back = whole.filter((s) => s.p.now === "Back"), left = whole.filter((s) => s.p.now === "Gone");
  const mine = SEASONS.get(t.team) ?? [], picked = last ? mine.filter((g) => games.some((x) => x.date === g.date)) : mine;
  const stats = standing(t.team, picked), ours = standing(US, SEASONS.get(US)!), { best, worst } = standouts(stats);
  const place = (x: Standing) => (x.rank ? `${x.tied ? "Tied " : ""}${ordinal(x.rank)}` : "");
  const scorers = shown.filter((s) => s.shots + s.goals + s.assists > 0).slice(0, SHOWN);
  const faceoffs = shown.filter((s) => s.won + s.lost >= 5).sort((a, b) => b.won + b.lost - a.won - a.lost);
  const takeaways = shown.filter((s) => s.caused > 0).sort((a, b) => b.caused - a.caused || b.groundBalls - a.groundBalls).slice(0, 6);
  const feeds = pairs(t, games).filter((x) => x.n >= (last ? 2 : 3) && (gone || (x.from.now !== "Gone" && x.to.now !== "Gone"))).slice(0, 8);
  const nets = goalieSeasons(t, games).filter((g) => gone || g.p.now !== "Gone"), fo = add(whole, (s) => s.won + s.lost), foBack = add(back, (s) => s.won + s.lost);
  const shooter = [...shown].sort((a, b) => b.shots - a.shots)[0], top = scorers[0], feeder = [...shown].sort((a, b) => b.assists - a.assists)[0], fogo = faceoffs.find((s) => s.won + s.lost >= 20);
  const transfers = t.added.filter((p) => p.line && p.pos !== "G" && did(p.line)).sort((a, b) => b.line![1] + b.line![2] - a.line![1] - a.line![2] || b.line![5] - a.line![5]), others = t.added.filter((p) => !transfers.includes(p));
  const meets = t.games.filter((g) => g.opponent === US);
  const line = (x: Standing) => `${SAY[x.s.id]?.(x.mine.text) ?? `${x.s.name}: ${x.mine.text}`}, ${place(x)}`;
  const of = posted && !gone ? "Of the players who are back, " : "", led = (p: TeamPlayer) => <>{of}<b>{name(p)}</b></>;
  const allNets = goalieSeasons(t), main = allNets[0], played = allNets.reduce((n, g) => n + g.seconds, 0);
  const lost = [...left.filter((s) => points(s) >= 10).slice(0, 4).map((s) => `${name(s.p)} (${plural(s.goals, "goal")}, ${plural(s.assists, "assist")})`),
    ...left.filter((s) => s.won + s.lost >= Math.max(20, fo / 4)).map((s) => `${name(s.p)} (took ${s.won + s.lost} of ${fo} faceoffs)`),
    ...allNets.filter((g) => g.p.now === "Gone" && g.seconds >= played / 4).map((g) => `${name(g.p)} (goalie, played ${Math.round(g.seconds / 60)} of ${Math.round(played / 60)} minutes)`)];
  const sat = t.players.filter((p, i) => p.now === "Back" && !t.games.some((g) => g.lines.some((l) => l[0] === i)));
  const versus = playerSeasons(t, meets).filter((s) => (gone || s.p.now !== "Gone") && points(s) + s.shots + s.caused + s.won + s.lost > 0).sort((a, b) => byPoints(a, b) || b.caused - a.caused);
  return (
    <div className="seasonstats sheet">
      <header className="top"><div><p className="noprint"><a href="#/scout">Scouting</a></p><h1>{t.team}</h1>
        <p>{last ? `Last 5 games of ${year}: ${won}–${games.length - won}` : `${year}: ${won}–${games.length - won}`}{meets.length > 0 && `. Against us: ${meets.map((g) => `${g.us > g.them ? "they won" : "we won"} ${Math.max(g.us, g.them)}–${Math.min(g.us, g.them)} (${niceDate(g.date)})`).join(", ")}`}</p></div>
        <button className="noprint" onClick={() => window.print()}>Print</button></header>
      <div className="filters left noprint">
        <div className="choices tabs"><button aria-pressed={!last} onClick={() => setLast(false)}>Whole season</button><button aria-pressed={last} onClick={() => setLast(true)}>Last 5 games</button></div>
        {posted && <div className="choices tabs"><button aria-pressed={!gone} onClick={() => setGone(false)}>Without players who left</button><button aria-pressed={gone} onClick={() => setGone(true)}>Everyone from {year}</button></div>}
      </div>
      {!posted && <p className="warnbox">{t.team} hadn't posted a {t.season} roster when this was made, so it can't say who's back. Classes shown are from {year}, so the seniors here are probably gone.</p>}
      {posted && !gone && <p className="hint">The player tables leave out anyone who wasn't on the {t.season} roster posted as of {niceDate(t.roster)}.</p>}
      <section><h2>What to know</h2><ul className="know">
        {posted && <li>Players who are back scored <b>{both(add(back, (s) => s.goals), goals)}</b> of their goals and took <b>{both(foBack, fo)}</b> of their faceoffs in {year}.</li>}
        {lost.length > 0 && <li><b>Gone:</b> {lost.join("; ")}.</li>}
        {transfers[0] && transfers[0].line![1] + transfers[0].line![2] >= 10 && <li><b>Transfer to know:</b> {name(transfers[0])} from {transfers[0].from}. {did(transfers[0].line!)}.</li>}
        {top && points(top) > 0 && <li>{led(top.p)} led in goals plus assists: {plural(top.goals, "goal")} and {plural(top.assists, "assist")} in {plural(top.games, "game")}.</li>}
        {shooter && shooter !== top && shooter.shots > 0 && <li>{led(shooter.p)} shot the most: {plural(shooter.shots, "shot")}, {percent({ top: shooter.goals, of: shooter.shots })} went in.</li>}
        {feeder && feeder !== top && feeder.assists > 0 && <li>{led(feeder.p)} had the most assists: {feeder.assists}.</li>}
        {fogo ? <li>{led(fogo.p)} took the most faceoffs: won {percent({ top: fogo.won, of: fogo.won + fogo.lost })}.</li> : posted && !gone && !last && <li>Nobody who is back took many faceoffs.</li>}
        {main && main.p.now === "Back" && <li><b>{name(main.p)}</b> is back in goal after saving {both(main.saves, main.saves + main.against)} in {year}.</li>}
        {!last && best.length > 0 && <li><b>Good at in {year}</b> (whole team, including anyone who left): {mixed(best).map(line).join("; ")}.</li>}
        {!last && worst.length > 0 && <li><b>Struggled with in {year}</b> (whole team, including anyone who left): {mixed(worst).map(line).join("; ")}.</li>}
      </ul><p className="hint">{last ? `Who led is from their last 5 games. Who's back, who's gone and the goalie are from all of ${year}. ` : `From ${year} box scores and play-by-plays. `}Ranks are out of {TOTAL} Division I teams, 1st is best, and don't adjust for schedule. New players and a year of growth can change all of this, so check it against film.</p></section>
      <NotesBox t={t} />
      <Table title="Who scores" note={`Top ${SHOWN} by goals plus assists. Goals off a pass means the sheet gave someone an assist.`} head={["Player", "Games", "Goals", "Assists", "Shooting %", "Goals off a pass", "Man-up goals", "Turnovers", ...(gone ? [`${t.season}`] : [])]}
        rows={scorers.map((s) => [who(s.p), String(s.games), String(s.goals), String(s.assists), both(s.goals, s.shots), s.goals ? `${s.assisted} of ${s.goals}` : "–", String(s.manUp), String(s.turnovers), ...(gone ? [now(s.p)] : [])])} />
      <Table title={`Against us in ${year}`} note={meets.length > 1 ? `Their ${meets.length} games against us added together.` : undefined} head={["Player", "Goals", "Assists", "Shots", "Caused turnovers", "Faceoff Win %"]} rows={versus.slice(0, 12).map((s) => [who(s.p), String(s.goals), String(s.assists), String(s.shots), String(s.caused), s.won + s.lost ? both(s.won, s.won + s.lost) : "–"])} />
      <Table title="Who sets up who" note={`Passer and scorer on at least ${last ? 2 : 3} goals together.`} head={["Pass and goal", "Goals"]} rows={feeds.map((x) => [`${name(x.from)} to ${name(x.to)}`, String(x.n)])} />
      <Table title="Faceoffs" note="Anyone who took at least 5." head={["Player", "Faceoff Win %", ...(gone ? [`${t.season}`] : [])]} rows={faceoffs.map((s) => [who(s.p), percent({ top: s.won, of: s.won + s.lost }), ...(gone ? [now(s.p)] : [])])} />
      <Table title="Who takes the ball away" head={["Player", "Caused turnovers", "Ground balls", ...(gone ? [`${t.season}`] : [])]} rows={takeaways.map((s) => [who(s.p), String(s.caused), String(s.groundBalls), ...(gone ? [now(s.p)] : [])])} />
      <Table title="Goalies" head={["Player", "Games", "Time played", "Save %", "Goals against", ...(gone ? [`${t.season}`] : [])]} rows={nets.map((g) => [who(g.p), String(g.games), minutes(g.seconds), both(g.saves, g.saves + g.against), String(g.against), ...(gone ? [now(g.p)] : [])])} />
      {goalies.length > 0 && <p className="noprint">{goalies.map((g) => <a key={g.id} className="button" href={`#/scout/${g.id}`}>Where {g.name} gets beaten</a>)}</p>}
      <Table title={`New in ${t.season}`} note={`What they did in ${year} at another Division I school.`} head={["Player", "From", year.toString()]} rows={transfers.map((p) => [who({ ...p, now: "Back" }), p.from, did(p.line!)])} />
      {others.length > 0 && <section><h2>{transfers.length ? "Other new players" : `New in ${t.season}`}</h2><p className="hint">Freshmen, goalies, and transfers with no {year} Division I stats we could match.</p><p>{others.map((p) => `${who({ ...p, now: "Back" })}${p.from ? ` from ${p.from}` : ""}`).join("; ")}</p></section>}
      {sat.length > 0 && <section><h2>Back, but didn't play in {year}</h2><p className="hint">On both rosters, but in no {year} box score. Could be hurt, redshirted or a backup.</p><p>{sat.map(who).join("; ")}</p></section>}
      <Table title="How they play" note={`The whole team in ${year}${last ? ", last 5 games" : ""}, players who left included. Denver's column and rank are our whole ${year} season.${last ? ` ${t.team}'s rank shows where these 5 games would sit next to other teams' full seasons, and 5 games can swing a lot.` : ""} Assisted Goal % and Possessions per Game show style, so they aren't ranked.`} head={["", t.team, "Rank", "Denver", "Denver's rank", "Division I average"]}
        rows={STYLE.map((k) => { const a = stats.find((x) => x.s.id === k)!, b = ours.find((x) => x.s.id === k)!; return [label(a.s), a.mine.text, STYLE_ONLY.includes(k) ? "–" : place(a), b.mine.text.replace(/ \(.*/, ""), STYLE_ONLY.includes(k) ? "–" : place(b), a.avg]; })} />
      <Table title="When they score" head={["Quarter", "Their goals", "Goals they gave up", "Plus/minus"]} rows={quarters(games).map((q) => [q.name, String(q.us), String(q.them), q.us > q.them ? `+${q.us - q.them}` : q.us < q.them ? `−${q.them - q.us}` : "0"])} />
      <Table title="Their games" head={["Game", "Win/Loss", "Score"]} rows={games.map((g) => [`vs. ${g.opponent}, ${niceDate(g.date)}`, g.us > g.them ? "Win" : "Loss", `${g.us}–${g.them}`])} />
    </div>
  );
}

function NotesBox({ t }: { t: ScoutTeam }) {
  const box = useNotes(t.notes, (x) => void saveTeamNotes(t.id, x));
  if (VIEW) return t.notes ? <section><h2>Notes</h2><p className="notes">{t.notes}</p></section> : null;
  return <section className={box.value ? "goalienote" : "goalienote noprint"}><label className="notes">Notes<textarea className="noprint" rows={3} placeholder="What you see on film, and the plan" {...box} /></label><p className="onlyprint notes">{box.value}</p></section>;
}
