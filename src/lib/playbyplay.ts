import type { CountName, OfficialTotals, PlayType, Side } from "../types";
import { cleanName } from "./roster";

/** One play as read from the official sheet, before it belongs to a game. */
export interface RawPlay {
  period: number; clock: string; type: PlayType; side: Side | "";
  player: string; other: string; ground: string; detail: string; manUp: boolean; raw: string;
}
export interface PlayByPlay {
  plays: RawPlay[];
  /** What the sheet calls the other team, like "Cuse". */
  themName: string;
  /** "Men's Lacrosse vs Syracuse on 3/16/2026", when reading a saved page. */
  title: string;
  official?: OfficialTotals;
  problems: string[];
}
interface Row { period: number; clock: string; text: string; home: boolean | null }

const DENVER = /^(denver|denv|den|du|university of denver)$/i;
const squash = (s: string | null | undefined) => (s ?? "").replace(/[\s ]+/g, " ").trim();
const CLOCK = /^\d{1,2}:\d{2}$/;
/** Hofstra's sheet writes "13::14". */
const tidyClock = (raw: string) => { const s = raw.replace("::", ":"); return CLOCK.test(s) ? s.replace(/^0(\d:)/, "$1") : ""; };
const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
/** Some sheets write "SMITH, John". "Team" means nobody in particular. */
const person = (s: string) => (/^(by )?team$/i.test(s.trim()) ? "" : cleanName(s));
const sentence = (s: string) => s.charAt(0).toUpperCase() + s.slice(1).toLowerCase();
export const seconds = (clock: string) => { const [m, s] = clock.split(":").map(Number); return m * 60 + s; };

