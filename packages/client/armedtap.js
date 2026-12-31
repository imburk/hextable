// #1897: what a tap does while an aim is armed (an attack, an action, a spell, a feature, a follow, an area, a destination), whichever part of a creature was touched.
// Found in the replay KT25 (17 Dec): the "up 5 ft" badge of a flying foe is drawn over its name and its bar and is a button of its own, so a tap on it was "select this creature",
// and a selection puts the armed attack away without a word (the new selection's turn line has no weapons): 5 of 6 taps on a flier's name and 5 of 6 on its bar were lost that way.
//
// The rule, pure (Node tests it as it is; the page asks it for the one part the map cannot see, the badge, because the badge takes the touch before the map does):
//   - the hero's own badge is the way to the column of heights (it puts the aim away, as it always did);
//   - nothing armed, a column open, or one of the DM's placing modes: the badge is what it was (select the creature, open the column of a creature the viewer moves);
//   - any other aim armed: a tap on another creature's badge is a tap on that creature, as one on its body is (aimed at it if the armed action may be, the engine's reason said if not, the aim stays).
// Name, bar and marks have no pointer events of their own: the map takes the touch, and tilepick.js (`takeName`) says whose it is.
import { solidBetween } from './shared/walls.js';

// The modes in which a tap on a creature is not an aim: nothing armed, the column of heights, the DM putting something down, a move the game offered.
export const NO_AIM = new Set(['move', 'fly', 'party', 'spawn', 'place', 'encounter', 'owed']);
export const PARTS = ['body', 'name', 'bar', 'mark', 'badge'];
// What a tap on `part` of a creature does. kind: the mode (`mode.kind`); creature: the armed aim is a creature (an attack, an action, a spell or a feature on one creature, a follow), not a hex, an area or a place;
// own: the creature is the acting hero; may: the armed action may be aimed at it now (`targetsFor`).
//   'aim'    the tap is the aim: sent, chosen or marked, as the aim's own rules say (a weapon goes on the tap, a spell marks and the die casts, a tap in doubt between two asks first: #1884)
//   'say'    the armed action cannot be aimed at it: the words say why (out of reach, a wall between, a friend asks first), and the aim stays armed
//   'ground' a name, bar, mark or tag over the hex it is drawn on, where the aim is a hex (or nothing is armed): a tap on the ground there, as #1881 made it
//   'select' nothing armed, a body: the creature is selected (or a hero is sent to attack it, as before)
//   'column' the hero's own tag, or any tag with nothing armed: the column of heights, the creature selected
// Nothing armed puts the aim away: only Cancel, Escape and the second tap on the aim's chip do.
export function armedTap({ kind = 'move', creature = true, part = 'body', own = false, may = true } = {}) {
  if (part === 'badge' && (own || NO_AIM.has(kind))) return 'column';
  if (NO_AIM.has(kind)) return part === 'body' ? 'select' : 'ground';
  if (!creature) return 'ground';
  return may ? 'aim' : 'say';
}
// What the badge (a button over the name and the bar: it takes the touch before the map does) does: 'aim', the creature is tapped as its body is; 'open', what it always did.
export const tagTap = ({ kind, own = false } = {}) => (armedTap({ kind, part: 'badge', own }) === 'column' ? 'open' : 'aim');
// The hit the map would report for a tap on the body of this creature (renderer.js `#pickAt`), for a tap that began on its badge. No `named`: the badge is one creature's. Where the point is also on another creature the armed
// action may be aimed at, the caller says so (`doubt`, tilepick.js `tagDoubt`) and the tap is asked first, as #1884 asks it; the same tap again goes.
export function tagHit(e, pointer = 'touch', doubt = null) {
  return { id: e.id, hex: { ...e.pos }, along: [e.id], pointer, ...(doubt ? { tagDoubt: doubt } : {}) };
}

// #2109: "tap again to attack" waits for the player, however long they read: the second tap attacks while the question still stands. It stands while nothing it was about has changed: the same turn, the hero where it
// stood with its action as it was, the foe where and as it was. (A tap elsewhere puts it away: the page's part.) `askStamp` is what that is, as one string.
export function askStamp(S, id, foeId) {
  const enc = S?.encounter, e = S?.entities?.[id], f = S?.entities?.[foeId], at = (x) => (x?.pos ? [x.pos.q, x.pos.r, x.pos.z ?? 0] : null);
  return JSON.stringify([enc ? [enc.id ?? null, enc.round, enc.turn, enc.budget?.action ?? null] : null, at(e), at(f), f?.hp ?? null, f?.health ?? null, !!f?.dead, !!(S?.pending || S?.prompt)]);
}
export const askStands = (ask, S) => !!ask?.foe && ask.stamp === askStamp(S, ask.id, ask.foe);

