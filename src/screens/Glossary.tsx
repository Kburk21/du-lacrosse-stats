import { STATS } from "../lib/faceoffs";
import { BASIC, FILM } from "../lib/shots";
import { StatList } from "../tagging";
import { CRITICAL_STATS } from "../lib/critical";
import { DIVISION } from "../lib/division";
import { POSSESSION, TEAM } from "../lib/teamStats";

const OFFICIAL = { id: "officialWin", name: "Faceoff Win % (official)", what: "How often we got the first clear possession on a faceoff.", how: "Official wins ÷ official faceoffs. It counts even if we lost the ball right after.", why: "It's the number in the box score. It can be higher than Faceoff to Attack %." };

const MAP = { id: "map", name: "Season shot map", what: "Where our shots came from, over every game.", how: "Darker means more shots from there. The darkest part is the busiest spot in whatever you picked, so don't compare how dark two maps are. It uses every shot with a spot marked, even if the rest isn't tagged yet.", why: "Shows where we shoot from the most, for the team or one player. Check it next to Shooting % by spot, because a busy spot isn't always a good one." };

const CAGE_MAP = { id: "cageMap", name: "Where they went", what: "Which part of the cage our shots on cage went to.", how: "Each box counts our goals and saved shots that went there, and how many were goals. Darker means more shots there. The numbers outside the cage are misses marked high, left or right. It's from the shooter's view.", why: "Shows if we keep shooting to the same spot, and which spots score. Goalies can learn our habits too." };

const FOLD = { id: "fold", name: "3D", what: "The fold-up scout page: the field lies flat, the cage stands up, and a line joins where each shot came from to where it went.", how: "It draws goals (blue) and saved shots (red) that have both a field spot and a box on the cage. The cage is drawn bigger than real. Shots are spread out inside their box, and the lines aren't the ball's real flight.", why: "Shows which part of the cage we shoot at from each part of the field, and which of those shots go in." };

const SHEET = [
  { id: "sheetBack", name: "Back, and Gone", what: "Whether a player from last season is on this season's posted roster.", how: "Last season's box scores are matched to the new roster by name. Gone only means not on the posted roster, whatever the reason.", why: "Shows how much of last year's scoring, faceoffs and goaltending you'll see again." },
  { id: "sheetPairs", name: "Who sets up who", what: "How many goals one player scored off a pass from a certain teammate.", how: "Every goal in the play-by-play where the official sheet names both the scorer and the assist.", why: "Shows which two-man connections to take away." },
  { id: "sheetOffPass", name: "Goals off a pass", what: "How many of a player's goals had an assist.", how: "Goals with an assist out of all of that player's goals.", why: "A high number means a finisher you have to find off the ball. A low number means they can beat their man." },
];
const SCOUT_SAVE = { id: "scoutSave", name: "Save % (goalie scout)", what: "How many shots on goal he stopped last season.", how: "Saves divided by saves plus goals against, from every box score he played in, ours included.", why: "Tells you how good he was overall before you look at where he gets beaten." };
const SCOUT_SHARE = { id: "scoutShare", name: "Share of goals", what: "Out of the goals he gave up, how many went to that part of the cage or came from that part of the field.", how: "Goals there divided by goals with that marked. Only goals he gave up are tagged, not his saves.", why: "Shows where he gets beaten most. It doesn't say how often he stops shots there, because saves aren't tagged." };
const STICK_SIDE = { id: "stickSide", name: "Stick side and off side", what: "Which side of the goalie the goal went in on.", how: "Stick side is the side his stick is on. For a right-handed goalie that's the shooter's left column; for a left-handed goalie, the shooter's right. The middle column counts as middle. His hand is set on his page.", why: "Most goalies are weaker on one side. This tells shooters where to aim." };

export const Glossary = () => (
  <>
    <header className="top"><div><h1>Stat glossary</h1><p>Every number in the app. Tap one to see what it means.</p></div></header>
    <section><h2>Possessions</h2><StatList stats={POSSESSION} /></section>
    <section><h2>Team numbers</h2><StatList stats={TEAM} /></section>
    <section><h2>Division I comparison</h2><StatList stats={DIVISION} /></section>
    <section><h2>Critical Moment Theorem</h2><StatList stats={CRITICAL_STATS} /></section>
    <section><h2>Faceoffs</h2><StatList stats={[OFFICIAL, ...STATS]} /></section>
    <section><h2>Season shot map</h2><StatList stats={[MAP, CAGE_MAP, FOLD]} /></section>
    <section><h2>Opponent sheets</h2><StatList stats={SHEET} /></section>
    <section><h2>Goalie scout</h2><StatList stats={[SCOUT_SAVE, SCOUT_SHARE, STICK_SIDE]} /></section>
    <section><h2>Our shots</h2><StatList stats={BASIC} /><p className="hint">The rest use only shots that are fully tagged.</p><StatList stats={FILM} /></section>
  </>
);
