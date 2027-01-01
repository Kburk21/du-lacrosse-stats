/** Every saved record carries these, so two devices can be combined safely. */
export interface Rec {
  id: string;
  updatedAt: number;
  /** Deleted things are marked, not erased, so a delete reaches other devices and can be undone. */
  deleted?: boolean;
}
export const POSITIONS = ["A", "M", "D", "LSM", "DM", "FOGO", "G"] as const;
export type Position = (typeof POSITIONS)[number] | "";

export interface Team extends Rec { name: string }
export interface Player extends Rec {
  teamId: string;
  season: number;
  /** Text, not a number: "0" and "00" are different jerseys. */
  number: string;
  name: string;
  position: Position;
  classYear: string;
}
export type Site = "Home" | "Away" | "Neutral";
export interface Game extends Rec {
  opponentId: string;
  date: string; // YYYY-MM-DD
  season: number;
  site: Site;
  notes: string;
  /** Team totals from the official box score, by quarter. Only used to check our count. */
  official?: OfficialTotals;
  /** The season file's copy, put away because his own copy of this game has the work. Not a delete he made. */
  putAway?: boolean;
}

/** Us = Denver. Them = the opponent. "" = neither, like a media timeout. */
export type Side = "us" | "them";
export const COUNTS = ["goals", "shots", "onGoal", "saves", "turnovers", "clearsGood", "clears", "groundBalls", "faceoffs"] as const;
export type CountName = (typeof COUNTS)[number];
/** One number per quarter. */
export type Totals = Record<CountName, number[]>;
export type OfficialTotals = Record<Side, Partial<Totals>>;

export type PlayType = "faceoff" | "goal" | "shot" | "turnover" | "shotClock" | "groundBall" | "clear" | "penalty" | "timeout" | "goalie" | "break" | "unknown";
/** One line of the official play-by-play. */
export interface Play extends Rec {
  gameId: string;
  possessionId: string;
  period: number;
  order: number;
  /** "9:33", or "" when the official sheet doesn't list a time. */
  clock: string;
  type: PlayType;
  side: Side | "";
  /** Who did it. On a faceoff, our FOGO. */
  player: string;
  playerId: string;
  /** Assist, goalie who saved it, or who caused the turnover. On a faceoff, their FOGO. */
  other: string;
  otherId: string;
  /** On a faceoff, who picked up the ground ball. */
  ground: string;
  groundId: string;
  /** Wide, High, Saved, Good, Failed, Violation, or the penalty. */
  detail: string;
  manUp: boolean;
  /** The line exactly as the official sheet has it. */
  raw: string;
}
/** One team's time with the ball. It changes only when the other team gets it, on a goal, or when the quarter ends. */
export interface Possession extends Rec {
  gameId: string;
  period: number;
  order: number;
  side: Side;
  /** A start time the coach typed in. Otherwise it comes from the plays. */
  startClock: string;
  /** How it started or ended, when the coach answered that from film. */
  startHow?: string;
  endHow?: string;
  /** Review questions the coach has already answered "looks right" to. */
  checked: string[];
}
/** What the coach tags on one faceoff. Players are saved by id, so a fixed jersey number never breaks a tag. */
export interface FaceoffTags {
  fogo: string; theirFogo: string;
  /** A player, or "none" when we only had one wing. */
  draw: string; nonDraw: string; theirDraw: string; theirNonDraw: string;
  call: string;
  /** In order: clamp, then counter. */
  moves: string[]; theirMoves: string[];
  /** Did we win the first move? Y or N. */
  first: string;
  /** One of SPOTS: where the ball came out, always from our view. */
  out: string;
  /** The old question, from the view of whoever got it. Not asked any more, but older faceoffs have it. */
  direction: string;
  gbSide: Side | ""; gb: string;
  /** Y, N, or N/A when there was no ground ball. */
  firstTry: string;
  /** Our players who had a chance at the ground ball, in order. */
  chances: string[];
  /** Did we get it to our attack? Y or N. The main faceoff number. */
  toAttack: string;
  outcome: string; next: string; on: string;
  /** Who won it on film, when the official sheet has that wrong. */
  won: Side | "";
  wingTags: string[];
  /** Whistle to control. 0 = not timed. */
  seconds: number;
  notes: string;
}
/** Only what the coach tagged. Everything else is filled in from the official play each time. */
export interface Faceoff extends Rec {
  gameId: string;
  period: number;
  clock: string;
  winner: Side | "";
  violation: Side | "";
  /** true = the coach checked film and it wasn't a faceoff. false = it was after all. */
  notReal?: boolean;
  /** A corrected sheet changed its time, so its tags live under this id now. */
  movedTo?: string;
  tags: Partial<FaceoffTags>;
  /** When each tag was last changed, so two devices can be combined tag by tag. */
  when?: Record<string, number>;
  /** The coach added this one by hand. */
  added?: boolean;
  /** Odd combinations he's said are right. */
  checked: string[];
}
/** What the coach tags on one shot. The spot is in yards: x across from the left sideline, y out from the end line behind the cage. */
export interface ShotTags {
  shooter: string;
  /** Goal, Saved, Missed, Pipe or Blocked. */
  result: string;
  x: number | null; y: number | null;
  /** Which of the nine boxes, as the shooter sees it. */
  /** One of CAGE, or one of MISSES when it missed. */
  cage: string;
  /** The head coach's three questions. A or B isn't defined yet, so a shot can be finished without it. */
  contested: string; feet: string; grade: string;
  /** Everything from here to `after` is optional. `stick` is no longer asked, but older shots still have it. */
  /** Right or Left: his top hand on this shot. */
  hand: string;
  arm: string; how: string; extras: string[]; stick: string; setting: string; situation: string;
  /** Who got the ball when it didn't score. "end" = the quarter ran out. */
  after: Side | "end" | "";
  assist: string;
  /** Who threw the pass before the assist. */
  before: string;
  notes: string;
}
/** One shot by either team. The goalie section will use the same records, so a shot is never tagged twice. */
export interface Shot extends Rec {
  gameId: string; side: Side; period: number; clock: string;
  notReal?: boolean;
  /** A corrected sheet changed its time, so its tags live under this id now. */
  movedTo?: string;
  tags: Partial<ShotTags>;
  when?: Record<string, number>;
  added?: boolean;
  checked: string[];
}
export const DU_ID = "team-denver";

