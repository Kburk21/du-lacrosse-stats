import type { Player, Position } from "../types";
import { slug } from "./db";

export interface RosterRow { number: string; name: string; position: Position; classYear: string }
export interface RosterParse { rows: RosterRow[]; problems: string[] }

const POS: Record<string, Position> = {
  a: "A", att: "A", attack: "A", attackman: "A",
  m: "M", mid: "M", mf: "M", midfield: "M", midfielder: "M",
  d: "D", def: "D", defense: "D", defence: "D", defender: "D", defenseman: "D",
  lsm: "LSM", "long stick midfield": "LSM", "long stick midfielder": "LSM", "long-stick midfielder": "LSM",
  dm: "DM", ssdm: "DM", ss: "DM", ssm: "DM", sdm: "DM", "defensive midfield": "DM", "defensive midfielder": "DM", "short stick defensive midfielder": "DM",
  fogo: "FOGO", fo: "FOGO", "f/o": "FOGO", faceoff: "FOGO", "face-off": "FOGO", "faceoff specialist": "FOGO", "face-off specialist": "FOGO",
  g: "G", gk: "G", goalie: "G", goalkeeper: "G", goaltender: "G",
};
/** "Attack/Midfield" uses the first one. Unknown words come back blank. */
export const toPosition = (s: string): Position => {
  const t = s.trim().toLowerCase().replace(/\.$/, "");
  return POS[t] ?? POS[t.split(/\s*[/,]\s*/)[0]] ?? "";
};

