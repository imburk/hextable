// The movement an Opportunity Attack's rider gives off turn (issue #536; docs/specs/homebrew-subclasses.md, "Build notes: H"; DEBT T93).
//
// When a party creature's Opportunity Attack hits and its subclass feature says `triggers.opportunityHit`, the engine keeps up to half its Speed on the
// fight's turn flags as `rmove:<creature>` (feet), until the next turn begins. The creature's player spends it with `move` (off its turn, provoking
// nothing) or gives it up with `forgoMove`. This file is pure: it reads a state (a full state or a player's view) and returns plain data, so a test can
// drive it with no page. Nothing here decides a rule; app.js sends the two actions the engine documents and the engine's own words answer a refusal.
//
// The one-token menu (docs/specs/one-token-menu.md) is not built: today the offer is a line in the hint bar with two buttons and the reach shaded on the
// map. When the menu comes, `offerOf` is the prompt that arrives while it is closed, and `waitingFor` is what the DM's auto-play asks.
import { moveOptions, up } from './shared/engine.js';
import { autoPlays } from './shared/ai.js';
import { afterOpportunity } from './shared/reactions.js';
import { previewState } from './grapple.js';
import { shownName } from './tracker.js';

const FT = 5;

// The feet of such movement a creature holds now, or 0. A flag that is not a number above 0 is none (the engine does the same).
export const owedFeet = (S, id) => { const n = S?.encounter?.flags?.[`rmove:${id}`]; return Number.isFinite(n) && n > 0 ? n : 0; };

// What the offer to creature `e` is, or null: { id, name, feet, feature }. Only a creature that is up, not on its own turn (the flag is for the time
// between the mover's move and the end of the turn), and that holds feet. `feature` is the name of the feature that gave it, as the record has it.
export function offerOf(S, e) {
  if (!S?.encounter || !e || !up(e)) return null;
  const cur = S.encounter.order?.[S.encounter.turn]?.id;
  const feet = owedFeet(S, e.id);
  if (!feet || cur === e.id) return null;
  return { id: e.id, name: shownName(S, e), feet, feature: afterOpportunity(e)?.name ?? 'Opportunity Attack' };
}

// Every offer there is, in the turn order. A party creature's only: a foe's is the DM's to play (the engine tells the DM, and the monster AI does not spend it).
export function offers(S) {
  if (!S?.encounter) return [];
  return S.encounter.order.map((o) => (o.id ? S.entities[o.id] : null)).filter((e) => e && e.side === 'party').map((e) => offerOf(S, e)).filter(Boolean);
}

// Whom the DM's auto-play waits for: the party creatures holding an offer that nobody on this screen is going to spend. One that this screen plays
// itself (a stand-in, a companion the brain plays: `autoPlays`) is not waited for, since nothing spends its allowance; it lapses as before. A player who is
// offline is waited for (a lost link never acts by itself); the DM gives it up for them.
export function waitingFor(S, opts) {
  return offers(S).filter((o) => !autoPlays(S, o.id, opts));
}

// The places the movement reaches, as the keys `moveOptions` gives: the game as it would stand if it were `e`'s turn with only those feet, no Dash, nothing
// provoked (the engine's own `asItsTurn`, which is not exported and which this repeats on a read-only copy; the engine alone decides what a `move` does).
// `keep(node)` lets the caller leave out a place (a flyer's other heights).
export function reachOf(S, e, keep = () => true) {
  const feet = owedFeet(S, e?.id);
  if (!feet || !S.encounter) return [];
  const turn = S.encounter.order.findIndex((o) => o.id === e.id);
  if (turn < 0) return [];
  const base = previewState(S, e);
  const s = { ...base, encounter: { ...S.encounter, turn, budget: { move: feet, dashes: -1, diagonals: S.encounter.flags[`rdiag:${e.id}`] ? 1 : 0, free: true } } };
  return [...moveOptions(s, e)].filter(([, v]) => v.canStop && keep(v)).map(([k]) => k);
}

