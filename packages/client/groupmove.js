// The group move (#1761, playtest finding dm4): one control on the map that walks the whole party to a tapped hex, so the DM does not select five heroes
// and tap five times. It sends the engine's own actions and nothing else: `partyFollow { leader }` once, when the others are not yet falling in behind
// the leader (the marching order and the formation they keep are the engine's), then `move { actor: leader, to }`, and the party walks after the
// leader as it always does outside a fight (movement.js). Nothing here decides what the rules allow: the plan is run on a copy of the state through
// the engine first, and a refusal comes back as its own words with nothing sent, so a rejected move leaves the party as it was (a follow that went
// before a move that could not be made would be a change). Pure helpers, so the test lays this file beside the rules as formation.test.js does.
import { apply, ownerOf, up } from './shared/engine.js';

const byMarch = (a, b) => (a.march ?? Infinity) - (b.march ?? Infinity);
const parties = (S) => Object.values(S.entities).filter((x) => x.side === 'party' && !x.dead && x.pos).sort(byMarch);

// Who leads the walk: the selected creature if it is the party's and the viewer controls it, else the first of the party in marching order that the
// viewer controls and that can walk. `mine(e)` says whether the viewer controls `e` (the DM controls all). null when there is nobody.
export function leaderFor(S, selId, mine) {
  if (!S) return null;
  const ok = (x) => x && x.side === 'party' && !x.dead && x.pos && up(x) && mine(x);
  const sel = S.entities[selId];
  return ok(sel) ? sel : parties(S).find(ok) ?? null;
}

// Why the control cannot be used now, or '' when it can. A rejected move is the engine's to explain; this is only what is plain from the table.
export function groupWhy(S, leader) {
  if (!S) return 'There is no game yet.';
  if (S.encounter) return 'Nobody falls into line in the middle of a fight.';
  if (!leader) return 'Select one of your characters to lead the party.';
  const others = parties(S).filter((x) => x.id !== leader.id && up(x));
  if (!others.length) return `Nobody else in the party can walk with ${leader.name}.`;
  return '';
}

// Whether `partyFollow` has to go first: someone who would fall in behind the leader does not yet, or the leader itself follows another.
// (The engine leaves out a rider, who goes with its mount, and the mount of a rider the leader carries; so does this.)
// A player's lead takes only the heroes that player controls and asks the rest (#1811): a hero already asked, who has not agreed, is no reason to
// send `partyFollow` again at every walk. `asked` is what this page was told (`noteAsked`): Map { leader id -> Set of ids }. The DM's lead takes everyone.
export function needsFollow(S, leader, who = { role: 'dm' }, asked = null) {
  if (leader.follow) return true;
  const dm = who?.role === 'dm', again = asked?.get(leader.id);
  return parties(S).some((x) => x.id !== leader.id && up(x) && !x.riding && x.rider !== leader.id && x.follow !== leader.id
    && (dm || (!!ownerOf(S, x) && ownerOf(S, x) === who?.userId) || !again?.has(x.id)));
}
// Remember who a `followAsked` event named, so that the next walk does not ask them again.
export function noteAsked(asked, ev) {
  if (!ev || ev.type !== 'followAsked' || typeof ev.leader !== 'string' || !Array.isArray(ev.ids)) return;
  const set = asked.get(ev.leader) ?? new Set();
  for (const id of ev.ids) if (typeof id === 'string') set.add(id);
  asked.set(ev.leader, set);
}

// The actions for walking the party to `to` behind `leader`, each checked in turn on a copy of the state (a copy that cannot be run, as a
// player's view may be, is no answer: the actions go and the table decides). { actions, why }: `why` is the engine's refusal, with no actions.
export function plan(S, leader, to, who, asked = null) {
  const want = [];
  if (needsFollow(S, leader, who, asked)) want.push({ type: 'partyFollow', leader: leader.id });
  want.push({ type: 'move', actor: leader.id, to: { q: to.q, r: to.r, z: to.z ?? leader.pos.z ?? 0 } });
  let copy;
  try { copy = structuredClone({ ...S, timeline: [] }); } catch { copy = null; }
  if (copy) {
    for (const a of want) {
      let r;
      try { r = apply(copy, a, { role: who.role, userId: who.userId }); } catch { break; }
      if (!r.ok) return { actions: [], why: r.error };
    }
  }
  return { actions: want, why: '' };
}

// What the hint bar says while the control waits for a hex.
export const hintWords = (leader, grid = 'hex') => `Tap a ${grid === 'square' ? 'square' : 'hex'} to walk the party there, ${leader.name} in front`;

// #1908 (replay KT28, 17 Dec): a leader who falls, or walks on, leaves the party behind, and each follower's `follow` event ("stops following X: too far to keep up") reached the log only. One line for the player who leads, once for all of them:
// where at least one follow event of these says a follower stopped for being too far (`why: 'too far to keep up'`, world.js `keepUpWhy`) and `mine(leaderId)` says the viewer leads it, the words; else ''. Other reasons (a follower who fell,
// could not move, a perilous way) are told in the log as before: the words here are only true of a leader who is too far away.
export const STOPPED_WORDS = 'Your party has stopped following: you are too far away.';
export function stoppedWords(events, mine = () => false) {
  return (events ?? []).some((ev) => ev?.type === 'follow' && !ev.leader && ev.why === 'too far to keep up' && ev.was !== undefined && mine(ev.was)) ? STOPPED_WORDS : '';
}

// #1919 (replay KT32, 18 Dec): the Party button lies over the map's upper right, where far cells of a ramp are drawn. A finger that comes down on the map a few pixels from the button is
// handed to the button by the phone's touch adjustment (the press starts on the button, its click is moved onto it), and a tap meant to walk armed the party's walk instead. `down` is where
// the press began (pointerdown's own point, not the click's, which is the adjusted one) and `rect` the button's box: where the press began outside it, the point, else null (a press on
// the button, a key, a call from code: no `down`, or one inside).
export function strayPress(down, rect) {
  if (!down || !rect) return null;
  const inside = down.x >= rect.left && down.x <= rect.right && down.y >= rect.top && down.y <= rect.bottom;
  return inside ? null : { x: down.x, y: down.y };
}
