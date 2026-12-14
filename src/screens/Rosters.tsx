import { useState } from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { db, findOrAddTeam, findTeam, save } from "../lib/db";
import { byNumber, compareRoster, parseRoster, type RosterRow } from "../lib/roster";
import { DU_ID, POSITIONS, type Player, type Team } from "../types";
import { Choice, Modal, ask, go, nameBox, plural, toast, useRoute } from "../ui";

function ImportRoster({ teamId, teamName, season, existing, onClose }: { teamId: string; teamName: string; season: number; existing: Player[]; onClose: () => void }) {
  const [text, setText] = useState("");
  const { rows, problems } = parseRoster(text);
  const c = compareRoster(existing, rows, teamId, season);
  const line = (r: RosterRow) => `#${r.number} ${r.name}${r.position ? `, ${r.position}` : ""}`;
  return (
    <Modal title={`${teamName} roster, ${season}`} onClose={onClose} save={{
      label: c.toSave.length ? `Save ${plural(c.toSave.length, "player")}` : "Save", disabled: !c.toSave.length,
      run: async () => { await save("players", c.toSave); toast(`Saved ${plural(c.toSave.length, "player")}.`); onClose(); },
    }}>
      <p>Open the team's roster page, select everything, copy it, and paste it here. A spreadsheet works too.</p>
      <textarea aria-label="Paste the roster here" rows={5} value={text} onChange={(e) => setText(e.target.value)} placeholder="Paste the roster here" />
      <label className="filebtn">Choose a file instead
        <input type="file" accept=".csv,.txt,text/csv,text/plain" onChange={async (e) => { const f = e.target.files?.[0]; if (f) setText(await f.text()); e.target.value = ""; }} /></label>
      {text.trim() && !rows.length && <p className="error" role="alert">I couldn't find any players in that. Each player needs a jersey number and a name.</p>}
      {rows.length > 0 && (
        <div className="preview">
          <p><b>Found {plural(rows.length, "player")}:</b> {c.added.length} new, {c.changed.length} changed, {c.same} the same.</p>
          {c.changed.length > 0 && <ul>{c.changed.map((x) => <li key={x.before.id}>{line(x.before)} becomes {line(x.after)}</li>)}</ul>}
          {c.added.length > 0 && <details><summary>Show the {plural(c.added.length, "new player")}</summary><p className="names">{c.added.map(line).join(" · ")}</p></details>}
          {c.notInList.length > 0 && <details><summary>{plural(c.notInList.length, "player")} not in this list, staying on the roster</summary><p className="names">{c.notInList.map((p) => `#${p.number} ${p.name}`).join(" · ")}</p></details>}
        </div>
      )}
      {problems.length > 0 && <div className="warnbox"><b>Check these:</b><ul>{problems.map((p) => <li key={p}>{p}</li>)}</ul></div>}
    </Modal>
  );
}

function PlayerForm({ player, teamId, teamName, season, others, onClose }: { player?: Player; teamId: string; teamName: string; season: number; others: Player[]; onClose: () => void }) {
  const [number, setNumber] = useState(player?.number ?? "");
  const [name, setName] = useState(player?.name ?? "");
  const [position, setPosition] = useState(player?.position ?? "");
  const [classYear, setClassYear] = useState(player?.classYear ?? "");
  const [error, setError] = useState("");
  const same = others.find((p) => p.number === number.trim() && p.id !== player?.id);
  const submit = async () => {
    if (!/^\d{1,2}$/.test(number.trim())) return setError("Enter a jersey number, 0 to 99.");
    if (!name.trim()) return setError("Enter the player's name.");
    await save("players", [{ ...player, id: player?.id ?? crypto.randomUUID(), teamId: player?.teamId ?? teamId, season: player?.season ?? season, number: number.trim(), name: name.trim(), position, classYear: classYear.trim() }]);
    onClose();
  };
  return (
    <Modal title={`${player ? "Edit" : "Add"} ${teamName} player`} onClose={onClose} save={{ label: "Save", run: submit }}>
      {error && <p className="error" role="alert">{error}</p>}
      <div className="pair">
        <label className="field num"><span className="label">Number</span><input inputMode="numeric" value={number} onChange={(e) => setNumber(e.target.value)} /></label>
        <label className="field"><span className="label">Name</span><input value={name} onChange={(e) => setName(e.target.value)} {...nameBox} /></label>
        <label className="field num"><span className="label">Class</span><input value={classYear} onChange={(e) => setClassYear(e.target.value)} placeholder="Jr." /></label>
      </div>
      <Choice label="Position" options={POSITIONS} value={position} onChange={(p) => setPosition(p === position ? "" : p)} />
      {same && <p className="warnbox">#{same.number} is also {same.name}. You can save it, but two players with one number are hard to tell apart when tagging.</p>}
      {player && <button className="danger" onClick={() => ask(`Remove #${player.number} ${player.name} from the roster?`, "Remove", async () => {
        await save("players", [{ ...player, deleted: true }]);
        toast(`Removed ${player.name}.`, () => void bringBack(player));
        onClose();
      })}>Remove from roster</button>}
    </Modal>
  );
}

const bringBack = (p: Player) => save("players", [{ ...p, deleted: undefined }]);

/** For a new school, or fixing the spelling of one. Renaming keeps its games and players. */
function TeamForm({ team, canRemove, onClose, onDone }: { team?: Team; canRemove?: boolean; onClose: () => void; onDone: (id: string) => void }) {
  const [name, setName] = useState(team?.name ?? "");
  const [error, setError] = useState("");
  const submit = async () => {
    if (!/[a-z0-9]/i.test(name)) return setError("Enter the school's name.");
    const other = await findTeam(name);
    if (team && other && other.id !== team.id) return setError(`You already have a team called ${other.name}.`);
    if (team) await save("teams", [{ ...team, name: name.trim() }]);
    const id = team?.id ?? (await findOrAddTeam(name));
    onClose();
    setTimeout(() => onDone(id));
  };
  return (
    <Modal title={team ? "Rename team" : "New team"} onClose={onClose} save={{ label: "Save", run: submit }}>
      {error && <p className="error" role="alert">{error}</p>}
      <label className="field"><span className="label">School</span><input value={name} onChange={(e) => setName(e.target.value)} {...nameBox} /></label>
      {team && canRemove && <button className="danger" onClick={() => ask(`Remove ${team.name}?`, "Remove", async () => {
        await save("teams", [{ ...team, deleted: true }]); onClose(); setTimeout(() => onDone(DU_ID));
      })}>Remove this team</button>}
    </Modal>
  );
}

export function Rosters() {
  const [, teamParam, seasonParam] = useRoute();
  const teamId = teamParam || DU_ID;
  const [importing, setImporting] = useState(false);
  const [editing, setEditing] = useState<Player | "new" | null>(null);
  const [teamForm, setTeamForm] = useState<"new" | "rename" | null>(null);
  const data = useLiveQuery(async () => {
    const seasons = new Set<number>((await db.players.orderBy("[teamId+season]").keys() as unknown as [string, number][]).map((k) => k[1]));
    for (const g of await db.games.toArray()) if (!g.deleted) seasons.add(g.season);
    const season = Number(seasonParam) || Math.max(...seasons, 2026);
    seasons.add(season); seasons.add(2026); seasons.add(2027);
    const all = (await db.players.where({ teamId, season }).toArray()).sort(byNumber);
    return {
      inUse: (await db.games.toArray()).some((g) => !g.deleted && g.opponentId === teamId) || (await db.players.toArray()).some((p) => !p.deleted && p.teamId === teamId),
      removed: all.filter((p) => p.deleted),
      season, seasons: [...seasons].sort(),
      teams: (await db.teams.toArray()).filter((t) => !t.deleted).sort((a, b) => Number(b.id === DU_ID) - Number(a.id === DU_ID) || a.name.localeCompare(b.name)),
      players: all.filter((p) => !p.deleted),
    };
  }, [teamId, seasonParam]);
  if (!data) return null;
  const { season, players } = data;
  const team = data.teams.find((t) => t.id === teamId);
  const open = (t: string, s: number) => go(`/rosters/${t}/${s}`);
  return (
    <>
      <header className="top"><h1>Rosters</h1>
        <div className="actions"><button onClick={() => setEditing("new")}>Add one player</button><button className="primary" onClick={() => setImporting(true)}>Paste a roster</button></div>
      </header>
      <div className="filters">
        <div className="choices">{data.teams.map((t) => <button key={t.id} aria-pressed={t.id === teamId} onClick={() => open(t.id, season)}>{t.name}</button>)}
          <button onClick={() => setTeamForm("new")}>New team</button></div>
        <div className="choices">{data.seasons.map((s) => <button key={s} aria-pressed={s === season} onClick={() => open(teamId, s)}>{s}</button>)}</div>
      </div>
      <div className="top tight"><h2>{team?.name} {season} ({plural(players.length, "player")})</h2>
        {team && teamId !== DU_ID && <button onClick={() => setTeamForm("rename")}>Rename team</button>}</div>
      {players.length === 0 && <p className="empty">No players yet. Tap <b>Paste a roster</b> to add the whole team at once.</p>}
      <div className="roster">
        {players.map((p) => <button key={p.id} onClick={() => setEditing(p)}><b>{p.number}</b><span>{p.name}</span><small>{[p.position || "No position", p.classYear].filter(Boolean).join(", ")}</small></button>)}
      </div>
      {data.removed.length > 0 && (
        <details><summary>Removed players ({data.removed.length})</summary>
          <ul className="rows">{data.removed.map((p) => <li key={p.id}><span>#{p.number} {p.name}</span><button onClick={() => bringBack(p)}>Bring back</button></li>)}</ul>
        </details>
      )}
      {importing && <ImportRoster teamId={teamId} teamName={team?.name ?? ""} season={season} existing={players} onClose={() => setImporting(false)} />}
      {editing && <PlayerForm player={editing === "new" ? undefined : editing} teamId={teamId} teamName={team?.name ?? ""} season={season} others={players} onClose={() => setEditing(null)} />}
      {teamForm && <TeamForm team={teamForm === "rename" ? team : undefined} canRemove={!data.inUse} onClose={() => setTeamForm(null)} onDone={(t) => open(t, season)} />}
    </>
  );
}