// #2332: the hint bar's strike button (`#hint-tap`, the weapon beside an attack cantrip). Its words name the foe. A mouse's click attacks; a finger's first press only asks ("Tap again: ..."), and the question
// (`ask`, kept by the page) stands as the map's does (`askStands`) while the foe and the weapon the button names are the ones it asked about. `want`: { id, foe, attack }.
export const strikeWords = (weapon, foe) => `${weapon} on ${foe}`;
export const strikeAsked = (ask, want, S) => !!ask && !!want && ask.id === want.id && ask.foe === want.foe && ask.a === want.attack && askStands(ask, S);
export const strikePress = (ask, want, S, finger) => (!finger || strikeAsked(ask, want, S) ? { send: true, ask: null } : { send: false, ask: { id: want.id, foe: want.foe, a: want.attack, stamp: askStamp(S, want.id, want.foe) } });

// #2339: what of a tap's plan (flurry.js `tapPlan`) the engine would take. `no(it, cantrip)` is its refusal on a copy of what the screen holds ('' for none). A cantrip is left out only for a wall or a shut door (#2355):
// its cast may want a choice that a tap does not make yet. `why` is the refusal to say.
export function openTap(plan, no) {
  const w = plan.weapon ? no(plan.weapon, false) : '', c = plan.cantrip ? no(plan.cantrip, true) : '', wall = solidBetween(c) ? c : '';
  return { plan: { ...plan, weapon: w ? null : plan.weapon, cantrip: wall ? null : plan.cantrip }, why: w || wall };
}

// #2339: who the first look at a map takes in: the viewer's own heroes on it (`own` says which; null for the DM and a solo table), else the party; `first` leads, the nearest to it next.
export function firstHeroes(all, { own = null, first = null } = {}) {
  const party = all.filter((x) => x.side === 'party' && x.pos), mine = own ? party.filter((x) => x.kind === 'pc' && own(x)) : [];
  const list = mine.length ? mine : party, lead = list.find((x) => x.id === first) ?? list[0];
  const far = (x) => Math.hypot(x.pos.q - lead.pos.q, x.pos.r - lead.pos.r, x.pos.q + x.pos.r - lead.pos.q - lead.pos.r);
  return lead ? [lead, ...list.filter((x) => x !== lead).sort((a, b) => far(a) - far(b))].map((x) => x.id) : [];
}

// #2080: what a tap on a foe suggests where the attack picked (`pick`, flurry.js `tapAttack`) is a ranged one rolled at Disadvantage: a melee attack instead, only where that one would not be
// (`disadvantaged(a, from)`, the engine's `rollMode`, `from` the hex it is judged from, null where the hero stands). `melee`: those that may be made now, best first. One that reaches from here
// (`inReach`); else the best one alone, walked to with the movement left (`walkTo(a)`: walkup.js's plan, on a walk that draws no Opportunity Attack and drops nobody: the page answers null for a
// drop). -> null (keep the pick), { id } or { id, walk: plan }.
export function meleeInstead(pick, { melee = [], disadvantaged = () => false, inReach = () => false, walkTo = () => null } = {}) {
  if (!pick || pick.type !== 'ranged' || !disadvantaged(pick, null)) return null;
  const near = melee.find((a) => inReach(a) && !disadvantaged(a, null));
  if (near) return { id: near.id };
  const best = melee[0];       // one search a tap or a hint: a hero with several melee attacks is not planned for each
  if (!best || inReach(best)) return null;
  const plan = walkTo(best);
  return plan?.ok && !plan.provokers?.length && !disadvantaged(best, plan.hex) ? { id: best.id, walk: plan } : null;
}
// The walk memo the suggestion searches in: one for each `key` (hero and attack) of one state of the table (`stamp`), so that looking at another attack does not reset the count of tries of the last (a
// shared memo did, and a search that ran out of time then asked for a new drawing of the page for ever). null once the tries (`most`) are used up: nothing more is searched or asked for.
export function memoFor(memos, stamp, key, make, most = Infinity) {
  if (memos.stamp !== stamp) { memos.stamp = stamp; memos.by = new Map(); }
  let m = memos.by.get(key);
  if (!m) memos.by.set(key, (m = make()));
  return m.retries > most ? null : m;
}