/** These lines name a team with nothing after it, so they tell us what each team is called. */
const TEAM_LINES = [
  /at goalie for (.+?)\.?$/, /^Clear attempt by (.+?) (?:good|failed)\.?$/i, /^Timeout by (?!(?:the )?(?:officials?|refs?|referees?|media)\b)(.+?)\.?$/i,
  /clock violation by (.+?)\.?$/i, /^Faceoff .+ won by (.+?)(?: \(|,|\.?$)/i,
];
const PLAY_LINE = /^(Faceoff |Shot by |GOAL by |Turnover by |Ground ball pickup |Clear attempt |Penalty on |Timeout by |\d+-second clock |Shot clock |Media Timeout|Play under review)|at goalie for /i;

/** Lines that aren't plays, on sheets from some other schools. */
const NOT_PLAYS = /^Start of Quarter|\bStarters: |^End[- ]of[- ](period|game|quarter|ot\b)|^Start of (\w+ )?(period|game|ot\b)| substitution: .+ for /i;

/** `US` is whose side we're on: Denver, or for the goalie scout, the team we're scouting. */
function readRows(all: Row[], US: RegExp = DENVER): Omit<PlayByPlay, "title" | "official"> {
  const rows = all.filter((r) => !NOT_PLAYS.test(r.text));
  const problems: string[] = [];
  const names = new Set<string>();
  for (const r of rows) for (const re of TEAM_LINES) { const m = r.text.match(re); if (m) names.add(m[1].trim()); }
  const them = [...names].filter((n) => !US.test(n)), us = [...names].filter((n) => US.test(n));
  if (!us.length) throw new Error("I couldn't find Denver in this play-by-play. Make sure it's one of our games.");
  if (!them.length) throw new Error("I couldn't tell who the other team is. Paste the whole quarter, from the first play to End of Period.");
  // Longest first, so a short name never matches the front of a longer one.
  const T = `(${[...names].sort((a, b) => b.length - a.length).map(esc).join("|")})`;
  const side = (n: string): Side => (US.test(n) ? "us" : "them");
  const re = (s: string) => new RegExp(s.replace("TEAM", T), "i");
  const R = {
    goalie: re("^(?:(.+) )?at goalie for TEAM ?\\.?$"),
    faceoff: re("^Faceoff (.+?) vs\\.? (.+?) won by TEAM(?!\\w)(.*)$"),
    faceoffGround: /Ground ball pickup by /i,
    goal: re("^GOAL by TEAM (.+?)((?: ?\\([^)]*\\))*)(?:, Assist by (.+?))?(?:, goal number.*)?\\.?$"),
    saved: re("^(?:2-point )?Shot by TEAM (.+?),?(?: TEAM)? SAVE (?:by )?(.+?)\\.?$"),
    shot: re("^(?:2-point )?Shot by TEAM(?: (.+))?$"),
    turnover: re("^Turnover by TEAM(?: (.+?))??(?: \\(caused by (.+?)(?: on an? [a-z ]+)?\\))?\\.?$"),
    ground: re("^(?:Ground ball pickup|Draw control) by TEAM(?: (.+?))?\\.?$"),
    clear: re("^Clear attempt by TEAM (good|failed)\\.?$"),
    shotClock: re("clock violation by TEAM ?\\.?$"),
    penalty: re("^Penalty on TEAM (.+?) \\(([^()]+)\\)(.*)$"),
    foul: re("^Foul on TEAM(?: (.+?))?\\.?$"),
    timeout: re("^(?:Timeout by|time ?out) TEAM ?\\.?$"),
  };

  // Faceoffs read "away player vs home player". Work out which one we are.
  const votes = rows.reduce((n, r) => {
    const m = r.home === null ? null : r.text.match(re("(?:by|on|for) TEAM\\b"));
    return m ? n + ((side(m[1]) === "us") === r.home ? 1 : -1) : n;
  }, 0);
  const weAreHome = votes >= 0;

  const plays = rows.map((r): RawPlay => {
    const p: RawPlay = { period: r.period, clock: tidyClock(r.clock), type: "unknown", side: "", player: "", other: "", ground: "", detail: "", manUp: false, raw: r.text };
    const set = (type: PlayType, s: Side | "", player = "", other = "", detail = "") => Object.assign(p, { type, side: s, player: person(player), other: person(other), detail });
    let m: RegExpMatchArray | null;
    if ((m = r.text.match(R.faceoff))) {
      const [away, home] = [m[1], m[2]];
      set("faceoff", side(m[3]), weAreHome ? home : away, weAreHome ? away : home, /violation/i.test(m[4]) ? "Violation" : "");
      const g = m[4].slice(m[4].search(R.faceoffGround)).match(R.ground);
      if (R.faceoffGround.test(m[4])) {
        if (g && side(g[1]) === p.side) p.ground = person(g[2] ?? "");
        else problems.push(`Period ${r.period}, ${p.clock}: the faceoff and its ground ball don't match up. "${r.text}"`);
      }
    } else if ((m = r.text.match(R.goal))) {
      set("goal", side(m[1]), m[2], m[4] ?? "", "Goal");
      p.manUp = /man-up/i.test(m[3] ?? "");
    } else if ((m = r.text.match(R.saved))) set("shot", side(m[1]), m[2], m[3], "Saved");
    else if ((m = r.text.match(R.shot))) {
      // The result is the part in capitals at the end: "Colt Reed HIT POST". Initials like "AJ" are part of the name.
      m[2] ??= "";
      const s = m[2].match(/^(.+?) ((?:WIDE|HIGH|LOW|HIT|BLOCKED|SAVED?|MISSED|OFF)\b[A-Z -]*)\.?$/) ?? m[2].match(/^(.+?(?: (?:II|III|IV))?) (?!(?:II|III|IV)\.?$)([A-Z]{2}[A-Z -]*)\.?$/);
      set("shot", side(m[1]), s ? s[1] : m[2].replace(/\.$/, ""), "", s ? sentence(s[2]) : "");
    } else if ((m = r.text.match(R.turnover))) set("turnover", side(m[1]), m[2], m[3]);
    else if ((m = r.text.match(R.ground))) set("groundBall", side(m[1]), m[2]);
    else if ((m = r.text.match(R.clear))) set("clear", side(m[1]), "", "", sentence(m[2]));
    else if ((m = r.text.match(R.shotClock))) set("shotClock", side(m[1]));
    else if ((m = r.text.match(R.penalty))) set("penalty", side(m[1]), /^team$/i.test(m[2]) ? "" : m[2], "", sentence(m[3].replace("/", ", ")));
    else if ((m = r.text.match(R.foul))) set("penalty", side(m[1]), m[2] ?? "");
    else if ((m = r.text.match(R.timeout))) set("timeout", side(m[1]));
    // Typed by hand with the school's name: "Timeout Hampton", when the sheet calls them HAMP.
    else if ((m = r.text.match(/^time ?out ([a-z][a-z .']+)$/i)) && [...names].some((n) => m![1].toLowerCase().startsWith(n.toLowerCase()))) set("timeout", side([...names].find((n) => m![1].toLowerCase().startsWith(n.toLowerCase()))!));
    else if ((m = r.text.match(R.goalie))) set("goalie", side(m[2]), m[1] ?? "");
    else if (/^time ?out by (the )?(officials?|refs?|referees?|media)\b|^(media|medic|officials?) (time ?out|t\.?o\b)|turned over by ref|officials? review|lightning delay|^goal scored with|^\w+ (timeout|goal) at \d|media timeout|under review|clock warning|challenge|^replay\.?$|after review|^call is (upheld|overturned)/i.test(r.text)) set("break", "");
    return p;
  });
  for (const p of plays) if (p.type === "unknown") problems.push(`I couldn't read this line: "${p.raw}"`);
  return { plays, themName: them[0], problems };
}

/** Read a saved copy of the official game page. It holds every quarter. */
/** Every play line on the page, in order, whichever layout it uses. */
export function pageLines(doc: Document): string[] {
  if (doc.querySelector("div.stats[period], div.sscore")) return [...doc.querySelectorAll("div.stats[period], div.sscore")].map((n) => squash(n.querySelector(".home-content")?.textContent) || squash(n.querySelector(".away-content")?.textContent)).filter(Boolean);
  return [...doc.querySelectorAll("table")].filter((t) => /plays$/i.test(squash(t.caption?.textContent))).flatMap((t) => [...t.querySelectorAll("tbody tr")].map((r) => { const c = [...r.querySelectorAll("td")].map((x) => squash(x.textContent)); return c.length < 6 ? "" : c[5] || c[1]; })).filter(Boolean);
}

export function readPage(doc: Document, US: RegExp = DENVER): PlayByPlay {
  const nodes = [...doc.querySelectorAll("div.stats[period], div.sscore")];
  if (!nodes.length) throw new Error("I couldn't find a play-by-play in that file. Save the official box score page from denverpioneers.com and choose that file.");
  const rows: Row[] = [];
  const quarters: Element[] = [];
  for (const n of nodes) {
    // Each quarter is its own block. The page's own quarter label is wrong, so count blocks instead.
    const block = n.parentElement!;
    if (!quarters.includes(block)) quarters.push(block);
    const home = squash(n.querySelector(".home-content")?.textContent), away = squash(n.querySelector(".away-content")?.textContent);
    if (!home && !away) continue; // the blank row that opens a quarter
    rows.push({ period: quarters.indexOf(block) + 1, clock: squash(n.querySelector(".timeline__point")?.textContent), text: home || away, home: !!home });
  }
  const h = doc.querySelector("title")?.textContent ?? "";
  return { ...readRows(rows, US), title: squash(h.split(" - ")[0]), official: readTotals(doc, quarters.length, US) };
}

/** The older page some schools still use: one table per quarter, away plays on the left and home plays on the right. */
export function readOldPage(doc: Document, US: RegExp = DENVER): PlayByPlay {
  const rows: Row[] = [];
  const tables = [...doc.querySelectorAll("table")].filter((t) => /^(period \d+|ot\d*|overtime.*) plays$/i.test(squash(t.caption?.textContent)));
  if (!tables.length) throw new Error("I couldn't find a play-by-play on that page.");
  tables.forEach((t, q) => {
    for (const r of t.querySelectorAll("tbody tr")) {
      const c = [...r.querySelectorAll("td")].map((x) => squash(x.textContent));
      if (c.length < 6) continue;
      const away = c[1], home = c[5];
      if (!away && !home) continue;
      rows.push({ period: q + 1, clock: c[0].replace(/[[\]]/g, ""), text: home || away, home: !!home });
    }
  });
  const h = doc.querySelector("title")?.textContent ?? "";
  return { ...readRows(rows, US), title: squash(h.split(" - ")[0]) };
}

/** Official team totals by quarter, from the tables on the same page. */
function readTotals(doc: Document, quarters: number, US: RegExp = DENVER): OfficialTotals | undefined {
  const out: OfficialTotals = { us: {}, them: {} };
  const cells = (r: HTMLTableRowElement) => [...r.cells].map((c) => squash(c.textContent));
  const put = (name: CountName, row: string[], part?: number) => {
    const nums = row.slice(1, 1 + quarters).map((x) => Number(part === undefined ? x : x.split("-")[part]));
    if (nums.length === quarters && nums.every(Number.isFinite)) out[US.test(row[0]) ? "us" : "them"][name] = nums;
  };
  const LABEL: Record<string, CountName> = { shots: "shots", "shots on goal": "onGoal", saves: "saves", turnovers: "turnovers", clears: "clears", "ground balls": "groundBalls", "face offs": "faceoffs", faceoffs: "faceoffs" };
  for (const table of doc.querySelectorAll("table")) {
    const rows = [...table.rows].map(cells);
    if (/^team$/i.test(rows[0]?.[0] ?? "") && /1st/i.test(rows[0][1] ?? "")) for (const r of rows.slice(1, 3)) put("goals", r);
    let label = "";
    if (rows.some((r) => r[0]?.toLowerCase() === "shots on goal"))
      for (const r of rows) {
        if (r.length === 1) { label = r[0].toLowerCase(); continue; }
        const name = LABEL[label];
        if (name === "clears") { put("clearsGood", r, 0); put("clears", r, 1); } else if (name) put(name, r);
      }
  }
  return Object.keys(out.us).length ? out : undefined;
}

/** Read quarters copied off the page and pasted in. Copying only gets the quarter on screen, so each is pasted separately. */
export function readPasted(quarters: Record<number, string>): PlayByPlay {
  const rows: Row[] = [];
  const seen = new Map<string, number>();
  for (const [q, text] of Object.entries(quarters)) {
    const key = squash(text);
    if (key && seen.has(key)) throw new Error(`Quarters ${seen.get(key)} and ${q} have the same plays in them. Paste the right quarter into each one.`);
    seen.set(key, Number(q));
  }
  for (const [period, text] of Object.entries(quarters).map(([k, v]) => [Number(k), v] as const).sort((a, b) => a[0] - b[0]))
    if (text.trim()) rows.push(...pastedRows(period, text));
  return { ...readRows(rows), title: "" };
}

function pastedRows(period: number, text: string): Row[] {
  const name = period > 4 ? "overtime" : `quarter ${period}`;
  let t = text.split(/\r?\n/).map(squash).filter(Boolean);
  // "Select all" grabs the whole page, so keep only the plays.
  const first = t.findIndex((l) => PLAY_LINE.test(l));
  if (first < 0) throw new Error(`I couldn't find any plays in ${name}. Tap Play-by-play on the game page, pick the quarter, then copy.`);
  const isTime = (s?: string) => !!s && (CLOCK.test(s) || s === "-");
  const isScore = (s?: string) => !!s && /^\d{1,2}$/.test(s);
  // The first time (or goal) on the page is the top of the list, even if the play next to it is one I don't know.
  const top = t.findIndex((l) => CLOCK.test(l) || l === "GOAL");
  t = t.slice(top >= 0 ? Math.min(top, first) : first);
  const ends = t.map((l, i) => (/End of Period$/i.test(l) ? i : -1)).filter((i) => i >= 0);
  if (ends.length > 1) throw new Error(`There's more than one quarter in the box for ${name}. Paste one quarter at a time.`);
  let end = ends[0] ?? -1;
  if (end >= 0) { if (isTime(t[end - 1]) && !CLOCK.test(t[end].slice(0, 5))) end--; }
  else throw new Error(`I can't see "End of Period" in ${name}, so the end may be missing. Copy all the way to the bottom of the quarter.`);
  t = t.slice(0, end);

  // Away plays read time, then play. Home plays read play, then time. Goals have their own little scoreboard.
  const rows: Row[] = [];
  let part: string[] = [];
  let opening = true;
  const flush = () => {
    if (opening && part.length % 2 && isTime(part[0])) part.shift(); // the blank 15:00 that opens a quarter
    opening = false;
    for (let i = 0; i < part.length; i += 2) {
      const [a, b] = [part[i], part[i + 1]];
      if (b === undefined || isTime(a) === isTime(b)) throw new Error(`The times and plays don't line up in ${name}, near "${isTime(a) ? b ?? a : a}". Copy that quarter again, or save the page as a file instead.`);
      rows.push(isTime(a) ? { period, clock: a, text: b, home: false } : { period, clock: b, text: a, home: true });
    }
    part = [];
  };
  for (let i = 0; i < t.length; i++) {
    if (t[i] !== "GOAL") { part.push(t[i]); continue; }
    const home = /^GOAL by /i.test(part[part.length - 1] ?? "") ? part.pop()! : "";
    let clock = "";
    let j = i + 1;
    for (; isScore(t[j]) || isTime(t[j]); j++) if (isTime(t[j])) { if (clock) break; clock = t[j]; }
    if (!clock && isTime(part[part.length - 1])) clock = part.pop()!;
    const goal = home || t[j++] || "";
    if (!/^GOAL by /i.test(goal)) throw new Error(`I couldn't read a goal in ${name}. Copy that quarter again, or save the page as a file instead.`);
    flush();
    rows.push({ period, clock, text: goal, home: home ? true : null });
    i = j - 1;
  }
  flush();
  return rows;
}

/** A saved page can be plain HTML, or a Safari web archive with the HTML tucked inside it. */
export function pageFromFile(text: string): string {
  if (!text.startsWith("bplist")) return text;
  const a = text.search(/<!doctype html|<html/i), b = text.lastIndexOf("</html>");
  return a < 0 || b < 0 ? "" : text.slice(a, b + 7);
}