/* ---------- Goalie scout ---------- */

/** One goal a scouted goalie's team gave up, read from their play-by-play. */
export interface ScoutGoal { period: number; clock: string; shooter: string; assist: string; manUp: boolean; /** Who was in goal, as the sheet writes him. */ goalie: string }
/** Another team's game from last season, kept only for the goals they gave up. Comes from the scout file, never edited. */
export interface ScoutGame extends Rec {
  /** The team whose goalie we scout, as they were last season. */
  team: string; opponent: string; date: string; site: Site; season: number;
  goals: ScoutGoal[];
  /** Anything the sheet left out that we had to work out, like a goalie change worked out from his minutes. */
  note?: string;
  /** Everyone who played in goal for `team`, as the sheet writes them. */
  goalies: string[];
}
/** A goalie we'll face. Hand and notes are the coach's. */
export interface ScoutGoalie extends Rec {
  /** The team he plays for next season. */
  team: string; season: number; name: string; number: string;
  /** The team he played for on film, if different. */
  filmTeam: string;
  /** Back, Not confirmed, or No film. */
  status: string;
  /** Right or Left: the side he holds his stick on. */
  hand: string;
  notes: string;
  /** When hand and notes were last changed, so two devices combine answer by answer. */
  when?: Record<string, number>;
  /** Last season, from the official stats. */
  last: { games: number; minutes: string; goalsAgainst: number; saves: number };
}

/** [player's place in the list, goals, assists, shots, shots on goal, ground balls, turnovers, caused turnovers, faceoffs won, faceoffs lost] */
export type TeamLine = number[];
export interface TeamPlayer { name: string; number: string; pos: string; /** Class in the new season if he's back, or last season if not. */ year: string;
  /** Back = on the new roster. Gone = not on it. Unknown = the roster isn't posted. */ now: "Back" | "Gone" | "Unknown" }
/** A team we'll face: last season's box scores and the new roster. Only the notes are the coach's. */
export interface ScoutTeam extends Rec {
  team: string; season: number;
  /** When the scouting file was made, so an older file never replaces a newer one. */
  made: number;
  /** When the new roster was read, or "" if it wasn't posted. */
  roster: string;
  players: TeamPlayer[];
  games: { date: string; opponent: string; us: number; them: number; lines: TeamLine[];
    /** [player, seconds played, goals against, saves] */ goalies: number[][];
    /** [quarter, scorer, passer or -1, 1 if man-up]. Scorer is -1 if the sheet leaves him out. */ goals: number[][];
    /** Goals allowed in each quarter. */ against: number[] }[];
  /** New to the roster. `line` is his last season at another Division I school: games, then the same order as TeamLine after the player. */
  added: { name: string; number: string; pos: string; year: string; from: string; line?: number[] }[];
  notes: string; when?: Record<string, number>;
}
