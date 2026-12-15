import { STATS } from "../lib/faceoffs";
import { BASIC, FILM } from "../lib/shots";
import { StatList } from "../tagging";

const OFFICIAL = { id: "officialWin", name: "Faceoff Win % (official)", what: "How often we got the first clear possession on a faceoff.", how: "Official wins ÷ official faceoffs. It counts even if we lost the ball right after.", why: "It's the number in the box score. It can be higher than Faceoff to Attack %." };

const MAP = { id: "map", name: "Season shot map", what: "Where our shots came from, over every game.", how: "Darker means more shots from there. The darkest part is the busiest spot in whatever you picked, so don't compare how dark two maps are. It uses every shot with a spot marked, even if the rest isn't tagged yet.", why: "Shows where we shoot from the most, for the team or one player. Check it next to Shooting % by spot, because a busy spot isn't always a good one." };

const CAGE_MAP = { id: "cageMap", name: "Where they went", what: "Which part of the cage our shots on cage went to.", how: "Each box counts our goals and saved shots that went there, and how many were goals. Darker means more shots there. The numbers outside the cage are misses you marked high, left or right. It's from the shooter's view.", why: "Shows if we keep shooting to the same spot, and which spots score. Goalies can learn our habits too." };

export const Glossary = () => (
  <>
    <header className="top"><div><h1>Stat glossary</h1><p>Every number in the app. Tap one to see what it means.</p></div></header>
    <section><h2>Faceoffs</h2><StatList stats={[OFFICIAL, ...STATS]} /></section>
    <section><h2>Season shot map</h2><StatList stats={[MAP, CAGE_MAP]} /></section>
    <section><h2>Our shots</h2><StatList stats={BASIC} /><p className="hint">The rest use only the shots you've finished tagging.</p><StatList stats={FILM} /></section>
  </>
);