// ---------- the words ----------
const list = (names) => (names.length < 2 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`);
export const moveLabel = (o) => `Move up to ${o.feet} ft (${o.feature})`;
export const forgoLabel = "Don't move";
// The offer to the one who spends it. `armed`: the Move button was pressed and the next tap on a place is the move.
// `secs` (#1990): the seconds the desk's countdown has left, when the offer lapses by itself (the creature has no connected player): said in place of "wait".
// `auto` false (#2004): the desk's auto-play is off, so the foes do not go on by themselves; what the countdown ends is the free move.
export function offerWords(o, { armed = false, waiting = false, secs = null, auto = true } = {}) {
  const tail = waiting ? (secs == null ? ' The foes wait for this.' : auto ? ` The foes go on in ${secs} s.` : ` The move is given up in ${secs} s.`) : '';
  return armed ? `${o.name}: tap a shaded place to move, up to ${o.feet} ft. Nothing it passes gets an Opportunity Attack.${tail}`
    : `${o.name} may move up to ${o.feet} ft, provoking no Opportunity Attacks.${tail}`;
}
// What the DM's screen says while its auto-play waits, and the button that gives the movement up for them.
export const waitWords = (os) => `Waiting for ${list(os.map((o) => o.name))} to move (${list(os.map((o) => `${o.feet} ft`))}). The foes go on when it is spent or given up.`;
export const giveUpLabel = (os) => (os.length > 1 ? 'Give them up' : 'Give it up');

// ---------- a free move nobody is there to take (#1990) ----------
// The dress rehearsal of 20 December 2026: a hero the DM runs (no player at the table plays it) hit with its Opportunity Attack, the engine held 15 ft for it, and the
// DM's auto-play waited for it with no limit; two fights stalled for two minutes. When the waited-for creature has no connected player, the desk puts Move and Don't move
// on the bar and gives the movement up by itself after `LAPSE_MS`, with the seconds shown. A creature a connected player plays keeps today's wait (no lapse).
export const LAPSE_MS = 8000;
// Of the offers waited for, those nobody connected plays: `claimed(id)` says a connected player (or a solo table's one person) plays the creature.
export const unclaimed = (os, claimed) => os.filter((o) => !claimed(o.id));
// What the desk waits for or lapses now (#2004), or []: the offers `waitingFor` names while the current turn is one this screen's auto-play would play (a foe's, a stand-in's).
// With auto-play on, all of them. With it off the DM plays that turn by hand and nothing waits for a player's creature, but a free move nobody is there to take
// (`claimed(id)`: a connected person plays the creature) still has Move and Don't move on the desk's bar and the same lapse; one a player holds is left to its player.
export function deskWaits(S, { auto = true, offline, claimed = () => false } = {}) {
  const cur = S?.encounter ? S.encounter.order?.[S.encounter.turn]?.id : null;
  if (!cur || !autoPlays(S, cur, { offline })) return [];
  const all = waitingFor(S, { offline });
  return auto ? all : unclaimed(all, claimed);
}
// The countdown: `prev` is what this returned last time (or null), `os` the offers to lapse (none: no countdown, and it starts again from the full time), `turn` says which turn
// they are held in, so the same creature's next offer is a new countdown. { key, since, left (ms), secs (whole seconds shown), due }.
export function lapseStep(prev, os, now, { ms = LAPSE_MS, turn = '' } = {}) {
  if (!os.length) return null;
  const key = `${turn}|${os.map((o) => `${o.id}:${o.feet}`).join(',')}`;
  const since = prev && prev.key === key ? prev.since : now, left = Math.max(0, ms - (now - since));
  return { key, since, left, secs: Math.ceil(left / 1000), due: left <= 0, sent: prev && prev.key === key ? !!prev.sent : false };
}
const free = (os) => list(os.map((o) => `${o.name}'s free move`));
// The desk's bar while the foes wait for a free move nobody is there to take. `others`: offers a connected player still holds (no countdown for those).
// `auto` false (#2004): with the desk's auto-play off the countdown ends the free move, not the foes' wait.
export function deskWaitWords(os, secs, others = [], { auto = true } = {}) {
  const more = others.length ? ` Still waiting for ${free(others)}: its player.` : '';
  return `Waiting for ${free(os)} (${list(os.map((o) => `${o.feet} ft`))}). ${auto ? `The foes go on in ${secs} s.` : `The move is given up in ${secs} s.`}${more}`;
}
// The reason on the turn line of every screen, or '' when nothing is held. `yours(o)`: the viewer plays that creature.
export const turnWaitWords = (os, yours = () => false) => (os.length ? `waiting for ${list(os.map((o) => (yours(o) ? 'your free move' : `${o.name}'s free move`)))}` : '');
// The words added to the turn line (#2004) while a foe's turn is held for a free move: on every screen, the DM's and each phone's. '' when it is a party creature's turn, the viewer's own
// down state or a wait for a question (`tl`, tracker.js `screenTurnLine`'s answer, says which), between turns, or when nothing is owed. `yours(o)`: the viewer plays that creature.
export function turnLineWhy(S, tl, yours = () => false) {
  const cur = S?.encounter?.order?.[S.encounter.turn]?.id, e = cur ? S.entities[cur] : null;
  if (!tl || !e || e.side === 'party' || tl.mine || tl.down || tl.waiting || S.prompt?.waiting === true || S.encounter.between) return '';      // `prompt.waiting`: the page's line leaves a choice to the waiting bar (#2338)
  return turnWaitWords(offers(S), yours);
}