const CLASS = /^(rs?[-\s]?)?(fr|so|jr|sr|gr|gs|5th|6th|freshman|sophomore|junior|senior|graduate|grad)\.?(\s+student)?$/i;
const SUFFIX = /^(jr|sr|ii|iii|iv)\.?$/i;
const isNumber = (s: string) => /^#?\d{1,2}$/.test(s.trim());
const cleanNumber = (s: string) => s.trim().replace(/^#/, "");

/** "Doe , John" becomes "John Doe". "Sam Smith, Jr." stays put. */
export const cleanName = (s: string) => {
  const t = s.replace(/\s+/g, " ").trim();
  const m = t.match(/^([^,]+?)\s*,\s*(.+)$/);
  return m && !SUFFIX.test(m[2]) ? `${m[2]} ${m[1]}` : t;
};

/** "A.J. O'Neil" and "AJ ONeil" are the same name. */
const nameKey = (s: string) => slug(s.replace(/[.'’‘`]/g, ""));
const noSuffix = (s: string) => nameKey(s.replace(/[\s,]+(jr|sr|ii|iii|iv)\.?$/i, ""));

function splitLine(line: string, sep: string): string[] {
  const out: string[] = [];
  let cur = "", q = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (q) {
      if (c === '"' && line[i + 1] === '"') { cur += '"'; i++; }
      else if (c === '"') q = false;
      else cur += c;
    } else if (c === '"' && cur.trim() === "") { q = true; cur = ""; }
    else if (c === sep) { out.push(cur.trim()); cur = ""; }
    else cur += c;
  }
  out.push(cur.trim());
  return out;
}

const HEAD: Record<string, string> = {
  "#": "number", no: "number", num: "number", number: "number", jersey: "number", "jersey number": "number",
  name: "name", "full name": "name", player: "name", "player name": "name",
  first: "first", "first name": "first", last: "last", "last name": "last",
  pos: "position", position: "position",
  class: "classYear", yr: "classYear", year: "classYear", "class year": "classYear", "academic year": "classYear", cl: "classYear",
};
const headKey = (s: string) => HEAD[s.toLowerCase().replace(/\.$/, "").trim()];

/** Team websites copied in "list view" put every label and value on its own line. */
function parseWebList(lines: string[]): RosterRow[] {
  const rows: RosterRow[] = [];
  let cur: RosterRow | null = null;
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i];
    const jersey = l.match(/^jersey number\s*(\d{1,2})?$/i);
    if (jersey) {
      const number = jersey[1] ?? lines[++i] ?? "";
      cur = isNumber(number) ? { number: cleanNumber(number), name: cleanName(lines[++i] ?? ""), position: "", classYear: "" } : null;
      if (cur) rows.push(cur);
    } else if (cur) {
      const p = l.match(/^position\s*(.*)$/i), y = l.match(/^academic year\s*(.*)$/i);
      if (p) cur.position = toPosition(p[1] || lines[++i] || "");
      else if (y) cur.classYear = y[1] || lines[++i] || "";
      else if (/^(full bio|coaching staff)/i.test(l)) cur = null;
    }
  }
  return rows;
}

export function parseRoster(text: string): RosterParse {
  const problems: string[] = [];
  const lines = text.replace(/^﻿/, "").split(/\r?\n/).map((l) => l.replace(/ /g, " ")).filter((l) => l.trim());
  if (!lines.length) return { rows: [], problems: [] };

  let rows: RosterRow[] = [];
  if (lines.some((l) => /^\s*jersey number\b/i.test(l))) {
    rows = parseWebList(lines.map((l) => l.trim()));
  } else {
    const sep = lines.some((l) => l.includes("\t")) ? "\t" : ",";
    let cols: (string | undefined)[] | null = null;
    for (const line of lines) {
      const cells = splitLine(line, sep);
      const keys = cells.map(headKey);
      if (keys.filter(Boolean).length >= 2) { cols = keys; continue; }
      const row: RosterRow = { number: "", name: "", position: "", classYear: "" };
      if (cols) {
        if (cells.slice(cols.length).some(Boolean)) {
          problems.push(`Skipped "${line.trim()}" because it has more columns than the top row. A name written "Last, First" needs quotes around it.`);
          continue;
        }
        const c = cols;
        const at = (k: string) => { const i = c.indexOf(k); return i < 0 ? "" : cells[i] ?? ""; };
        row.number = cleanNumber(at("number"));
        row.name = cleanName(at("name") || `${at("first")} ${at("last")}`);
        row.position = toPosition(at("position"));
        row.classYear = at("classYear");
        if (row.name && at("position") && at("position") !== "-" && !row.position)
          problems.push(`#${row.number} ${row.name}: I don't know the position "${at("position")}", so I left it blank.`);
      } else {
        // No top row: work out each piece by what it looks like.
        for (const c of cells) {
          if (!c) continue;
          if (!row.number && isNumber(c)) row.number = cleanNumber(c);
          else if (!row.position && toPosition(c)) row.position = toPosition(c);
          else if (!row.classYear && CLASS.test(c)) row.classYear = c;
          else if (!row.name && /[a-z]/i.test(c)) row.name = cleanName(c);
        }
      }
      if (/^(team|totals?)$/i.test(row.name) || (!row.name && !row.number)) continue;
      if (!isNumber(row.number) || !row.name) {
        if (cells.length > 1) problems.push(`Skipped "${line.trim().slice(0, 80)}" because it's missing a ${row.name ? "jersey number" : "name"}.`);
        continue;
      }
      rows.push(row);
    }
  }
  const seen = new Map<string, string>();
  for (const r of rows) {
    const other = seen.get(r.number);
    if (other) problems.push(`#${r.number} is listed twice: ${other} and ${r.name}.`);
    seen.set(r.number, r.name);
  }
  return { rows, problems };
}

export interface RosterChanges {
  toSave: Omit<Player, "updatedAt">[];
  added: RosterRow[];
  changed: { before: Player; after: RosterRow }[];
  same: number;
  /** On the roster now but not in the new list. Never removed automatically. */
  notInList: Player[];
}

/** Compare a new list with the saved roster. A blank in the new list never wipes out something you already have. */
export function compareRoster(existing: Player[], rows: RosterRow[], teamId: string, season: number): RosterChanges {
  const out: RosterChanges = { toSave: [], added: [], changed: [], same: 0, notInList: [] };
  const left = new Map(existing.filter((p) => !p.deleted).map((p) => [p.id, p]));
  const taken = new Set(left.keys());
  for (const r of rows) {
    const mates = [...left.values()].filter((p) => nameKey(p.name) === nameKey(r.name));
    // Box scores often drop "Jr." or "III". Only treat those as one player when the number matches too.
    const old = mates.find((p) => p.number === r.number) ?? mates[0]
      ?? [...left.values()].find((p) => p.number === r.number && noSuffix(p.name) === noSuffix(r.name));
    if (!old) {
      // Built from the roster itself, so importing the same list on two devices matches up.
      let id = `player-${teamId.replace("team-", "")}-${season}-${r.number}-${slug(r.name)}`;
      while (taken.has(id)) id += "-2";
      taken.add(id);
      out.added.push(r);
      out.toSave.push({ id, teamId, season, ...r });
      continue;
    }
    left.delete(old.id);
    const after = { number: r.number, name: r.name, position: r.position || old.position, classYear: r.classYear || old.classYear };
    if (after.number === old.number && after.name === old.name && after.position === old.position && after.classYear === old.classYear) { out.same++; continue; }
    out.changed.push({ before: old, after });
    out.toSave.push({ ...old, ...after });
  }
  out.notInList = [...left.values()];
  return out;
}

export const byNumber = (a: { number: string }, b: { number: string }) => Number(a.number) - Number(b.number) || a.number.length - b.number.length;

/** Find a player by the name on the official sheet. Tries the exact name, then without "Jr." or "III". */
export const findPlayer = (players: Player[], name: string) =>
  name ? players.find((p) => nameKey(p.name) === nameKey(name)) ?? players.find((p) => noSuffix(p.name) === noSuffix(name)) : undefined;
