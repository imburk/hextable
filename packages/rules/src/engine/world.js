// Where things are (engine.js): flying and fitting, where a creature can move, regions shown and
// objects set, hidden creatures revealed, joining a fight, finding hidden things, aiming areas and
// choosing creatures, and the party walking in marching order.
import { HEX, gridOf, col, key, parse, pathTo, reachable, boxMiddle, boxOf, squareAlong, squareAround, squareBlock, squareCone, squareDisc, squareStrip } from '../grid.js';
import { d20Faces, DiceError, die } from '../rng.js';
import { CONTENT, SPELLS, TILES } from '../content/index.js';
import { actionProfile, CUBE_AIM_MAX, loadOf, rangeAt, scaleSteps, targetCount, WORK } from '../effects.js';
import { apart, apartAt, columnCache, concealed, deckCells, floorBetween, footprint, FT, gap, ground, groundIn, hasColumn, HEADROOM, landing, measure, overlapAt, regionAt, rise, shapeOf, shown, sizeOf, STEP_FREE, STEP_MAX, surfaces, under, unseenAt, unseenCreature, WALL_HEIGHT, waterAt, waterIn } from '../space.js';
import { SIZES } from '../content/sizes.js';
import { costAt, difficultAt, inShell, shellsOf, terrainsOf } from '../terrain.js';
import { knownAs, memoryOf, objectKnown, sentName, levelOfSide, partyView, regionsInSight, rememberedAs, seenName, sightRule, tileSent, unknown, withPartyView, zoneSent } from '../vision.js';
import { EDITS, firings, lintMap, OVERGROWN_COST } from '../map.js';
import { canSee, hiddenFrom, lightSources } from '../sight.js';
import { disperse, freeLeavers, holds, windGauges, windHolds, zonesOf } from '../zones.js';
import { barriers, climbable, clipWall, crosses, distToSegment, HIT_ON, nearestSegment, objectBlocks, objectDef, objectHexes, objectSegment, plainName, reachOf, SQUARE_CLIP } from '../walls.js';
import { itemName } from '../derive.js';
import { inspireReroll, knownTo, onceRolled } from './rolls.js';       // Heroic Inspiration on Initiative; who a creature knows of; a mover read as the party knows of it but for its hiding (rolls.js imports nothing of this module)
export { knownTo };
import { confusedNow, effectsOf, endEffect, restamp } from '../durations.js';
import { denied, flyby, hoversBy, incapacitated, modifiers, speedOf, walksOn, lendCasterSight, wardsBinding, warded, judge, grapplersOf } from '../modifiers.js';
import { castAbilOf, clear, controllerOf, current, ent, EXPLORE_BUDGET, fail, FLY_CEILING, ft, hostile, inFight, less, living, mod, mountOf, riderOf, RuleError, spellStats, steering, turnBudget, unblocked, up, walled, willing } from './shared.js';

// ---------- grapples ----------
// The holds `e` has on others (docs/specs/grapple-shove.md, Decision 2): each lives on the held creature's `cond.grappled.holds`,
// and the grappler carries nothing, so this is a pass over the creatures, in the order they are kept. [{ t, hold }].
export function holdsOf(s, e) {
  const out = [];
  for (const t of Object.values(s.entities)) for (const h of t.cond?.grappled?.holds ?? []) if (h.by === e.id) out.push({ t, hold: h });
  return out;
}
// What a mover drags (docs/specs/grapple-shove.md, Decision 6): the creatures it holds, and those held by the rider its mount carries
// (the rider moves as its mount does). [{ g, t, hold }]: `g` the grappler, `t` the held creature.
export function draggedBy(s, e) {
  const r = riderOf(s, e);
  return [...holdsOf(s, e), ...(r ? holdsOf(s, r) : [])].map(({ t, hold }) => ({ g: s.entities[hold.by], t, hold }));
}
// The extra feet that each foot of the grappler's movement costs for dragging `t` (SRD Grappled, "Movable"): 1, unless `t` is Tiny
// or two or more sizes smaller than the grappler; or, with the Grappler feat (Fast Wrestler), the grappler's size or smaller; or none for
// a grappler with a trait `dragFree` (the bugbears' Abduct, the shambling mound's Engulf: "costing it no extra movement").
export function dragExtra(g, t) {
  if (CONTENT.monsters[g.tpl]?.traits?.some((x) => x.dragFree)) return 0;
  const gi = SIZE_ORDER.indexOf(g.size ?? 'medium'), ti = SIZE_ORDER.indexOf(t.size ?? 'medium');
  return ti === 0 || ti <= gi - 2 || (ti <= gi && (g.feats ?? []).some((f) => f.id === 'feat-grappler')) ? 0 : 1;
}

// ---------- forced moves and dragging ----------
// The creatures a mover passes over as if they were not there (#1456): for a creature not of the party that the party knows of, the ids of the living creatures the party does not
// know of; null for a party mover, or when there are none. The party's own already move on what the party knows (movement.js, `knownWays`); a creature the party does not know of, see
// below (#1501). The party's view is worked out once for the lot.
// A creature the party saw that took the Hide action is read as the party knows of it but for its hiding (#1486, DEBT T253 (3); rolls.js `onceRolled`, as ai.js `unseenPlanner` plans it): it shows itself
// when it strikes, so where it walks is sent then, and a goblin that hid went round a creature the DM hid where it would stop. One unknown for another reason too moved on the real map until #1501.
// It joins a fight going on where it steps into the arena whether or not one of them stands there (movement.js `walk`, #1458). What it drags is pulled past them by the creature that is moved (`passedOver`, #1461), unless the one that drags is the party's (`dragStep`).
// A creature the party does not know of (#1501, DEBT T260 (2); the lead's ruling) moves as if the *other* creatures the party does not know of were not there, as one it knows of does: nothing of its walk is
// sent while it is unknown, but once it comes into view players are sent its path, and a turn the real map made for a creature they know nothing of would tell of one. Its rider or mount and what it holds
// are not among them (they go with it). Where it may stop is still the real map's (the lead's refinement): a stop in the same cell as another creature the party does not know of is no more seen by
// players than that creature is, and two creatures sharing a space would break the rules for a note; so the set it hands back is marked as one for the ways only (`stopsPast`).
const WAYS_ONLY = new WeakSet();
export const unknownTo = (s, e) => {
  if (!e || e.side === 'party') return null;
  return withPartyView(s, () => {
    const mine = onceRolled(s, e) ? new Set([partnerOf(s, e)?.id, ...draggedBy(s, e).map((x) => x.t.id)]) : null;
    const out = new Set(living(s).filter((o) => o.id !== e.id && !mine?.has(o.id) && unknown(s, o)).map((o) => o.id));
    if (mine && out.size) WAYS_ONLY.add(out);
    return out.size ? out : null;
  });
};
// Of a set `unknownTo` gave, the creatures a mover may also stop on (#1501): all of them for a creature the party knows of, none for one it does not know of (its stop is the real map's).
export const stopsPast = (blind) => (blind && !WAYS_ONLY.has(blind) ? blind : null);
// The creatures a forced move of `t` (a push, a pull, a drag's pull) passes over as if they were not there (#1461, DEBT T223, T224; the lead's ruling): what decides it is the creature that is moved, not who
// moves it. A creature the party knows of (its own included) is moved as if the creatures the party does not know of were not there, so where it goes says nothing of one; where it ends in such a space the DM
// alone is told (`forcedSpaceNote`, `sharedSpaceNote`). A creature the party does not know of is moved on the real state (null). `lurkersOf` is the set of the creatures the party does not know of.
// The one move it does not decide is the party's own drag (#474, the lead's amended ruling): when a party creature walks and drags what it holds, the move is made on what the party knows, and a bump into a
// creature the party does not know of finds it and the move does not go (movement.js `dragCheck`). `dragStep` hands no set for it, and `pullAlong` tells `push` (its trailing `blind`: null) that its pull is that drag's.
export const lurkersOf = (s) => withPartyView(s, () => {
  const out = new Set(living(s).filter((o) => unknown(s, o)).map((o) => o.id));
  return out.size ? out : null;
});
// `move` (#1478, DEBT T227 (2)): the forced move itself, { feet, from, sign }, as `push` (resolve.js) is about to make it. A creature the party does not know of when the move starts is still moved as if
// those creatures were not there when the party would see any part of the move: where it would come into the party's view on the way it takes with nobody there (pulled out of the dark into the light, out
// of a room not revealed), or on the way the real state would turn it (so a creature in the dark never turns it into the light). Only a move the party sees nothing of, either way, is made on the real
// state. Both ways are walked here step by step (`forcedStep`, which changes nothing; the creature is put on each cell in turn and put back), and the party's view is asked at each cell: under `rooms` that
// reads the map alone, under `los` and `light` it is one view for each cell, for a creature the party does not know of that is pushed while others it does not know of are about. Without `move` (a drag's
// step asked beforehand, `forcedStep`'s own default) it is judged where it stands, as before.
export const passedOver = (s, t, move = null) => {
  const all = lurkersOf(s);
  if (!all) return null;
  const known = () => !withPartyView(s, () => unknown(s, t));
  if (known()) return all;
  if (!move || !t.pos) return null;
  const G = gridOf(s.map), square = G.kind === 'square', was = t.pos;
  const seen = (blind) => {
    let left = move.feet, odd = false;
    try {
      for (let i = 0; square ? left > 0 : i < Math.floor(move.feet / FT); i++) {
        const f = forcedStep(s, t, move.from, move.sign, left, odd, blind);
        if (!f.h) return false;
        if (square) { const d = G.beside(t.pos, f.h).length > 0; left -= forcedStride(s, t.pos, f.h, odd); if (d) odd = !odd; }
        t.pos = f.h;
        if (known()) return true;
      }
      return false;
    } finally { t.pos = was; }
  };
  return seen(all) || seen(null) ? all : null;
};
// How far one step of a forced move (a push, a pull) goes: 5 ft, or on squares what the table's diagonal rule says a diagonal costs.
export function forcedStride(s, a, b, odd = false) {
  const G = gridOf(s.map), rule = s.settings.diagonals ?? 'real';
  return G.kind !== 'square' || !G.beside(a, b).length ? FT : rule === 'real' ? FT * Math.SQRT2 : rule === 'alternate' && odd ? 2 * FT : FT;
}
// The next step of a forced move of `t` away from (`sign` 1) or toward (-1) the point `from`: { h } the place it would go to, or { why }
// ('aloft': it stands on nothing; 'blocked': a wall, a drop, a creature or the arena's edge stops it, with `stop` which of them (the straightest way's; `pushStopped` words it; none where only the feet ran out); 'wind': only a Wind Wall stops it, with `wall` its effect and `gas` or `small` the reason it is held). `left` feet of the move are left and
// `odd` is whether an odd number of diagonals has been taken (squares). Changes nothing: `push` (resolve.js) takes the step; a grappler's
// drag asks it first, so that it knows before it moves whether what it holds can follow.
// `blind` (#1461): the ids of the creatures that are not in the way of this step (a Set, or null for none), as `passedOver` gives them for the creature that is moved: those the party does not know of, unless
// `t` is one itself. One that stands on `from` (the creature that pushes or pulls: it acts, so it is no creature "not there") is still in the way. `push` (resolve.js) asks once for the whole move; `dragStep`
// hands it the ones it worked out on the game as it stands (it asks on copies).
// #2210: water is no wall to a forced move. A creature goes into the water at its own height, or a step down onto its surface (the step a walk takes from the shore), and is in it as one that stepped in.
export function forcedStep(s, t, from, sign, left = Infinity, odd = false, blind = passedOver(s, t)) {
  const B = barriers(s.map), G = gridOf(s.map), square = G.kind === 'square', r0 = riderOf(s, t), here = ground(s.map, t.pos);
  if (!here) return { why: 'aloft' };
  const d0 = G.dist(t.pos, from), w = G.toWorld(t.pos), o = G.toWorld(from);
  // Wind Wall (#1364): a creature the wall keeps out (a Small or smaller flyer, a creature in gaseous form: `windBinds`) is not forced into it, any more than into a solid wall; one already inside may be moved on. The walls are read once.
  const wind = windBinds(s, t);
  let best = null, held = null;
  for (const n of G.neighbors(t.pos)) {
    if (G.dist(n, from) !== d0 + sign) continue;
    const nw = G.toWorld(n), straight = ((nw.x - w.x) * (w.x - o.x) + (nw.z - w.z) * (w.z - o.z)) * sign;       // most nearly straight along the line from the source
    const column = surfaces(s.map, n), dry = column.find((x) => x.tile.t !== 'water' && Math.abs(x.z - t.pos.z) <= STEP_FREE), wet = dry ? null : waterFor(column, t.pos.z), sf = dry ?? wet;
    const h = sf && { q: n.q, r: n.r, z: wet ? Math.min(t.pos.z, wet.z) : sf.z };
    if (square && h && below(left, forcedStride(s, t.pos, n, odd))) continue;                                          // not enough of the push left for this step
    let stop = null;
    if (inFight(s, t.id) && !s.encounter.arena[col(n)]) stop = 'edge';
    else if (!sf) stop = column.some((x) => Math.abs(x.z - t.pos.z) <= STEP_FREE) ? 'other' : column.some((x) => x.z > t.pos.z) ? 'rise' : 'drop';
    else if ((!wet && TILES[sf.tile.t].cost === Infinity) || B.solid(sf.level.id, n) || B.blocked(here.level.id, t.pos, n) || (sf.level !== here.level && B.blocked(sf.level.id, t.pos, n))) stop = 'wall';
    else if (living(s).some((c) => c.id !== t.id && c.id !== r0?.id && !(blind?.has(c.id) && !(c.pos.q === from.q && c.pos.r === from.r)) && overlapAt(c, c.pos, t, h, G))) {
      // A pull that has brought it up to the one that pulls has arrived: nothing stopped it.
      // A creature is named only where the party knows of one that is in the way: one it does not know of is 'other', even to the DM (#2210).
      stop = sign < 0 && living(s).some((c) => c.id !== t.id && footprint(c, c.pos, G).some((f) => f.q === from.q && f.r === from.r) && overlapAt(c, c.pos, t, h, G)) ? 'there'
        : withPartyView(s, () => living(s).some((c) => c.id !== t.id && c.id !== r0?.id && overlapAt(c, c.pos, t, h, G) && !unknown(s, c))) ? 'creature' : 'other';
    } else if (wet ? !footprint(t, h, G).every((f) => waterIn(surfaces(s.map, f), h.z)) : !fitsOn(s.map, t, h, B)) stop = 'room';
    else if (square && !footprint(t, t.pos, G).every((f, j) => { const g = footprint(t, h, G)[j]; return !B.blocked(here.level.id, f, g) && cornerFree(s.map, G, B, f, g, t.pos.z); })) stop = 'wall';     // every part: no wall, no corner
    if (stop) {
      // What the party has not seen is not named (#2210).
      if (!held || straight > held.straight + 1e-9) held = { stop: stop !== 'there' && h && unseenAt(s.map, h) ? 'other' : stop, straight };
      continue;
    }
    const barred = wind && wind.walls.find((g) => !windHolds(s, g, t, t.pos, G) && windHolds(s, g, t, h, G));
    if (!best || straight > best.straight + 1e-9) best = { h, straight, ...(barred ? { bar: { wall: barred.fx, gas: wind.gas, small: wind.small } } : {}) };
  }
  // The step most nearly straight on is into the wall: the push stops where it is, as a push stops at a solid wall (it is not turned aside along the wall), and says so.
  return best?.bar ? { why: 'wind', ...best.bar } : best ? { h: best.h } : { why: 'blocked', ...(held && held.stop !== 'there' ? { stop: held.stop } : {}) };
}
// The water a forced step goes into from height `z`: the water at that height, else a surface no more than a step below.
function waterFor(column, z) {
  const at = waterIn(column, z);
  if (at) return at;
  const top = column.findLast((x) => x.z <= z);
  return top && z - top.z <= STEP_MAX ? waterIn(column, top.z) : null;
}
// What the table is told of a push or a pull that stopped short (#2210): how far it went and what stopped it. `went` is in feet; `stop` as `forcedStep` gives it.
const STOPS = { creature: 'a creature is in the way', wall: 'a wall is in the way', drop: 'the ground drops away there', rise: 'the ground rises there', edge: "that is the edge of the fight's ground", room: 'there is no room for it there', other: 'something is in the way' };
export function pushStopped(t, dir, went, feet, stop) {
  const moved = dir === 'toward' ? 'pulled' : 'pushed';
  return { type: 'note', id: t.id, text: went ? `${t.name} is ${moved} only ${Math.round(went)} of ${Math.round(feet)} ft: ${STOPS[stop]}.` : `${t.name} is not ${moved}: ${STOPS[stop]}.` };
}
// A pull is one grid step: 5 ft, or on squares by the real diagonal rule the 7.07 ft a diagonal is, so one step is taken whichever way it goes.
export const pullFeet = (s) => (gridOf(s.map).kind === 'square' && (s.settings.diagonals ?? 'real') === 'real' ? FT * Math.SQRT2 : FT);
// Is `t`, held by `g` with `hold`, beyond the hold's reach (as `settleHolds` measures it)?
export const beyond = (s, g, t, hold) => !!g && !t.dead && apart(s, g, t) * FT > hold.range;
// A copy of the game's creatures with `e` (and the rider it carries) put at `pos`: for asking what would be, changing nothing.
const placed = (s, e, pos) => {
  const entities = { ...s.entities, [e.id]: { ...e, pos } }, r = riderOf(s, e);
  if (r) entities[r.id] = { ...r, pos: { q: pos.q, r: pos.r, z: pos.z ?? 0 } };
  return { ...s, entities };
};
// `e` steps to `step`: could everything it holds follow? Plays the pulls in order, each creature taking its cell before the next is asked
// (two held creatures that need the same cell: the second can't), as `walk` pulls them. Changes nothing: it works on copies of the
// creatures. Returns { blocked } (the first creature that could not follow; a riding one is left to the DM, as `push` does) or
// { next }, the game as it would stand (the grappler at `step`, what it holds pulled), to ask the step after it from.
// `lurking`: the creatures the party does not know of (`lurkersOf`), worked out on the game as it stands and not on a copy; a creature held is pulled as if they were not there unless it is one itself (#1461, as
// a push is: what decides it is the creature that is moved), and unless the creature that holds it is the party's: the party's own drag is made on the real state, which `dragCheck` has asked as the party knows it (#474). `moveOptions` hands the one it laid its ways out with.
// A held creature the party does not know of (#1501, DEBT T260 (1)) is judged with the set its pull itself is made past (`passedOver`, asked of the pull as `push` will make it, on the game as it would stand):
// one that the pull brings into the party's view (out of a room not revealed, into the light) is pulled as if those creatures were not there, so the step asked beforehand is the one taken, and the ways
// laid out with it (the mover's walk, which players are sent) are those of the table with nobody there. One the pull keeps out of view is judged on the real state, as before.
export function dragStep(s, e, step, lurking = lurkersOf(s)) {
  let cur = placed(s, e, step);
  for (const { t, hold } of draggedBy(s, e)) {
    for (let i = 0; i < 4; i++) {
      const g = cur.entities[hold.by], now = cur.entities[t.id];
      if (!beyond(cur, g, now, hold)) break;
      const f = mountOf(cur, now) ? { why: 'mount' } : forcedStep(cur, now, g.pos, -1, pullFeet(cur), false, pastFor(cur, g, now, lurking));
      if (!f.h) return { blocked: t };
      cur = placed(cur, now, f.h);
    }
    if (beyond(cur, cur.entities[hold.by], cur.entities[t.id], hold)) return { blocked: t };
  }
  return { next: cur };
}
// The creatures the pull of `t` by `g` (on `cur`, the game as it would stand) passes over: none for the party's own drag (#474), `lurking` for a held creature the party knows of, else what `passedOver` says.
const pastFor = (cur, g, t, lurking) => (!lurking || g.side === 'party' ? null : !lurking.has(t.id) ? lurking : passedOver(cur, t, { feet: pullFeet(cur), from: g.pos, sign: -1 }));
// The first creature `e` holds that could not follow it to `step` (changes nothing), or null.
export const dragBlocked = (s, e, step) => (draggedBy(s, e).length ? dragStep(s, e, step).blocked ?? null : null);

// ---------- movement ----------

// Can this creature stay up without anything under it? It needs a Fly Speed that is not 0, and
// must not be Prone or Incapacitated unless it can hover.
// Held up by a lasting effect (Reverse Gravity's `held` part, not ended, and still where the spell put it: a creature moved by any means is no longer held, and the gravity pass drops it): it hovers where the spell put it, which the gravity pass reads as staying up, and it cannot move by its own power (`flies`).
export const held = (s, e) => !!e && (s.effects ?? []).some((fx) => fx.parts.some((p) => p.held && p.target === e.id && !p.ended && p.held.q === e.pos.q && p.held.r === e.pos.r && p.held.z === (e.pos.z ?? 0)));
export const aloft = (s, e) => held(s, e) || (up(e) && speedOf(s, e, 'fly') > 0 && (!!e.hover || hoversBy(s, e) || !(e.cond.prone || incapacitated(e)))) || ridesAloft(s, e);
// Flying by its own power: `aloft` and not held.
export const flies = (s, e) => !held(s, e) && aloft(s, e);
// A rider is held up by its mount (stage C6a): on a mount that stays up, it does not fall.
const ridesAloft = (s, e) => { const m = mountOf(s, e); return !!m && m.pos.z === e.pos.z && m.pos.q === e.pos.q && m.pos.r === e.pos.r && !m.riding && aloft(s, m); };
// The other of a riding pair (its rider, or the mount it rides), or null: the two share one space, so neither is in
// the other's way (stage C6a).
export const partnerOf = (s, e) => riderOf(s, e) ?? mountOf(s, e);
// A mount that moves takes its rider with it: the rider stands on the mount's anchor (Decision 8, "Moving together").
export function carry(s, m) {
  const r = riderOf(s, m);
  if (r) r.pos = { q: m.pos.q, r: m.pos.r, z: m.pos.z ?? 0 };
  return r;
}
// Where a rider comes off its mount: gets down (`dismount`, stage C6a), falls off (stage C6b) or is put off it (it grew,
// its mount shrank). A space it can stand in by its own size, within 5 ft of any part of the mount, with no wall
// between, on ground within a step of the mount's, in the arena if it is fighting, not the mount's own space, and not
// held by a creature its side knows of. A party rider chooses by what the party knows, so the choice is the same with
// or without a creature it does not know of (hidden-information.md, section 5): `want` if given (the nearest if not).
// Returns { p, lurker } (`lurker`: a creature the rider did not know of in that space), or null when there is none
// (or `want` is not such a space). Nearest by distance from the rider, then by q and r, so that it replays.
export function landingFits(s, e, m, p) {
  const G = gridOf(s.map), B = barriers(s.map), body = { ...e, riding: undefined };
  return !!p && Math.abs(p.z - m.pos.z) <= STEP_MAX && TILES[ground(s.map, p)?.tile.t]?.cost < Infinity && fitsOn(s.map, body, p, B) &&
    !!airspace(s.map, p, undefined, HEADROOM, overFor(s, e, p)) && apartAt(s, m, m.pos, body, p) <= 1 && !overlapAt(m, m.pos, body, p, G) &&
    (!inFight(s, e.id) || footprint(body, p, G).every((f) => s.encounter.arena[col(f)])) && footprint(m, m.pos, G).some((f) => clear(s, f, p));
}
const unseenByRider = (s, o, e) => e.side === 'party' && o.side !== 'party' && !o.dead && (o.hidden || hiddenFrom(o, e) || (sightRule(s) !== 'rooms' && unknown(s, o)));
// `from`: where the mount stood, if it has been moved since (a push the rider fell off in): the space is within 5 ft of
// that, and not the mount's old space nor where it is now.
export function riderLanding(s, e, m0, want = null, from = null) {
  const G = gridOf(s.map), body = { ...e, riding: undefined }, m = from ? { ...m0, pos: { ...from } } : m0;
  const others = living(s).filter((o) => o.id !== e.id).map((o) => (o.id === m0.id ? { ...o, riding: undefined, rider: undefined } : o));
  const holders = (p) => others.filter((o) => overlapAt(o, o.pos, body, p, G));
  const out = (p) => ({ p, lurker: holders(p).find((o) => unseenByRider(s, o, e)) ?? null });
  const free = (p) => holders(p).every((o) => unseenByRider(s, o, e));
  if (want !== undefined && want !== null) {
    if (!(want && Number.isInteger(want.q) && Number.isInteger(want.r))) return null;
    const p = landing(s.map, want, want.z ?? m.pos.z);
    return p && landingFits(s, e, m, p) && free(p) ? out(p) : null;
  }
  // Anchors as far from the mount as the rider's own body reaches, and a cell more: a rider bigger than one cell stands
  // with its anchor further off than that and still within 5 ft of the mount (a Huge rider off a Large horse; DEBT W26).
  const spots = [], reach = 1 + Math.max(0, ...shapeOf(body, G).map(([dq, dr]) => G.dist({ q: 0, r: 0 }, { q: dq, r: dr })));
  for (const f of footprint(m, m.pos, G)) for (const h of G.range(f, reach)) {
    const p = landing(s.map, h, m.pos.z);
    if (p && !spots.some((x) => key(x) === key(p)) && landingFits(s, e, m, p)) spots.push(p);
  }
  const p = spots.filter(free).sort((x, y) => G.dist(x, e.pos) - G.dist(y, e.pos) || x.q - y.q || x.r - y.r)[0];
  return p ? out(p) : null;
}
// Would a creature fit at this position? Not inside the ground, not with its head through a floor,
// and not hanging just above one. `landed` says whether it would be standing.
// A floor over a place to stand is judged as over a place in the air (DEBT W110, #1444): the surface at the
// position's own height does not end the reading, so another level's floor less than `height` over it refuses.
// "Hanging just above" a floor is of a place in the air only: one standing on a floor (a loft 3 feet over the
// ground) is not refused for the floor under it (before #1444 the column was read from the bottom and it was).
// `over(sf)`: which surfaces over a place to stand are read (all without it). For a creature of the party it is the
// tiles players are sent (`overFor`, DEBT W111): the room over the ground it is put on never turns on a level they
// are not sent. A place in the air is read as before, every surface of the column.
export function airspace(map, h, column = surfaces(map, h), height = HEADROOM, over = null) {
  if (!column.length || h.z < column[0].z) return null;
  const landed = column.find((sf) => sf.z === h.z) ?? null;
  if (landed && TILES[landed.tile.t].cost === Infinity) return null;
  let hanging = false;
  for (const sf of column) {
    if (sf === landed) continue;
    if (sf.z > h.z && sf.z < h.z + height && (!landed || !over || over(sf))) return null;
    if (sf.z < h.z && sf.z > h.z - FT) hanging = true;
  }
  return hanging && !landed ? null : { landed };
}
// The surfaces read over a place where `e` would stand (`airspace`'s `over`): for a creature of the party, the tiles players are sent in the column of `h` (as `sentFor` and `areaCut` read
// them), so where a party creature may stand, and where the engine puts one, is the same with or without a level they are not sent over that ground (DEBT W111, #1444). The same for a creature
// of another side that the party knows of (not `unknown` to it: players see where it is put; DEBT W113, #1447), so that a visible foe pushed aside, carried or put at an edge lands where it does
// with no such level. A creature the party does not know of is judged on the real map (every surface: the reading answers true), as is a body with no side or no place (a summon's `{ size }`).
// Whether the party knows of it is asked only when a floor is over a place to stand (`airspace` calls `over` then alone), so a search that reads many places pays for it rarely. A caller that changes
// what the party sees before it places the creature (a wall raised through its space) asks first and hands a stand-in with `knownToParty: true` (`seenBody`).
export const overFor = (s, e, h) => {
  if (e?.side === 'party' || e?.knownToParty === true) return (sf) => tileSent(s, sf.level.id, h);
  if (!e?.side || !e.pos) return null;
  let seen;
  return (sf) => ((seen ??= !unknown(s, e)) ? tileSent(s, sf.level.id, h) : true);
};
// Does the party know of `e` as it stood at `at` (a party creature, or one that is not `unknown` there)? A creature that has just fallen is asked as it was where it began to fall, not where it has been put (#1451):
// one that lands on a level players are not sent would else be judged unknown by where it landed, and its fall read on the real map would tell of that level.
export const knownAt = (s, e, at) => e.side === 'party' || (!!e.side && !!at && !unknown(s, { ...e, pos: at }));
export const seenBody = (s, e) => (e.side !== 'party' && e.pos && !unknown(s, e) ? { ...e, knownToParty: true } : e);
// A creature standing at `to`, judged by `overFor` on the tiles players are sent (a party creature, or one the party knows of), where the real map has a floor in its space that players are not sent
// (the two readings of `airspace` differ): the DM alone is told and settles it.
export function lowFloorNote(s, e, to, ev, name = null) {
  if (!overFor(s, e, to) || !ground(s.map, to)) return;
  const tall = sizeOf(e).height;
  if (!airspace(s.map, to, undefined, tall) && airspace(s.map, to, undefined, tall, overFor(s, e, to)))
    ev.push({ type: 'manual', actor: null, name: name ?? e.name, partial: true, text: `${e.name} was put on ground where a floor the party has not made out (another level) is less than its height over it. The engine put it there so that the players learn nothing; the DM settles where it ends up.` });
}
// A creature `body` that `nearestFree` put at `to` (which reads the room over a spot on the tiles players are sent, whatever the body), where the real map has a floor in its space that players are not sent
// (the two readings of `airspace` differ): the DM alone is told and settles it (DEBT W115, #1499). Unlike `lowFloorNote` it asks nothing of whose the creature is: `nearestFree` judged the spot on what players are sent
// for a creature of any side, and for a summon's bare `{ size }` (its caller names it in `who`, as "The creature Conjure Animals summoned", for a body that has no name). It tells and moves nothing.
export function nearestFloorNote(s, body, to, ev, who = null, name = null) {
  if (!to || !ground(s.map, to)) return;
  const tall = sizeOf(body).height, sent = (sf) => tileSent(s, sf.level.id, to), called = who ?? body.name;
  if (!airspace(s.map, to, undefined, tall) && airspace(s.map, to, undefined, tall, sent))
    ev.push({ type: 'manual', actor: null, name: name ?? body.name ?? called, partial: true, text: `${called} was put on ground where a floor the party has not made out (another level) is less than its height over it. The engine put it there so that the players learn nothing; the DM settles where it ends up.` });
}
// Is there room for the whole of a creature to stand with its anchor at `h`? Every hex of its
// footprint needs a floor within a step of that height that can be stood on, and no wall may
// run between two parts of it. A creature of one hex is checked by its caller.
export function fitsOn(map, e, h, B) {
  const G = gridOf(map), shape = shapeOf(e, G);
  if (shape.length === 1) return true;
  const base = ground(map, h)?.level, parts = footprint(e, h, G);
  for (const f of parts.slice(1)) {
    const sf = surfaces(map, f).find((x) => Math.abs(x.z - h.z) <= STEP_MAX);
    if (!sf || TILES[sf.tile.t].cost === Infinity || B.solid(sf.level.id, f)) return false;
  }
  if (base) for (const f of parts) for (const n of G.neighbors(f)) if (parts.some((p) => p.q === n.q && p.r === n.r) && B.blocked(base.id, f, n)) return false;
  return true;
}
// The levels whose walls stand at this height.
const wallsAt = (map, z) => map.levels.filter((l) => l.z <= z && z < l.z + WALL_HEIGHT);

const SIZE_ORDER = Object.keys(SIZES);                 // tiny to gargantuan

// ---------- squares: diagonals, corners and the search ----------
// How a diagonal step is counted on a square map, a table rule (`settings.diagonals`; absent means
// 'real'). On hexes there are no diagonals and none of this applies.
//   real       the owner's rule, the default: a diagonal step costs its true length, 5 x √2 feet,
//              and whatever doubles a step (Difficult Terrain, climbing, swimming, crawling) doubles
//              that. A creature may enter a square whenever it has any movement left, even if the
//              step costs more than is left, if the step is on the flat (same height, Difficult
//              Terrain or not); that step uses up the rest. A step up or down is paid in full.
//              Not the SRD's count.
//   srd        every diagonal costs what a side step does (SRD 5.2.1 1817-1823).
//   alternate  every second diagonal costs double, counted through the turn ("5-10-5"). A table
//              rule; it is not in the SRD 5.2.1.
export const DIAGONALS = ['real', 'srd', 'alternate'];
// Feet of movement are compared with this one tolerance, and nowhere else by hand. Under 'real'
// costs are sums of 5 x √2 and whole feet: two routes of the same length can come out a last bit
// apart in floating point, while two of different lengths are always far more than this apart.
export const EPS_FT = 1e-6;
// Is `a` less than `b` by more than rounding?
export const below = (a, b) => a < b - EPS_FT;
// Feet of movement left, as a message says it: whole feet, rounded down, on a square map (where
// 'real' leaves fractions); as it is on hexes.
export const feetLeft = (s, n) => (gridOf(s.map).kind === 'square' ? Math.floor(n + EPS_FT) : n);
const DIAGONAL_FT = FT * Math.SQRT2;

// SRD 5.2.1 1824-1825: "Diagonal movement can't cross the corner of a wall, a large tree, or
// another terrain feature that fills its space." A wall that touches the corner already blocks the
// line between the two centres (walls.js `crosses` counts touching). What is left is the two squares
// the step passes between (`G.beside`): neither may be filled at the walker's height, by something
// solid standing in it (a pillar, a statue, a tree) or by ground that cannot be entered (rock, deep
// water), or by ground that rises above a step. A creature is not a terrain feature, and a square
// with no floor at all, or one lower down, does not fill the space.
// `swim`: the step is a swimmer's, through water: water with a depth that holds it at this height does not fill the space (stage E1).
export function cornerFree(map, G, B, a, b, z, swim = false) {
  for (const c of G.beside(a, b)) {
    const column = surfaces(map, c);
    if (!column.length) continue;
    if (swim && waterIn(column, z)) continue;
    const near = column.find((sf) => Math.abs(sf.z - z) <= STEP_MAX);
    if (near ? TILES[near.tile.t].cost === Infinity || B.solid(near.level.id, c) : column[0].z > z) return false;
  }
  return true;
}

// The ways a creature can move on a square map: a least-cost search over feet that need not be
// whole, by the diagonal rule. Each step from `stepsFn` is { h, max, flat, extra, diag, level }:
// `level` is an ordinary step into a neighbouring square on the same footing (on foot over no
// more than an ordinary rise, STEP_FREE, Difficult Terrain or not; or flying level), the only kind the 'real' rule's last square may be; a step up
// or down (stairs, a climb, a ladder, flying up or down) is paid in full. It costs
// `flat` times the length of the step (5 ft, or a diagonal's by the rule) plus `extra` feet (a
// climb's height), and no more than `max` may be spent getting there. Under 'alternate' the search
// keeps whether an odd number of diagonals has been taken (`parity` at the start), so a place can
// be reached two ways; the cheaper is kept, the first found among equals. Returns what hex.js's
// `reachable` returns (a Map of key -> { cost, prev, h }); `route` gives the way to each place.
const ROUTES = new WeakMap();
function squareSearch(start, budget, stepsFn, rule, parity) {
  const alt = rule === 'alternate', state = (k, p) => (alt ? `${k}|${p}` : k);
  const first = { cost: 0, h: start, p: parity, back: null, diag: false };
  const states = new Map([[state(key(start), parity), first]]);
  let seq = 0;
  const heap = [{ node: first, seq: seq++ }];
  const before = (a, b) => below(a.node.cost, b.node.cost) || (!below(b.node.cost, a.node.cost) && a.seq < b.seq);
  const push = (node) => { let i = heap.push({ node, seq: seq++ }) - 1; while (i > 0) { const q = (i - 1) >> 1; if (!before(heap[i], heap[q])) break; [heap[q], heap[i]] = [heap[i], heap[q]]; i = q; } };
  const pop = () => {
    const top = heap[0], last = heap.pop();
    if (heap.length) {
      heap[0] = last;
      for (let i = 0; ;) { const l = 2 * i + 1, r = l + 1; let m = i; if (l < heap.length && before(heap[l], heap[m])) m = l; if (r < heap.length && before(heap[r], heap[m])) m = r; if (m === i) break; [heap[m], heap[i]] = [heap[i], heap[m]]; i = m; }
    }
    return top.node;
  };
  while (heap.length) {
    const cur = pop();
    if (cur.stale) continue;
    for (const st of stepsFn(cur.h)) {
      const lim = Math.min(budget, st.max ?? budget);
      if (!below(cur.cost, lim)) continue;                                      // nothing left to move with
      const len = !st.diag ? FT : rule === 'real' ? DIAGONAL_FT : alt && cur.p ? 2 * FT : FT;
      let c = cur.cost + st.flat * len + st.extra;
      if (below(lim, c)) { if (rule !== 'real' || !st.level) continue; c = lim; }   // 'real': the last step on the flat takes what is left
      else if (c > lim) c = lim;                                                // the same, but for rounding
      const p = alt && st.diag ? 1 - cur.p : cur.p, k = state(key(st.h), p), old = states.get(k);
      if (old && !below(c, old.cost)) continue;
      if (old) old.stale = true;
      const node = { cost: c, h: st.h, p, back: cur, diag: !!st.diag };
      states.set(k, node);
      push(node);
    }
  }
  const best = new Map();
  for (const node of states.values()) { const k = key(node.h), had = best.get(k); if (!had || below(node.cost, had.cost)) best.set(k, node); }
  const out = new Map();
  for (const [k, node] of best) out.set(k, { cost: node.cost, prev: node.back ? key(node.back.h) : null, h: node.h });
  ROUTES.set(out, (k) => {
    const steps = [];
    for (let n = best.get(k); n?.back; n = n.back) steps.unshift({ h: n.h, cost: n.cost, diag: n.diag, ...(alt ? { p: n.p } : {}) });
    return steps;
  });
  return out;
}
// Water Walk: does this step pass between the surface of the water and the liquid below it (either way)? The SRD asks a Bonus Action of an affected
// creature for each (docs/specs/fly-swim-control.md, "Build notes (Water Walk)"). Not a step on the surface, along the bed, or onto the shore.
export function passes(s, e, a, b) {
  if (!a || !b || !walksOn(s, e, 'water')) return false;
  const wa = waterAt(s.map, a), wb = waterAt(s.map, b);
  return !!wa && !!wb && ((a.z ?? 0) < wa.z) !== ((b.z ?? 0) < wb.z);
}
// Water Walk: a creature that falls onto the water it walks on goes through the surface into the liquid below (one step down, at most to the bed).
// `fall` calls it when the fall has landed the creature. Returns whether it went in.
export function plunge(s, t, ev) {
  if (t.dead || !t.pos || !walksOn(s, t, 'water')) return false;
  const w = waterAt(s.map, t.pos);
  if (!w || (t.pos.z ?? 0) !== w.z) return false;
  const to = { q: t.pos.q, r: t.pos.r, z: w.z - Math.min(FT, w.depth) };
  if (to.z === t.pos.z || !waterAt(s.map, to) || living(s).some((o) => o !== t && key(o.pos) === key(to))) return false;
  const from = { ...t.pos };
  t.pos = to;
  ev.push({ type: 'moved', id: t.id, path: [from, { ...to }], forced: true });
  ev.push({ type: 'note', id: t.id, text: `${t.name} passes through the surface into the water (Water Walk: a creature that falls in does)` });
  return true;
}
// The way to the place `k` that `moveOptions` found, from the first step: [{ h, cost }] with the
// feet spent by each step's end (and, under 'alternate', `p`: whether an odd number of diagonals
// has then been taken).
export function route(reach, k) {
  const f = ROUTES.get(reach);
  return f ? f(k) : pathTo(reach, k).map((h) => ({ h, cost: reach.get(key(h)).cost }));
}

// Is this way (what `route` gives: [{ h, cost }], the first step on) a flight for Flyby (#1521, #1633; modifiers.js `flyby`)? It flies by its own power (`flies`), and the way leaves the ground somewhere, or runs along
// the ground further than the feet the turn has left without flying (`afoot`: walking, or climbing or swimming with a Speed for it, as `moveOptions` counts them), which only flight covers (an Owl's Speed is 5 ft).
// `bud`: the turn's budget (none outside a fight: no feet to run out of). `walk` reads it for the move it is making; the brain reads it for the way it means to take, before it sends the move (ai.js).
export function flownWay(s, e, way, bud) {
  const afoot = bud ? bud.move + (Math.max(speedOf(s, e), speedOf(s, e, 'climb'), speedOf(s, e, 'swim')) - speedOf(s, e)) * (1 + (bud.dashes | 0)) : Infinity;
  return way.length > 0 && flies(s, e) && flyby(s, e, way.map((x) => x.h), below(afoot, way.at(-1).cost));
}

// Map of position key -> {cost, prev, canStop, h} that this creature can move to right now.
// Walking steps onto surfaces in neighbouring columns; a bigger rise or drop is a climb; a ladder
// or the like joins two places; and a creature that can fly moves through the air in 5 ft steps.
// A mover that drags creatures (docs/specs/grapple-shove.md, Decision 6) is offered the ground only (the engine drags along the ground;
// question Q6), and only steps its held creatures could follow. Each place found carries the game as it would stand on the cheapest way
// found to it (the grappler there, what it holds pulled behind it, as `walk` pulls them), and a step from there is offered only if
// `dragStep` says the held creatures could follow it. That is exact on hexes; on squares the search's cost is approximated here (without
// the diagonal rule), so a place may be judged by a way that is not quite the one `route` takes. `walk` asks each step again, exactly,
// and stops where one cannot be dragged.
// `opts.aerial`: lay out flying, climbing and ladder ways too, so `move` can tell a place only they reach from one too far.
// `opts.unchecked`: do not ask whether the held creatures could follow (so `move` can tell that from "too far").
// Those who follow `e`, or follow one who does (party creatures that could walk off: not held, restrained, Paralysed or at Speed 0).
export function followingChain(s, e) {
  const out = new Set();
  if (e.side !== 'party') return out;
  for (let grew = true; grew;) { grew = false; for (const x of living(s)) if (x.follow && x.side === 'party' && !out.has(x.id) && x.id !== e.id && (x.follow === e.id || out.has(x.follow)) && !draggedBy(s, x).length && up(x) && moveOptions(s, x, SHORTCUTS.on ? { ceiling: 0 } : {}).size > 0) { out.add(x.id); grew = true; } }   // only whether it can move at all: any ceiling says as much (#1894)
  return out;
}
// Is this creature in the fight going on, for a move? One in the order is. So is one with no turn of its own (`bond.turn: 'none'`, the Unseen Servant:
// docs/specs/companions.md, C10) whose master is: the arena holds it and its movement is the master's command's (`budget.servant`). `inFight` stays
// the order's, so nothing else takes it for a creature that acts.
export const inItsFight = (s, e) => inFight(s, e.id) || (e.bond?.turn === 'none' && !!s.encounter && inFight(s, e.bond.to));
// Can this creature be aimed at in the fight going on? One in the order can; so can a servant whose master is in it (not a `thing`: the Mage Hand is no creature).
export const targetable = (s, t) => inFight(s, t.id) || (t.bond?.turn === 'none' && !t.bond.thing && !!s.encounter && inFight(s, t.bond.to));
// The DM is told where a creature the party knows of ended a walk sharing the space of creatures the party does not know of (#1456): it went there as if they were not there
// (`moveOptions`), so the engine leaves it there and the DM settles where each ends up. A note for the DM alone (`partial`), no dice. `lookAround` asks it after each step of a
// walk; a note for an earlier step of the same walk is taken back, so only where the walk ended is told. The same for a creature it drags (#1458).
// What is kept of each such note (#1478): `held` and `at` for a drag's (the creature dragged, and where it was left), `over` the ids of the creatures told of.
const SHARED = new WeakMap();
// The set a walk was laid out past (#1498, DEBT T250 (2)): `moveOptions` keeps, for the ways it hands back, the ids of the creatures it laid them out as if they were not there (`unknownTo`, worked out before
// the walk's first step). `walk` (movement.js) hands it to `lookAround`, so that a walker that stepped onto such a creature's cell is told of though the step's own reveal (a room it pulled a held creature
// beside, a light it carried) showed the creature before `sharedSpaceNote` was asked.
const PASSED = new WeakMap();
export const passedBy = (reach) => PASSED.get(reach) ?? null;
const spot = (h) => `${h.q},${h.r},${h.z ?? 0}`;
// The DM is told where a creature the party sees (not the party's own) ended a walk standing on a surface players are not sent (#1508, DEBT T252; the lead's ruling, as T260's: where it stands stays the real
// map's, and nothing is moved differently). A flyer's landing straight down (`moveOptions`) reads the real column, so a loft in a room not revealed takes it where bare ground would have, and the players see it
// at that height with no floor under it: they are told nothing of why, the DM alone is (`partial`, no dice) and settles it. Asked after each step of a walk (`sharedSpaceNote`), and the note of an earlier step is
// taken back, so only where the walk ended is told. Landed only: a flyer hovering over such a floor stands on none (its way over it is T252's difference, which the ruling accepts). A creature the party does not
// know of is seen by none, so nothing is told for it; a rider is where its mount is (the mount's note says it).
const FLOOR = new WeakSet();
// Are players sent this surface's tile in this column, for the notes here? Under the `light` rule a tile is sent once the party has made it out, and what it makes out now is kept when the action is done
// (vision.js `remember`): a tile of a revealed room that the party sees as the creature stands on it (a foe that carries its light onto dark ground) is sent with this very action, so it is no floor players
// are not sent (#1510).
const sentSurface = (s) => {
  const rule = sightRule(s), now = rule === 'light' ? partyView(s).seen : null;
  return (sf, f) => tileSent(s, sf.level.id, f, rule) || (!!now?.has(`${sf.level.id}|${col(f)}`) && shown(s.map, sf.level.id, f));
};
// `known` (#1517, DEBT T268): the party knew of it as the move found it, so it is told of though standing there it is now a creature the party does not know of (a rider set down off its mount): the
// players are sent nothing more of it, and the note says so and where it is.
function unsentFloorNote(s, ev, e, G, how = null, known = false) {
  if (!e?.pos || e.dead || e.side === 'party' || mountOf(s, e)) return;
  const lost = unknown(s, e);
  if (lost && !known) return;
  const z = e.pos.z ?? 0, cells = footprint(e, e.pos, G), sent = sentSurface(s);
  const on = cells.map((f) => surfaces(s.map, f).find((sf) => sf.z === z)).filter((sf, i) => sf && !sent(sf, cells[i]));
  if (!on.length) return;
  const floor = `a floor the party has not made out (${on[0].level.name ?? on[0].level.id}, ${z} feet up)`;
  const text = how && lost
    ? `${e.name}, which the party saw, ${how} at ${e.pos.q},${e.pos.r} on ${floor}. The engine put it where the real map has it, so standing there it is unseen to the players, as any creature on a floor they are not sent is, and they are sent nothing more of it; the DM settles what they are told of it.`
    : how
    ? `${e.name}, which the party sees, ${how} onto ${floor}. The engine put it where the real map has it, so the players are sent it at that height with no floor under it; the DM settles where it ends up.`
    : `${e.name}, which the party sees, ended its move standing on ${floor}. The engine put it where the real map has it, so a flyer that came down straight lands on that floor as over bare ground it would have come to the one below, and the players are sent it at that height with no floor under it; the DM settles where it ends up.`;
  const n = { type: 'manual', actor: e.id, name: e.name, partial: true, text };
  FLOOR.add(n);
  ev.push(n);
}
// The same word for a move that is not a walk (#1510, DEBT T264): a creature the party sees that a push or a pull left standing on such a floor, that teleported onto one, or that came to rest on one from a fall
// (`push`, `teleport` and `fall`, resolve.js, each at its end: one call for each kind of move). `how` is what the note says moved it ("was pushed", "fell"). Nothing is moved and no die is drawn; an earlier
// note for the same creature in this action's events (a walk's, or an earlier push's) is taken back, so one action tells once for a creature, of where it is now.
// `known` (#1517): as `unsentFloorNote`'s, for a move after which the creature may be one the party does not know of (a rider set down off its mount, `putOff`).
export function floorNote(s, ev, e, how, known = false) {
  if (!e?.pos) return;
  for (let i = ev.length - 1; i >= 0; i--) if (FLOOR.has(ev[i]) && ev[i].actor === e.id) ev.splice(i, 1);
  unsentFloorNote(s, ev, e, gridOf(s.map), how, known);
}
// The same word for a creature that falls upward (Reverse Gravity's `upfall`, resolve.js) and is stopped under a floor players are not sent (#1516, DEBT T218 (3); the lead's ruling, V082, as T252's: where it
// stops and what it takes stay the real map's, since a creature cannot rise through a floor, and nothing is moved differently). The players are sent a creature that stopped short of the top of the Cylinder
// and, if it rose 10 feet or more, the dice of a fall, with no ceiling over it; they are told nothing of why, and the DM alone is (`partial`, no dice). `ceiling`: the surface that stopped it, in the column
// it rose in (`from`, where it began: the one column `upfall` reads). `known`: the party knew of it as the step found it, before it rose; one it knows of where it stopped is told of too. A creature of the
// party is told of as well (its player is sent the stop and the dice, and a rise under a floor reveals no room). One that did not rise at all (the floor is within its headroom) is held where with no such
// floor it rises, so it is told of in its own words.
export function underFloorNote(s, ev, e, ceiling, from, known = false) {
  if (!e?.pos || !ceiling || !from || sentSurface(s)(ceiling, from)) return;
  if (e.side !== 'party' && !known && unknown(s, e)) return;
  const rose = (e.pos.z ?? 0) - (from.z ?? 0), who = e.side === 'party' ? e.name : `${e.name}, which the party sees,`;
  const floor = `a floor the party has not made out (${ceiling.level.name ?? ceiling.level.id}, ${ceiling.z} feet up)`;
  const text = rose > 0
    ? `${who} fell upward ${rose} feet and was stopped under ${floor}. The engine stopped it where the real map does (a creature cannot rise through a floor) and worked out the fall of that distance, so the players are sent where it stopped and what the fall did with no floor over it, where with no such floor it rises on unhurt; the DM settles what they are told of that floor.`
    : `${who} was to fall upward and is held where it is by ${floor} close over it. The engine left it where the real map has it (a creature cannot rise through a floor), so the players are sent a creature that did not rise with no floor over it, where with no such floor it rises; the DM settles what they are told of that floor.`;
  ev.push({ type: 'manual', actor: e.id, name: e.name, partial: true, text });
}
// How the note says the party stands to the creatures it names: it still knows of none of them, or (#1478) the move itself showed them (a party creature pushed into a room not revealed, or carrying its
// light into the dark, is moved past the creatures the party did not know of when the move began, and what it then sees it is shown).
// `settles` (#1503): what is left to the DM, where it is not where each ends up (a walk that passed through a space and went on: `passNote`).
const lurkWords = (s, lurkers, moved, settles = 'the DM settles where each of them ends up') => {
  const one = lurkers.length === 1, names = `${lurkers.map((o) => o.name).join(' and ')} ${one ? 'stands' : 'stand'}`;
  return lurkers.every((o) => unknown(s, o))
    ? `${names}, which the party does not know of. The engine ${moved} it as if ${one ? 'that creature were' : 'they were'} not there, so the players learn nothing; ${settles}.`
    : `${names}, which the party did not know of when the move began. The engine ${moved} it as if ${one ? 'that creature were' : 'they were'} not there, so where it went told the players nothing; ${settles}.`;
};
// SRD "Moving around Other Creatures": may `e` move through the space of `o`? Through an ally's, an Incapacitated or Tiny creature's, or that of one two sizes larger or smaller; with Halfling Nimbleness
// (`nimble`; docs/specs/species.md, S12) also that of any creature at least one size larger. Read by `moveOptions` for the creatures in the way and by `passNote` for those the ways were laid out past.
const sizeRank = (x) => SIZE_ORDER.indexOf(x.size ?? 'medium');
const nimbleOf = (e) => (e.feats ?? []).some((f) => f.nimble === true);
const passableBy = (e, o, nimble = nimbleOf(e)) => !hostile(o, e) || !up(o) || incapacitated(o) || o.size === 'tiny' || Math.abs(sizeRank(o) - sizeRank(e)) >= 2 || (nimble && sizeRank(o) > sizeRank(e));
// The DM is told where a walk went through the space of a creature hostile to the walker that its ways were laid out past (#1503, DEBT T261 (3); the lead's ruling, as T260's: nothing is moved
// differently). `moveOptions` leaves every creature in `over` (`passedBy`) out of what blocks a way, so a walker, known to the party (#1456) or not (#1501), goes through the space of one it could not
// pass by the rules (`passableBy`), and the note of a shared space speaks only of where the walk ends. One note for a walk, for the DM alone (`partial`), no dice, naming each such creature: asked after
// each step (`sharedSpaceNote`), and the note of an earlier step of the same walk is taken back. `TROD` keeps, for the set a walk was laid out past (one for each call of `moveOptions`, so one for a
// walk), the ids of those creatures by walker, judged as each stood when the walker was in its space. A creature whose space the walker is still in is not named: if the walk ends there the note of the
// shared space names it (a walker that died there shares no space, so it is named here), and if it goes on the next step's note does. Nor is one that has died or gone since: nothing is left to settle.
const TROD = new WeakMap(), PASS = new WeakSet();
function passNote(s, ev, e, over, G) {
  if (!over || e.side === 'party' || mountOf(s, e)) return;
  for (let i = ev.length - 1; i >= 0; i--) if (PASS.has(ev[i]) && ev[i].actor === e.id) ev.splice(i, 1);
  let walkers = TROD.get(over), trod = walkers?.get(e.id);
  if (!walkers) TROD.set(over, walkers = new Map());
  if (!trod) walkers.set(e.id, trod = new Set());
  const pair = partnerOf(s, e), within = new Set(living(s).filter((o) => over.has(o.id) && o.id !== e.id && o !== pair && overlapAt(o, o.pos, e, e.pos, G)).map((o) => o.id));
  for (const id of within) if (!passableBy(e, s.entities[id])) trod.add(id);
  const passed = [...trod].filter((id) => e.dead || !within.has(id)).map((id) => s.entities[id]).filter((o) => o?.pos && !o.dead);
  if (!passed.length) return;
  const n = { type: 'manual', actor: e.id, name: e.name, partial: true, text: `${e.name} moved through the space where ${lurkWords(s, passed, 'moved', "by the rules it can't move through the space of a creature hostile to it, so the DM settles what comes of it")}` };
  PASS.add(n);
  ev.push(n);
}
// `over` (#1498): the ids the walk was laid out past (`passedBy`): one of them it ended on counts though the party knows of it now (the step's own reveal showed it), and the note says the party did not
// know of it when the move began (`lurkWords`).
function sharedSpaceNote(s, ev, who, over = null) {
  const G = gridOf(s.map), dragged = new Map();
  for (const e of who) {
    if (!e?.pos) continue;
    for (let i = ev.length - 1; i >= 0; i--) if (SHARED.has(ev[i]) && ev[i].actor === e.id) { const m = SHARED.get(ev[i]); if (m.held) dragged.set(m.held, m); ev.splice(i, 1); }
    for (let i = ev.length - 1; i >= 0; i--) if (FLOOR.has(ev[i]) && ev[i].actor === e.id) ev.splice(i, 1);
    unsentFloorNote(s, ev, e, G);                                                   // where it ended on a floor players are not sent (#1508)
    passNote(s, ev, e, over, G);                                                    // where the walk went through the space of a creature hostile to it (#1503)
    if (e.dead || e.side === 'party' || mountOf(s, e)) continue;                   // a rider is where its mount is: the mount's note says it. One that walked into a room not revealed is told of too (it went as known)
    const pair = partnerOf(s, e), there = living(s).filter((o) => o.id !== e.id && o !== pair && overlapAt(o, o.pos, e, e.pos, G));
    const lurkers = there.filter((o) => unknown(s, o) || over?.has(o.id)), share = sizeOf(e).shares;
    if (!lurkers.length || (share && there.length < share && there.every((o) => sizeOf(o).shares))) continue;      // a few Tiny creatures may share a space by the rules
    const n = { type: 'manual', actor: e.id, name: e.name, partial: true, text: `${e.name} ended its move in the space where ${lurkWords(s, lurkers, 'moved')}` };
    SHARED.set(n, { over: lurkers.map((o) => o.id) });
    ev.push(n);
  }
  // What such a mover drags is pulled as if those creatures were not there too (#1458), and since #1461 a held creature the party knows of that a creature not of the party drags (`passedOver`): it is told of
  // in the same way when left in the space of one, under the mover's name (so the note of an earlier step is taken back with the mover's own, above). The pull is a push (`forcedSpaceNote`), which tells of it
  // under the held creature's name: that one is taken back here, so the drag tells once. The party's own drag is made on what the party knows and finds a creature in the way instead (#474): it never leaves one there.
  // Only a creature the drag put there is told of (#1478, DEBT T225 (2)): one this step's pull left in such a space (the pull's own note says so), or one an earlier step of this walk left there that has
  // not been moved since (`dragged`: the note taken back above). A held creature that stood in such a space before the walk and is not pulled (put there by hand, or by an earlier move the DM was told of
  // then) is nothing this walk did, and nothing is said of it.
  for (const e of who) {
    if (!e?.pos || e.dead || mountOf(s, e)) continue;
    for (const { g, t } of draggedBy(s, e)) {                                         // `g`: the creature that holds it, the mover or its rider
      if (!t?.pos || t.dead || g?.side === 'party') continue;
      const over = new Set(), had = dragged.get(t.id);
      let put = false;
      for (let i = ev.length - 1; i >= 0; i--) if (SHARED.has(ev[i]) && ev[i].actor === t.id) { for (const id of SHARED.get(ev[i]).over) over.add(id); put = true; ev.splice(i, 1); }
      if (had?.at === spot(t.pos)) { for (const id of had.over) over.add(id); put = true; }
      if (!put) continue;                                                             // not pulled into one by this walk (one the party does not know of is pulled on the real map, and its pull tells nothing)
      const lurkers = lurkingWith(s, t, e, over);
      if (!lurkers.length) continue;
      const n = { type: 'manual', actor: e.id, name: e.name, partial: true, text: `${t.name}, which ${g?.name ?? e.name} holds and drags, is in the space where ${lurkWords(s, lurkers, 'dragged')}` };
      SHARED.set(n, { held: t.id, at: spot(t.pos), over: lurkers.map((o) => o.id) });
      ev.push(n);
    }
  }
}
// The creatures the party does not know of that share `t`'s space after a move (not `by`, and not the few Tiny ones that may share a space by the rules). `over` (#1478): ids of creatures the move passed
// over, which count though the party knows of them now (the move's own end showed them).
function lurkingWith(s, t, by, over = null) {
  const G = gridOf(s.map), pair = partnerOf(s, t), there = living(s).filter((o) => o.id !== t.id && o.id !== by?.id && o !== pair && overlapAt(o, o.pos, t, t.pos, G));
  const lurkers = there.filter((o) => o.side !== 'party' && (unknown(s, o) || over?.has(o.id))), share = sizeOf(t).shares;
  return !lurkers.length || (share && there.length < share && there.every((o) => sizeOf(o).shares)) ? [] : lurkers;
}
// The DM is told where a push or a pull (a spell's, a monster's, a Shove: `push`, resolve.js) left a creature the party knows of in the space of creatures the party does not know of (#1461): it was moved as
// if they were not there (`passedOver`), so the engine leaves it there and the DM settles where each ends up. For the DM alone (`partial`), no dice. Called only when the move passed over creatures: `over`
// (#1478) is the set it passed over, those the party did not know of when the move began. One of them that the end of the move showed (the room the pushed creature now stands in is revealed, its light
// falls on it) is told of all the same: the move went through it or ended on it as if it were not there, and nothing else says so.
export function forcedSpaceNote(s, ev, t, dir, over = null) {
  if (!t?.pos || t.dead || mountOf(s, t)) return;
  const lurkers = lurkingWith(s, t, null, over);
  if (!lurkers.length) return;
  const n = { type: 'manual', actor: t.id, name: t.name, partial: true, text: `${t.name} was ${dir === 'toward' ? 'pulled' : 'pushed'} into the space where ${lurkWords(s, lurkers, 'moved')}` };
  SHARED.set(n, { over: lurkers.map((o) => o.id) });
  ev.push(n);
}
// The shortcuts that make a column's walk cheaper without changing what it does (#1894): a footing asked only as far as `march` asks, and the columns of surfaces kept across the searches of one `march`. Neither
// is a setting: a test turns them off to play the same walk the long way and compare. They are read by `march` (movement.js) and `footingOf`; with them off the searches are laid out as they were before.
export const SHORTCUTS = { on: true };
// The columns of surfaces for the searches of one walk of the column (`moveOptions`' `opts.columns`): made by `march`, thrown away with it.
export { columnCache };
// `opts.ceiling` (feet): no search goes further than this (`footingOf`: a place is on the footing only up to a cost it names). The places it reaches cost what they cost with no ceiling.
export function moveOptions(s, e, opts = {}) {
  // A rider goes where its mount goes (stage C6a): its ways are the mount's, and `move` sent for it moves the mount.
  const steed = mountOf(s, e);
  if (steed && !steed.riding) return moveOptions(s, steed, opts);
  const walk = e && up(e) ? speedOf(s, e) : 0, flying = !!e && flies(s, e), flySpeed = flying ? speedOf(s, e, 'fly') : 0;
  // A Swim Speed alone (a fish: Speed 0, Swim 40) moves it through water and nowhere else (stage E1).
  const swimSpeed = e && up(e) ? speedOf(s, e, 'swim') : 0;
  if (!e || !up(e) || (walk === 0 && !flying && swimSpeed === 0)) return new Map();
  // What it drags: every step of the route costs 1 extra foot a foot for each creature held that is not exempt (dragExtra), added to
  // the step's own cost as the SRD adds such extras ("1 extra foot (2 extra feet in Difficult Terrain)", Crawling, Climbing).
  const dragged = draggedBy(s, e), toll = dragged.reduce((n, { g, t }) => n + (g ? dragExtra(g, t) : 0), 0), dragging = dragged.length > 0, grounded = dragging && !opts.aerial, checked = dragging && !opts.unchecked;
  const lurking = checked ? lurkersOf(s) : null;                  // what it holds is pulled past these unless it is one itself (#1461); worked out here, on the game as it stands, not on the copies `dragStep` is asked on
  const enc = s.encounter, fighting = inItsFight(s, e);
  // In a fight it moves on its turn from the turn's budget; a controlled mount on its rider's turn, from `budget.mount`.
  const bud = fighting ? turnBudget(s, e) : null;
  if (fighting && !bud) return new Map();
  const pair = partnerOf(s, e);
  // `opts.through`: outside a fight, a party creature may step into the place of one that follows it, directly or down the chain
  // (those walk after it and make room: `march`).
  const giving = opts.through && !fighting ? followingChain(s, e) : null;
  // A creature the party knows of that is not the party's (a foe they are sent) moves as if a creature the party does not know of were not there (#1456, DEBT T212):
  // its space neither blocks the way nor costs more nor is refused as a place to stop, so where it goes and stops says nothing of one. The DM is told of a shared space (`sharedSpaceNote`).
  const blind = unknownTo(s, e), map = s.map, G = gridOf(map), B = barriers(map), others = living(s).filter((o) => o.id !== e.id && o !== pair && !giving?.has(o.id) && !blind?.has(o.id));
  // The surfaces of each column are looked up many times over; keep them for the length of this search.
  // `opts.columns` (#1894): the columns kept by the caller for a run of searches (`columnCache`); it starts over if the map is not what it was.
  const columns = new Map(), columnOf = opts.columns ? opts.columns(map) : (h) => { const k = h.q * 100003 + h.r; let c = columns.get(k); if (!c) columns.set(k, c = surfaces(map, h)); return c; };
  const groundOf = SHORTCUTS.on ? (h) => groundIn(columnOf(h), h) : (h) => ground(map, h);
  const walled_ = map.walls.length > 0 || map.objects.length > 0, tiers = map.levels.map((l) => l.z);
  const inWay = (h, test) => others.some((o) => overlapAt(o, o.pos, e, h, G) && test(o));
  // SRD "Moving around Other Creatures": an ally, an Incapacitated or Tiny creature, or one two sizes
  // larger or smaller can be passed through; any other creature's space but a Tiny one or an ally's
  // is Difficult Terrain. Nobody ends a move in an occupied space (canStop, below).
  // Halfling Nimbleness (`nimble`; docs/specs/species.md, S12): it also passes through the space of any creature at least one size larger. It may not stop there, as nobody may.
  const nimble = nimbleOf(e);
  const passable = (o) => passableBy(e, o, nimble);                 // the same rule tells the DM of a pass through a creature these ways are laid out past (`passNote`, #1503)
  const blocks = (h) => inWay(h, (o) => !passable(o)), crowded = (h) => inWay(h, (o) => hostile(o, e) && o.size !== 'tiny');
  // Ground a spell made Difficult Terrain (terrain.js: Ice Storm, Grease). Walking only: a flyer is not on the ground.
  const spelled = terrainsOf(s).length ? (h) => difficultAt(s, h, e, shellSeen) : () => false;
  // What a spell makes a foot cost in its area (terrain.js `costAt`: Wall of Thorns, Gust of Wind): the dearest holds, for walking, climbing, swimming and flying alike.
  const areaCost = terrainsOf(s).some((fx) => fx.terrain.cost) ? (from, h) => costAt(s, from, h, e, shellSeen) : () => 0;
  // Antilife Shell: it cannot be walked, climbed or flown into from outside (and ladders are no way round it).
  // Magic Circle: the same, for a creature of a type a circle is set against (into it, or out of it if reversed); ladders are no way round it either.
  const shells = opts.unshelled ? [] : shellsFor(s, e), circles = opts.unshelled ? [] : circlesFor(s, e);
  // Wind Wall (`zone.wind`): a creature in gaseous form, and a Small or smaller creature that can fly (`flies`), cannot enter it by any way of moving (a flyer that lands and walks is still the flyer it is); one already inside may move on (as with the Shell).
  // The walls are read once for the whole search (zones.js `windGauges`), and `opts.windOnly` binds the one wall named (to tell which wall a refusal is by).
  const wind = opts.unwinded ? null : windBinds(s, e, opts.windOnly ? [opts.windOnly] : undefined);
  const shelled = shells.length || circles.length || wind
    ? (from, h) => (shells.length > 0 && shelledStep(s, e, from, h, shells)) || circles.some((fx) => warded(s, fx, e, from, h))
      || (!!wind && wind.walls.some((g) => !windHolds(s, g, e, from, G) && windHolds(s, g, e, h, G)))
    : () => false;
  // Freedom of Movement (`{ on: 'terrain', op: 'immune' }`): Difficult Terrain costs it nothing extra (a tile of it, a rise, a creature's space, ground a spell made difficult).
  const easy = modifiers(s, e, 'terrain').immune === true;
  const big = shapeOf(e, G).length > 1, tall = sizeOf(e).height;
  // A big creature moves as one: every part of it must have somewhere to go and no wall to cross.
  const bodyFits = (from, h, levelId) => !big || (fitsOn(map, e, h, B) && footprint(e, from, G).every((f, i) => i === 0 || !B.blocked(levelId, f, footprint(e, h, G)[i])));
  const onHazard = (levelId, h) => (big ? footprint(e, h, G) : [h]).some((f) => hazards.has(`${levelId}|${col(f)}`));
  // A diagonal step on squares, by every part of the creature, passes no corner (cornerFree).
  const square = G.kind === 'square';
  const diagonal = (from, n) => square && G.beside(from, n).length > 0;
  const cornersFree = (from, h, swim = false) => (big ? footprint(e, from, G).map((f, i) => [f, footprint(e, h, G)[i]]) : [[from, h]]).every(([a, b]) => cornerFree(map, G, B, a, b, from.z, swim));
  // Acrobatic Movement (`surfaces`): with no armour or Shield, across water without falling in. It may
  // not end its move there: the engine has nowhere for a creature in water to be. Vertical surfaces are
  // climbed as anyone climbs (the maps have heights, not wall faces).
  const acrobat = !!e.feats?.some((f) => f.surfaces) && (e.armour ?? 'none') === 'none' && !e.shield, wet = new Set();
  // Water Walk (a `surface` modifier): water is solid ground for it, to cross and to stop on. When the effect ends it is in the water at the surface and swims (E1). Passing between the surface and the liquid
  // takes a Bonus Action (`passes`, docs/specs/fly-swim-control.md, "Build notes (Water Walk)"): `opts.dive` (a `move`'s own search) offers the way down from the surface, and `move` charges each pass.
  const walker = walksOn(s, e, 'water');
  // `opts.footing`: only where it gets on foot with no climb: no face climbed up or down, no ladder or rope (what shares its footing: a formation's places, #728).
  // The table's Climbing setting off means no climbing with no means of one's own (lead ruling on DEBT T315, docs/specs/maps-and-objects.md, "Build notes: a pit is a place"): a creature with a Climb Speed (its own, or Spider Climb) climbs as with the
  // setting on, one with a Climber's Kit climbs out of a pit (the pit's own way out, SRD Hidden Pit "Escape") and no other face, and one with neither climbs no face. `opts.unbarred` lays the ways out as if the setting were on (a refusal asks it, to say why).
  const climbSpeed = speedOf(s, e, 'climb'), climbs = !opts.footing && (walk > 0 || climbSpeed > 0);
  const barred = s.settings.climbing === 'off' && climbSpeed <= 0 && !opts.unbarred;
  // The smooth walls of a pit (`sunk`, resolve.js `intoPit`): from the bottom of one a creature climbs out only with a Climb Speed (a Climb Speed of its own, or Spider Climb) or climbing gear it carries; walking up
  // is not climbing, and the walls give no hold (SRD Hidden Pit, Spiked Pit, "Escape"). A way of moving that is not walking (flying, a teleport) is not asked. `opts.unpitted` lays the ways out without the rule.
  const pitBottoms = climbs ? pitFloors(s) : null, pits = opts.unpitted || climbSpeed > 0 || climbingGear(e) ? null : pitBottoms;
  // What each way of moving has left this turn. A creature that changes from one to another has
  // already used, of the new one, whatever it has moved so far.
  const left = (speed) => (fighting ? bud.move + (speed - walk) * (1 + (bud.dashes | 0)) : EXPLORE_BUDGET);
  // Swimming (stage E1, docs/specs/fly-swim-control.md): water is a volume (space.js `waterAt`), and everyone can swim: with a Swim Speed a step costs
  // 5 ft from that Speed; without it, 10 ft from the walking Speed (SRD "Swimming": each foot costs 1 extra foot; Difficult Terrain 1 more). It shares the turn's
  // feet with the rest as flying and climbing do (`left`). Not for a creature that stands on water (Water Walk keeps to the surface), nor where only the ground is
  // used (`footing`: a formation's places; a creature that drags another).
  // A creature that drags another may swim (the SRD charges each foot of dragging one more, `toll`); a Water Walker swims only while under the surface (see `steps`).
  const swimsAny = !opts.footing, swims = swimsAny && !walker;
  const limit = { walk: left(walk), climb: left(climbSpeed > 0 ? climbSpeed : walk), fly: fighting ? left(flySpeed) : Math.max(60, flySpeed), swim: left(swimSpeed > 0 ? swimSpeed : walk) };
  const budget = Math.min(Math.max(limit.walk, limit.climb, flying ? limit.fly : 0, swimsAny && swimSpeed > 0 ? limit.swim : 0), opts.ceiling ?? Infinity);
  // Traps this creature knows of: the party knows the ones it has spotted; everyone else knows them all.
  // A glyph a spell inscribed (Glyph of Warding, Symbol) is known by its caster's side, and by the party once it has found one (docs/specs/rules-expansion.md, C3): a creature of another side walks it.
  const hazards = new Set();
  for (const o of map.objects) {
    const def = objectDef(o);
    if (!def.triggers?.some((t) => t.on === 'enter' && springs(s, o, t, e) && t.from.includes(o.state))) continue;      // steps of its own, or a link that fires (#1530)
    const hidden = !!def.states[o.state].hidden;
    let known = e.side !== 'party' || !hidden;
    if (o.glyph) {
      const side = (s.effects ?? []).find((x) => x.id === o.glyph.fx)?.glyph?.src?.side;      // the side it was cast for, kept when its caster is gone
      known = side === undefined ? known : side === e.side || (e.side === 'party' && !hidden);      // its caster's side; the party once it has found a monster's; a monster never learns of the party's by itself
    }
    if (known) hazards.add(`${o.level}|${col(o.at)}`);
  }
  // The cheapest way found to each place, and the game as it would stand there (the approximation above).
  const dist = new Map([[key(e.pos), 0]]), layout = new Map([[key(e.pos), s]]);
  // A big creature over the edge of a hole (`straddles`) stands on the floor under its other hexes: the level it walks from.
  const hold = holdFloor(s, e), stoodAt = hold?.level;
  const steps = (from) => {
    const out = [], here = groundOf(from)?.level ?? (from === e.pos ? stoodAt : undefined);
    const fromKey = key(from), there = checked ? layout.get(fromKey) : null;
    // A trap the party has spotted can be stepped onto on purpose, but no path runs across it.
    if (here && from !== e.pos && onHazard(here.id, from)) return out;
    // In the water (at the surface or under it): the way on is swimming. Under the surface, there is no walking.
    // Water Walk: on the surface it is on foot; below it (it fell in), it swims like anyone, up to the surface. Standing on the surface again is the DM's (docs/DEBT.md T109).
    const wsw = swimsAny ? waterIn(columnOf(from), from.z) : null, wat = wsw && (!walker || from.z < wsw.z) ? wsw : null, sub = !!wat && from.z < wat.z;
    // One step through water to `h` (in column `n`, whose water is `w`): what it costs and what it is spent from (see `swims`).
    const swim = (h, n, w, diag, level) => {
      const hard = !easy && (crowded(h) || spelled(h)) ? 1 : 0, dear = areaCost(from, h);
      let next = null;
      if (checked) { const d = dragStep(there ?? s, e, h, lurking); if (d.blocked) return; next = d.next; }             // what it holds could not follow
      const fl = [];
      if (swimSpeed > 0) fl.push([Math.max(1 + hard, dear) + toll, limit.swim]);
      if (walk > 0) fl.push([Math.max(2 + hard, dear) + toll, limit.walk]);
      for (const [flat, max] of fl) out.push({ h, cost: flat * FT, max, flat, extra: 0, diag, level });
      if (checked && fl.length) { const c = (dist.get(fromKey) ?? 0) + Math.min(...fl.map((f) => f[0])) * FT, k = key(h); if (c < (dist.get(k) ?? Infinity)) { dist.set(k, c); layout.set(k, next); } }
    };
    const wetFits = (h) => !big || footprint(e, h, G).every((f) => waterIn(columnOf(f), h.z));
    if (here && walk > 0 && !sub) {
      for (const n of G.neighbors(from)) {
        if (fighting && !enc.arena[col(n)]) continue;                     // the arena is locked
        const column = columnOf(n);
        for (const sf of column) {
          const dz = sf.z - from.z, up_ = Math.abs(dz);
          // From the shore into the water, at its surface (the Acrobatic Movement of a Monk keeps to the old way across, below).
          if (swims && !wat && !acrobat && sf.tile.t === 'water' && up_ <= STEP_MAX && waterIn(column, sf.z) && !B.solid(sf.level.id, n)) {
            const h = { q: n.q, r: n.r, z: sf.z };
            if (!wetFits(h) || blocks(h) || shelled(from, h) || B.blocked(here.id, from, n) || (sf.level !== here && B.blocked(sf.level.id, from, n))) continue;
            const diag = diagonal(from, n);
            if (diag && !cornersFree(from, h, true)) continue;
            swim(h, n, sf, diag, up_ <= STEP_FREE);
            continue;
          }
          const water = (acrobat || walker) && sf.tile.t === 'water', ground_ = water || (easy && TILES[sf.tile.t].cost !== Infinity) ? 1 : TILES[sf.tile.t].cost;
          // Plant Growth: overgrown ground costs 4 feet for every 1 (a walking or climbing step; a flyer is not here). It is not Difficult Terrain, so it neither stacks with it (the dearer holds: 4, not 8) nor
          // does Freedom of Movement, which frees a creature of Difficult Terrain only (SRD), take it off.
          const terrain_ = sf.tile.overgrown === true && ground_ !== Infinity ? Math.max(ground_, OVERGROWN_COST) : ground_;
          if (terrain_ === Infinity || B.solid(sf.level.id, n)) continue;
          const h = { q: n.q, r: n.r, z: sf.z };
          const terrain = Math.max(terrain_, areaCost(from, h));                           // a spell's area (Wall of Thorns 4, Gust of Wind 2 toward the caster): the dearest holds
          if (water && !walker) wet.add(key(h));
          if (e.side !== 'party' && onHazard(sf.level.id, h)) continue;                      // a lair's own never step on its traps
          if (!bodyFits(from, h, here.id)) continue;
          if (blocks(h) || shelled(from, h)) continue;
          const diag = diagonal(from, n);
          if (diag && !cornersFree(from, h)) continue;
          if (up_ <= STEP_MAX) {                                             // walking: level going, a step, or stairs
            if (B.blocked(here.id, from, n) || (sf.level !== here && B.blocked(sf.level.id, from, n))) continue;   // a wall or a shut door
            const flat = Math.max(terrain, !easy && (up_ > STEP_FREE || crowded(h) || spelled(h)) ? 2 : 1) + toll;               // Difficult Terrain does not stack; dragging adds to it
            let next = null;
            if (checked) { const d = dragStep(there ?? s, e, h, lurking); if (d.blocked) continue; next = d.next; }                // what it holds could not follow
            out.push({ h, cost: flat * FT, max: limit.walk, flat, extra: 0, diag, level: up_ <= STEP_FREE });     // a rise the cost does not count
            if (checked) { const c = (dist.get(fromKey) ?? 0) + flat * FT, k = key(h); if (c < (dist.get(k) ?? Infinity)) { dist.set(k, c); layout.set(k, next); } }
          } else if (climbs && !grounded) {
            const fromPit = dz > 0 && pitBottoms?.get(`${here.id}|${col(from)}`) === from.z;
            if (fromPit && pits) continue;                                                 // out of a pit: the walls are smooth
            // The setting is off and it has no Climb Speed: only a kit, and only the climb from the pit's bottom up to its rim (the pit's depth), not a taller face beside it.
            if (barred && !(fromPit && sf.z - from.z <= (map.objects.find((o) => o.sunk && o.level === here.id && col(o.at) === col(from))?.sunk ?? 0))) continue;
            // Climbing: up a face to a ledge, or down from one (walls.js `climbable`: no floor, rock or wall in the way).
            const own = { level: here, tile: columnOf(from).find((x) => x.level === here)?.tile ?? hold?.tile, z: from.z };      // over a hole, the floor that holds it
            if (dz > 0 ? !climbable(map, B, from, own, n, sf, columnOf(from)) : !climbable(map, B, n, sf, from, own, column, true)) continue;
            const extra = up_ * (climbSpeed > 0 ? 1 : 2);
            out.push({ h, cost: terrain * FT + extra, max: limit.climb, flat: terrain, extra, diag });
          }
        }
      }
      // A ladder, a rope, a climbable tree: something that joins this place to another.
      for (const o of map.objects) {
        if (grounded || opts.footing || !o.to || !objectDef(o).connects) continue;
        const a = { q: o.at.q, r: o.at.r, z: objectZ(s, o) }, b = landing(map, o.to, o.to.z ?? 0);
        const h = key(a) === key(from) ? b : b && key(b) === key(from) ? a : null;
        if (!h || (fighting && !enc.arena[col(h)]) || blocks(h) || shelled(from, h) || !fitsOn(map, e, h, B)) continue;
        const cost = Math.max(FT, Math.abs(a.z - b.z)) * (climbSpeed > 0 ? 1 : 2);
        out.push({ h, cost, max: limit.climb, flat: 0, extra: cost, diag: false });
      }
    }
    if (wat) {
      // Through the water: any of the grid's directions level, up or down 5 ft, or straight up or down, between the bed and the surface (space.js `waterIn`).
      // It leaves the water onto a shore as walking does (above), from the surface.
      const around = G.neighbors(from);
      for (const dz of [0, FT, -FT]) for (let i = dz ? -1 : 0; i < G.DIRS.length; i++) {
        const n = i < 0 ? from : around[i];
        if (fighting && !enc.arena[col(n)]) continue;
        const h = { q: n.q, r: n.r, z: from.z + dz }, column = columnOf(n), w = waterIn(column, h.z);
        if (!w || !wetFits(h)) continue;
        if (dz > 0 && column.some((sf) => sf.tile.t !== 'water' && sf.z > from.z && sf.z <= h.z)) continue;          // no passing through a floor on the way up or down
        if (dz < 0 && column.some((sf) => sf.tile.t !== 'water' && sf.z > h.z && sf.z <= from.z)) continue;
        if (n !== from && (B.solid(w.level.id, n) || B.blocked(wat.level.id, from, n) || (w.level !== wat.level && B.blocked(w.level.id, from, n)))) continue;
        if (blocks(h) || shelled(from, h)) continue;
        const diag = diagonal(from, n);
        if (diag && !cornersFree(from, h, true)) continue;
        swim(h, n, w, diag, dz === 0);
      }
    }
    if (opts.dive && walker && swimsAny && !wat && wsw && from.z === wsw.z && !big) {
      // Water Walk: from the surface straight down into the liquid below it (a Bonus Action, charged by `move`); from there it swims.
      const h = { q: from.q, r: from.r, z: from.z - FT }, w = waterIn(columnOf(from), h.z);
      if (w && !blocks(h) && !shelled(from, h)) swim(h, from, w, false, true);
    }
    if (flying && !grounded) {
      // Through the air: any of the grid's directions, level, up or down 5 ft, or straight up or down.
      const around = G.neighbors(from), top = Math.max(tiers.at(-1), ...tiers, e.pos.z) + FLY_CEILING;
      for (const dz of [0, FT, -FT]) for (let i = dz ? -1 : 0; i < G.DIRS.length; i++) {
        const n = i < 0 ? from : around[i];
        if (from.z + dz > top || (fighting && !enc.arena[col(n)])) continue;
        let h = { q: n.q, r: n.r, z: from.z + dz };
        const column = columnOf(n);
        let room = airspace(map, h, column, tall, overFor(s, e, h)), drop = FT;
        // Straight down (`n === from`) that would hang it less than 5 feet over the surface beneath it (`airspace`) lands on that surface instead, when it is under 10 feet below: the feet it really comes down,
        // to the next 5 (#1481, DEBT T251). Off the 5-foot steps from the ground (18 feet up over a level at 0: 13, 8, then the ground) a flyer could never come down to it. Only straight down: a step across
        // that comes down is the 5 feet it always was, so a flyer on the 5-foot steps moves exactly as before. The highest surface in range is the one it lands on.
        if (!room && dz < 0 && n === from) {
          const low = column.filter((sf) => sf.z < h.z && sf.z > h.z - FT).sort((a, b) => b.z - a.z)[0];
          if (low) { h = { q: n.q, r: n.r, z: low.z }; room = airspace(map, h, column, tall, overFor(s, e, h)); drop = Math.ceil((from.z - low.z) / FT) * FT; }
        }
        if (!room || (big && footprint(e, h, G).some((f, i) => i > 0 && !airspace(map, f, columnOf(f), tall, overFor(s, e, f))))) continue;
        // No passing through a floor on the way up or down.
        if (dz > 0 && column.some((sf) => sf.z > from.z && sf.z <= h.z)) continue;
        if (dz < 0 && column.some((sf) => sf.z > h.z && sf.z <= from.z)) continue;
        if (room.landed && (B.solid(room.landed.level.id, n) || (e.side !== 'party' && hazards.has(`${room.landed.level.id}|${col(n)}`)))) continue;
        if (walled_ && n !== from && [from.z, h.z].some((z) => wallsAt(map, z).some((l) => B.blocked(l.id, from, n, z - l.z >= FT ? 'tall' : 'move')))) continue;
        if (blocks(h) || shelled(from, h)) continue;
        const diag = diagonal(from, n);
        if (diag && !cornersFree(from, h)) continue;
        const flat = Math.max(crowded(h) ? 2 : 1, areaCost(from, h)) * (drop / FT);
        out.push({ h, cost: flat * FT, max: limit.fly, flat, extra: 0, diag, level: dz === 0 });
      }
    }
    return out;
  };
  // Hexes: hex.js's search, as it always was. Squares: the search by the diagonal rule.
  // `opts.only` (#1890, the column's trail): a set of place keys; no step is offered to a place outside it (a way laid out over the cells a column has stood on).
  const offered = opts.only ? (from) => steps(from).filter((o) => opts.only.has(key(o.h))) : steps;
  const reach = square ? squareSearch(e.pos, budget, offered, s.settings.diagonals ?? 'real', fighting ? (bud.diagonals | 0) & 1 : 0) : reachable(e.pos, budget, offered);
  const start = key(e.pos);
  // Nobody stops in another creature's space, except that a few Tiny ones can share a hex.
  const share = sizeOf(e).shares, past = stopsPast(blind);
  // A creature the party does not know of stops by the real map (#1501): every creature but its own pair, and those that make room for it, is in the way of a stop.
  const standing = past === blind ? others : living(s).filter((o) => o.id !== e.id && o !== pair && !giving?.has(o.id));
  for (const [k, v] of reach) {
    const there = standing.filter((o) => overlapAt(o, o.pos, e, v.h, G));
    v.canStop = k !== start && !wet.has(k) && (!there.length || (!!share && there.length < share && there.every((o) => sizeOf(o).shares)));
  }
  if (blind) PASSED.set(reach, blind);              // what these ways were laid out past (`passedBy`, #1498)
  return reach;
}

// ---------- regions ----------
// A creature a staged fight left out as another room's (`encounter.apart`, #2078) is no longer apart: its room was shown, or the DM showed it (dm.js `reveal`). -> whether it was.
export function leaveApart(s, e) {
  const apart = s.encounter?.apart;
  if (!apart?.includes(e.id)) return false;
  s.encounter.apart = apart.filter((id) => id !== e.id);
  if (!s.encounter.apart.length) delete s.encounter.apart;
  return true;
}
export function revealRegion(s, r, ev) {
  r.revealed = true;
  ev.push({ type: 'region', region: r.id, name: r.name });
  if (!s.encounter) return;
  for (const e of living(s)) {                          // whoever was waiting in there is in the fight now
    if (inFight(s, e.id) || !s.encounter.arena[col(e.pos)]) continue;
    const sf = under(s.map, e.pos);
    if (!sf || regionAt(s.map, sf.level.id, e.pos) !== r) continue;
    // But one a fight started from a staged encounter left out as another room's (`encounter.apart`, #2078), hidden or not: it does not join by being seen. It is a foe left out of the fight from now on
    // (encounter.js `standingOut`), so the desk offers it to the DM (Bring them in: `joinFight` with `foes`), who adds it or not.
    if (leaveApart(s, e)) continue;
    // A foe a module staged (`enc`) is hidden only until its room is shown (#2024): the DM's note at the call says it joins when that room is shown, and it does (KT54, #2093). One the DM hid himself stays his own: a spawned hidden creature
    // (no `enc`), and a staged one he hid again with Hide (`dmHid`, dm.js `reveal`), whether the room is shown by hand or by the party walking in (`lookAround`).
    if (!e.hidden || (e.enc && e.side === 'foe' && !e.dmHid)) joinEncounter(s, e, ev);
  }
}
// Party members see the region they stand in and any region they stand beside with nothing
// to block the view. `before` runs first if anything is found (to close a stretch of movement).
// Under the los and light table rules, instead: any region a party member has a line of sight into.
export function lookAround(s, ev, who = living(s), before = null, over = null) {
  followLines(s, ev);                              // every way a creature changes place comes through here: a Line that goes with its caster follows it (below)
  freeLeavers(s, ev);                              // a creature that has left a zone's area is freed of what it held it with only while it was in it (`whileIn`, #1194)
  disperse(s, ev);                                 // a strong wind's Line and a gas cloud that have come to overlap: the cloud is dispersed (zones.js, #1398)
  if (before) sharedSpaceNote(s, ev, who, over);   // a step of a walk (movement.js `walk` is the one caller that hands `before`, and `over`: what its ways were laid out past, #1498): where it ends sharing a space with creatures the party does not know of (#1456)
  who = who.filter((e) => !e.bond?.thing);        // the Mage Hand is no one's eyes (C10)
  if (sightRule(s) !== 'rooms') {
    const seen = regionsInSight(s, who);
    if (seen.size && before) before();
    for (const r of seen) revealRegion(s, r, ev);
    return;
  }
  const B = barriers(s.map), found = new Set();
  const note = (levelId, h) => { const r = regionAt(s.map, levelId, h); if (r && !r.revealed) found.add(r); };
  for (const e of who) {
    const here = e.side === 'party' ? under(s.map, e.pos) : null;
    if (!here) continue;
    note(here.level.id, e.pos);
    for (const n of gridOf(s.map).neighbors(e.pos)) for (const sf of surfaces(s.map, n)) {
      if (Math.abs(sf.z - here.z) > STEP_MAX) continue;
      if (B.blocked(here.level.id, e.pos, n, 'sight') || (sf.level !== here.level && B.blocked(sf.level.id, e.pos, n, 'sight'))) continue;
      note(sf.level.id, n);
    }
  }
  if (found.size && before) before();
  for (const r of found) revealRegion(s, r, ev);
}
// ---------- a Line that goes with its caster (`zone.anchor: "caster"`, Gust of Wind; docs/specs/rules-expansion.md, "Build notes: a Line that goes with its caster (#1189)") ----------
// The effect keeps `fx.line` = { dir: { q, r } (the way it points, as the offset of the space aimed at from the caster's), at: the place the caster stood when it was last laid out, cast: the turn it was cast on, told? }. It is laid out
// again, zone and ground alike, from where the caster stands now, whenever that is not `at`: `lookAround` is called after every walk, push, teleport, fall and placing, and it is the one place that sees them all. A caster the party does not
// know of (a foe that is hidden, hiding, or not in view) leaves the Line where the players were last sent it, as far as the zone goes (moving it would draw where the caster walked and which way it turned): the DM alone is told, once for
// each place, and lays it out by hand (`L.stale` says the Line the engine judges is not the one from the caster now, until it is laid out again; zones.js and movement.js tell the DM each time they judge on it). A visible caster, or the party's own, moves it, and a Line left behind catches up the first time the caster is seen to move.
export const lineGuarded = (s, c) => c.side !== 'party' && !shellSeen(s, c);
export function layLine(s, ev, fx, c) {
  const L = fx.line, aim = { q: c.pos.q + L.dir.q, r: c.pos.r + L.dir.r };
  let lay = null;
  try { lay = aimArea(s, c, fx.name, fx.zone.area, 0, aim); } catch (err) { if (!(err instanceof RuleError) || err instanceof DiceError) throw err; }
  if (!lay || !lay.hexes.length) {       // it cannot be laid out from here (the map's edge, a wall): the zone and the ground stay as they were, and the DM lays it by hand
    const here = `${c.pos.q},${c.pos.r},${c.pos.z ?? 0}`;
    L.stale = true;
    if (L.told !== here) { L.told = here; ev.push({ type: 'manual', actor: c.id, name: fx.name, partial: true, text: `${fx.name}: the Line could not be laid out from ${c.name}'s new place (nothing to lay it on that way), so the engine left it where it was. The DM lays it out by hand.` }); }
    return;
  }
  const from = { q: fx.zone.origin.q, r: fx.zone.origin.r }, origin = { ...c.pos }, hexes = (lay?.hexes ?? []).map(col);
  fx.zone.hexes = hexes; fx.zone.origin = origin;
  if (fx.terrain && !fx.terrain.follows) { fx.terrain.hexes = [...hexes]; fx.terrain.origin = { ...origin }; }
  L.at = { ...c.pos }; delete L.told; delete L.stale;
  if (L.band) L.band.base = c.pos.z ?? 0;           // its band (zones.js `windBand`, #1420) goes up from where the caster's feet are now: the surface it stands on, or its own height when it flies
  ev.push({ type: 'zoneMoved', fx: fx.id, name: fx.name, by: c.id, from, to: { q: origin.q, r: origin.r } });
  freeLeavers(s, ev);
  disperse(s, ev);                                 // the gas the Line now reaches is dispersed (zones.js, #1398)
}
function followLines(s, ev) {
  for (const fx of effectsOf(s)) {
    const L = fx.line, c = L && fx.zone && s.entities[fx.source];
    if (!c || c.dead || !c.pos || (!L.stale && L.at.q === c.pos.q && L.at.r === c.pos.r && (L.at.z ?? 0) === (c.pos.z ?? 0))) continue;
    if (!lineGuarded(s, c)) { layLine(s, ev, fx, c); continue; }      // `stale`: turned while hidden, so laid out again the first time it is not
    L.stale = true;
    const here = `${c.pos.q},${c.pos.r},${c.pos.z ?? 0}`;
    if (L.told === here) continue;
    L.told = here;
    ev.push({ type: 'manual', actor: c.id, name: fx.name, partial: true, text: `${fx.name}: ${c.name} has moved while hiding, so the engine leaves the Line where the players were last shown it (moving it would draw where ${c.name} is). The Line from ${c.name} now points ${lineWay(s, c, L)}; the DM lays it out by hand for the party's creatures and for what is in it.` });
  }
}
// The way a Line points, in words the DM can use: the space it runs toward from the caster now.
export const lineWay = (s, c, L) => `toward (${c.pos.q + L.dir.q}, ${c.pos.r + L.dir.r})`;

// A creature that acts from somewhere unseen has shown where it is.
export function showPlace(s, e, ev) {
  const sf = under(s.map, e.pos), r = sf && regionAt(s.map, sf.level.id, e.pos);
  if (r && !r.revealed) revealRegion(s, r, ev);
}

// ---------- objects ----------
// May players know about this object? It must touch a hex they have been shown.
// A side of a door in a column its own level has no tile in counts on the level whose floor there is within a step of the door's, in a room the party has been shown (vision.js `levelOfSide`, #2102: a stair head
// from the cellar under a ground-floor door), so the door is shown once the stair head is.
export const objectShown = (map, o) => {
  if (objectDef(o).states[o.state].hidden) return false;
  return objectHexes(o, gridOf(map)).some((h) => { const id = levelOfSide(map, o, h); return !!id && shown(map, id, h); });
};
export const objectOf = (s, id, ctx = null) => {
  const o = s.map.objects.find((x) => x.id === id);
  return (o && (!ctx || ctx.role === 'dm' || ((sightRule(s) === 'rooms' ? objectShown(s.map, o) : objectKnown(s, o)) && pileOpen(o))) && o) || fail('No such object.');
};
export const objectName = (o) => o.name ?? objectDef(o).name;
// The name of an object as the players are told it (#1749, vision.js `nameSent`): a door's own name only once the rooms on both sides of it are shown, else its kind's. `nameFor` is the name a refusal
// uses: the DM (and the engine's own callers, which hand no `ctx`) are answered by the name it was given, a player by the one players are told.
export const toldName = (s, o) => plainName(o, sentName(s.map, o));      // a bracketed note to the DM is not told (#2102, 5)
// An event about an object whose own name players are not told now (#2102, 5): stamped, so its line keeps the name they were told when it happened (view-events.js `told`), not one learned later in the same action or after.
export const unnamedNow = (s, o) => (o.name !== undefined && sentName(s.map, o) !== o.name ? { unnamed: true } : {});
export const nameFor = (s, o, ctx) => (!ctx || ctx.role === 'dm' ? objectName(o) : toldName(s, o));
// The pits dug in the map (`sunk`: resolve.js `intoPit`): `level|column` to the height of its bottom, or null if none is dug. Climbing gear the engine can name: a Climber's Kit in the creature's gear (the SRD's
// kit of boot tips, gloves, pitons and a harness). A rope, or a creature at the top of the pit to lower one, is not read by anything: the DM moves the creature out (`place`).
export function pitFloors(s) {
  let out = null;
  for (const o of s.map.objects) if (o.sunk) (out ??= new Map()).set(`${o.level}|${col(o.at)}`, objectZ(s, o));
  return out;
}
// Can the whole of this creature stand at the bottom of a pit (docs/specs/maps-and-objects.md, "Build notes: a Large creature and a pit")? `bottom` is where its anchor would stand there. Each hex of its footprint needs a
// floor within a step of the bottom, and no wall between its parts (`fitsOn`): a creature of one hex needs only its own. The SRD's pit has no width of its own, so the engine's pit is the hex it was placed on, and a creature
// whose space covers more than that hex does not fall into it (a space is "the area it effectively controls", and a Large creature's is 10 feet across).
export function bottomHolds(s, t, bottom) {
  const column = surfaces(s.map, bottom);
  return column.some((sf) => Math.abs(sf.z - bottom.z) <= STEP_MAX && TILES[sf.tile.t].cost < Infinity) && fitsOn(s.map, t, bottom, barriers(s.map));
}
// A creature of several hexes whose anchor is over a hole (a dug pit, an Earthquake trench, a lowered tile, a gap in an upper level) but whose other hexes stand on a floor at its height: it is held up there (the
// gravity pass reads the floor under the anchor alone, and would drop it down a hole it only straddles). A creature's space is "the area that it effectively controls" (SRD, Creature Size and Space), so a floor under
// any of it, at its own height, holds it. `holdFloor` is that floor: the surface (`ground`, as for a creature standing on it, water included) at the creature's height under the first of the other hexes of its footprint that has one
// and that a creature can stand on; null for a creature of one hex (a Medium one over the hole falls), one whose anchor has a floor of its own or has no hole under it, and one with no floor at its height under its other hexes: a
// creature left above flat ground (its flight ended) is not held (DEBT T364 (1)).
export function holdFloor(s, t) {
  if (!t.pos || ground(s.map, t.pos)) return null;
  const G = gridOf(s.map), z = t.pos.z ?? 0;
  if (shapeOf(t, G).length < 2 || !surfaces(s.map, t.pos).some((sf) => sf.z < z)) return null;       // no hole under the anchor
  for (const f of footprint(t, t.pos, G).slice(1)) {
    const sf = ground(s.map, f);
    if (sf && TILES[sf.tile.t].cost < Infinity) return sf;
  }
  return null;
}
export const straddles = (s, t) => !!holdFloor(s, t);
// The notes a pit gives the DM that a creature is too big for it (resolve.js `intoPit`), each to `{ who, pit }` (the creature's id and the pit object's): `trip` keeps one for each pit sprung in a step, and none for a creature that fell in during it.
export const STRANDED = new WeakMap();
// The floor a creature stands on: the one under its anchor, or, for a creature that straddles a hole, the one under its other hexes (`holdFloor`). Leaping, what a step sets off and the way it walks from read this and not
// `ground(map, pos)` alone. A creature of one hex has no other floor, so for it this is `ground`.
export const standing = (s, e) => (e?.pos ? ground(s.map, e.pos) ?? holdFloor(s, e) : null);
// Climbing gear (DEBT T310 (6)): a Climber's Kit is read by its id, the kebab-case key the engine reads gear by elsewhere (`poisoners-kit`, `thieves-tools`; the SRD's Adventuring Gear has no entry of its own in a pack), of the gear name with its count taken
// off ("Climber's Kit (2)", "2 Climbers Kits", "climbers-kit x2"), and as a pack item of that id on a built sheet (`sheet.items`), so the apostrophe, the case and a count do not matter. The name as the SRD prints it, with anything after it ("Climber's Kit, worn"),
// is kept as the fallback for the older sheets and imports that wrote it so.
const CLIMBERS_KIT = 'climbers-kit';
const gearId = (g) => {
  const n = String(g).trim(), m = /^(.*?)\s*\(\d+\)$/.exec(n) ?? /^\d+\s*[x\u00d7]?\s+(.*)$/i.exec(n) ?? /^(.*?)\s*[x\u00d7]\s*\d+$/i.exec(n);
  return (m ? m[1] : n).toLowerCase().replace(/['\u2019]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').replace(/s$/, '');
};
export const climbingGear = (e) => (Array.isArray(e?.gear) ? e.gear : []).some((n) => gearId(n) === 'climbers-kit' || /^(\d+\s*(x\s*)?)?climber[\u2019']?s kits?\b/i.test(String(n).trim()))
  || (Array.isArray(e?.sheet?.items) && e.sheet.items.some((x) => x?.item === CLIMBERS_KIT));
// Is this creature at the bottom of a pit, where the walls are smooth?
export const inPit = (s, e) => { const f = e?.pos ? pitFloors(s) : null; return !!f && f.get(`${ground(s.map, e.pos)?.level.id}|${col(e.pos)}`) === (e.pos.z ?? 0); };
export const objectZ = (s, o) => { const level = s.map.levels.find((l) => l.id === o.level); return level.z + (level.tiles[col(o.at)]?.h ?? 0); };
// The map objects an area reaches (an `objects` step: Burning Hands, Fireball): those whose cell is one of the cast's `hexes` (as the creatures it catches are), on any level, within the heights the shape reaches, and with no wall between
// them and where the area starts (as a creature behind a wall is spared). An object has no height of its own here: it fills the 5 feet above its floor. `area` is the spell's own (shape and size), `origin` where it was aimed (null for
// what starts from the caster, a cone or a cube from Self), `caster` the creature casting.
export function areaObjects(s, caster, { hexes, origin, area, whole = false }) {
  const cells = new Set(hexes.map(col)), from = origin ?? caster.pos, n = area.size / FT;
  return s.map.objects.filter((o) => {
    if (!cells.has(col(o.at)) || objectSegment(o, gridOf(s.map))) return false;
    const pos = { q: o.at.q, r: o.at.r, z: objectZ(s, o) };
    // `whole` (a push: "completely within"): the object's 5 feet must lie inside the shape's height, not only touch it.
    const top = { ...pos, z: pos.z + FT };
    const high = area.shape === 'cube' ? (whole ? pos.z >= from.z && pos.z + FT <= from.z + area.size : pos.z < from.z + area.size && pos.z + FT > from.z)
      : area.shape === 'cylinder' ? pos.z > from.z - FT / 2 && (whole ? pos.z + FT <= from.z + (area.height ?? area.size) : pos.z <= from.z + (area.height ?? area.size))
      : gap(s, from, pos) <= n && (!whole || gap(s, from, top) <= n);
    return high && clear(s, from, pos);
  });
}
// Put an object into a state, and whatever it is linked to into theirs. The whole chain is
// worked out and checked before anything changes.
// A link that fires (`fires: true` on the link, #1530, docs/specs/maps-and-objects.md "Build notes: links that fire") does more than set a state: the linked object goes off, as if the creature that set the
// first object off (`by`) had set it off itself. It is followed only for such a creature (a trigger: a step, the start of a turn), and only `LINK_DEPTH` links from the object it set off; an entry of the plan
// that goes off carries its trigger as a third part, `[object, state, trigger]`. An object is in a plan once, so a ring of links cannot loop.
export const LINK_DEPTH = 8;
// Has the object gone off for good: it `reset`s only so many times, and has gone off that many.
export const spent = (o) => { const r = objectDef(o).reset; return r?.times !== undefined && (o.fired ?? 0) >= r.times; };
// The trigger a link that fires sets off on `x`: the first of its kind's that has steps (a trigger, or a use marked `linked`, map.js `firings`, #1585), starts from the state `x` is in and leads to the state the link `sets` (and, when `by` is given, is one that creature can
// set off: `who`). None fits an object that is wedged, sprung or already gone off this turn, which then stays as it is. With no fight on there is no next turn to reset a trap: one left in the state its `reset`
// names counts as reset (as a plate stepped on again does, movement.js `trip`), unless it has gone off its `times`. A glyph and a portal have their own ways of going off and are never fired by a link.
export function linkTrigger(s, x, sets, by = null) {
  const def = objectDef(x), r = def?.reset;
  if (!def || x.glyph || x.portal) return null;
  const state = !s.encounter && r && x.state === r.from && !spent(x) ? r.to : x.state;
  return firings(def).find((t) => t.to === sets && t.from.includes(state) && (!by || t.who !== 'party' || by.side === 'party')) ?? null;
}
// Does trigger `t` of `o` do something to a creature: steps of its own, or a link of `o` that would fire another object now. What a walker avoids and what is noticed in passing are judged by this, so that a
// bare plate wired to a statue is the trap it is, and one wired to a statue that is wedged is only a plate. `by` is the creature that walks, where the caller has one: a linked trigger that is the party's
// alone (`who`) is then no trap to anyone else, as it would not go off for it. Only the object's own links are read, not a chain.
export const springs = (s, o, t, by = null) => !!t.effects || (!!t.to && (o.links ?? []).some((l) => l.fires === true && l.uses === undefined && l.when === t.to && s.map.objects.some((x) => x.id === l.object && x !== o && !!linkTrigger(s, x, l.sets, by))));
// Who sets the link `l` of `x` (a link in the plan of `o`) off (#1585): a link without `uses` follows a trigger, so the creature that stepped or started its turn there (`by`); one with `uses` follows the way `o` itself
// was opened, so the creature that used it (`use`: `{ by, via }`, the use's id) and only when that use is one it names; nothing else reaches it, and no other link is followed by a use.
const linkFirer = (l, x, o, by, use) => (l.uses === undefined ? by : x === o && use && l.uses.includes(use.via) ? use.by : null);
export function objectPlan(s, o, state, by = null, use = null) {
  const plan = [[o, state]], deep = new Map([[o, 0]]);
  for (let i = 0; i < plan.length && i < 50; i++) {
    const [x, st] = plan[i];
    for (const l of x.links ?? []) {
      const other = s.map.objects.find((y) => y.id === l.object);
      if (l.when !== st || !other || plan.some(([y]) => y === other)) continue;
      if (l.fires === true) {
        const who = linkFirer(l, x, o, by, use), t = who && deep.get(x) < LINK_DEPTH ? linkTrigger(s, other, l.sets, who) : null;
        if (!t) continue;
        plan.push([other, l.sets, t]);
      } else if (other.state !== l.sets) plan.push([other, l.sets]);
      else continue;
      deep.set(other, deep.get(x) + 1);
    }
  }
  return plan;
}
// The objects a plan leaves alone though a link of it would fire them now: nobody set the first object off (`by` null), or the chain is longer than `LINK_DEPTH`, or the plan was cut back. For the DM's note.
// Each is `[object, byUse]`: `byUse` is a link with `uses`, which `use` (the creature that used the first object, and how) would have fired; one the way it was opened does not name is not left, it was never meant to go off.
function linksLeft(s, plan, by, use) {
  const out = [];
  for (const [x, st] of plan) for (const l of x.links ?? []) {
    const other = l.fires === true && l.when === st ? s.map.objects.find((y) => y.id === l.object) : null, byUse = l.uses !== undefined;
    if (!other || out.some(([y]) => y === other) || plan.some(([y]) => y === other)) continue;
    if (byUse && !(x === plan[0][0] && use && l.uses.includes(use.via))) continue;
    if (linkTrigger(s, other, l.sets, byUse ? use.by : by)) out.push([other, byUse]);
  }
  return out;
}
// Why a plan cannot be carried out (or null): an object in it is not found yet (changing it would show it), has no such state, or would shut a creature in. Checked before anything changes.
// `off`: the plan of something a creature set off, which shows itself and what it works (a trap is found by going off), so an object not found yet does not stop it.
export function planBlocker(s, plan, off = false) {
  for (const [x, st] of plan) {
    const def = objectDef(x);
    if (!off && def.states[x.state]?.hidden) return 'hidden';
    if (!Object.hasOwn(def.states, st)) return 'unknown';
    if (!objectSegment(x, gridOf(s.map)) && def.states[st].blocks.includes('move') && !def.states[x.state]?.blocks.includes('move')) return 'blocks';      // one that fills its hex already (a chest picked open) shuts nobody in by changing state
  }
  return null;
}
// `off` is the creature that set `o` off by a trigger (movement.js `goOff`), for whom the links that fire are followed. A plan in which something goes off is checked whole first (`planBlocker`); one that cannot
// be carried out is cut back to the links that only set a state, and the DM is told what did not go off. Each object that goes off is told (`triggered`, as a trap stepped on is), counts toward its `times`, and
// goes to the state the link sets. Returns what went off, `[{ object, trigger, event }]`, in the plan's order: the caller runs their steps (this module sits below the one that runs effect steps). With no `off`
// (the DM's tool, a use, a spell's step, a reset) nothing goes off: a link that would have fired is left, and the DM alone is told.
// The guard for the players: a creature the party does not know of fires no link (`firer`). What it sets off elsewhere (a statue in a hall they see, its Cone on their own creatures) would tell the table that
// something pressed a plate; the linked object is left as it is and the DM alone is told, as a Cone leaves such a creature out (objectsteps.js `coneTargets`, DEBT W104).
export const firer = (s, e) => (e && !unknown(s, e) ? e : null);
// The plan `setObject` will carry out for `o` set off by `off`, checked and, if it could not be carried out whole, cut back (`why` says what stopped it). movement.js `goOff` asks it too, so that a walk is
// told and stopped for what will go off, never for what a cut plan left out.
// `use` (#1585): the creature that used `o` and the use's id (`{ by, via }`), for the links that name a way of opening it. A creature the party does not know of fires none of them, as it fires none by a step.
export function firingPlan(s, o, state, off = null, use = null) {
  const fire = firer(s, off), usedBy = use ? { by: firer(s, use.by), via: use.via } : null, plan = objectPlan(s, o, state, fire, usedBy), why = plan.some((p) => p[2]) ? planBlocker(s, plan, true) : null;
  return { fire, why, plan: why ? objectPlan(s, o, state) : plan };
}
export function setObject(s, o, state, ev, by = null, verb = null, off = null) {
  const use = by && verb ? { by, via: verb } : null;      // a creature working the object (features.js `use`): the links that name that use go off for it
  const { fire, why, plan } = firingPlan(s, o, state, off, use);
  for (const [x, st] of plan) {
    if (objectSegment(x, gridOf(s.map)) || !objectDef(x).states[st].blocks.includes('move')) continue;
    !living(s).some((c) => col(c.pos) === col(x.at) && c.pos.z === objectZ(s, x)) || fail(`Someone is standing where the ${objectName(x).toLowerCase()} would be.`);
  }
  const left = linksLeft(s, plan, off, use), went = [], who = fire ?? firer(s, use?.by);
  const sees = (x, st) => !objectDef(x).states[st]?.blocks.includes('sight');
  const opened = plan.filter(([x, st]) => objectSegment(x, gridOf(s.map)) && !sees(x, x.state) && sees(x, st)).map(([x]) => x);       // read before the states change
  plan.forEach(([x, st, t], i) => {
    if (t) {
      if (objectDef(x).reset?.times !== undefined) x.fired = (x.fired ?? 0) + 1;
      const event = { type: 'triggered', object: x.id, name: objectName(x), id: who.id };
      ev.push(event);
      went.push({ object: x, trigger: t, event });
      if (x.state === st) return;                       // out of a fight it was never put back: it is in that state still
    }
    const was = x.state;       // #1726: the state it leaves is told (the log says "unlocked", not the new state's name), but never a hidden one: a covered trap's key would say it was a trap
    x.state = st;
    ev.push({ type: 'object', object: x.id, name: objectName(x), ...unnamedNow(s, x), state: st, stateName: objectDef(x).states[st].name, ...(was !== st && objectDef(x).states[was] && !objectDef(x).states[was].hidden ? { was } : {}), ...(by && i === 0 ? { actor: by.id } : {}), ...(verb && i === 0 ? { verb } : {}) });
  });
  // What was left is told to the DM alone: the links a step or a turn would have fired (`off`), and the links that name the way the creature opened the object (`use`, #1585), each with its own reason.
  for (const byUse of [false, true]) {
    const here = left.filter((l) => l[1] === byUse).map((l) => l[0]);
    if (!here.length) continue;
    const names = here.map(objectName).join(', '), it = here.length === 1 ? 'it' : 'them', doer = byUse ? use.by : off;
    const cut = why ? `the chain of links could not be carried out whole (${why === 'blocks' ? 'something in it would come to fill a space' : 'it names a state that does not exist'})` : `the chain of links is more than ${LINK_DEPTH} long`;
    const because = doer && unknown(s, doer) ? `${doer.name}, which the party does not know of, ${byUse ? 'worked' : 'set'} ${objectName(o)}${byUse ? '' : ' off'}, and what that fires would tell the table that something is there`
      : byUse ? cut
      : !off ? `no creature set ${objectName(o)} off by stepping on it or starting its turn there (the DM, a use, a spell or a reset changed it)`
        : cut;
    ev.push({ type: 'manual', actor: null, name: objectName(o), partial: true, text: `${objectName(o)} is linked to set ${names} off, but ${because}, so the engine left ${it} as ${here.length === 1 ? 'it was' : 'they were'}. The DM runs ${it} if ${here.length === 1 ? 'it' : 'they'} should go off.` });
  }
  lookAround(s, ev);                                    // an opened door shows what is behind it
  lookThrough(s, ev, opened);
  return went;
}
// #2095 (KT54): under the rooms rule `lookAround` looks only into the cells beside a party member, so a door forced open from a step to the side of its doorway showed nothing until that member moved. One within
// 5 ft of a door that has just stopped blocking sight (`nearObject`), standing on a cell of it or seeing into one, sees what is on both sides. Under los and light the geometry answers by itself.
function lookThrough(s, ev, doors) {
  if (!doors.length || sightRule(s) !== 'rooms') return;
  const G = gridOf(s.map), B = barriers(s.map);
  for (const o of doors) {
    const cells = objectHexes(o, G), atIt = (e) => cells.some((h) => G.dist(h, e.pos) === 0 || (G.dist(h, e.pos) === 1 && !B.blocked(o.level, e.pos, h, 'sight')));
    if (!living(s).some((e) => e.side === 'party' && !e.dead && !e.bond?.thing && nearObject(s, e, o) && atIt(e))) continue;
    for (const h of cells) { const r = regionAt(s.map, o.level, h); if (r && !r.revealed) revealRegion(s, r, ev); }
  }
}
// Moving a placed object (Thunderwave's push, docs/specs/rules-expansion.md "Build notes: #1258"). Why an object cannot go from `from` to `to` (null if it can): 'edge' (no ground of its level there), 'ground'
// (water, a rise or a drop of more than a free step), 'wall', 'blocked' (a thing that fills the cell), 'creature' (one the party knows of stands there: one it does not know of is not counted, so the table is
// sent the same as without it, and `objectSharing` tells the DM). The party's sight does not stop it: an object out of view is sent where it was last seen (vision.js `memoryOf`, `at`), #1291.
// The wall and height tests are made for a neighbouring cell; any other `to` is judged as a place.
export function objectBlocker(s, o, from, to) {
  const G = gridOf(s.map), level = s.map.levels.find((l) => l.id === o.level), tile = level?.tiles[col(to)], here = level?.tiles[col(from)];
  if (!tile) return 'edge';
  const adj = G.dist(from, to) === 1;
  if (TILES[tile.t].cost === Infinity || tile.t === 'water' || (adj && here && Math.abs((tile.h ?? 0) - (here.h ?? 0)) > STEP_FREE)) return 'ground';
  const B = barriers(s.map);
  if (adj && B.blocked(o.level, from, to, 'move')) return 'wall';
  const z = level.z + (tile.h ?? 0);
  if (s.map.objects.some((x) => x !== o && x.level === o.level && !objectSegment(x, G) && objectBlocks(x, 'move') && !objectDef(x).states[x.state].hidden && objectHexes(x, G).some((h) => col(h) === col(to)))) return 'blocked';
  if (living(s).some((c) => !(c.side !== 'party' && (c.hidden || unknown(s, c))) && footprint(c, c.pos, G).some((f) => col(f) === col(to)) && Math.abs((c.pos.z ?? 0) - z) < FT)) return 'creature';
  return null;
}
// Names of what the object would share its cell with because the party has not found it: a creature it does not know of, a thing in a hidden state that fills the cell. For the DM's note.
export function objectSharing(s, o, to) {
  const G = gridOf(s.map), level = s.map.levels.find((l) => l.id === o.level), z = level.z + (level.tiles[col(to)]?.h ?? 0), out = [];
  for (const c of living(s)) if (c.side !== 'party' && (c.hidden || unknown(s, c)) && footprint(c, c.pos, G).some((f) => col(f) === col(to)) && Math.abs((c.pos.z ?? 0) - z) < FT) out.push(c.name);
  for (const x of s.map.objects) if (x !== o && x.level === o.level && !objectSegment(x, G) && objectBlocks(x, 'move') && objectDef(x).states[x.state].hidden && objectHexes(x, G).some((h) => col(h) === col(to))) out.push(objectName(x));
  return out;
}
// Put a placed object in another cell of its level: null when done, else the reason it cannot (`objectBlocker`), and nothing changes. A pressure plate or trap under where it lands is told to the DM, never set off
// (as a teleport does, resolve.js `teleport`).
export function moveObject(s, o, to, ev) {
  const why = objectBlocker(s, o, o.at, to);
  if (why) return why;
  const from = { q: o.at.q, r: o.at.r }, G = gridOf(s.map), z = objectZ(s, { ...o, at: to });
  o.at = { q: to.q, r: to.r };
  ev.push({ type: 'object', object: o.id, name: objectName(o), state: o.state, stateName: objectDef(o).states[o.state].name, verb: 'moved', from, to: { q: to.q, r: to.r } });
  for (const p of s.map.objects) {
    if (p === o || p.level !== o.level) continue;
    const def = objectDef(p);
    if (def?.triggers?.some((x) => x.on === 'enter' && x.from.includes(p.state)) && Math.abs(objectZ(s, p) - z) <= STEP_MAX && objectHexes(p, G).some((h) => col(h) === col(to)))
      ev.push({ type: 'manual', actor: null, name: objectName(o), partial: true, text: `${objectName(o)} was pushed onto ${objectName(p)}. Whether it goes off is the DM's call.` });
  }
  litFollow(s, ev);
  return null;
}
// A map object a spell lit (Light on an object, #1536; objectsteps.js `lightObject`) sheds its light as a lit sphere the spell's effect keeps (`fx.terrain`, read by sight.js `lightSources` as Daylight's is), with the
// object's id and its map (`terrain.object`, `terrain.map`). The light is the object's: wherever the object is put (a push, the DM's map edit) the sphere's point goes with it, and when the object is gone from
// the map (disintegrated, taken off by the DM) the spell has nothing left to light and ends. Called by everything in the engine that moves or removes a placed object of the map in play.
export function litFollow(s, ev) {
  for (const fx of [...terrainsOf(s)]) {
    const lit = fx.terrain;
    if (lit.object === undefined || lit.map !== s.map?.id) continue;
    const o = s.map.objects.find((x) => x.id === lit.object);
    if (!o || !s.map.levels.some((l) => l.id === o.level)) { endEffect(s, ev, fx, 'nothing is left of it'); continue; }
    fx.terrain.origin = { q: o.at.q, r: o.at.r, z: objectZ(s, o) };
    // `emanates` (Darkness and Daylight cast on an object): the area is laid out again round where the object is now. A light's own sphere (Light) keeps its one cell.
    fx.terrain.hexes = lit.emanates ? areaHexes(s, objectActor(s, o.id), { area: lit.area, range: 1 }, fx.terrain.origin).map(col) : [col(o.at)];
  }
}
// ---------- vehicles that carry creatures (docs/specs/travel.md, Decision 8, stage W11) ----------
// Who stands on a carrier's deck: every creature whose whole body is on the deck's cells at the deck's height (a corpse too;
// not one in the air over it, and not a thing such as a Mage Hand).
const deckOf = (map, o) => (objectDef(o)?.carries ? deckCells(map, o, objectDef(o).deck) : []);
export function aboard(s, o) {
  const G = gridOf(s.map), deck = new Set(deckOf(s.map, o).map(col)), z = objectZ(s, o);
  return Object.values(s.entities).filter((e) => e.pos && !e.vanished && !e.melded && !e.bond?.thing && Math.abs((e.pos.z ?? 0) - z) <= STEP_FREE &&
    footprint(e, e.pos, G).every((f) => deck.has(col(f))));
}
// Drive a carrier so that its own cell is `to`: its deck and everyone on it move by the same step (a rider on a mount moving
// together, companions.md Decision 8, with an object as the carrier). Only the DM drives, so a refusal may name anything.
// Returns why it cannot, or null when done; a refused move changes nothing. The destination alone is judged, not the way there.
export function driveObject(s, o, to, ev) {
  const G = gridOf(s.map), B = barriers(s.map), level = s.map.levels.find((l) => l.id === o.level), floats = !!objectDef(o).floats;
  const dq = to.q - o.at.q, dr = to.r - o.at.r, moved = (h) => ({ q: h.q + dq, r: h.r + dr });
  if (!dq && !dr) return 'It is already there.';
  const riders = aboard(s, o), z = objectZ(s, o), cells = deckOf(s.map, o).map(moved), keys = new Set(cells.map(col));
  if (cells.some((h) => !level.tiles[col(h)])) return 'Part of the deck would be off the map.';
  const nz = level.z + (level.tiles[col(to)].h ?? 0);
  for (const h of cells) {
    const t = level.tiles[col(h)];
    if (floats ? t.t !== 'water' : t.t === 'water' || TILES[t.t].cost === Infinity) return floats ? 'It floats: the whole deck has to be on water.' : 'Part of the deck would be on ground it cannot cross.';
    if (Math.abs(level.z + (t.h ?? 0) - nz) > STEP_FREE) return 'The ground there is not level enough for the deck.';
    if (cells.some((n) => G.dist(h, n) === 1 && B.blocked(o.level, h, n, 'move'))) return 'A wall runs through where the deck would be.';
  }
  for (const x of s.map.objects) {
    if (x === o || x.level !== o.level || objectSegment(x, G)) continue;
    const there = objectDef(x).carries ? deckOf(s.map, x) : objectBlocks(x, 'move') ? objectHexes(x, G) : [];
    if (there.some((h) => keys.has(col(h)))) return `${objectName(x)} is in the way.`;
  }
  const inWay = living(s).find((c) => !riders.includes(c) && Math.abs((c.pos.z ?? 0) - nz) < FT && footprint(c, c.pos, G).some((f) => keys.has(col(f))));
  if (inWay) return `${inWay.name} is in the way.`;
  const spots = riders.map((e) => [e, { ...moved(e.pos), z: (e.pos.z ?? 0) - z + nz }]);
  const out = spots.find(([e, p]) => !e.dead && inFight(s, e.id) && !footprint(e, p, G).every((f) => s.encounter.arena[col(f)]));
  if (out) return `${out[0].name} is in the fight, and would be carried out of the arena.`;
  const from = { q: o.at.q, r: o.at.r };
  const inArena = (e) => !!s.encounter?.arena[col(e.pos)], outside = new Set(riders.filter((e) => !inArena(e)).map((e) => e.id));
  o.at = { q: to.q, r: to.r };
  ev.push({ type: 'object', object: o.id, name: objectName(o), state: o.state, stateName: objectDef(o).states[o.state].name, verb: 'moved', driven: true, from, to: { q: to.q, r: to.r } });
  for (const [e, p] of spots) {
    e.pos = p;
    ev.push({ type: 'placed', id: e.id, to: { ...p } });
  }
  for (const p of s.map.objects) {
    const def = objectDef(p);
    if (p !== o && p.level === o.level && def?.triggers?.some((x) => x.on === 'enter' && x.from.includes(p.state)) && Math.abs(objectZ(s, p) - nz) <= STEP_MAX && objectHexes(p, G).some((h) => keys.has(col(h))))
      ev.push({ type: 'manual', actor: null, name: objectName(o), partial: true, text: `${objectName(o)} was driven over ${objectName(p)}. Whether it goes off is the DM's call.` });
  }
  litFollow(s, ev);
  lookAround(s, ev, riders);
  // Only one carried in from outside the arena joins: one already on its ground and not in the order was left out on purpose. A hidden one is never brought in by the move (joining would show it).
  for (const e of riders) {
    if (e.dead || !outside.has(e.id) || !inArena(e) || inFight(s, e.id) || e.bond?.turn === 'none') continue;
    if (e.hidden || (e.side !== 'party' && unknown(s, e))) ev.push({ type: 'manual', actor: null, name: objectName(o), partial: true, text: `${e.name} was carried onto the fight's ground unseen and is not in the order. When it should act, the DM shows it and brings it into the fight.` });
    else joinEncounter(s, e, ev);
  }
  return null;
}
// A stand-in for a thing on the map when one of its effects needs a source: where it is, what it is called.
export function objectActor(s, id) {
  const o = s.map.objects.find((x) => x.id === id);
  return o ? { id: null, object: true, name: objectName(o), side: 'object', pos: { q: o.at.q, r: o.at.r, z: objectZ(s, o) }, hp: 1, maxHp: 1, dead: false,
    cond: {}, features: {}, attacks: [], gear: [], abil: { str: 10, dex: 10, con: 10, int: 10, wis: 10, cha: 10 }, prof: 0, resist: [], vuln: [], immune: [] } : null;
}
// A `set` or `reveal` step: work the thing itself or what it is linked to. False if there is nothing to work.
export function objectStep(s, id, of, state, ev, from = undefined) {
  const self = s.map.objects.find((x) => x.id === id);
  const all = of === 'link' ? (self?.links ?? []).map((l) => s.map.objects.find((x) => x.id === l.object)).filter(Boolean) : [self].filter(Boolean);
  let did = false;
  for (const o of all) {
    const def = objectDef(o), to = state ?? (def.states[o.state].hidden ? def.find?.to : null);
    if (!to || !Object.hasOwn(def.states, to)) continue;
    if (from !== undefined && o.state !== from) { did ||= 'idle'; continue; }       // `from` (Knock): only an object in that state; any other is left as it is
    did = true;
    if (o.state !== to) setObject(s, o, to, ev);
  }
  return did;
}
// Close enough to use it: beside a door's line, or on or next to a thing's hex, on its level.
// Everything by the map's grid (review of #262). On squares, a door on a square's side is in reach
// from either of its two squares or any square next to one, and a thing from its square or next to
// it, measured by the table rule `squareRange` from any square of the user's space; a traced door
// (`seg`) within 5 ft of its line, as on hexes. Hex maps as before.
// A thing in a cell is also out of reach behind a wall or a shut door (review of #291: a pile picked up through
// a wall): the same test as for handing something to a creature (`walled`: not Total Cover), from any part of
// the user to the thing's cell, unless the user stands on it. A door is on its wall, so that is not asked of one.
export function nearObject(s, e, o) {
  const level = s.map.levels.find((l) => l.id === o.level);
  if (!level) return false;      // a player's map with nothing of the object's level sent (view-map.js sends the level of every object it sends, #2102)
  const z = level.z + (level.tiles[col(o.at)]?.h ?? 0);
  if (!ground(s.map, e.pos) || Math.abs(e.pos.z - z) > STEP_MAX) return false;
  const G = gridOf(s.map), seg = objectSegment(o, G);
  let near;
  if (G.kind === 'square' && !(seg && o.seg)) {
    const m = measure(s, G), cells = seg ? objectHexes(o, G) : [o.at];
    near = footprint(e, e.pos, G).some((p) => cells.some((h) => m(p, h) <= 1));
  } else near = seg ? distToSegment(G.center(e.pos), seg) <= FT + 1e-9 : G.dist(e.pos, o.at) <= 1;     // within 5 ft
  if (!near || seg || footprint(e, e.pos, G).some((p) => p.q === o.at.q && p.r === o.at.r)) return near;
  return unblocked(s, e, { size: 'tiny', pos: { q: o.at.q, r: o.at.r, z } });
}

// ---------- piles: what lies on the ground (E17) ----------
// A pile is a map object of the kind `pile` whose placed record has `contents`, a list of what lies there:
// `{ id, name }` for an item known by name (as `gear` holds them), or `{ id, item, base?, type?, spell?, charges?, from? }`
// for a magic item of the pack (a sheet's item entry without its key, `equipped` or `attuned`). Dropped by `drop`,
// taken by `pickUp`, laid down by the DM with `mapEdit`. The map document's linter (map.js) does not read
// `contents`, so what is not well formed is left out here, and so never offered, sent or picked up.
export const PILE_MAX = 40;
const CONTENT_KEYS = ['id', 'name', 'item', 'base', 'type', 'spell', 'charges', 'from'];
export const isPile = (o) => objectDef(o)?.kind === 'pile';
const wellFormed = (x) => !!x && typeof x === 'object' && !Array.isArray(x) && Object.keys(x).every((k) => CONTENT_KEYS.includes(k)) &&
  typeof x.id === 'string' && /^[a-z0-9]{1,12}$/.test(x.id) &&
  (x.from === undefined || (typeof x.from === 'string' && /^fx\d{1,9}$/.test(x.from) && x.item !== undefined)) &&
  (x.item === undefined ? typeof x.name === 'string' && !!x.name.trim() && x.name.length <= 60 && ['base', 'type', 'spell', 'charges'].every((k) => x[k] === undefined)
    : x.name === undefined && typeof x.item === 'string' && Object.hasOwn(CONTENT.items, x.item) &&
      (x.charges === undefined || (Number.isInteger(x.charges) && x.charges >= 0 && x.charges <= (CONTENT.items[x.item].charges?.max ?? -1))));
export function pileContents(o) {
  if (!isPile(o) || !Array.isArray(o.contents)) return [];
  const seen = new Set();
  return o.contents.filter((x) => wellFormed(x) && !seen.has(x.id) && seen.add(x.id));
}
// What a creature the party does not know of drops goes onto a pile of its own, marked `by` (its id), beside any pile
// the party sees in that cell (review of #291): so a pile the party sees, its ids, its room and what happens to it
// never depend on what they can't see. Players are not sent a marked pile and can't name it (`pileOpen`); the DM sees
// every record. `seePiles` takes the mark off when the party knows of that creature, or it is gone from the map,
// and then the pile joins the cell's open pile (or becomes it).
export const pileOpen = (o) => !isPile(o) || o.by === undefined;
export const openContents = (o) => (pileOpen(o) ? pileContents(o) : []);
// A loot package made of a pile (docs/specs/shops.md, P8 part 2) keeps where the pile lies (`shop.pile`), so it is not taken for the pile of the same id
// somewhere else. `packagesOn`: the loot packages tied to this object of the map in play. `holdsGoods`: has a package anything left in it.
export const packageHere = (s, shop) => !shop.pile || (shop.pile.map === s.map.id && (shop.pile.place === null || shop.pile.place === (s.place ?? null)));
export const packagesOn = (s, id) => (Array.isArray(s.shops) ? s.shops : []).filter((x) => x.kind === 'loot' && x.at?.object === id && packageHere(s, x));
export const holdsGoods = (shop) => (shop.lines ?? []).some((l) => (shop.overrides?.[l.id]?.qty ?? l.qty) > 0) || Object.keys(shop.coins ?? {}).length > 0;
// A pile that got another id, or joined another: the packages on it go with it.
function retie(s, from, to) {
  for (const shop of packagesOn(s, from)) { shop.at = { object: to }; if (shop.pile) delete shop.pile.by; }
}
// After every action (features.js, watch).
export function seePiles(s) {
  for (const o of [...s.map.objects]) {
    if (!isPile(o) || o.by === undefined) continue;
    // Left by a companion that vanished unseen (resolve.js, vanish): the party can never come to know of
    // it, so the pile is the DM's to open (with the map editor) when the party finds it.
    if (o.left === true) continue;
    const e = Object.hasOwn(s.entities, o.by) ? s.entities[o.by] : null;
    if (e && unknown(s, e)) continue;
    if (s.map.seen?.objects) { delete s.map.seen.objects[o.id]; if (s.map.seen.at) delete s.map.seen.at[o.id]; }
    const open = pileAt(s, o.level, o.at);
    if (!open) { const was = o.id; delete o.by; o.id = pileId(s, o.level, o.at); retie(s, was, o.id); continue; }
    retie(s, o.id, open.id);
    if (!Array.isArray(open.contents)) open.contents = [];
    // Everything moves: the merge may take the open pile past PILE_MAX (which only limits a drop onto it), so
    // nothing is lost and the hidden drop was never refused for what the party could not see (review of #291).
    for (const x of Array.isArray(o.contents) ? o.contents : []) {
      let n = 1;
      while (open.contents.some((y) => y?.id === `c${n}`)) n++;
      open.contents.push({ ...x, id: `c${n}` });
    }
    s.map.objects.splice(s.map.objects.indexOf(o), 1);
  }
}
// The id of a new pile: from where it lies (there is one open pile to a cell), so that it says nothing of other
// piles, as a count would (review of #291). A pile dropped unseen gets one apart (`-h1`), never the open one's.
export function pileId(s, level, h, by = null) {
  const base = `pile-${level}-${h.q}_${h.r}`.replace(/[^A-Za-z0-9_-]/g, '');
  let id = by ? `${base}-h1` : base, n = 1;
  while (s.map.objects.some((x) => x.id === id)) id = by ? `${base}-h${++n}` : `${base}-${++n}`;
  return id;
}
// What a thing on the ground is called: its name, or the magic item's ("Spear +1").
export const contentName = (x) => (x.item !== undefined ? itemName(CONTENT.items[x.item], x) : x.name.trim());
// The open pile in this cell of this level, or with `by` the one that creature dropped there unseen, if there is one.
export const pileAt = (s, level, h, by = null) => s.map.objects.find((o) => isPile(o) && o.level === level && o.at.q === h.q && o.at.r === h.r && (o.by ?? null) === by) ?? null;

// Why `body` cannot be put at `to`, where another creature overlaps it: a body of more than one cell, tapped on a cell nobody stands in, is told it is its size (the cell looks empty).
export function takenWords(s, body, to, G, ignore = null) {
  const big = shapeOf(body, G).length > 1 && !living(s).some((o) => o.id !== body.id && !(ignore && ignore(o)) && overlapAt(o, o.pos, { size: 'medium' }, to, G));
  return big ? `${body.name ?? 'It'} is ${body.size[0].toUpperCase()}${body.size.slice(1)} and does not fit there: it would overlap another creature.` : `That ${G.word.one} is occupied.`;
}

// ---------- adding a creature to the map (the DM's spawn, the summon step: docs/specs/companions.md, Decision 2) ----------
// Where a new creature with this body (`{ size }`) can stand when it is put at `at`: the floor in that column
// (as `spawn` has always taken it), or, with `air` and a height in `at.z`, exactly there in the air (a flyer).
// Refused with the same words for both. `ignore(o)`: creatures that do not stop it (those its caster does not
// know of; the summon step puts it in their space, `arrival` below). Returns the position.
export function placeCreature(s, body, at, { air = false, ignore = null } = {}) {
  (at && Number.isInteger(at.q) && Number.isInteger(at.r)) || fail('Pick a place for it.');
  const G = gridOf(s.map), B = barriers(s.map);
  let to;
  if (air && Number.isFinite(at.z)) {
    to = { q: at.q, r: at.r, z: at.z };
    footprint(body, to, G).every((f) => !!airspace(s.map, { q: f.q, r: f.r, z: to.z }, undefined, sizeOf(body).height)) || fail("A creature can't stand there.");
  } else {
    to = landing(s.map, at);
    // The room over the floor, as a creature put in the air is judged (`airspace` with its height; DEBT W110, #1444): a floor of another level less than its height over that one refuses.
    (to && TILES[ground(s.map, to).tile.t].cost < Infinity && !!airspace(s.map, to, undefined, sizeOf(body).height, overFor(s, body, to))) || fail("A creature can't stand there.");
    fitsOn(s.map, body, to, B) || fail(`There isn't room for something ${body.size} there.`);
  }
  !living(s).some((o) => !(ignore && ignore(o)) && overlapAt(o, o.pos, body, to, G)) || fail(takenWords(s, body, to, G, ignore));
  return to;
}
// The nearest place to `at` where `body` fits and nobody stands (the first found on each ring, out to 6), or
// null. `ignore(o)`: creatures that do not count as standing there (`arrival`, below).
// The room over a spot it finds is read (DEBT W112, #1447): a floor of another level less than the body's height over that ground rules the spot out, if it is a tile players are sent (as `overFor`
// reads a party creature's room), whatever the body is. Before #1447 no floor was read here; `overFor` reads the real map for a bare summon's body (`{ size }`, which says nothing of whose it is),
// so where a party's summon is put aside would turn on a level players are not sent, which they would see. The DM settles such a floor (W115): the callers tell the DM alone with `nearestFloorNote` after it moved a creature.
export function nearestFree(s, body, at, ignore = null) {
  const G = gridOf(s.map), B = barriers(s.map), taken = (p) => living(s).some((o) => !(ignore && ignore(o)) && overlapAt(o, o.pos, body, p, G));
  if (!taken(at)) return at;
  const tall = sizeOf(body).height, over = (p) => (sf) => tileSent(s, sf.level.id, p);
  for (let n = 1; n <= 6; n++) for (const h of G.range(at, n).filter((x) => G.dist(x, at) === n)) {
    const p = landing(s.map, h, at.z);
    if (p && Math.abs(p.z - at.z) <= STEP_MAX && TILES[ground(s.map, p).tile.t].cost < Infinity && !!airspace(s.map, p, undefined, tall, over(p)) && fitsOn(s.map, body, p, B) && !taken(p)) return p;
  }
  return null;
}
// Where a creature its master calls up arrives (the summon step, a corpse that rises, a familiar called back; DEBT W108, #1444): the space named, shared with whoever stands there if
// that is only creatures the master does not know of (`knows(o)` false), as a teleport shares one (resolve.js `teleport`): putting it anywhere else would tell the players something is
// there. The SRD wants an unoccupied space ("appears in an unoccupied space", Find Familiar): the space is unoccupied as far as the master can know, and the DM settles who ends up
// where. Only a creature the master knows of standing there (one that came since the space was named) sends it to the nearest space where none it knows of stands (`nearestFree`).
// Returns { at, lurkers } (`at` null when there is no such space; `lurkers`: the creatures it does not know of in the space it arrives in, for the DM's note). (`knownTo(s, m, o)` is rolls.js's, lent on above.)
export function arrival(s, body, want, knows) {
  const G = gridOf(s.map), there = (p) => living(s).filter((o) => overlapAt(o, o.pos, body, p, G));
  const at = there(want).some(knows) ? nearestFree(s, body, want, (o) => !knows(o)) : want;
  return { at, lurkers: at ? there(at) : [] };
}
// ---------- ground that opens under a creature (Earthquake's fissures; docs/specs/rules-expansion.md, "Build notes: #1403, Earthquake's fissures") ----------
// Where a creature that kept its feet stands when the ground of `keys` (a Set of "q,r") opens under it: "A creature that successfully saves moves with the fissure's edge as it opens." The
// space nearest where it stood (centre to centre) in which no cell of its body is one of `keys`, on ground within a step of the height it stood at, where it fits (`placeCreature`, `roomAt`:
// room for its size, the arena of its fight) and nobody stands; of two as near, the one farther from `away` (the caster), then by q and r, so that it replays. `ignore(o)`: creatures that do
// not stop it (those the party does not know of, for a creature the party knows: where it lands then says nothing of them). Null when there is none within `EDGE_REACH` cells.
export const EDGE_REACH = 8;
export function edgeSpot(s, t, keys, away = null, ignore = null) {
  const G = gridOf(s.map), from = G.center(t.pos), z = t.pos.z ?? 0, far = away ? G.center(away) : null;
  const d = (h, p) => Math.hypot(G.center(h)[0] - p[0], G.center(h)[1] - p[1]), rider = riderOf(s, t);
  const spots = [];
  for (const h of G.range(t.pos, EDGE_REACH)) {
    const spot = landing(s.map, { q: h.q, r: h.r }, z);
    if (!spot || Math.abs(spot.z - z) > STEP_MAX || footprint(t, spot, G).some((f) => keys.has(col(f)))) continue;
    try {
      placeCreature(s, t, spot, { ignore: (o) => o.id === t.id || o === rider || !!(ignore && ignore(o)) });
      if (roomAt(s, t, spot)) continue;
    } catch (err) { if (err instanceof RuleError) continue; throw err; }      // a probe of where it fits: geometry only, no die is rolled in `placeCreature` or `roomAt`, so no dice refusal can be met here (#1418, T186 (1))
    spots.push(spot);
  }
  spots.sort((a, b) => d(a, from) - d(b, from) || (far ? d(b, far) - d(a, far) : 0) || a.q - b.q || a.r - b.r);
  return spots[0] ?? null;
}
// What stands on ground that is to change (`cells`: [{ level, key }]): the map's objects with a cell among them, and its walls that run through one or along its side. A fissure "can't be
// under structures", and the engine has no structures: the DM is told of these by name.
export function standingOn(s, cells) {
  const G = gridOf(s.map), by = new Map();
  for (const c of cells) { if (!by.has(c.level)) by.set(c.level, new Set()); by.get(c.level).add(c.key); }
  const objects = s.map.objects.filter((o) => by.has(o.level) && objectHexes(o, G).some((h) => by.get(o.level).has(col(h))));
  const walls = s.map.walls.filter((w) => by.has(w.level) && [...by.get(w.level)].some((k) => distToSegment(G.center(parse(k)), [w.a, w.b]) <= FT / 2 + 1e-6));
  return { objects, walls };
}
// The numbers of a master that a summon block reads (summons.js, `{ caster }`): its spell attack bonus and spell
// save DC for this spell, its Proficiency Bonus and its spellcasting ability modifier.
export function summonCaster(s, e, spell) {
  const st = spellStats(e, s, spell);
  return { attack: st.attack, dc: st.dc, pb: e.prof, mod: mod(e.abil[castAbilOf(e, spell)] ?? 10) };
}

// Can `e` stand at `to`? Ground or air it fits in, a body that fits, not the hex it is on, and in
// the arena if it is fighting. '' if so, else why not.
export function roomAt(s, e, to) {
  if (!airspace(s.map, to, undefined, sizeOf(e).height, overFor(s, e, to))) return 'Nothing can stand there.';
  if (!fitsOn(s.map, e, to, barriers(s.map))) return `${e.name} does not fit there.`;
  if (inItsFight(s, e) && footprint(e, to, gridOf(s.map)).some((f) => !s.encounter.arena[col(f)])) return 'The arena is locked until the fight ends.';
  return '';
}



// ---------- size changes (a `resize` step: Enlarge/Reduce) ----------
// What stands in the way of a creature at a size (`body`) where it is: the first of the others whose space it would be in, judged on what the caster's side knows. A creature the DM keeps
// hidden, or one the party has no way to know of, is never counted, whoever casts (a visible foe's growth is sent to the players too), so that neither a refusal nor a smaller result tells the players it is there; the DM is told
// of it instead (`told`). 
function inTheWay(s, t, body, caster) {
  const G = gridOf(s.map), told = [];
  let found = null;
  for (const o of living(s)) {
    if (o.id === t.id || !o.pos || !overlapAt(o, o.pos, body, t.pos, G)) continue;
    if (o.side !== 'party' && (o.hidden || unknown(s, o))) { told.push(o); continue; }
    found ??= o;
  }
  return { found, told };
}
const roomFor = (s, t, body) => !ground(s.map, t.pos) || fitsOn(s.map, body, t.pos, barriers(s.map));
// Put `t` at `size` (a `resize` step, and the size going back when the effect ends). Returns false where it is not there.
// `resize`: the creature is one size category larger or smaller for as long as the lasting effect runs; the part remembers the size it had (`size: { was, now }`), and durations.js puts it back.
// Larger only as far as there is room ("the maximum size possible in the space available": one category is all it can grow, so no room means no change); smaller stops at Tiny. One change at a time:
// a creature already changed by a lasting effect is left as it is and the DM is told. The benefits of the spell (its other steps) apply whether or not the size changed.
export function resize(s, t, step, ev, f) {
  const fx = f?.src.fx ? effectsOf(s).find((x) => x.id === f.src.fx) : null;
  if (!fx || fx.bound) return false;
  if (t.dead || t.object || !t.pos) return true;
  const name = f.src.name, caster = s.entities[f.actor] ?? null, inForm = t.form?.fx, held = inForm ? t.form.kept.size : t.size, now = SIZES[held] ? held : 'medium', at = SIZE_ORDER.indexOf(now);
  const dm = (text) => ev.push({ type: 'manual', actor: f.actor ?? t.id, name, partial: true, text });
  if (effectsOf(s).some((x) => x.parts.some((p) => p.size && !p.ended && p.target === t.id))) {
    dm(`${t.name} is already larger or smaller by a lasting effect, and the engine keeps one change of size for a creature. It did not change ${name}'s: the DM decides the size.`);
    return true;
  }
  const to = SIZE_ORDER[at + (step.resize === 'larger' ? 1 : -1)];
  if (!to) { ev.push({ type: 'note', id: t.id, ...(f.actor ? { actor: f.actor } : {}), text: `${name}: ${t.name} is already ${now}, so it does not get ${step.resize}` }); return true; }
  if (step.resize === 'larger' && !inForm) {
    const body = { ...t, size: to }, { found, told } = inTheWay(s, t, body, caster);
    if (found || !roomFor(s, t, body)) { ev.push({ type: 'note', id: t.id, ...(f.actor ? { actor: f.actor } : {}), text: `${name}: there is no room for ${t.name} to grow, so it stays ${now}` }); return true; }
    if (told.length) dm(`${t.name} grew in ${name}, and ${told.map((o) => o.name).join(', ')} (which the party does not know of) is in its new space. The engine did not count ${told.length === 1 ? 'it' : 'them'}, so as not to tell the players: the DM moves whoever should not be there.`);
  }
  // Cast on a creature in a form: the change is made to the size under the form (no room is judged: nothing of it is in the form's space), and is theirs when the form ends.
  if (inForm) t.form.kept.size = to; else t.size = to;
  fx.parts.push({ target: t.id, size: { was: now, now: to }, ...(inForm ? { under: inForm } : {}) });
  if (!inForm) ev.push({ type: 'size', id: t.id, size: to });
  return true;
}
// The size a lasting effect gave goes back when it ends (durations.js `ON.sizeEnd`): only if the creature is still the size the effect left it, and there is no change of the effect's own
// to undo for one that was shrunk back (a creature that cannot have the room is left where it stands and the DM told, alone: a refusal would tell the players what hides there).
export function sizeEnd(s, ev, t, was, now, name) {
  if (t.dead) return;
  // In a form (Wild Shape, Polymorph) the size on the creature is the form's and the change was made to the size under it (`form.kept.size`, `under` on the part): that is what goes back, and the live size is left alone.
  if (t.form) { if (t.form.kept.size === now) t.form.kept.size = was; return; }
  if ((SIZES[t.size] ? t.size : 'medium') !== now) return;
  t.size = was;
  ev.push({ type: 'size', id: t.id, size: was });
  if (t.pos && SIZE_ORDER.indexOf(was) > SIZE_ORDER.indexOf(now)) {
    const body = { ...t }, { found, told } = inTheWay(s, t, body, null);
    if (found || told.length || !roomFor(s, t, body)) ev.push({ type: 'manual', actor: t.id, name, partial: true, text: `${t.name} is ${was} again, and there is not room for it where it stands (something is in its space). The DM moves it or whatever is in the way.` });
  }
}

// ---------- hidden creatures ----------
// `hidden` is a DM switch: players are not told the creature exists (see view.js). The engine's
// part is to lift it the moment the party would find out for themselves.
export function reveal(s, e, ev) {
  if (!e.hidden) return;
  delete e.hidden;
  delete e.dmHid;
  ev.push({ type: 'revealed', id: e.id });
}
// It stops hiding (the Hide rules are in features.js, with the hide action).
export function unhide(s, e, ev, why, by = null) {
  if (!e.hiding) return;
  delete e.hiding;
  ev.push({ type: 'unhidden', id: e.id, why, ...(by ? { by: by.id } : {}) });
}

// ---------- encounters ----------

// By Initiative, highest first, Dexterity breaking a tie, and an equal pair kept as it stood (the sort is
// stable). A companion whose turn is its master's (companions.md, Decision 3) carries `after: masterId` on
// its entry and the master's `init`: it is not sorted with the rest but put straight behind its master and
// any of the master's companions before it, in the order they stand, which is the order they were made
// (entries are added at the end). One whose master's player chose that it acts first (`bond.order`, A1)
// carries `before: masterId` instead and is put straight before its master, behind the master's other
// `before` companions, in the order they stand. One whose master is not in the order is sorted by the count
// it carries. With no `after` or `before` entries this is the sort it always was.
export function initiativeSort(order) {
  const leads = (o) => !tieOf(o) || !order.some((x) => x.id === tieOf(o) && !tieOf(x));
  const out = order.filter(leads).sort((a, b) => b.init - a.init || b.dex - a.dex);
  for (const o of order) {
    if (leads(o)) continue;
    out.splice(seatOf(out, o), 0, o);
  }
  order.splice(0, order.length, ...out);
  return order;
}
// The master an order entry's turn is tied to (`after` or `before` it), or null.
export const tieOf = (o) => (typeof o?.after === 'string' ? o.after : typeof o?.before === 'string' ? o.before : null);
// Where a companion's entry goes in an order holding its master: straight behind the master and the master's
// `after` companions already there, or, for a `before` one, straight before the master (so behind the master's
// `before` companions already there). Their order among themselves is the order they came in.
function seatOf(order, o) {
  const m = tieOf(o);
  let i = order.findIndex((x) => x.id === m);
  if (o.before) return i;
  while (i + 1 < order.length && order[i + 1].after === m) i++;
  return i + 1;
}
// Which side of its master a companion's turn goes, by its bond: `before` only when its master's player chose
// it (`bond.order`, A1); an old bond without the field is `after`.
export const sideOf = (e) => (e?.bond?.order === 'before' ? 'before' : 'after');
// The master a companion's turn follows, if it has one in this order: a bond with `turn: 'after'`, and its
// master there with a place of its own.
export function leadOf(s, order, e) {
  if (e?.bond?.turn !== 'after' || typeof e.bond.to !== 'string') return null;
  return order.find((o) => o.id === e.bond.to && !tieOf(o)) ?? null;
}
// May a companion take its place behind its master now? Only if the party knows of both (or both are its
// own): a seen creature acting straight after one the party does not know of, or an unseen turn always
// straight after a seen creature, would tell players they belong together (review of #317, M1). Until then
// it keeps the count it rolled, as an unbonded creature would. Once in place it stays, whoever hides later:
// the party saw where it stood.
const placeable = (s, e, m) => !!e && !!m && !unknown(s, e) && !unknown(s, m);
// The master a companion goes behind as it joins a fight, or null if it rolls its own count.
export function joinLead(s, order, e) {
  const m = leadOf(s, order, e);
  return m && placeable(s, e, s.entities[m.id]) ? m : null;
}
// Put an entry into the order without moving any entry already there (review of #317, B1: a re-sort moved a
// companion past the creature whose turn it is). An `after` entry goes straight behind its master and the
// master's companions already there, so they stand in the order they joined; a `before` one straight before
// its master (A1). Any other goes before the first creature it outranks (higher Initiative, then Dexterity; a
// tie goes behind, as a stable sort puts what joins last), looking only at creatures in their own initiative
// place, not companions and not those set aside (`enc.moved`), and before the `before` companions of that
// creature, so that a master's group is never split; outranking none, it goes before those moved to the end of
// the round.
export function insertSlot(order, slot, moved = {}) {
  if (tieOf(slot) && order.some((x) => x.id === tieOf(slot))) {
    order.splice(seatOf(order, slot), 0, slot);
    return;
  }
  const lead = (o) => !tieOf(o) && !moved[o.id];
  let i = order.findIndex((o) => lead(o) && (slot.init > o.init || (slot.init === o.init && slot.dex > o.dex)));
  if (i >= 0) { const m = order[i].id; while (i > 0 && order[i - 1].before === m) i--; }
  if (i < 0) { i = order.length; while (i > 0 && moved[order[i - 1].id] && !moved[order[i - 1].id].after && !moved[order[i - 1].id].placed) i--; }
  order.splice(i, 0, slot);
}
// Bring the order in step with the bonds (a companion bonded or freed in the fight, a master who joined after
// its companion or who has come to be known to the party). An entry gets `after` (or `before`, by `bond.order`)
// when its creature's bond says so, its master has a place of its own, and the party knows of both
// (placeable). A freed companion loses `after` or `before` and keeps its place and count (it does not roll
// again). `now`: in the middle of a round, where a companion is moved only if every creature that has had its
// turn this round still has, and every one still to come still is, and never while it is its turn or it or its
// master is set aside (E20); otherwise it waits for the next round (newRound in resolve.js, which calls this
// with `now` false). A companion already tied to its master changes sides (the master's player's choice, A1)
// only at a round's start (`now` false), and only where the party knows of both, as a new place: moving a seen
// creature round an unseen turn would tell players they belong together. Nothing else moves.
// True if anything changed. A stamp from before state version 22 (durations.js, thisTurn) is named by its
// creature before anything moves, as joinEncounter and settleOrder do.
export function followMasters(s, now) {
  const enc = s.encounter;
  if (!enc) return false;
  const moved = enc.moved ?? {};
  // Where an entry should be: { m, side } with its master's entry, or null for an entry of its own.
  const want = (o) => {
    const e = s.entities[o.id], m = leadOf(s, enc.order, e);
    if (!m) return null;
    const tied = tieOf(o) === m.id, fits = placeable(s, e, s.entities[m.id]);
    if (!tied && !fits) return null;
    const keep = o.before ? 'before' : 'after';
    return { m, side: tied && (now || !fits) ? keep : sideOf(e) };
  };
  // A ridden controlled mount has no place of its own while ridden (stage C6a): its entry is left where it is until
  // its rider gets down (resolve.js, dismountOrder), so its master's before or after choice waits too (A1).
  const off = (o) => { if (steering(s, s.entities[o.id])) return false; const w = want(o); return (w?.m.id ?? null) !== tieOf(o) || (!!w && (o.before ? 'before' : 'after') !== w.side); };
  if (!enc.order.some(off)) return false;
  for (const fx of effectsOf(s)) {
    for (const p of fx.parts) if (p.born !== undefined) p.born = restamp(enc, p.born);
    if (fx.zone?.last) for (const k of Object.keys(fx.zone.last)) fx.zone.last[k] = restamp(enc, fx.zone.last[k]);
  }
  const cur = enc.turn >= 0 ? enc.order[enc.turn]?.id ?? null : null;
  const had = (order) => { const t = order.findIndex((o) => o.id === cur); return new Set(order.slice(0, t < 0 ? 0 : t + 1).map((o) => o.id)); };
  const same = (a, b) => a.size === b.size && [...a].every((x) => b.has(x));
  const bare = (o) => { const { after, before, ...rest } = o; return rest; };
  let changed = false;
  for (const o of [...enc.order]) {
    if (!off(o)) continue;
    const w = want(o), to = w?.m.id ?? null;
    if (!to) { delete o.after; delete o.before; changed = true; continue; }     // freed: where it stands, on the count it has
    if (moved[o.id] || moved[to]) continue;                             // set aside, it or its master: not while that lasts
    if (now && cur !== null && o.id === cur) continue;                  // the creature whose turn it is stays put
    const slot = { ...bare(o), [w.side]: to, init: w.m.init };
    const trial = enc.order.filter((x) => x.id !== o.id);
    insertSlot(trial, slot, moved);
    if (now && cur !== null && !same(had(enc.order), had(trial))) continue;
    enc.order.splice(enc.order.indexOf(o), 1);
    delete o.after; delete o.before;
    Object.assign(o, { [w.side]: to, init: w.m.init });
    insertSlot(enc.order, o, moved);
    changed = true;
  }
  if (changed && cur !== null) enc.turn = enc.order.findIndex((o) => o.id === cur);
  return changed;
}

// `faces`, if given, gets the dice of the roll under the creature's id, for the event.
// `ev`, if given, lets a creature with Heroic Inspiration reroll the d20 (#1319; rolls.js `inspireReroll`): Initiative is a Dexterity check, a D20 Test. There is no DC, so under `ask` it is offered on any roll
// and under `always` there is no failure to reroll and the roll stands. The order is sorted by the callers, after every roll and reroll.
export function rollInit(s, e, faces = null, ev = null) {
  const m = modifiers(s, e, 'initiative');
  if (e.hiding && !denied(s, e)) m.advantage.push('hidden');           // hidden is Invisible, and Invisible rolls Initiative with Advantage (not one that cannot benefit from it: Faerie Fire)
  const two = (m.advantage.length > 0) !== (m.disadvantage.length > 0);
  // Luck (docs/specs/species.md, S11; engine/rolls.js `d20`, which this module does not import): Initiative is a Dexterity check, so a 1 on its d20 is rolled again.
  // Each die rolled again is recorded as `luck: [{ name, was, now }]` on the roll's faces (no die is rolled for the record).
  const lucky = (e.feats ?? []).find((f) => f.lucky === true), luck = [], d20 = () => { const r = die(s, 20); if (r !== 1 || !lucky) return r; const now = die(s, 20); luck.push({ name: lucky.name, was: 1, now }); return now; };
  let r1 = d20(), r2 = two ? d20() : null;
  const pick = () => (!two ? r1 : m.advantage.length ? Math.max(r1, r2) : Math.min(r1, r2));
  let d = pick();
  // A monster's stat block gives its Initiative modifier outright (`initBonus`); anyone else adds their Dexterity modifier.
  const bonus = (e.initBonus ?? mod(e.abil.dex)) + m.add;
  if (ev && e.inspired) {
    const h = inspireReroll(s, e, ev, { kind: 'initiative', r: [r1, r2], mode: !two ? 'normal' : m.advantage.length ? 'adv' : 'dis', total: d + bonus, fails: false, free: true, luck });
    if (h) { [r1, r2] = h.r; d = pick(); }
  }
  if (faces) faces[e.id] = { dice: d20Faces(r1, r2, d), bonus, ...(luck.length ? { luck } : {}) };
  return { id: e.id, init: d + bonus, dex: e.abil.dex };
}

export function joinEncounter(s, e, ev) {
  if (e.bond?.turn === 'none') return;                  // no Initiative and no turn (C10): it is never in the order
  const enc = s.encounter, cur = current(s);
  if (e.side === 'foe') delete enc.foeless;       // the fight can be won from now on, though this foe fall before anything is checked (#2432)
  reveal(s, e, ev);
  e.reactionUsed = confusedNow(s, e);
  // A stamp from before state version 22 names a place in the order (durations.js, thisTurn): name it by
  // its creature before the order is sorted again, as settleOrder (resolve.js) does before a place moves.
  for (const fx of effectsOf(s)) {
    for (const p of fx.parts) if (p.born !== undefined) p.born = restamp(enc, p.born);
    if (fx.zone?.last) for (const k of Object.keys(fx.zone.last)) fx.zone.last[k] = restamp(enc, fx.zone.last[k]);
  }
  // A companion whose turn is its master's takes its place behind the master with no roll; one whose master is
  // not in the fight, or not known to the party, rolls its own, and is put behind the master later (Decision 3;
  // followMasters). The new entry is put in; nothing already in the order moves (review of #317, B1).
  const lead = joinLead(s, enc.order, e), faces = {};
  // Before or after the master by `bond.order` as it stands this round (a choice made in this round waits in
  // `orderNext` for the next one, A1).
  const slot = lead ? { id: e.id, init: lead.init, dex: e.abil.dex, [sideOf(e)]: lead.id } : rollInit(s, e, faces, ev);
  insertSlot(enc.order, slot, enc.moved ?? {});
  enc.turn = enc.order.findIndex((o) => o.id === cur);
  ev.push({ type: 'joined', id: e.id, init: slot.init, ...(lead ? { [sideOf(e)]: lead.id } : faces[e.id]) });
  if (!lead) ownCount(s, e, enc.order, ev);
  followMasters(s, true);                                              // its companions already here go behind it, when that is safe now
}
// A companion whose turn is its master's, in a fight its master is not in (or that the party may not yet see them
// together in): it rolls its own Initiative, and its controller is told why (Decision 3). Only the party's own is told in the open: of another's, the DM alone.
export function ownCount(s, e, order, ev) {
  if (e.bond?.turn !== 'after') return;
  const here = !!leadOf(s, order, e);
  const text = here
    ? `${e.name} rolls its own Initiative: the party does not know of it or of its master yet, and its place would tell them they belong together. It goes straight after its master once the party knows of both.`
    : `${e.name} rolls its own Initiative: its master is not in the fight. It will act straight after its master if its master joins.`;
  ev.push(e.side === 'party' ? { type: 'note', id: e.id, text } : { type: 'manual', actor: e.id, name: e.name, partial: true, text });
}

// Where a fight is, in words everyone may read: the revealed region in which most of the fight's party members stand (#1819: a fight in the yard was filed under the barracks beside it, where
// its centre fell), the region holding its centre only on a tie or when no party member stands in one, else the map's name. `members` are the creatures of the fight; only the party's are
// counted, and where a party member stands is known to every player, so the name tells nothing that is hidden. A region not revealed, or with no name, is not counted.
export function fightPlace(s, center, members = [], places = []) {
  // A fight started from a staged encounter goes by that encounter's room (`places`, dm.js `stagedFight`, #2180), the first of them the party has been shown.
  for (const id of places) { const r = (s.map.regions ?? []).find((x) => x.id === id); if (r?.revealed && r.name) return r.name; }
  const named = (pos) => { const sf = pos && under(s.map, pos), r = sf && regionAt(s.map, sf.level.id, pos); return r?.revealed && r.name ? r.name : null; };
  const count = new Map();
  for (const m of members) if (m.side === 'party' && !m.dead) { const n = named(m.pos); if (n) count.set(n, (count.get(n) ?? 0) + 1); }
  const top = Math.max(0, ...count.values()), most = [...count].filter(([, n]) => n === top).map(([name]) => name);
  return (most.length === 1 && most[0]) || named(center) || s.map.name || null;
}

// ---------- finding hidden things ----------
export const SEARCH_FEET = 15, NOTICE_FEET = 10;
// Could this creature reach this object from where it stands, to look for something on it? It must be within `feet`, on its level, touch a hex the players have been shown, and have nothing solid in between.
function reaches(s, e, o, feet) {
  if (Math.abs(objectZ(s, o) - e.pos.z) > STEP_MAX) return false;
  const level = s.map.levels.find((l) => l.id === o.level), G = gridOf(s.map);
  const near = objectHexes(o, G).filter((h) => level.tiles[col(h)] && shown(s.map, o.level, h)).sort((x, y) => measure(s, G)(x, e.pos) - measure(s, G)(y, e.pos))[0];
  return !!near && measure(s, G)(near, e.pos) * FT <= feet && clear(s, e.pos, { q: near.q, r: near.r, z: level.z + (level.tiles[col(near)].h ?? 0) });
}
// The first find only: a hidden object. (A passing creature's passive score finds only this, never a second stage: engine/movement.js `notice`.)
export function findable(s, e, o, feet) {
  const def = objectDef(o);
  return !!def.states[o.state].hidden && !!def.find && reaches(s, e, o, feet);
}
// What the kind is looked for with from the state it is in (`find.then`, #1665, docs/specs/maps-and-objects.md, "Build notes: a second find (#1665)"): a second find, from the state the first one leads to, with its own
// action, DC, distance and note, to a state of its own. null when the object is in no state that is looked into. The placed object's own `dc.find` is for the first find only.
export const furtherOf = (o) => { const def = objectDef(o), f = def.find; return f?.then && o.state === f.to && !def.states[o.state].hidden ? f.then : null; };
export const findDC = (o) => furtherOf(o)?.dc ?? o.dc?.find ?? objectDef(o).dc.find;

// What a hidden object is found with (#1540, docs/specs/maps-and-objects.md, "Build notes: Study and item costs"): the action that looks for it and how close the finder stands. A Search
// (Wisdom (Perception), 15 feet) is what every object kind had before; a kind that says `find.action: 'study'` is found by a Study (Intelligence (Investigation), within 5 feet) and by nothing else, in passing included.
export const STUDY_FEET = 5;
export function findBy(o) {
  const f = furtherOf(o) ?? objectDef(o).find, action = f?.action === 'study' ? 'study' : 'search';
  return { action, feet: f?.feet ?? (action === 'study' ? STUDY_FEET : SEARCH_FEET) };
}
// What is looked for on this object now, if anything: the first find while it is hidden, the second (`find.then`) once it is found and the kind has one.
const lookedFor = (o) => { const def = objectDef(o); return def.find && (def.states[o.state].hidden || furtherOf(o)) ? findBy(o) : null; };
// The objects this creature could find something on with that action from where it stands: hidden ones, and found ones with a second find to make.
export const findsFor = (s, e, action) => s.map.objects.filter((o) => { const b = lookedFor(o); return b && b.action === action && reaches(s, e, o, b.feet); });
// An object is found: it goes to its found state (or, at its second find, to the state of that), and the DM alone is told what its kind leaves to the DM there (`note`).
export function finding(s, o, ev) {
  const f = furtherOf(o) ?? objectDef(o).find;
  setObject(s, o, f.to, ev);
  if (f.note) ev.push({ type: 'manual', actor: null, name: objectName(o), partial: true, text: f.note });
}

// A spell aimed at a map object (`target.object`, Knock; docs/specs/rules-expansion.md, "Build notes: wave 4 part 6"): the cast names it (`object`, an id).
// Checked before anything is spent, in this order, and the first two give one answer: an id that names no object and one a player's party does not know of
// (an undiscovered secret door, a place not yet shown) are both 'No such object.', so a refusal never tells a player a thing is there. Then it must be seen:
// the caster not Blinded, some hex of the object within `range` feet and in the clear line from the caster (`clear`, as `findable` judges a hidden thing).
// Last, that it is a thing that can be locked (a use named `unlock`), so Knock is not cast at a lever or a torch. Returns the object.
export function aimObject(s, e, name, range, id, ctx, what = 'lock') {
  typeof id === 'string' || fail(`Pick an object for ${name}.`);
  const o = objectOf(s, id, ctx), its = nameFor(s, o, ctx).toLowerCase();      // a player is told a door by the name players are sent (#1749)
  !e.cond?.blinded || fail(`${e.name} is Blinded and can't see the ${its}.`);
  const level = s.map.levels.find((l) => l.id === o.level), G = gridOf(s.map), m = measure(s, G);
  // Measured in three dimensions, by the table's rule for height (`gap`), and seen only with no floor between (#2102, 4: a locked case on the floor above, 30 ft over the caster behind stone, is out of sight).
  const at = (h) => ({ q: h.q, r: h.r, z: level.z + (level.tiles[col(h)].h ?? 0) });
  const near = level ? objectHexes(o, G).filter((h) => level.tiles[col(h)]).map(at).sort((x, y) => gap(s, x, e.pos) - gap(s, y, e.pos) || m(x, e.pos) - m(y, e.pos))[0] : null;
  near || fail('No such object.');
  const d = gap(s, near, e.pos) * FT;
  d <= range || fail(`The ${its} is ${d} ft away. ${name} reaches ${range} ft.`);
  (!floorBetween(s.map, e.pos, near) && clear(s, e.pos, near)) || fail(`${e.name} can't see the ${its} from here.`);
  if (what === 'light') return o;             // what the spell can do to this object is `lightObject`'s (objectsteps.js): a held, huge or hidden one is the DM's, after the cast
  if (what === 'disintegrate') return o;      // what it can do to this object is `disintegrateObject`'s (resolve.js): a magical, held or huge one is the DM's, after the cast
  if (what === 'glyph') { o.glyph && o.state !== 'spent' || fail(`${name} ends a glyph, and the ${its} is none.`); return o; }
  objectDef(o).use?.some((u) => u.id === 'unlock') || fail(`${name} opens a lock, and the ${its} has none.`);
  return o;
}

// The DM's map edit (`mapEdit`, engine/dm.js) and a spell's (`cut`, below) are one path: the changes are made to a copy of the map, the copy is
// checked whole, nobody may be left with nowhere to stand, and only then is the copy put in, as the map in play, with the party looking around
// again (so views, vision memory and patches update as for a DM edit). `ops` is a list of `EDITS` of map.js. A refusal is a RuleError and changes nothing.
export function editMap(s, ops, ev, { footing = true } = {}) {
  const map = structuredClone(s.map);
  for (const op of ops) {
    const edit = (op && Object.hasOwn(EDITS, op.op) && EDITS[op.op]) || fail(`Unknown map change: ${op?.op}`);
    const problem = edit(map, op);
    if (problem) fail(problem);
  }
  const problems = lintMap(map);
  problems.length === 0 || fail(footing ? `That change can't be made. ${problems[0]}` : "That wall can't be cut.");      // a spell's refusal names nothing of the map
  const B = barriers(map);
  if (footing) for (const e of living(s)) {                         // a floor may give way under someone, but there must be something to land on
    const sf = under(map, e.pos);
    (sf && !(sf.z === e.pos.z && B.solid(sf.level.id, e.pos))) || fail(`${e.name} would be left with nowhere to stand.`);
  }
  s.map = map;
  ev.push({ type: 'mapEdit', count: ops.length });
  litFollow(s, ev);                                      // an object a spell lit keeps its light where the edit put it, and the spell ends with an object the edit took away
  lookAround(s, ev);
}

// ---------- a wall of panels (Wall of Stone; docs/specs/rules-expansion.md, "Build notes: manual spells C2, Wall of Stone") ----------
// A panel is a segment `{ a, b }` in map feet on one level, 10 feet high. It cuts a cell when the segment passes through it: the cell's centre lies
// within the cell's apothem (half the 5 feet between centres) of the segment. A panel along a cell's edge cuts neither cell, and still stops a step between them.
export const PANEL_REACH = FT / 2 - 1e-6, PANEL_HIGH = 10;
export function panelCells(map, levelId, panels) {
  const level = map.levels.find((l) => l.id === levelId), G = gridOf(map), seen = new Set(), out = [];
  if (!level) return out;
  for (const p of panels) {
    const mid = G.cell((p.a[0] + p.b[0]) / 2, (p.a[1] + p.b[1]) / 2), reach = Math.ceil(Math.hypot(p.b[0] - p.a[0], p.b[1] - p.a[1]) / FT / 2) + 2;
    for (const h of G.range(mid, reach)) {
      const k = col(h);
      if (!level.tiles[k] || seen.has(k) || distToSegment(G.center(h), [p.a, p.b]) >= PANEL_REACH) continue;
      seen.add(k); out.push({ q: h.q, r: h.r });
    }
  }
  return out;
}
// Does a panel run through a creature's space (any cell of it), on the level the panel stands on and within its height?
export function panelCuts(s, levelId, panel, t) {
  const sf = t.pos && under(s.map, t.pos);
  if (!sf || sf.level.id !== levelId || (t.pos.z ?? 0) - sf.z >= PANEL_HIGH) return false;
  const G = gridOf(s.map);
  return footprint(t, t.pos, G).some((f) => distToSegment(G.center(f), [panel.a, panel.b]) < PANEL_REACH);
}

// A spell aimed at a wall (`target.wall`, Stone Shape; docs/specs/rules-expansion.md, "Build notes: wave 4 part 9"): the cast names a point in map feet,
// `wall: { level, x, y }`, on a wall of the map (a point rather than a hex edge: a wall is a line segment of any length and place, walls.js).
// Checked before anything is spent, in this order, and the first gives one answer: a point on no wall and a point on a wall the party does not know
// of (a stretch of wall no hex the players are sent is near, `view.js` `clipWall`) are both 'No such wall.', so a refusal never tells a player a wall is
// there. An undiscovered secret door stands as the wall it passes for (it is sent to players as one): it is a wall here too, so it is not refused.
// Then the caster must not be Blinded, the point must be within `range` feet of the caster's space (touch is 5), and the wall's kind must be `wall`
// (a window, a rail or a curtain is refused). The DM names any wall. Returns the aimed point and what is there to cut.
export const WALL_ON = 1, CUT_FEET = 5;
// Every segment a creature could take for a wall on a level: the map's walls and the undiscovered doors (kind wall, `door` the object's id).
export function wallSegments(s, levelId) {
  const G = gridOf(s.map), out = [];
  for (const w of s.map.walls) if (w.level === levelId) out.push({ id: w.id, kind: w.kind, a: w.a, b: w.b });
  for (const o of s.map.objects) {
    const seg = o.level === levelId && objectSegment(o, G), st = objectDef(o)?.states[o.state];
    if (seg && st?.hidden && st.blocks.includes('move') && st.blocks.includes('sight')) out.push({ id: o.id, door: true, kind: 'wall', a: seg[0], b: seg[1] });
  }
  return out;
}
// `hitWall` (docs/specs/rules-expansion.md, C2 "Build notes (hitWall)"): which wall an attack at a point strikes. A player names a point (`at`, feet, on `level` or the
// actor's own); the nearest wall of kind `wall` within 2.5 feet is struck, among those the party is sent (as `aimWall`: a wall it does not know of and a point on no wall
// are both 'No such wall.'). The DM may name a wall by `wall` (its id; a player never may, and is told one fixed thing). The wall must be within `reach` feet of the actor's
// space, measured to the nearest point of the segment (the nearest cell's centre less half a cell, as `aimWall` measures a point). Returns { level, seg, wall }: `seg` is
// { id, kind, a, b } and `wall` the map's record (null for an undiscovered secret door, which stands as an ordinary wall).
export function pickWall(s, e, a, reach, ctx) {
  const none = () => fail('No such wall.'), dm = ctx?.role === 'dm';
  a.wall === undefined || dm || fail('Name a point on the wall, not the wall.');
  const here = under(s.map, e.pos)?.level.id;
  let level = a.level ?? here, seg = null;
  if (a.wall !== undefined) {
    (typeof a.wall === 'string') || fail('Name a wall by its id.');
    for (const l of s.map.levels) { const x = wallSegments(s, l.id).find((y) => y.id === a.wall && y.kind === 'wall'); if (x) { seg = x; level = l.id; break; } }
    seg || none();
  } else {
    (a.at && typeof a.at === 'object' && Number.isFinite(a.at.x) && Number.isFinite(a.at.y)) || fail('Pick a point on a wall: at: { x, y } in feet.');
    const lv = s.map.levels.find((l) => l.id === level) || none(), G = gridOf(s.map), P = [a.at.x, a.at.y];
    s.map.holding && none();
    let list = wallSegments(s, lv.id).filter((x) => x.kind === 'wall');
    if (!dm) {
      // A player knows a segment only as far as it is sent (view.js clips each wall to the sent hexes): a segment counts if a sent piece of it is near the point.
      const rule = sightRule(s), centres = G.range(G.cell(P[0], P[1]), 3).filter((h) => lv.tiles[col(h)] && tileSent(s, lv.id, h, rule)).map((h) => G.center(h));
      list = list.filter((x) => clipWall(x, centres, reachOf(G), G.kind === 'square' ? SQUARE_CLIP : 0).some((piece) => distToSegment(P, [piece.a, piece.b]) <= HIT_ON));
    }
    seg = nearestSegment(list, P, HIT_ON)?.seg || none();
  }
  const G = gridOf(s.map);
  const d = here === level ? Math.min(...footprint(e, e.pos, G).map((h) => distToSegment(G.center(h), [seg.a, seg.b]) - FT / 2)) : Infinity;
  d <= reach + 1e-9 || fail(`That wall is out of reach. ${e.name}'s attack reaches ${reach} ft.`);
  let stopped = null;
  // Total Cover (SRD "Cover"): another wall, a shut door or an object that blocks sight on the level, across the line from the attacker's nearest cell centre to the nearest point of the
  // struck segment, means the wall can't be targeted directly. The struck segment itself, and one that only touches the line at its end, do not count.
  if (here === level) {
    const from = footprint(e, e.pos, G).map((h) => G.center(h)).reduce((m, c) => (distToSegment(c, [seg.a, seg.b]) < distToSegment(m, [seg.a, seg.b]) ? c : m));
    const dx = seg.b[0] - seg.a[0], dy = seg.b[1] - seg.a[1], len = dx * dx + dy * dy, u = len ? Math.max(0, Math.min(1, ((from[0] - seg.a[0]) * dx + (from[1] - seg.a[1]) * dy) / len)) : 0, near = [seg.a[0] + u * dx, seg.a[1] + u * dy];
    const same = (p, q) => (p[0] === seg.a[0] && p[1] === seg.a[1] && q[0] === seg.b[0] && q[1] === seg.b[1]) || (q[0] === seg.a[0] && q[1] === seg.a[1] && p[0] === seg.b[0] && p[1] === seg.b[1]);
    const crossing = barriers(s.map).segments(level, 'sight').filter(([p, q]) => !same(p, q) && crosses(from, near, p, q) && distToSegment(near, [p, q]) > 1e-6);
    // A solid object that blocks sight and fills its hex has no segment (`barriers` keeps it in `solid`, for movement only): it is Total Cover too when the line passes through its hex,
    // not merely a corner of it. Not the attacker's own hexes nor the struck wall's.
    const wallHexes = G.range(G.cell(near[0], near[1]), 2).filter((h) => distToSegment(G.center(h), [seg.a, seg.b]) <= G.cornerReach + 0.02), mine = footprint(e, e.pos, G);
    const skip = (h) => mine.concat(wallHexes).some((x) => x.q === h.q && x.r === h.r), span = Math.hypot(near[0] - from[0], near[1] - from[1]), steps = Math.max(2, Math.ceil(span / 0.5));
    const through = (h) => { for (let i = 1; i < steps; i++) { const c = G.cell(from[0] + (near[0] - from[0]) * i / steps, from[1] + (near[1] - from[1]) * i / steps); if (c.q === h.q && c.r === h.r) return true; } return false; };
    const rooms = sightRule(s) === 'rooms', placed = (o) => (!dm && !rooms && objectKnown(s, o) ? knownAs(s, o) : o).at,       // a player is judged by where the party knows an object to be (#1291), not where it went unseen
      filling = s.map.objects.filter((o) => o.level === level && objectBlocks(o, 'sight') && !objectSegment(o, G) && !skip(placed(o)) && through(placed(o)));
    if (dm) { (crossing.length || filling.length) && fail('Another wall is in the way.'); }
    else {
      // A player judges Total Cover in two passes (docs/specs/rules-expansion.md, C2 "Build notes (hitWall)", #1006). A barrier the party is sent crosses the line: a sent piece of the segment (clipped to the
      // sent hexes, as the struck one is) or an object it knows of. That is refused. Otherwise a barrier it is not sent that crosses the line does not refuse (a refusal costs nothing and would betray it):
      // the attack is made and stopped, and the handler takes its cost and rolls nothing at the wall (`stopped`).
      const lv = s.map.levels.find((l) => l.id === level), rule = sightRule(s);
      const centres = Object.keys(lv.tiles).map(parse).filter((h) => tileSent(s, level, h, rule)).map((h) => G.center(h));
      const sentSeg = (p, q) => clipWall({ a: p, b: q }, centres, reachOf(G), G.kind === 'square' ? SQUARE_CLIP : 0).some((x) => crosses(from, near, x.a, x.b) && distToSegment(near, [x.a, x.b]) > 1e-6);
      (crossing.some(([p, q]) => sentSeg(p, q)) || filling.some((o) => (rooms ? objectShown(s.map, o) : objectKnown(s, o)))) && fail('Another wall is in the way.');
      if (crossing.length || filling.length) stopped = [...crossing.map(([p, q]) => `a wall from ${p.join(', ')} to ${q.join(', ')}`), ...filling.map((o) => `the ${objectName(o).toLowerCase()} ${o.id}`)].join('; ');
    }
  }
  return { level, seg: { id: seg.id, kind: seg.kind, a: seg.a, b: seg.b }, wall: seg.door ? null : s.map.walls.find((w) => w.id === seg.id) ?? null, feet: Math.max(0, d), ...(stopped ? { stopped: true, by: stopped } : {}) };
}
// A stand-in for a panel of a Wall of Stone as the thing an attack roll is made against: its Armor Class and Hit Points are the record's, and Poison and Psychic damage do
// nothing to it ("immune to poison and psychic damage": the spell's words). No condition, trait or cover of a creature applies, since it has none. Never a creature of the game.
export function wallActor(w, pos) {
  return { id: null, object: true, wall: true, name: 'the wall', side: 'object', pos: { ...pos }, hp: w.hp, maxHp: w.maxHp, ac: w.ac, dead: false,
    cond: {}, features: {}, attacks: [], gear: [], abil: { str: 10, dex: 10, con: 10, int: 10, wis: 10, cha: 10 }, prof: 0, resist: [], vuln: [], immune: ['poison', 'psychic'] };
}
export function aimWall(s, e, name, range, w, ctx) {
  (w && typeof w === 'object' && !Array.isArray(w) && typeof w.level === 'string' && Number.isFinite(w.x) && Number.isFinite(w.y)) || fail(`Pick a point on a wall for ${name}.`);
  const none = () => fail('No such wall.');
  s.map.holding && none();
  const level = s.map.levels.find((l) => l.id === w.level) || none(), G = gridOf(s.map), P = [w.x, w.y];
  let near = wallSegments(s, level.id).filter((x) => distToSegment(P, [x.a, x.b]) <= WALL_ON).sort((x, y) => distToSegment(P, [x.a, x.b]) - distToSegment(P, [y.a, y.b]));
  if (ctx?.role !== 'dm') {
    // A player knows a segment only as far as it is sent (view.js: each wall clipped to the sent hexes): one piece of it within WALL_ON of the point.
    const rule = sightRule(s), centres = G.range(G.cell(P[0], P[1]), 3).filter((h) => level.tiles[col(h)] && tileSent(s, level.id, h, rule)).map((h) => G.center(h));
    near = near.filter((x) => clipWall(x, centres, reachOf(G), G.kind === 'square' ? SQUARE_CLIP : 0).some((piece) => distToSegment(P, [piece.a, piece.b]) <= WALL_ON));
  }
  near.length || none();
  !e.cond?.blinded || fail(`${e.name} is Blinded and can't see the wall.`);
  const mine = under(s.map, e.pos);
  const d = mine?.level.id === level.id ? Math.min(...footprint(e, e.pos, G).map((h) => Math.hypot(G.center(h)[0] - P[0], G.center(h)[1] - P[1]) - FT / 2)) : Infinity;
  d <= range + 1e-9 || fail(`That wall is out of the caster's reach. ${name} reaches ${range} ft.`);
  const target = near.find((x) => x.kind === 'wall') || fail(`${name} cuts a wall, and this is a ${near[0].kind}.`);
  return { level: level.id, x: P[0], y: P[1], target: target.id };
}

// A `cut` step (Stone Shape): five feet of the wall at the point the cast named come out, through `editMap`. The window is `CUT_FEET` along the wall,
// centred on the point and moved to lie inside the segment (so a cut near an end is still a whole five feet); a segment of five feet or less goes
// whole. Every other `wall`-kind segment or undiscovered door lying along the same line and overlapping the window is cut by it too (what is left of
// one is a wall of its own), so the gap is open whatever it was drawn as: players see the same walls either way. The DM alone is told (what the engine
// cannot tell: the wall's material; a secret door that went with it). Returns false if nothing was there to cut, else the stretch taken out.
export function cutWall(s, src, feet, f, ev) {
  const G = gridOf(s.map), P = [src.x, src.y], tell = (text) => ev.push({ type: 'manual', actor: f.actor, name: f.src.name, partial: true, text });
  const segs = wallSegments(s, src.level), T = segs.find((x) => x.id === src.target && x.kind === 'wall');
  if (!T) { tell(`${f.src.name}: there was no wall left at the point named, so nothing was cut.`); return false; }
  const [A, B] = [T.a, T.b], L = Math.hypot(B[0] - A[0], B[1] - A[1]), u = L ? [(B[0] - A[0]) / L, (B[1] - A[1]) / L] : [1, 0];
  const along = (p) => (p[0] - A[0]) * u[0] + (p[1] - A[1]) * u[1], off = (p) => Math.abs((p[0] - A[0]) * u[1] - (p[1] - A[1]) * u[0]);
  const t = Math.max(0, Math.min(L, along(P)));
  const lo = L <= feet + 1e-9 ? 0 : Math.max(0, Math.min(L - feet, t - feet / 2)), hi = L <= feet + 1e-9 ? L : lo + feet;
  const ops = [], doors = [];
  for (const x of segs) {
    if (x.kind !== 'wall' || off(x.a) > 0.05 || off(x.b) > 0.05) continue;
    const sa = along(x.a), sb = along(x.b), s0 = Math.min(sa, sb), s1 = Math.max(sa, sb);
    if (Math.min(s1, hi) - Math.max(s0, lo) <= 1e-6) continue;
    const point = (v) => (Math.abs(v - sa) < 1e-9 ? x.a : Math.abs(v - sb) < 1e-9 ? x.b : [A[0] + u[0] * v, A[1] + u[1] * v]);
    const pieces = [];
    if (lo - s0 > 1e-6) pieces.push([s0, lo]);
    if (s1 - hi > 1e-6) pieces.push([hi, s1]);
    const base = x.door ? { kind: 'wall', level: src.level } : structuredClone(s.map.walls.find((w) => w.id === x.id));
    const rec = (r, id) => { const wall = { ...base, a: sa <= sb ? point(r[0]) : point(r[1]), b: sa <= sb ? point(r[1]) : point(r[0]) }; if (id) wall.id = id; else delete wall.id; return { op: 'wall', wall }; };
    if (x.door) { doors.push(x.id); ops.push({ op: 'unobject', id: x.id }); for (const r of pieces) ops.push(rec(r)); }
    else if (!pieces.length) ops.push({ op: 'unwall', id: x.id });
    else { ops.push(rec(pieces[0], x.id)); for (const r of pieces.slice(1)) ops.push(rec(r)); }
  }
  // A lever or plate linked to a secret door that was cut away loses that link, as if the door had never been (a link to an object that is not
  // on the map is a lint refusal, and that refusal would tell a player there had been a door: review of #820).
  if (doors.length) for (const o of s.map.objects) {
    if (!Array.isArray(o.links) || !o.links.some((l) => doors.includes(l?.object))) continue;
    const kept = structuredClone(o); kept.links = kept.links.filter((l) => !doors.includes(l?.object));
    if (!kept.links.length) delete kept.links;
    ops.push({ op: 'object', object: kept });
  }
  editMap(s, ops, ev, { footing: false });      // a cut of wall never changes what anyone stands on, and a refusal here must not name a creature
  tell(`${f.src.name} took out ${Math.min(feet, L)} feet of the wall at that point, as if shaped from stone. The engine does not know what a wall is made of: if it is not stone, undo this.${doors.length ? ` An undiscovered secret door stood in the stretch (${doors.join(', ')}) and was cut away with it; the players were told nothing of it.` : ''}`);
  return { level: src.level, a: [A[0] + u[0] * lo, A[1] + u[1] * lo], b: [A[0] + u[0] * hi, A[1] + u[1] * hi] };      // the stretch taken out (a creature merged with the stone near it is expelled: resolve.js, expelMelded)
}

// A `sense` step (Find Traps, Detect Magic; docs/specs/rules-expansion.md, "Build notes: wave 4 part 2"): what the caster `e` would sense within
// `step.feet` feet, worked out from the whole state and told to the DM ALONE (a `manual` event with `partial`, which no player is sent): the DM
// tells the player. Nothing here changes the state, and the order of the lines gives nothing away (they are sorted by their words, for traps).
// Traps: a map object with a trigger that has effects and fires from the state it is in (a covered pit, a spotted dart trap, a pit already open;
// not one sprung or disarmed), in line of sight, with the general nature of its danger (damage types, a fall, a condition) and not where it is.
// Magic: the magic items on creatures' sheets and in piles, and the spells running on creatures, in range and not behind total cover.
const dangers = (steps, out = new Set()) => {
  for (const x of steps ?? []) {
    if (!x || typeof x !== 'object') continue;
    if ('damage' in x) out.add(`${x.type} damage`);
    else if ('fall' in x) out.add('a fall');
    else if ('condition' in x) out.add(`the ${x.condition} condition`);
    else if ('manual' in x) out.add('a danger of another kind');
    for (const b of ['onFail', 'onSuccess', 'onHit', 'onMiss']) dangers(x[b], out);
  }
  return out;
};
export function sense(s, e, step, f, ev) {
  const G = gridOf(s.map), m = measure(s, G), within = step.feet, far = (h) => m(h, e.pos) * FT;
  // The nearest hex of an object that the caster could see along a clear line, with its distance in feet; null if none is in range.
  const reach = (o) => {
    const level = s.map.levels.find((l) => l.id === o.level);
    const hexes = level ? objectHexes(o, G).filter((h) => level.tiles[col(h)]).sort((a, b) => far(a) - far(b)) : [];
    const near = hexes[0];
    return near && far(near) <= within && clear(s, e.pos, { q: near.q, r: near.r, z: objectZ(s, o) }) ? far(near) : null;
  };
  const lines = [];
  if (step.sense === 'traps') {
    for (const o of s.map.objects) {
      const def = objectDef(o);
      if (!def || objectSegment(o, G) || reach(o) === null) continue;
      const live = (def.triggers ?? []).filter((tr) => tr.effects?.length && tr.from?.includes(o.state));
      if (!live.length) continue;
      const what = [...live.reduce((set, tr) => dangers(tr.effects, set), new Set())].sort();
      lines.push(`a trap that poses ${what.length ? what.join(', ') : 'a danger the engine cannot name'}`);
    }
    lines.sort();
  } else return magicCheck(s, e, within, ev, { name: f.src.name, actor: f.actor, why: 'cast' });
  const name = f.src.name;
  const text = `${name} (for the DM alone; tell ${e.name}): ${lines.length ? `${e.name} senses ${lines.length} trap${lines.length === 1 ? '' : 's'} within ${within} ft in line of sight, without where: ${lines.join('; ')}.` : `the engine found no trap on the map within ${within} ft in ${e.name}'s line of sight.`} Alarm, Glyph of Warding and any trap the map does not hold as an object are the DM's to add; a natural weakness in the floor is no trap.`;
  ev.push({ type: 'manual', actor: f.actor, name, partial: true, text });
  return true;
}

// ---------- Detect Magic for its duration (#1568; docs/specs/rules-expansion.md, "Build notes: Detect Magic run by the engine") ----------
// The `sense: 'magic'` step of a lasting effect `fx`, or null: what makes an effect a running Detect Magic (or a homebrew spell with the same step).
export const magicSense = (fx) => (SPELLS[fx?.spell]?.def.effects ?? []).find((st) => st?.sense === 'magic' && Number.isInteger(st.feet)) ?? null;
// The Detect Magic effects `e` is running now: [{ fx, feet }].
export const detecting = (s, e) => effectsOf(s).filter((fx) => fx.source === e.id && magicSense(fx)).map((fx) => ({ fx, feet: magicSense(fx).feet }));
// The magic the engine keeps track of within `within` feet of `e`, nearest first: [{ d, dm, name, known, seen, schools }]. `dm` is the DM's line; `name` is the
// thing as the players know it. `known`: the party may know of it (a creature the party knows of, an object the players are sent, a zone of the party's own; the
// caster's own things always), so the caster's player may be told of it. `seen`: the caster can see it now (sight.js `canSee` for a creature; an object in the clear
// and not in a hidden state, and for a party caster one the players are sent), for the aura. `schools`: the schools of the spells on it.
// Not counted: the caster's own Detect Magic. Blocked: what is behind total cover (a creature) or out of the clear (an object, a zone's nearest cell); the engine
// does not know what a wall is made of.
function magicNear(s, e, within) {
  const G = gridOf(s.map), m = measure(s, G), far = (h) => m(h, e.pos) * FT, party = controllerOf(s, e) !== null;
  const reach = (o) => {
    const level = s.map.levels.find((l) => l.id === o.level);
    const hexes = level ? objectHexes(o, G).filter((h) => level.tiles[col(h)]).sort((a, b) => far(a) - far(b)) : [];
    const near = hexes[0];
    return near && far(near) <= within && clear(s, e.pos, { q: near.q, r: near.r, z: objectZ(s, o) }) ? far(near) : null;
  };
  const school = (fx) => SPELLS[fx?.spell]?.def.school ?? null;
  const spellName = (fx) => (SPELLS[fx.spell] ? `${SPELLS[fx.spell].def.name}, ${SPELLS[fx.spell].def.school}` : `${fx.name ?? 'a lasting effect'}`);
  const mine = (fx) => fx.source === e.id && !!magicSense(fx);
  // May the party know of this effect (#1568 review)? Its caster is the party's or one the party knows of; an effect on a party creature is sent to the players whoever made it
  // (view-zones.js `viewEffects`). Any other is the DM's: a hidden caster's spell on a creature the players see must not change what they are told.
  const fxKnown = (fx, on = null) => { const src = Object.hasOwn(s.entities, fx.source) ? s.entities[fx.source] : null; return (!!src && (src.side === 'party' || !unknown(s, src))) || on?.side === 'party'; };
  // What the caster sees, for the aura (#1653, the lead's ruling): for a party caster judged by exactly the inputs the party's own view uses (vision.js `partyView`), no stricter: the state as it is
  // (a lasting spell's fog or Darkness is observable though its caster is hidden: #1095) and the party's light (`lightSources` with `party`: T300 (6), T166 (3)). The DM's caster sees by the whole state.
  const lit = party ? lightSources(s, { party: true }) : undefined;
  const sees = (target) => canSee(s, e, target, lit ? { sources: lit } : undefined) !== 'no';
  const out = [];
  // One thing's magic, split for a party caster into what the party may know of and what it may not (the DM's alone, never seen); for the DM's caster, one entry.
  const add = (d, label, name, isKnown, isSeen, bits) => {
    const groups = party ? [[bits.filter((x) => x.ok), isKnown, isSeen], [bits.filter((x) => !x.ok), false, false]] : [[bits, true, isSeen]];
    for (const [list, known, seen] of groups) if (list.length) out.push({ d, dm: `${label}: ${list.map((x) => x.text).join('; ')}`, name, known, seen, schools: list.map((x) => x.school).filter(Boolean) });
  };
  for (const c of living(s)) {
    if (far(c.pos) > within || (c.id !== e.id && !unblocked(s, e, c))) continue;
    const bits = [];
    for (const x of c.sheet?.items ?? []) if (x?.item && CONTENT.items[x.item]) bits.push({ text: itemName(CONTENT.items[x.item], x), ok: true });
    // A part that only names the creature as the holder of a glyph or a portal elsewhere is not magic on it.
    for (const fx of effectsOf(s)) if (!mine(fx) && fx.parts?.some((p) => p.target === c.id && !p.ended && !p.glyph && !p.portal)) bits.push({ text: spellName(fx), school: school(fx), ok: fxKnown(fx, c) });
    if (!bits.length) continue;
    const known = c.id === e.id || c.side === 'party' || !unknown(s, c);
    // `canSee` alone: a creature the party does not know of (hidden by the DM, hiding, in a region not revealed) is one the caster cannot see, so it is never `seen`
    // (twin-detect-magic.test.js pins the region case and the hidden one; a `known` check here changed no case of them, review of #1568).
    const seen = c.id === e.id || sees(c);
    add(far(c.pos), `${c.name}${c.id === e.id ? ' (the caster)' : ''}`, c.id === e.id ? `${seenName(c)} (the caster)` : seenName(c), known, seen, bits);
  }
  // A pile marked `by` (dropped unseen by a creature the party does not know of) is not sent (view-map.js), so it is not known whatever its cell shows; and a pile's contents are sent only while it is in view (rooms: always), not as remembered (#1576).
  const told = (o) => pileOpen(o) && (sightRule(s) === 'rooms' ? objectShown(s.map, o) : objectKnown(s, o));
  const contentsSent = (o) => pileOpen(o) && (sightRule(s) === 'rooms' || partyView(s).objects.has(o.id));
  // The aura on a thing (#1653, DEBT T322 (2)): not in a hidden state, and for a party caster one in the party's view now; and the caster sees it with its own eyes (`canSee` of a place of it, as of a creature:
  // a cell of the thing on its level, at its height). A thing the party sees that the caster does not (round a corner, in the dark past its darkvision) gives no aura; the DM's note names its magic.
  const seesThing = (o) => {
    const level = s.map.levels.find((l) => l.id === o.level), base = objectActor(s, o.id);
    return !!level && !!base && objectHexes(o, G).some((h) => { const t = level.tiles[col(h)]; return !!t && sees({ ...base, pos: { q: h.q, r: h.r, z: level.z + (t.h ?? 0) } }); });
  };
  const inView = (o) => !objectDef(o)?.states[o.state]?.hidden && (!party || (sightRule(s) === 'rooms' ? objectShown(s.map, o) : partyView(s).objects.has(o.id))) && seesThing(o);
  for (const o of s.map.objects) {
    const bits = [];
    if (isPile(o)) for (const x of pileContents(o)) if (x.item && CONTENT.items[x.item]) bits.push({ text: itemName(CONTENT.items[x.item], x), ok: contentsSent(o) });
    // What was moved from a pile into a loot package still lies there; players know of it only if the package is shown to them.
    if (isPile(o)) for (const p of packagesOn(s, o.id)) if (p.pile) for (const x of p.lines) if (x.item && CONTENT.items[x.item]) bits.push({ text: itemName(CONTENT.items[x.item], x), ok: p.shown === 'all' && contentsSent(o) });
    const glyph = o.glyph && o.state !== 'spent' ? effectsOf(s).find((fx) => fx.id === o.glyph.fx) : null;
    if (glyph) bits.push({ text: spellName(glyph), school: school(glyph), ok: true });      // a glyph the players are sent is known as a glyph, whoever wrote it
    for (const fx of effectsOf(s)) if (fx.terrain?.object === o.id && !mine(fx)) bits.push({ text: spellName(fx), school: school(fx), ok: fxKnown(fx) });
    if (!bits.length) continue;
    const d = reach(o);
    if (d === null) continue;
    add(d, objectName(o), party ? toldName(s, o) : objectName(o), told(o), inView(o), bits);      // the DM's line by the name it was given, a player's aura by the name players are told (#1749)
  }
  for (const fx of zonesOf(s)) {
    if (mine(fx) || fx.terrain?.object) continue;
    const z = fx.zone, by = z.follows ? s.entities[z.follows] : null;
    const cells = by ? (G.range ? G.range(by.pos, Math.round((z.area?.size ?? 0) / FT)) : [by.pos]) : (z.hexes ?? []).map((k) => parse(k));
    const zz = by ? by.pos.z ?? 0 : z.origin?.z ?? 0;
    const near = cells.filter((h) => far(h) <= within).sort((a, b) => far(a) - far(b)).find((h) => clear(s, e.pos, { q: h.q, r: h.r, z: zz }));
    if (!near) continue;
    // Known to a party caster exactly when players are sent the area (vision.js `zoneSent`, which view-zones.js draws from: #1653, DEBT T322 (1)), whoever made it, and reached at a cell of it they are sent:
    // a part of it they are not sent (in a region not revealed, out of the party's sight) is the DM's, so its shape there changes nothing the player is told.
    const sent = party ? zoneSent(s, fx) : null, shown = sent ? new Set(sent.hexes) : null;
    const known = !!shown && cells.some((h) => shown.has(col(h)) && far(h) <= within && clear(s, e.pos, { q: h.q, r: h.r, z: zz }));
    out.push({ d: far(near), dm: `the area of ${spellName(fx)}`, name: `the area of ${SPELLS[fx.spell]?.def.name ?? fx.name ?? 'a spell'}`, known: !party || known, seen: false, schools: school(fx) ? [school(fx)] : [] });
  }
  const cmp = (x, y) => (x < y ? -1 : x > y ? 1 : 0);
  return out.sort((a, b) => a.d - b.d || cmp(a.name, b.name));      // ties by the name players see, then as found (a stable sort): never by a name they are not told
}
// Does `e` sense magic within `within` feet, as its runner is told (only what the party may know of; the DM's caster, all)? The Magic action needs it ("If you sense such effects").
export const magicSensed = (s, e, within) => { const found = magicNear(s, e, within); return (controllerOf(s, e) ? found.filter((x) => x.known) : found).length > 0; };
// One reading of Detect Magic for `e` within `within` feet: at the cast (`why: 'cast'`), at the start of its turn in a fight (`turn`), and as its Magic action
// (`aura`), which adds the faint auras it sees and the schools of their spells. Told to whoever runs `e` (shared.js `controllerOf`) in one `privateNote`
// (view-events.js: to that player alone, and the DM), worked out only from the magic the party may know of (`known`), so that nothing a player is sent differs by
// a creature or thing the party does not know of: the lead's ruling on #1568 (DEBT T320). Magic the party does not know of is the DM's, in one partial `manual`
// (never a player's) with the rest; at every reading (the cast, a turn's start, a Magic action) the DM is told the whole of it (#1653). The DM's caster: the DM alone is told, the whole reading. Changes no state.
export function magicCheck(s, e, within, ev, { name = 'Detect Magic', actor = e.id, why = 'cast' } = {}) {
  const found = magicNear(s, e, within), runner = controllerOf(s, e), aura = why === 'aura';
  const told = runner ? found.filter((x) => x.known) : found, kept = runner ? found.filter((x) => !x.known) : [];
  const auras = (list) => list.filter((x) => x.seen).map((x) => `${x.name}${x.schools.length ? ` (${[...new Set(x.schools)].sort().join(', ')})` : ''}`);
  const auraText = (list) => { const a = auras(list); return a.length ? ` With the Magic action ${runner ? 'you see' : `${e.name} sees`} a faint aura around: ${a.join('; ')} (in brackets, the school of a spell's magic).` : ` With the Magic action ${runner ? 'you see' : `${e.name} sees`} no aura around a creature or object ${runner ? 'you can' : 'it can'} see.`; };
  if (runner) {
    const text = `${name} (${e.name}): ${told.length ? `you sense magic within ${within} feet.` : `the engine finds no magic it can tell you of within ${within} feet; the DM may tell you of more.`}${aura ? auraText(told) : ''}`;
    ev.push({ type: 'privateNote', from: 'dm', to: runner, text });      // as a note from the DM (handouts.js `note`): the client already shows it to that player alone
  }
  const list = found.map((x) => `${x.dm} (${x.d} ft)`);
  const rest = `It keeps no track of magic in a monster's stat block (innate spellcasting, a construct's animating magic) or of what a wall is made of (1 foot of stone, dirt or wood, 1 inch of metal or a thin sheet of lead blocks the spell; the engine stops it at total cover): the DM adds and judges those.`;
  // One partial `manual` for the DM at every reading, the whole of it as the cast gives it (#1653, DEBT T322 (5)): what the engine keeps track of in range, and for a party caster
  // what its player was not told of. At the cast it adds how the spell runs on; the DM's caster's reading at a Magic action, the auras it sees.
  const whom = runner
    ? `${e.name}'s player is told only ${aura ? 'whether there is magic and the auras' : 'whether there is magic'}${kept.length ? `, from what the party may know of: not of ${kept.map((x) => x.dm.split(':')[0]).join(', ')}, which the party does not know of. The DM decides what ${e.name} senses of it` : ''}`
    : why === 'cast' ? `tell ${e.name}` : `${e.name} is the DM's`;
  const reading = list.length ? (runner || why === 'cast' ? `magic the engine keeps track of within ${within} ft: ${list.join('; ')}.` : `${e.name} senses magic within ${within} ft: ${list.join('; ')}.`)
    : (runner || why === 'cast' ? `the engine knows of no magic within ${within} ft.` : `the engine knows of no magic within ${within} ft of ${e.name}.`);
  const after = why === 'cast' ? ` For the duration the engine tells ${runner ? 'the player' : 'the DM'} again at the start of each of ${e.name}'s turns in a fight and at each Magic action (a search with mode "aura"), which shows the aura on a visible creature or object that bears magic and the school of a spell's magic.` : '';
  // A party caster's turn start with nothing in range at all says nothing to the DM (the cast said how it runs on; a Magic action is the player's ask, and is answered).
  if (runner && why === 'turn' && !found.length) return true;
  ev.push({ type: 'manual', actor, name, partial: true, text: `${name} (for the DM alone; ${whom}): ${reading}${!runner && aura ? auraText(found) : ''} ${rest}${after}` });
  return true;
}
// The start of `e`'s turn in a fight (encounter.js `commandsOn`): each Detect Magic it runs reads again.
export function detectOn(s, e, ev) {
  for (const { fx, feet } of detecting(s, e)) magicCheck(s, e, feet, ev, { name: fx.name ?? 'Detect Magic', actor: e.id, why: 'turn' });
}

// How an area is laid out on the hexes when `e` aims it at `aim`: { hexes, origin, high }.
// `range` is the spell's range in feet (0 for Self), or an action's `area.range`.
//   cone      opens from `e` toward `aim`.
//   sphere, cylinder   centred on `aim`, which must be within range.
//   emanation surrounds `e` and needs no aim.
//   line      from the edge of `e`'s space toward `aim`, `size` feet long and `width` feet wide
//             (5 unless the area says), tilted up or down toward the height aimed at. A Line with
//             a range (a wall placed at a distance) is not laid out: the DM places it.
//   cube      a Self cube starts at the edge of `e`'s space and extends `size` feet toward `aim`
//             (SRD: its point of origin lies on a face, outside the area). A cube with a range
//             has its near face at the hex aimed at, which is in it, and extends away from `e`.
//             It rises `size` feet from the ground (or the height) at its point of origin.
// `origin` is where it goes off; `high(t)` says whether creature `t` is within its height.
// An area larger than the map is clipped to the map before its cells are listed, so what it costs follows
// the map, not the number in the entry (DEBT T35). Nothing it would have reached is lost: the cells that
// are left out are not on the map, and every caller drops those anyway. Areas under CLIP_FROM cells are
// listed whole, which costs less than finding the map's edge.
const CLIP_FROM = 20;
// The columns the map has, as a box: { q0, q1, r0, r1 }, or null for a map with none.
function mapBox(map) {
  let q0 = Infinity, q1 = -Infinity, r0 = Infinity, r1 = -Infinity;
  for (const level of map.levels) for (const k in level.tiles) {
    const c = k.indexOf(','), q = +k.slice(0, c), r = +k.slice(c + 1);
    if (q < q0) q0 = q; if (q > q1) q1 = q; if (r < r0) r0 = r; if (r > r1) r1 = r;
  }
  return q1 < q0 ? null : { q0, q1, r0, r1 };
}
// How many cells out from `cell` the map reaches (on a hex grid, in hexes; on squares, the most of the two
// axes): no column of the map is further. Infinity where the area is too small to bother.
function mapReach(map, G, cell, n) {
  if (!(n > CLIP_FROM)) return Infinity;
  const b = mapBox(map);
  if (!b) return 0;
  const corners = [[b.q0, b.r0], [b.q0, b.r1], [b.q1, b.r0], [b.q1, b.r1]];
  return Math.max(...corners.map(([q, r]) => (G.kind === 'square' ? Math.max(Math.abs(q - cell.q), Math.abs(r - cell.r)) : G.dist(cell, { q, r }))));
}
// The same, for the box of squares a creature fills (an emanation counts from its edge).
function mapReachBox(map, box, n) {
  if (!(n > CLIP_FROM)) return Infinity;
  const b = mapBox(map);
  return b ? Math.max(b.q1 - box.q0, box.q1 - b.q0, b.r1 - box.r0, box.r1 - b.r0) : 0;
}

// Which way a wall runs when its caster named only where it goes: across the line from the caster to that space, as a wall put up in front of oneself.
function across(G, from, aim) {
  const dq = aim.q - from.q, dr = aim.r - from.r;
  if (G.kind === 'square') return dq || dr ? { q: aim.q - dr, r: aim.r + dq } : { q: aim.q + 1, r: aim.r };
  const a = G.toWorld(from), b = G.toWorld(aim), dx = b.x - a.x, dz = b.z - a.z, len = Math.hypot(dx, dz);
  return len ? G.fromWorld(b.x - dz / len * 12, b.z + dx / len * 12) : { q: aim.q + 1, r: aim.r };
}
function layout(s, e, area, range, aim, toward) {
  const n = area.size / FT, shape = area.shape, G = gridOf(s.map);
  if (G.kind === 'square') return squareLayout(s, e, area, range, aim, toward);
  if (shape === 'emanation') return { hexes: G.range(e.pos, Math.min(n, mapReach(s.map, G, e.pos, n))).filter((h) => key(h) !== key(e.pos)), origin: e.pos, high: (t) => gap(s, e.pos, t.pos) <= n };
  if (!aim) return null;
  const aimZ = aim.z ?? landing(s.map, aim, e.pos.z)?.z ?? e.pos.z;
  if (shape === 'cone') return { hexes: G.cone(e.pos, aim, Math.min(n, mapReach(s.map, G, e.pos, n))), origin: e.pos, high: (t) => gap(s, e.pos, t.pos) <= n };
  if (shape === 'sphere' || shape === 'cylinder') {
    const origin = { q: aim.q, r: aim.r, z: aimZ }, tall = area.height ?? area.size;
    const high = shape === 'cylinder' ? (t) => t.pos.z > origin.z - FT / 2 && t.pos.z <= origin.z + tall : (t) => gap(s, origin, t.pos) <= n;
    return { hexes: G.range(aim, Math.min(n, mapReach(s.map, G, aim, n))), origin, high };
  }
  // A placed Line (a wall): centred on the space aimed at, running toward `toward` and away from it, `size` feet in all, `width` thick, `height` high from the surface there.
  if (shape === 'line' && area.placed) {
    const dir = toward ?? across(G, e.pos, aim), cells = area.size / FT, ahead = Math.ceil((cells - 1) / 2), behind = cells - 1 - ahead, tall = area.height ?? FT;
    if (G.dist(aim, dir) === 0) return null;
    const hexes = G.band(aim, dir, -(behind + 0.5) * FT, (ahead + 0.5) * FT, (area.width ?? FT) / 2), origin = { q: aim.q, r: aim.r, z: aimZ };
    return { hexes, origin, high: (t) => t.pos.z < aimZ + tall && t.pos.z + sizeOf(t).height > aimZ };
  }
  const front = Math.max(...footprint(e, e.pos, G).map((f) => G.along(e.pos, aim, f))) + FT / 2;      // the edge of its own space
  if (shape === 'line') {
    if (range > 0 || G.dist(aim, e.pos) === 0) return null;
    const flat = G.along(e.pos, aim, aim), slope = flat > 0 ? (aimZ - e.pos.z) / flat : 0;
    const length = area.size / Math.hypot(1, slope), half = (area.width ?? FT) / 2;
    const cap = FT * mapReach(s.map, G, e.pos, area.size / FT) + FT, hexes = G.band(e.pos, aim, front, Math.min(front + length, cap), Math.min(half, cap));
    const high = (t) => { const z = e.pos.z + slope * G.along(e.pos, aim, t.pos); return z + half > t.pos.z && z - half < t.pos.z + sizeOf(t).height; };
    return { hexes, origin: e.pos, high };
  }
  if (shape === 'cube') {
    const size = area.size, half = size / 2;
    if (!(range > 0)) {
      if (G.dist(aim, e.pos) === 0) return null;
      const base = e.pos.z;
      const cap = FT * mapReach(s.map, G, e.pos, size / FT) + FT;
      return { hexes: G.band(e.pos, aim, front, Math.min(front + size, cap), Math.min(half, cap)), origin: e.pos, high: (t) => t.pos.z < base + size && t.pos.z + sizeOf(t).height > base };
    }
    const away = G.dist(aim, e.pos) === 0 ? { q: aim.q + 1, r: aim.r } : { q: 2 * aim.q - e.pos.q, r: 2 * aim.r - e.pos.r };
    const origin = { q: aim.q, r: aim.r, z: aimZ };
    const cap = FT * mapReach(s.map, G, aim, size / FT) + FT;
    return { hexes: G.band(aim, away, -FT / 2, Math.min(size - FT / 2, cap), Math.min(half, cap)), origin, high: (t) => t.pos.z < aimZ + size && t.pos.z + sizeOf(t).height > aimZ };
  }
  return null;
}

// Areas on squares (docs/specs/square-grid.md, Decision 6 and the S7 build notes): a square is in an
// area when its centre is inside the real shape; for a Sphere, a Cylinder and an Emanation the table
// rule `areaFill` may count squares as range is counted instead. What starts from the creature
// starts from its whole space, so a Large or bigger caster is measured from all its squares:
//   cone      its point of origin is the middle of the caster's space (a Medium caster's own square's
//             centre), toward the centre of the square aimed at; the caster's space is not in it.
//   line      from the edge of the caster's space where the aim leaves it, `size` feet long and
//             `width` wide, along the line from the middle of its space to the square aimed at.
//   cube      square to the grid, `size` feet a side. From Self: outside the caster's space and
//             touching it, the block that lies most nearly toward the aim. With a range: the block
//             that has the square aimed at on its side and lies most nearly away from the caster.
//   sphere, cylinder   centred on the centre of the square aimed at, which is in it.
//   emanation the squares round the caster's space, which is not in it.
// Heights are as on hexes (within `size` up or down, or the shape's own height). `high(t, f)` takes
// the square `f` of `t` that is in the area, so a big creature counts by the part that is in it;
// `from` are the squares a wall must not stand between: the caster's own for what starts from it.
export const AREA_FILLS = ['round', 'grid'];
function squareLayout(s, e, area, range, aim, toward) {
  const n = area.size / FT, shape = area.shape, fill = s.settings?.areaFill ?? 'round', G = gridOf(s.map);
  const own = footprint(e, e.pos, G), box = boxOf(own), mid = boxMiddle(box);
  const within = (o) => (t) => rise(t.pos.z - o.z) <= n;
  // On squares what a clipped area keeps is every square within the map's reach whatever the fill: the radius or length is cut
  // to about twice that reach (squares are tested by their distance in a straight line, up to 1.42 times the count).
  const cut = (reach) => (reach === Infinity ? Infinity : 2 * reach + 3);
  if (shape === 'emanation') return { hexes: squareAround(box, Math.min(n, cut(mapReachBox(s.map, box, n))), fill), origin: e.pos, high: within(e.pos), from: own };
  if (!aim) return null;
  const aimZ = aim.z ?? landing(s.map, aim, e.pos.z)?.z ?? e.pos.z;
  const aimed = 2 * aim.q !== mid[0] || 2 * aim.r !== mid[1];
  const capFt = (c) => FT * cut(mapReach(s.map, G, c, area.size / FT));
  if (shape === 'cone') return aimed ? { hexes: squareCone(mid, aim, Math.min(area.size, capFt({ q: Math.floor(mid[0] / 2), r: Math.floor(mid[1] / 2) })), box), origin: e.pos, high: within(e.pos), from: own } : null;
  if (shape === 'sphere' || shape === 'cylinder') {
    const origin = { q: aim.q, r: aim.r, z: aimZ }, tall = area.height ?? area.size;
    const high = shape === 'cylinder' ? (t) => t.pos.z > origin.z - FT / 2 && t.pos.z <= origin.z + tall : within(origin);
    return { hexes: squareDisc(aim, Math.min(n, cut(mapReach(s.map, G, aim, n))), fill), origin, high, from: [origin] };
  }
  if (shape === 'line' && area.placed) {
    const dir = toward ?? across(G, e.pos, aim), cells = area.size / FT, ahead = Math.ceil((cells - 1) / 2), behind = cells - 1 - ahead, tall = area.height ?? FT, half = (area.width ?? FT) / 2;
    if (dir.q === aim.q && dir.r === aim.r) return null;
    const here = [2 * aim.q, 2 * aim.r], cell = { q0: aim.q, q1: aim.q, r0: aim.r, r1: aim.r }, back = { q: 2 * aim.q - dir.q, r: 2 * aim.r - dir.r }, origin = { q: aim.q, r: aim.r, z: aimZ };
    const hexes = [{ q: aim.q, r: aim.r }, ...squareStrip(here, dir, cell, ahead * FT, half), ...squareStrip(here, back, cell, behind * FT, half)];
    return { hexes, origin, high: (t) => t.pos.z < aimZ + tall && t.pos.z + sizeOf(t).height > aimZ, from: [origin] };
  }
  if (shape === 'line') {
    if (range > 0 || !aimed) return null;
    const flat = squareAlong(mid, aim, aim), slope = flat > 0 ? (aimZ - e.pos.z) / flat : 0;
    const length = area.size / Math.hypot(1, slope), half = (area.width ?? FT) / 2;
    const high = (t, f) => { const z = e.pos.z + slope * squareAlong(mid, aim, f); return z + half > t.pos.z && z - half < t.pos.z + sizeOf(t).height; };
    const cap = capFt({ q: Math.floor(mid[0] / 2), r: Math.floor(mid[1] / 2) });
    return { hexes: squareStrip(mid, aim, box, Math.min(length, cap), Math.min(half, cap)), origin: e.pos, high, from: own };
  }
  if (shape === 'cube') {
    const size = area.size, side = size / FT;
    if (!Number.isInteger(side) || side < 1) return null;
    if (side > CUBE_AIM_MAX / FT) return null;                   // aimable() hands a larger one to the DM; this is only a guard
    if (!(range > 0)) {
      if (!aimed) return null;
      const base = e.pos.z, touches = (b) => b.q0 <= box.q1 + 1 && b.q1 >= box.q0 - 1 && b.r0 <= box.r1 + 1 && b.r1 >= box.r0 - 1;
      const apart = (b) => b.q0 > box.q1 || b.q1 < box.q0 || b.r0 > box.r1 || b.r1 < box.r0;
      const hexes = squareBlock(mid, [2 * aim.q - mid[0], 2 * aim.r - mid[1]], side, box.q0 - side, box.q1 + 1, box.r0 - side, box.r1 + 1, (b) => touches(b) && apart(b));
      return hexes && { hexes, origin: e.pos, high: (t) => t.pos.z < base + size && t.pos.z + sizeOf(t).height > base, from: own };
    }
    const at = [2 * aim.q, 2 * aim.r], away = aimed ? [at[0] - mid[0], at[1] - mid[1]] : [1, 0];
    const onSide = (b) => aim.q === b.q0 || aim.q === b.q1 || aim.r === b.r0 || aim.r === b.r1;
    const origin = { q: aim.q, r: aim.r, z: aimZ };
    const hexes = squareBlock(at, away, side, aim.q - side + 1, aim.q, aim.r - side + 1, aim.r, onSide);
    return hexes && { hexes, origin, high: (t) => t.pos.z < aimZ + size && t.pos.z + sizeOf(t).height > aimZ, from: [origin] };
  }
  return null;
}
// The range an area is aimed within: a spell's range, or an action's `area.range`.
const areaRange = (sp) => (typeof sp.range === 'number' ? sp.range : sp.area?.range ?? 0);

// Hexes an area would cover if aimed at `aim` (for the UI's highlight and the AI).
// `sp` is a spell profile or { area, range? }.
export function areaHexes(s, e, sp, aim, toward) {
  if (!sp.area) return [];
  const l = layout(s, e, sp.area, areaRange(sp), aim, toward);
  return l ? l.hexes.filter((h) => hasColumn(s.map, h)) : [];
}

// Could this action run enough work to meet the ceiling (effects.js, WORK)? apply() keeps a copy of the game before
// such an action, so that one that does pass the ceiling is refused with nothing changed. A guess from the content,
// counting every branch and every creature at the table: it errs on the side of "yes" (a copy costs a little time and
// changes nothing), and for what it cannot read it says yes. What it does not look at (a lasting zone's later turns, an
// object's trigger, a reaction) is stopped by the count itself, with a `manual` event, if it ever meets the ceiling.
export function mayBeHeavy(s, a) {
  try {
    let load = null, per = 1;
    if (a.type === 'cast') {
      const sp = typeof a.spell === 'string' && Object.hasOwn(SPELLS, a.spell) ? SPELLS[a.spell] : null;
      if (!sp) return false;
      const def = sp.def;
      // As scaled for the slot it would be cast at (dice and repeats added by a higher slot or by level, at the most the caster could have).
      const slot = Number.isInteger(a.slot) ? Math.min(9, Math.max(def.level, a.slot)) : def.level;
      load = loadOf(scaleSteps(def, 20, slot).steps);
      per = def.target?.area ? living(s).length : Math.max(1, targetCount(def, 20, slot));
    } else if (a.type === 'act') {
      const e = typeof a.actor === 'string' && Object.hasOwn(s.entities, a.actor) ? s.entities[a.actor] : null;
      const def = e?.actions?.find((x) => x.id === a.action);
      if (!def || def.multiattack) return false;
      load = loadOf(def.effects);
      const t = def.target ?? {};
      per = t.area ? living(s).length : Math.max(1, t.creature?.count ?? 1);
    } else if (a.type === 'use' || a.type === 'feature') {
      return 'copy';       // an item's effect, a feature's, an object's: not read from here, so the copy is taken (a few ms for a rare action)
    } else return false;
    return load.steps * per > WORK.steps / 4 || load.dice * per > WORK.dice / 4;
  } catch {
    return true;
  }
}

// ---------- what a player's aim may name and have judged (DEBT T188, #1416; used by casting.js, `carryPlan` and the shaped walls, DEBT W103) ----------
// A position a player may name or have judged, for every aimed handler here but Flaming Sphere's roll (which has `sentCell`, below): the position is held to what main held it to (`unseenAt`: the region of the
// tile under it is revealed) AND the tile the action reads there is one players are sent (`tileSent`: its region revealed and, under the light sight rule, made out by the party). The tile read is the one under the
// position (`under`, the tile `unseenAt` asks of: what a creature put there stands on or falls to, and what an area laid there lies on), and the one at its very height where that is another (`ground`: a floor
// under another level's water). A position with nothing under it is not seen: a player's map does not tell no ground from ground not yet seen (as the shaped walls and the sphere's roll hold). Asked before
// anything at the position is judged, so that a refusal says the same neutral words whatever the tile holds, and the game is the same to the byte. The DM is not held to it.
export function sentAt(s, pos) {
  const sf = under(s.map, pos), on = ground(s.map, pos);
  return !!sf && tileSent(s, sf.level.id, pos) && (!on || tileSent(s, on.level.id, pos));
}
// Every tile the fit of a body with its anchor at `to` is judged by: the anchor as `sentAt`, and in every cell of its footprint each surface of the column that the fit reads (world.js `airspace` and `fitsOn`:
// one in the body's own space, from less than 5 feet under its feet to below the top of its head; a floor at the height of its head or over it is read by nothing). So a floor of another level that players
// are not sent, inside the space named over ground they are sent, is not answered with "Nothing can stand there." (review of #1416). A cell of the footprint other than the anchor with no surface in that
// space is read by the one under it; with none under it, by any tile of the column (as `sentCell` reads a floor overhead). A Large creature is not judged by ground beside the place named that players are not sent.
export function sentFor(s, body, to) {
  if (!sentAt(s, to)) return false;
  const tall = sizeOf(body).height;
  return footprint(body, to, gridOf(s.map)).every((f, i) => {
    const column = surfaces(s.map, f), sent = (sf) => tileSent(s, sf.level.id, f);
    const read = column.filter((sf) => sf.z > to.z - FT && sf.z < to.z + tall);
    if (read.length || i === 0) return read.every(sent);
    const below = under(s.map, { q: f.q, r: f.r, z: to.z });
    return below ? sent(below) : column.some(sent);
  });
}
// A wall the caster shapes (docs/specs/rules-expansion.md, "Build notes: #1105"): a placed Line laid out as the cells of a `path` (Wind Wall) or as a ring round the space aimed at
// (Wall of Thorns, Wall of Fire). `form` is { path } (a list of { q, r }, the cast's own, already known to be a list of whole-number pairs) or { ring: true }, and `player` says
// the caster is a player's. Everything is checked here, before anything is changed. A player may name only cells the party has seen, and that is judged before the ground is,
// so a refusal says nothing of a place the party has not been to. The wall's cells are one cell thick; its height is the area's (a ring's own `ring.height` if it has one), from the
// surface at each cell. A player's cells are read on the tiles players are sent alone (`sentLanding`, DEBT W107, #1436): a cell needs some tile they are sent, and the surface the wall is laid on there is
// the one nearest the wall's height among those tiles, so a level they are not sent that is nearer that height (a balcony, a loft) neither refuses the wall nor lifts it. Returns the same
// { hexes, origin, high, from } as layout().
function shapedWall(s, e, name, area, aim, form) {
  const G = gridOf(s.map), square = G.kind === 'square', tall = form.ring ? area.ring.height ?? area.height ?? FT : area.height ?? FT;
  const flat = (c) => ({ q: c.q, r: c.r });
  let cells;
  if (form.path) {
    cells = form.path.map(flat);
    cells.length >= 1 || fail(`Name at least one space for ${name}.`);
    cells.length <= area.size / FT || fail(`${name} is up to ${area.size} feet long: at most ${area.size / FT} spaces.`);
    // a player cannot tell no ground from unseen ground (review of #1106), nor a tile the party has not made out from none (`sentLanding`: some tile of the column is one players are sent)
    if (form.player) for (const c of cells) if (!sentLanding(s, c, e.pos.z)) fail(`Pick a place the party has seen for ${name}.`);
    const seen = new Set();
    cells.forEach((c, i) => {
      seen.has(col(c)) && fail(`${name} cannot use the same space twice.`);
      seen.add(col(c));
      i === 0 || G.dist(cells[i - 1], c) === 1 || fail(`Each space of ${name} must be next to the one before it.`);
    });
  } else {
    const n = area.ring.size / (2 * FT);
    cells = G.range(aim, n).filter((c) => G.dist(aim, c) === n).map(flat);
    if (form.player) for (const c of cells) if (!sentLanding(s, c, aim.z ?? e.pos.z)) fail(`Pick a place the party has seen for ${name}: part of its ring would lie where the party has not been.`);      // the surface the ring is laid on is the one players are sent nearest the centre's height (below)
  }
  // `unsent`: a player's wall laid, in some cell, on another surface than the real map's nearest (a level players are not sent is nearer the height asked): the caller tells the DM alone.
  const zs = new Map(), read = (c, z) => (form.player ? sentLanding(s, c, z) : landing(s.map, c, z));
  let unsent = false;
  for (const c of cells) {
    const want = form.path ? e.pos.z : aim.z ?? e.pos.z, at = read(c, want);
    if (form.player && at && landing(s.map, c, want)?.z !== at.z) unsent = true;
    if (at && hasColumn(s.map, at)) zs.set(col(c), at.z);
    else if (form.path) fail("There's nothing there to stand on.");
  }
  const first = form.path ? cells[0] : aim, aimZ = zs.get(col(first)) ?? aim?.z ?? read(first, e.pos.z)?.z ?? e.pos.z;
  const origin = { q: first.q, r: first.r, z: aimZ };
  const high = (t, f) => (f ? [f] : footprint(t, t.pos, G)).some((c) => { const z = zs.get(col(c)); return z !== undefined && t.pos.z < z + tall && t.pos.z + sizeOf(t).height > z; });
  return { hexes: cells, origin, high, ...(square ? { from: [origin] } : {}), ...(unsent ? { unsent } : {}) };
}

// Who an area catches when `e` aims it at `hex`: { targets, hexes, origin }. See layout().
// `origin` is null when the area starts from `e` itself. `form` ({ path } or { ring: true }, with `player`) shapes a wall (shapedWall); the monster AI and every other caller leave it out and get the straight wall.
export function aimArea(s, e, name, area, range, hex0, toward, form) {
  // Several cubes the caster joins (Fire Storm, #1109): each is laid out and judged as a ranged cube of its own (range, and for a player the seen-ground rule), then each must touch another. Nothing lays a guessed cube: a counted area with no `cubes` is refused.
  if (area.count > 1) {
    form?.cubes || fail(`Name the cubes of ${name}.`);
    const one = { ...area, count: undefined }, G = gridOf(s.map), keys = new Set(), got = [], seen = new Set();
    for (const c of form.cubes) { seen.has(col(c)) && fail(`${name} cannot put two cubes at the same space.`); seen.add(col(c)); }
    const lays = form.cubes.map((c) => aimArea(s, e, name, one, range, c, undefined, { player: form.player }));
    lays.forEach((l, i) => lays.length === 1 || lays.some((m, j) => j !== i && l.hexes.some((h) => m.hexes.some((k) => G.dist(h, k) <= 1))) || fail(`Each cube of ${name} must touch another.`));
    const hexes = [], targets = [];
    for (const l of lays) {
      for (const h of l.hexes) if (!keys.has(key(h))) { keys.add(key(h)); hexes.push(h); }
      for (const t of l.targets) if (!got.includes(t)) { got.push(t); targets.push(t); }
    }
    const order = living(s);
    targets.sort((x, y) => order.indexOf(x) - order.indexOf(y));
    return { targets, hexes, origin: lays[0].origin, high: (t, f) => lays.some((l) => l.high(t, f)), ...(lays.some((l) => l.unsent) ? { unsent: true } : {}) };
  }
  const hex = form?.path ? form.path[0] : hex0;
  const shape = area.shape, fromSelf = shape === 'cone' || (shape === 'line' && !area.placed) || (shape === 'cube' && !(range > 0));
  // A player's shaped wall (or a cube of Fire Storm): an unseen or groundless first space (or ring centre; a player cannot tell the two apart) is refused before the range is measured from its ground (review
  // of #1106). It is read on the tiles players are sent alone (`sentLanding`, DEBT W107, #1436): the column needs some tile they are sent, and a tap with no height is read at the surface nearest the caster
  // among those tiles, for the range and for the layout, so a level they are not sent that is nearer the caster's height neither refuses the cast nor is what it is laid on.
  const tapped = form?.player && hex ? sentLanding(s, hex, hex.z ?? e.pos.z) : null;
  if (form?.player && hex && !tapped) fail(`Pick a place the party has seen for ${name}.`);
  const aim = tapped && hex.z === undefined && !form.path && !form.ring ? { ...hex, z: tapped.z } : hex;      // a cube's tap; a wall's cells are read in `shapedWall`
  // `unsent` (handed back): a player's cube or wall laid on another surface than the real map's nearest, for a level players are not sent is nearer the height asked. The caller tells the DM alone (#1436).
  const offTap = !!tapped && hex.z === undefined && landing(s.map, hex, e.pos.z)?.z !== tapped.z;      // the tap itself: a cube's point, a wall's first space, a ring's centre
  if (fromSelf) (hex && gridOf(s.map).dist(hex, e.pos) > 0) || fail(`Pick a direction for ${name}.`);
  else if (shape !== 'emanation') {
    hex || fail(`Pick where ${name} goes off.`);
    const at = hex.z !== undefined ? hex : (tapped ? { q: hex.q, r: hex.r, z: tapped.z } : landing(s.map, hex, e.pos.z)) ?? hex, G = gridOf(s.map);
    // On squares range is counted from the nearest of the caster's squares (SRD 1826-1829).
    const d = G.kind === 'square' ? Math.min(...footprint(e, e.pos, G).map((f) => gap(s, at, f))) : gap(s, at, e.pos);
    if (d * FT > range) fail(`That is ${ft(d)} away. ${name} reaches ${range} ft.`);
  }
  const l = ((form?.path || form?.ring) && shapedWall(s, e, name, area, hex, form)) || layout(s, e, area, range, aim, toward) || fail(`The engine cannot lay out ${name} there.`);
  const hexes = l.hexes.filter((h) => hasColumn(s.map, h)), keys = new Set(hexes.map(key)), origin = l.origin, G = gridOf(s.map);
  const targets = G.kind === 'square'
    ? living(s).filter((t) => (!area.exceptCaster || t.id !== e.id) && footprint(t, t.pos, G).some((f) => keys.has(col(f)) && l.high(t, f)) && footprint(t, t.pos, G).some((f) => l.from.some((o) => clear(s, o, f))))
    : living(s).filter((t) => (!area.exceptCaster || t.id !== e.id) && footprint(t, t.pos, G).some((f) => keys.has(col(f))) && l.high(t) && footprint(t, t.pos, G).some((f) => clear(s, origin, f)));      // a wall shelters what is behind it
  // `types` (Turn Undead: Undead only): a spell's area and a monster action's are held to it the same way, here.
  // `high(t, f)` is the area's own height test (a creature, or a stand-in with a position and a size, and for squares the cell `f` of it in the area).
  return { targets: area.types ? targets.filter((x) => area.types.includes(creatureType(x))) : targets, hexes, origin: origin === e.pos ? null : origin, high: l.high, ...(offTap || l.unsent ? { unsent: true } : {}) };
}

// ---------- a player's aim read on what players are sent (DEBT W104 and W103 (4), (5), #1432) ----------
// The map as players are sent its ground: every level with only the tiles players are sent (`tileSent`). With `walls`, the walls clipped to the sent tiles of their level (as view.js sends them) and
// only the objects that touch a sent tile, for a line judged on what players know of. What a player's aim may be refused for is read on this map, so that no refusal turns on a tile players are not
// sent (a balcony, a loft, a level in a room not revealed): it is the same whatever such a tile holds and whether it is there at all. Nothing is changed.
export function sentMap(s, walls = false) {
  const map = s.map, G = gridOf(map), rule = sightRule(s), levels = [], centres = new Map();
  for (const l of map.levels) {
    const tiles = {}, cs = [];
    for (const k in l.tiles) { const h = parse(k); if (tileSent(s, l.id, h, rule)) { tiles[k] = l.tiles[k]; if (walls) cs.push(G.center(h)); } }
    levels.push({ ...l, tiles });
    if (cs.length) centres.set(l.id, cs);
  }
  if (!walls) return { ...map, levels };
  const has = (lv, h) => !!levels.find((l) => l.id === lv)?.tiles[col(h)];
  return { ...map, levels,
    walls: map.walls.flatMap((w) => (centres.has(w.level) ? clipWall(w, centres.get(w.level), reachOf(G), G.kind === 'square' ? SQUARE_CLIP : 0) : [])),
    objects: map.objects.filter((o) => objectHexes(o, G).some((h) => has(o.level, h))) };
}
// ---------- why a move is too far (#1742, playtest PK1) ----------
// The map as players are sent it, for a way laid out on what the party knows: `sentMap` with its walls, and the objects as view-map.js sends them. A door not yet found (a hidden state that blocks
// movement and sight) is the piece of wall it passes for; any other object in a hidden state, and one the party has never seen, is left out; one out of the party's sight is where and as it was last
// seen (a door remembered open is open). Nothing here reads what players are not sent, so nothing worked out on it can tell them of it. Nothing is changed.
export function knownMap(s) {
  const map = s.map, G = gridOf(map), rooms = sightRule(s) === 'rooms', K = sentMap(s, true);
  const pv = rooms ? null : partyView(s), mem = rooms ? null : memoryOf(map), inView = (o) => rooms || pv.objects.has(o.id);
  const centres = new Map(K.levels.map((l) => [l.id, Object.keys(l.tiles).map((k) => G.center(parse(k)))]).filter(([, cs]) => cs.length));
  const walls = [...K.walls], objects = [];
  for (const o of map.objects) {
    const st = inView(o) ? o.state : mem.objects[o.id], def = objectDef(o)?.states[st ?? o.state], seg = objectSegment(o, G);
    if (def?.hidden) {
      if (seg && centres.has(o.level) && ['move', 'sight'].every((w) => def.blocks.includes(w))) walls.push(...clipWall({ id: o.id, level: o.level, kind: 'wall', a: seg[0], b: seg[1] }, centres.get(o.level), reachOf(G), G.kind === 'square' ? SQUARE_CLIP : 0));
      continue;
    }
    if (st === undefined || !def || !pileOpen(o)) continue;
    const as = inView(o) ? o : rememberedAs(map, o);
    if (objectHexes(as, G).some((h) => !!K.levels.find((l) => l.id === o.level)?.tiles[col(h)])) objects.push(as.state === st ? as : { ...as, state: st });
  }
  return { ...K, walls, objects };
}
// Is a wall or a door what puts the place `tk` out of `e`'s reach this turn, on the map `map`? Null if the place is in reach on that map, or out of reach with every wall and door of it taken away (it
// is simply too far). Else { what: 'door' | 'wall' | 'both', door, feet }: `door` is the one door whose opening alone would put the place in reach (if there is one), `feet` the length of the way round
// on that map (null if there is none within EXPLORE_BUDGET, or the creature's movement is not its own turn's). `s` is the game the refusal is judged in; a player's refusal is asked on `knownMap`, so
// the answer is one the player could work out from what they are sent, and never turns on a wall, a door or ground they are not (the caller leaves out the creatures the mover does not know of).
export function barredWay(s, e, tk, map) {
  const opts = { dive: true, through: true }, G = gridOf(map);
  const on = (m, st = s) => !!moveOptions({ ...st, map: m }, e, opts).get(tk)?.canStop;
  if (on(map)) return null;
  const door = (o) => !!objectSegment(o, G) && objectBlocks(o, 'move'), doors = map.objects.filter(door);
  const noDoors = { ...map, objects: map.objects.filter((o) => !door(o)) };
  const what = doors.length && on(noDoors) ? 'door' : map.walls.length && on({ ...map, walls: [] }) ? 'wall' : doors.length && map.walls.length && on({ ...noDoors, walls: [] }) ? 'both' : null;
  if (!what) return null;
  const one = what === 'door' ? doors.find((d) => on({ ...map, objects: map.objects.filter((o) => o !== d) })) ?? null : null;
  let feet = null;
  const enc = s.encounter, bud = enc && turnBudget(s, e);
  if (bud) {
    const far = { ...bud, move: EXPLORE_BUDGET, dashes: -1 }, st = { ...s, map, encounter: { ...enc, turn: enc.order.findIndex((o) => o.id === e.id), budget: far } };
    const n = turnBudget(st, e) === far ? moveOptions(st, e, opts).get(tk) : null;
    if (n?.canStop) feet = Math.ceil(n.cost - EPS_FT);
  }
  return { what, door: one, feet };
}
// The place on the surface of the column of `h` nearest the height `z`, among the surfaces players are sent: how a player's tap is read (`landing` on what they are sent). Null if they are sent no tile
// of the column (no ground and ground not yet seen are one to a player).
export function sentLanding(s, h, z) {
  let best = null;
  for (const sf of surfaces(s.map, h)) if (tileSent(s, sf.level.id, h) && (!best || Math.abs(sf.z - z) < Math.abs(best.z - z))) best = sf;
  return best ? { q: h.q, r: h.r, z: best.z } : null;
}
// Does `t` stand where players are sent the ground? The surface under each cell of its space, at its height (what it stands on, or would fall to), is a tile players are sent. A creature on a balcony or
// in a loft the party has not made out (or a level in a room not revealed) is not, whatever the party knows of it. A cell with nothing under it is read by any tile of its column.
export function standsSent(s, t) {
  if (!t.pos) return true;
  const z = t.pos.z ?? 0;
  return footprint(t, t.pos, gridOf(s.map)).every((f) => {
    const below = under(s.map, { q: f.q, r: f.r, z }), sent = (sf) => tileSent(s, sf.level.id, f);
    return below ? sent(below) : surfaces(s.map, f).some(sent);
  });
}
// Of the creatures a player's area catches (`targets`), those that stand where players are not sent the ground (`standsSent`). They are left out of what the area does, and the DM alone is told
// (`leftOutText`): catching one, or refusing the area for its sake, would tell the players that something they have not made out is there (DEBT W104).
export const offSent = (s, targets) => targets.filter((t) => !standsSent(s, t));
export const leftOutText = (name, off) => `${name}: ${off.map((t) => t.name).join(', ')} ${off.length === 1 ? 'stands' : 'stand'} in the area on ground the party has not made out, so the engine left ${off.length === 1 ? 'it' : 'them'} out (catching ${off.length === 1 ? 'it' : 'them'}, or refusing the area, would tell the players something is there). The DM decides whether ${off.length === 1 ? 'it is' : 'they are'} caught and applies it by hand.`;

// The creatures a spell or action aimed at creatures goes to: `a.targets` (a list of ids) or
// `a.target` (one). At most `most`; one creature more than once only for rays, darts and beams
// (`repeat`); each within `range` feet with nothing solid between; a harmful one not at its own
// user; with `within`, each after the first that near the first (Chain Lightning).
// "A creature you can see" (`target.creature.see`, Compulsion, Mass Suggestion; docs/specs/rules-expansion.md, "Build notes: a creature you can see"): the spell named `name` and cast as `a.spell` asks that each target be seen by the caster.
const seenOnly = (name, a) => !!a && typeof a.spell === 'string' && Object.hasOwn(SPELLS, a.spell) && SPELLS[a.spell].name === name && SPELLS[a.spell].def.target?.creature?.see === true;
// Does `e` see `t` as such a spell asks? A party caster's sight is read by the light the party knows of alone (`lightSources` with `party`): a torch a hidden creature carries must not decide whether a creature the party knows of is
// seen, or the refusal would tell the players that creature is there (DEBT T396). The DM and a creature of the DM's side are judged on all of it.
export const seenTarget = (s, e, t) => canSee(s, e, t, e.side === 'party' ? { sources: lightSources(s, { party: true }) } : undefined) !== 'no';
export function creatures(s, e, name, { range, harmful, repeat, within, most, spell = false, dead = false, ctx = null }, a) {
  const ids = a.targets !== undefined ? a.targets : a.target !== undefined ? [a.target] : [];
  (Array.isArray(ids) && ids.length > 0) || fail(`Pick a target for ${name}.`);
  ids.length <= most || fail(`${name} has ${most === 1 ? 'one target' : `${most} targets`}.`);
  if (!repeat && new Set(ids).size !== ids.length) fail(`${name} can't target the same creature twice.`);
  const out = ids.map((id) => ent(s, id));
  for (const t of out) {
    t.melded && t.id !== e.id && fail('No such creature.');      // merged with stone (Meld into Stone): nothing is there to name, and the refusal says what it says for an id that is no creature
    if (dead) bodyFor(s, t, name);
    else !t.dead || fail(`${t.name} is dead.`);
    if (harmful && t.id === e.id) fail(`${name} needs another target.`);
    const d = apart(s, e, t);
    if (d * FT > range) fail(`${t.name} is ${ft(d)} away. ${name} reaches ${spell && range === 5 ? 'touch (5 ft)' : range + ' ft'}.`);
    walled(s, e, t, ctx);
    // "That you can see": a target the caster cannot see is refused, before anything is spent. A player names only creatures the party knows of (`apply()` refuses any other as "No such creature." before a handler runs), and the
    // words name the caster and that target alone, so the refusal tells the party nothing it does not know.
    if (spell && seenOnly(name, a) && t.id !== e.id && !seenTarget(s, e, t)) fail(`${e.name} can't see ${t.name}: ${name} needs a creature the caster can see.`);
  }
  if (within) for (const t of out.slice(1)) apart(s, out[0], t) * FT <= within || fail(`${t.name} is more than ${within} ft from ${out[0].name}.`);
  return out;
}

// Who a teleport carries (a `bring` on a teleport step: Dimension Door's one willing creature, Teleport's eight; docs/specs/rules-expansion.md, "Build notes: #1083"), checked when the spell is cast, before
// anything is spent. `ids` are the creatures the cast names (its `targets`), `w` is the step's `bring` (`count`, `within`, `size`), `to` the space the caster arrives in. Each must be willing (`willing`, shared.js: one the casting player controls, or for the DM one on the caster's side; and able to act), within `w.within` feet of the caster, not dead, and no larger than `w.size` ('caster': its own size). Each is given the nearest space around the destination that fits it and
// that no creature the caster's side knows of stands in, no further from it than `w.within` feet, the first found on each ring: a creature the side does not know of is never counted, so that neither a refusal nor
// where the companion goes tells a player something is there (resolve.js `carry` settles a space that turns out taken). A space for each is needed: with none, the DM's cast is refused; a player's is not, and the ids of those
// with none are put in `left` (only spaces whose tiles players are sent are asked, and a refusal could tell what is unseen: DEBT W103 (3)). Returns [{ id, at }]; nothing is changed.
export function carryPlan(s, e, name, w, ids, to, player = false, left = []) {
  if (ids === undefined || ids === null || (Array.isArray(ids) && !ids.length)) return [];
  Array.isArray(ids) || fail(`Pick who ${name} brings.`);
  to || fail(`Name the destination to bring someone with ${name}.`);
  ids.length <= w.count || fail(`${name} brings ${w.count === 1 ? 'one creature' : `up to ${w.count} creatures`}.`);
  new Set(ids).size === ids.length || fail(`${name} can't bring the same creature twice.`);
  const ents = ids.map((id) => ent(s, id));
  for (const c of ents) c.id !== e.id || fail(`${e.name} goes without being named.`);
  const comps = creatures(s, e, name, { range: w.within, harmful: false, most: w.count }, { targets: ids }), G = gridOf(s.map);
  const top = w.size === 'caster' ? e.size : w.size, order = Object.keys(SIZES);
  for (const c of comps) {
    willing(s, e, c, player) || fail(`${c.name} is not willing to go with ${e.name}${player ? ': only a creature you control may be brought' : ''}.`);
    (c.hp > 0 && !incapacitated(c)) || fail(`${c.name} cannot be willing: it is unconscious or incapacitated.`);
    if (top && order.indexOf(c.size ?? 'medium') > order.indexOf(top)) fail(`${c.name} is too large for ${name} to bring${w.size === 'caster' ? ` (no larger than ${e.name})` : ` (${w.size} or smaller)`}.`);
  }
  const knows = (o) => !hiddenFrom(o, e) && !(e.side === 'party' && (o.hidden || unknown(s, o)));
  const going = new Set([e.id, ...comps.map((c) => c.id)]), out = [], rings = Math.max(1, Math.floor(w.within / FT));
  const body = (c, at) => ({ c, at });
  const placed = [body(e, to)];
  for (const c of comps) {
    let at = null;
    for (let n = 1; n <= rings && !at; n++) for (const h of G.range(to, n).filter((x) => G.dist(x, to) === n)) {
      const p = landing(s.map, h, to.z);
      if (!p || Math.abs(p.z - to.z) > STEP_MAX || (player && !sentFor(s, c, p)) || roomAt(s, c, p)) continue;      // for a player, only a space whose tiles players are sent (`sentFor`, as the caster's own is): ground the party has not made out is not asked, as nothing there is told (DEBT W103 (3))
      if (placed.some((x) => overlapAt(x.c, x.at, c, p, G))) continue;
      if (living(s).some((o) => !going.has(o.id) && knows(o) && overlapAt(o, o.pos, c, p, G))) continue;
      at = p; break;
    }
    // A player's cast with no such space for a companion is not refused (what makes one fit or not may stand on ground not sent): it goes, and the companion is left for the DM (`left`, which casting.js tells the DM alone).
    if (!at && player) { left.push(c.id); continue; }
    at || fail(`There is no room beside the destination for ${c.name}.`);
    placed.push(body(c, at)); out.push({ id: c.id, at });
  }
  return out;
}

// A spell aimed at the dead (`target.creature.dead`, Revivify) takes a creature that is dead and has a body: not one that is up, not one that vanished
// (the DM's hidden switch), not one nothing is left of (`remains`: dust or a statue). A body lies under whoever stands over it (the dead fill no space):
// brought back there, two creatures would fill one space, so it is refused as the DM's `setHp` refuses it. Nothing is changed by a refusal.
export function bodyFor(s, t, name) {
  t.dead || fail(`${name} is aimed at a creature that has died, and ${t.name} has not.`);
  !t.vanished || fail(`${t.name} is gone: there is no body.`);
  !t.remains || fail(`Nothing is left of ${t.name} but ${t.remains === 'dust' ? 'dust' : 'a frozen statue'}: there is no body to bring back.`);
  const G = gridOf(s.map), over = living(s).find((o) => o.id !== t.id && overlapAt(o, o.pos, t, t.pos, G));
  !over || fail(`${over.name} stands where ${t.name}'s body lies: move one of them first.`);
}

// Creature ids a given attack, action, spell or class feature could legally target right now (range, cover, and for a feature all that its action judges).
// `feature` (with `mode`, the mode id of a feature that has modes): the ids the `feature` action (engine/features.js) would not refuse as a target, from the same checks (`aimFeature`, `poolAim`).
export function targetsFor(s, e, { attack, spell, action, feature, mode }) {
  if (feature !== undefined) return featureTargets(s, e, feature, mode);
  const out = [];
  const def = action ?? (attack && e.actions?.find((x) => x.id === attack && !x.multiattack)?.id);
  let far = null;
  if (def) { try { far = actionProfile(e.actions.find((x) => x.id === def)).far; } catch (err) { if (!(err instanceof TypeError)) throw err; } }      // an action with neither reach nor range reaches no one (#421)
  const bodies = !def && !attack && spell && SPELLS[spell]?.dead;       // a spell aimed at the dead: bodies, not the living
  for (const t of bodies ? Object.values(s.entities).filter((x) => x.dead && !x.vanished && !x.remains) : living(s)) {
    if (!unblocked(s, e, t)) continue;
    const d = apart(s, e, t) * FT;
    if (def) { if (far !== undefined && far !== null && t.id !== e.id && d <= far) out.push(t.id); }
    else if (attack) {
      const atk = e.attacks.find((a) => a.id === attack);
      if (t.id !== e.id && d <= (atk.type === 'melee' ? atk.reach : atk.range[1])) out.push(t.id);
    } else {
      const sp = SPELLS[spell];
      if (sp.aim !== 'creature') continue;
      const reach = rangeAt(sp.def, e.level);       // grown by character level, where the spell says so (Spare the Dying)
      if (sp.def.target?.creature?.see === true && t.id !== e.id && !seenTarget(s, e, t)) continue;       // a spell aimed at "a creature you can see"
      if (sp.harmful ? t.id !== e.id && d <= reach : d <= reach) out.push(t.id);
    }
  }
  return out;
}

// What aims a class feature's action: the mode's own target where it has one (a Breath Weapon's Cone or Line; `{ near }` alone is not one), else the action's (engine/features.js, and `featureTargets` below).
export const featureAimAt = (act, mode) => mode?.target && typeof mode.target === 'object' && !('near' in mode.target) ? mode.target : act.target;
// A feature aimed at one or more creatures: `aimAction` (reach or range, a wall, an Antilife Shell, a creature that is dead or merged with stone, one the actor must hold), and in a fight only a creature
// in it. `fighting` is whether the actor is in the fight. Refuses with a sentence; the `feature` handler and `featureTargets` both ask it.
export function aimFeature(s, e, name, target, effects, a, fighting) {
  const aimed = aimAction(s, e, { name, target, effects }, a);
  if (aimed.targets && fighting) for (const t of aimed.targets) inFight(s, t.id) || fail(`${t.name} is outside the battle.`);
  return aimed;
}
// A pool of healing (Lay On Hands) used on `t`: not dead, and in reach (5 ft unless the action says) with no wall between, unless it is the user. Returns `t`.
export function poolAim(s, e, act, t, ctx = null) {
  !t.dead || fail(`${t.name} is dead.`);
  if (t.id !== e.id) { apart(s, e, t) * FT <= (act.target.creature.reach ?? 5) || fail(`${t.name} is out of reach.`); walled(s, e, t, ctx); }
  return t;
}
// The creatures a class feature (`e.feats` entry `feature`) may be aimed at now, by what the `feature` action judges of its target: nothing is spent, changed or told. A feature with no creature to aim at
// (a form, an extra action, a self or area one) lists none, and so does a mode that is not the feature's. A refusal is a RuleError, which here only leaves the creature out.
function featureTargets(s, e, id, modeId) {
  const act = (e.feats ?? []).find((x) => x.id === id)?.action;
  if (!act || act.gain || act.form) return [];
  const mode = act.modes && modeId !== undefined ? act.modes.find((m) => m.id === modeId) : null;
  if (act.modes && modeId !== undefined && !mode) return [];
  const aimAt = featureAimAt(act, mode), fighting = !!s.encounter && inFight(s, e.id), out = [];
  if (!act.pool && !aimAt?.creature) return [];
  for (const t of living(s)) {
    try { if (act.pool) poolAim(s, e, act, t); else aimFeature(s, e, id, aimAt, mode ? mode.effects : act.effects, { target: t.id }, fighting); out.push(t.id); }
    catch (err) { if (!(err instanceof RuleError) || err instanceof DiceError) throw err; }
  }
  return out;
}

// Who or what an action is aimed at: { targets, hexes, origin }. `targets` is null for an area
// the engine cannot lay out (a line, a cube), which the DM then applies.
// An action that may be aimed only at a creature the actor holds (`target.creature.held`, #1620, DEBT T359: the Chuul's Paralyzing Tentacles, "one creature Grappled by the chuul"):
// why it can't be aimed at `targets` ('' if it can). It reads the same judgement a modifier does (`target.grappledBySelf`, modifiers.js): who holds whom is on the held creature's Grappled condition.
// A Grappled condition with no holds listed (one the DM put on) cannot be judged, so the action is not run on it and the refusal says the DM applies it by hand (#1628, DEBT T363); the condition is not accepted as a hold, as it names no grappler. The sentence names only the actor and the target,
// both creatures the sender has already named, never who else holds the target, so it tells nothing the sender has not been shown. The monster AI asks this too, through `partRefusal`.
export function heldRefusal(s, e, def, targets) {
  if (!def.target?.creature?.held || !targets) return '';
  const t = targets.find((x) => judge('target.grappledBySelf', { attacker: e, target: x }, s) !== true);
  if (!t) return '';
  // Grappled with no holds listed (the DM put it on; DEBT T363, #1628): said so, as the DM's to apply by hand. The condition is one a player is sent (`visible`), and the sentence names the target and the actor only.
  if (t.cond?.grappled && grapplersOf(t) === null) return `${t.name} is Grappled by a hold the engine does not keep, so it cannot tell whether ${e.name} holds it: ${def.name} works only on a creature ${e.name} holds. The DM applies it by hand.`;
  return `${t.name} is not Grappled by ${e.name}: ${def.name} works only on a creature ${e.name} holds.`;
}
export function aimAction(s, e, def, a, all = false, ctx = null) {
  const t = def.target;
  if (t.self) return { targets: [e], hexes: null, origin: null };
  if (t.creature) {
    const c = t.creature, far = c.reach ?? c.range?.[1];
    // An action that says neither how far it reaches nor how far it shoots cannot be aimed (the linter refuses one; a saved game or an
    // entry that skipped the gate may hold it): refused with a sentence, never thrown, and nothing is changed.
    if (!(far > 0)) fail(`${e.name}'s ${def.name} says neither how far it reaches nor how far it shoots, so it cannot be aimed at anyone. The DM can apply it by hand.`);
    for (const id of a.targets ?? [a.target]) { const x = ent(s, id); !x.dead || fail(`${x.name} is already dead.`); }
    const targets = creatures(s, e, def.name, { range: far, harmful: true, repeat: c.repeat, within: c.within, most: c.count ?? 1 }, a);
    if (c.reach !== undefined) for (const x of targets) { const why = shellRefusal(s, e, x, c.reach); if (why) fail(why); }      // Antilife Shell: no 5-foot reaching through it
    { const why = heldRefusal(s, e, def, targets); if (why) fail(why); }
    return { targets, hexes: null, origin: null };
  }
  if (actionProfile(def).aim !== 'area') return { targets: null, hexes: null, origin: null };
  const aimed = aimArea(s, e, def.name, t.area, t.area.range ?? 0, a.hex);          // `types` is applied inside
  // `choose`: up to so many of those the area catches, the creature's pick (as a spell's: casting.js); with `all` (who would be caught: the
  // AI and the screen ask this) every one caught is listed, for the pick to be made from. A player picks only among creatures the party is told of
  // (`unknown`, #136): one it is not told of is never offered, never counted for the refusal, and not affected by the pick; the DM sees all.
  if (t.area.choose && !all) aimed.targets = pickCaught(e, def.name, ctx && ctx.role !== 'dm' ? aimed.targets.filter((x) => !unknown(s, x)) : aimed.targets, a.targets, t.area.choose);
  return aimed;
}
// Of the creatures an area catches, those its user picks (an area with `choose`): `ids`, or all of them if that is no more than may be picked.
function pickCaught(e, name, caught, ids, most) {
  if (ids === undefined) {
    caught.length <= most || fail(`${name} affects up to ${most} creatures of ${e.name}'s choice in the area. Pick them (\`targets\`).`);
    return caught;
  }
  (Array.isArray(ids) && ids.length > 0 && ids.length <= most && new Set(ids).size === ids.length && ids.every((id) => typeof id === 'string')) || fail(`${name} affects up to ${most} different creatures.`);
  return ids.map((id) => caught.find((x) => x.id === id) || fail(`That creature is not in the area of ${name}.`));
}
// A spell that needs a target wearing no armour (`noArmour` on its profile: Mage Armor, "a willing creature who isn't wearing armor"; #1564, docs/specs/rules-expansion.md, "Build notes: Mage Armor on a creature in armor")
// is refused, before anything is spent, for a built character the engine knows to wear armour: a creature of kind `pc` whose `armour` is set and is not 'none' (what `ends: { on: 'armour' }` reads, sheets.js `donned`), and not in a form.
// A creature whose armour the engine does not know (a monster, a hand-typed creature, one in a form) is not refused: the cast goes through and the DM is told (rolls.js `modifier`).
// A player is refused only for a creature of the party, whose `armour` the player is sent (view-fields.js): for any other creature the refusal would tell more than the view holds, so the cast is made as for any creature and the DM alone is told.
// A creature the party does not know of never gets here (apply() refuses its id as "No such creature." first), so the sentence never depends on one.
export function armourRefusal(t, name, player) {
  if (t.kind !== 'pc' || t.form || !t.armour || t.armour === 'none') return null;
  if (player && t.side !== 'party') return null;
  return `${t.name} is wearing armor: ${name} needs a willing creature who isn't.`;
}
// A creature's type: a pack monster's, else a character's (Humanoid). Null for one the engine cannot tell.
export const creatureType = (e) => e.type ?? CONTENT.monsters[e.tpl]?.type ?? (e.kind === 'pc' ? 'humanoid' : null);

// Antilife Shell (terrain `shell`; docs/specs/rules-expansion.md, "Build notes: wave 3b part 1"): the shells that bind creature `e`. Constructs and Undead are not bound; a creature
// whose type the engine cannot tell is (the DM lets it through if it is one). The caster is not bound by its own. A shell whose caster the party does not know of (hidden,
// hiding, or not seen) binds nobody: a refusal would tell the players something stands there, as a bare cell would not, so the DM judges it (the cast told the DM so).
export const shellSeen = (s, c) => !c.hidden && !c.hiding && !unknown(s, c);
lendCasterSight(shellSeen);
export function shellsFor(s, e) {
  if (!shellsOf(s).length || ['construct', 'undead'].includes(creatureType(e))) return [];
  return shellsOf(s).filter((fx) => { const c = s.entities[fx.terrain.follows]; return c.id !== e.id && shellSeen(s, c); });
}
// Magic Circle (a zone with `ward`; docs/specs/rules-expansion.md, "Build notes: wave 5 part 3"): the circles that bar creature `e` from crossing. A creature of the party is barred only by a circle the party can know of: one whose caster
// they know of (as a shell's, `shellSeen`) or whose caster is gone. A refusal, or a stop at the edge, by a circle the players were never shown would tell them something is there; the cast told the DM so, and the DM judges it.
// A creature the DM plays is barred by every circle (a refusal goes to the DM alone).
export function circlesFor(s, e) {
  return wardsBinding(s, e);
}
// Wind Wall (zone.wind; docs/specs/rules-expansion.md, "Build notes: Wind Wall's barrier"): "Small or smaller flying creatures or objects can't pass through the wall ... Creatures in gaseous form can't pass through it."
// A creature is in gaseous form while a Gaseous Form effect has a part on it that has not ended; the potion is a manual item and has no effect to read (DEBT T144).
export const gaseous = (s, e) => effectsOf(s).some((fx) => fx.spell === 'gaseous-form' && fx.parts.some((p) => p.target === e.id && !p.ended));
// The walls (zones.js `windGauges`: every wall that stands, whoever cast it) that bar creature `e` from entering, and why: `gas` it is in gaseous form, `small` it is Small or smaller and can fly now (`flies`: awake, not Prone, held by nothing).
// Null if no wall stands or none can bar it.
export function windBinds(s, e, only) {
  const walls = only ?? windGauges(s);
  if (!walls.length || !e?.pos) return null;
  const gas = gaseous(s, e), small = SIZE_ORDER.indexOf(e.size ?? 'medium') <= SIZE_ORDER.indexOf('small') && flies(s, e);
  return gas || small ? { walls, gas, small } : null;
}
// Would a step of `e` from `from` to `to` take it into a shell from outside (a creature already inside is not pushed out, and may move within it)?
export const shelledStep = (s, e, from, to, shells = shellsFor(s, e)) => shells.some((fx) => !inShell(s, fx, e, from) && inShell(s, fx, e, to));
// Is a melee attack of `reach` feet from `a` at `t` through a shell: one of them inside it, the other outside? The SRD lets an affected creature attack "with Ranged or Reach weapons through the barrier":
// a weapon with reach beyond 5 feet (a Reach weapon, an ogre's or troll's long reach) is let through; a 5-foot melee attack (a natural attack, or a weapon without Reach) is stopped.
export const shelledReach = (s, a, t, reach = 5) => reach <= 5 && shellsFor(s, a).some((fx) => inShell(s, fx, a) !== inShell(s, fx, t));
export const shellRefusal = (s, a, t, reach = 5) => shelledReach(s, a, t, reach) ? `${t.name} is out of reach: Antilife Shell keeps ${a.name} from reaching through it.` : null;

// Who an area action would catch if aimed at `hex`, or null if it cannot be aimed there. For the AI and the UI.
export function areaTargets(s, e, def, hex) {
  // `aimAction` only measures and looks (it rolls no die, and a probe for the screen must not move the dice), so no dice refusal can be met here (#1418, T186 (1)).
  try { return aimAction(s, e, def, { hex }, true).targets; } catch (err) { if (err instanceof RuleError) return null; throw err; }
}

// ---------- walking together ----------
// A party member may follow another (`follow: id`). When the one in front walks, outside a
// fight, those behind walk after it in marching order (`march`, lowest first), each by its own
// way of moving, to the free place nearest behind the leader's path. When a fight breaks out,
// those who were following are brought up behind their leader before initiative is rolled.
export const KEEP_UP = 2;                   // cells: a follower stays this close to the one in front where the ground allows
export const CATCH_UP = 60;          // feet: the furthest from its leader a follower is brought up to when a fight starts
export const byMarch = (a, b) => (a.march ?? Infinity) - (b.march ?? Infinity);
// Whether `f` at `h` would be straight above or below `o`: a cell of each in common, at another height (#2180). A follower leaves that space to the one it follows, to surface or dive (or fly) into, when it can stand elsewhere.
export const overUnder = (s, f, h, o) => {
  if (!o?.pos || o.id === f.id || (h.z ?? 0) === (o.pos.z ?? 0)) return false;
  const G = gridOf(s.map), theirs = footprint(o, o.pos, G);
  return footprint(f, h, G).some((a) => theirs.some((b) => a.q === b.q && a.r === b.r));
};

// Is a place on `e`'s footing (#728)? For those who walk with it (a formation's places, keeping up in the column). It is when `e` could get
// there on foot with no climb (no face climbed up or down, no ladder or rope), not much further than it is, and it lies no steeper
// from `e` than stairs run (2.5 feet a cell). The foot of a ledge `e` has climbed, the ground under the balcony it stands on and the
// far side of a thin wall are close on the map and are not with it. Returns the test, for places given with their height.
// `ask` (#1894, `march`): `{ ceiling, columns }`, how far the search need go (the feet of cost past which no place can be on the footing, so the answer for each place asked is the same) and the columns kept by the caller.
// A place beyond the ceiling is told as not on the footing, as it is when it cannot be reached at all: ask only for places the ceiling covers.
export function footingOf(s, e, ask = {}) {
  const G = gridOf(s.map), flying = !ground(s.map, e.pos), reach = moveOptions(s, e, { ...(flying ? {} : { footing: true }), ...ask });
  // One in the air has no footing: as before #728, wherever it could get to counts, by column (those walking under it keep their places).
  const cost = new Map([[flying ? col(e.pos) : key(e.pos), 0]]), name = flying ? (h) => col(h) : key;
  for (const v of reach.values()) { const k = name(v.h), was = cost.get(k); if (was === undefined || v.cost < was) cost.set(k, v.cost); }
  const test = (h, more = null) => {
    // A place in the air (a follower that flies) is judged by the ground under it.
    const sf = flying || ground(s.map, h) ? null : under(s.map, h), at = sf ? { q: h.q, r: h.r, z: sf.z } : h;
    const d = G.dist(e.pos, at), c = Math.min(cost.get(name(at)) ?? Infinity, more ?? Infinity);
    return c <= 2 * FT * (d + KEEP_UP) && (flying || Math.abs(at.z - e.pos.z) <= STEP_FREE * Math.max(1, d));
  };
  return Object.assign(test, { reach });
}

// How far (feet of cost) a search for the footing of `front` need go for `march`: it asks of a place only when a follower standing there is within KEEP_UP of it, and a place is on the footing only up to 2 x FT x (its distance
// from `front` + KEEP_UP), so no place it asks of costs more than that of the farthest it can be. The distance of the anchors is at most KEEP_UP and what the two creatures reach from their anchors (their nearest parts are
// KEEP_UP apart at most, and the grid's distance is never more than the measure `apartAt` takes); one more FT, because a square search clamps what it spends at its ceiling, and a clamped place must still cost more than the test allows.
export const footingCeiling = (s, front) => {
  const G = gridOf(s.map);
  const reaches = (x) => Math.max(0, ...shapeOf(x, G).map(([dq, dr]) => G.dist({ q: 0, r: 0 }, { q: dq, r: dr })));
  const span = Math.max(0, ...living(s).filter((x) => x.follow).map(reaches));
  return 2 * FT * (KEEP_UP + reaches(front) + span + KEEP_UP) + FT;
};
export function unfollow(s, e, ev, why = null, extra = null) {
  const leader = e.follow;
  delete e.follow;
  const sl = s.entities[leader]?.formation?.slots;                     // its place in a held or custom formation goes with it (#303)
  if (sl) delete sl[e.id];
  ev.push({ type: 'follow', id: e.id, leader: null, was: leader, ...(why ? { why } : {}), ...(extra ?? {}) });
}
// Why a follower is left behind on a walk or as a fight starts (#1766): each cause its own `why`, in the one `follow` event players are sent as it stands (view-events.js AS_IS), so
// nothing here may name what the party does not know. `perilous` is what `perilOf` said of the places it could have stopped at (null if none was barred): a hazard is named (`hazard`)
// only when players are told of it, else the way is only "dangerous". The cause is judged in this order: it could not move (down, or no way open to it: asleep, held, Speed 0), the way was barred, else it was too far.
export function keepUpWhy(f, ways, perilous) {
  if (!up(f) || ways.size === 0) return { why: 'not able to move' };
  if (perilous) return perilous.hazard ? { why: 'the way is perilous', extra: { hazard: perilous.hazard } } : { why: 'the way is dangerous' };
  return { why: 'too far to keep up' };
}

// What a trail knows of the cells added past its walk (`trailOf`; `along` reads it): where they begin, and the height they stand at (null for none).
const TAILS = new WeakMap();
// The line a column walks along: the leader's path from where it stands back to where it set
// off, then on the same way for a while, so that those at the back have somewhere to be.
// `path` runs from the leader backwards; `away` is a place the line leads away from if the path is one hex.
// `G` is the map's grid (hexes if not given), as for `along`.
export function trailOf(path, away = null, G = HEX) {
  const t = path.map((h) => ({ q: h.q, r: h.r }));
  // The cells added below are the line's guess, not a place anyone walked: they stand at the height the walk set off from (null when the path has none), and `along` holds them to it (#1797).
  TAILS.set(t, { from: t.length, z: path.at(-1)?.z ?? null });
  const a = t.length > 1 ? t.at(-2) : away, b = t.at(-1);
  if (!a) return t;
  const wa = G.toWorld(a), wb = G.toWorld(b);
  let dx = wb.x - wa.x, dz = wb.z - wa.z;
  const n = Math.hypot(dx, dz);
  if (!n) return t;
  dx /= n; dz /= n;
  for (let i = 0; i < 12; i++) {
    const last = t.at(-1), lw = G.toWorld(last);
    let best = null, most = -Infinity;
    for (const nb of G.neighbors(last)) {
      const w = G.toWorld(nb), p = (w.x - lw.x) * dx + (w.z - lw.z) * dz;
      if (p > most + 1e-9) { most = p; best = nb; }
    }
    t.push(best);
  }
  return t;
}
// How far a place is from the trail, and how far back along it. The cells of the trail past the walk's own cells (the line carried on, `trailOf`) are the walk's start's height and no other: a place
// a climb away from it (the ground above a cellar corridor, 30 feet up) is not on that line, however close it lies on the map (#1797). A place in the air is judged by the ground under it, as `footingOf`;
// a trail with no height to hold it to is read as ever. `s`: the game, for the ground under a place in the air; without it the place's own height is used.
export function along(trail, h, G = HEX, s = null) {
  const tail = TAILS.get(trail), tz = tail?.z ?? null, hz = tz === null || h.z === undefined ? null : s && !ground(s.map, h) ? under(s.map, h)?.z ?? h.z : h.z;
  const off = hz !== null && Math.abs(hz - tz) > STEP_MAX;
  let d = Infinity, i = 0;
  trail.forEach((p, j) => { if (off && j >= tail.from) return; const x = G.dist(p, h); if (x < d) { d = x; i = j; } });
  return { d, i };
}

// ---------- formations (#303) ----------
// A leader may keep a formation (`e.formation`): where each of those following it walks, as a slot
// in the leader's frame, `{ back, side }` in cells: `back` behind the leader along the way it faces,
// `side` to its right (positive) or left. The frame is the grid's direction of the leader's last step
// (6 on hexes, 8 on squares; on squares a diagonal frame is the square frame turned, so its cells are
// cells). `shape` is a preset whose slots are dealt in marching order as the party walks (`pairs`,
// `line`, `wedge`), `column` (no slots: the trail, as it always was), `held` (the shape the party
// stood in when the leader started leading) or `custom` (slots set by hand). `face` is the direction
// the leader last faced, an index into the grid's neighbours. Absent: the column.
export const SHAPES = ['column', 'pairs', 'line', 'wedge'];
export const SLOT_MAX = 12;                                    // cells: no slot further back or out than this
const ORIGIN = { q: 0, r: 0 };
const LINE = [0, 1, -1, 2];
// The slots a preset gives followers in marching order.
export function presetSlots(shape, ids) {
  const out = {};
  ids.forEach((id, i) => {
    const k = i + 1;
    if (shape === 'pairs') out[id] = { back: Math.floor(k / 2), side: k % 2 };
    else if (shape === 'line') out[id] = { back: Math.floor(k / 4), side: LINE[k % 4] };
    else if (shape === 'wedge') { const row = Math.floor(i / 2) + 1; out[id] = { back: row, side: i % 2 ? row : -row }; }
  });
  return out;
}
// The world offset of one step in direction `i` (an index into the grid's neighbours).
export function faceStep(G, i) {
  const o = G.toWorld(ORIGIN), n = G.toWorld(G.neighbors(ORIGIN)[i] ?? G.neighbors(ORIGIN)[0]);
  return { x: n.x - o.x, z: n.z - o.z };
}
// The grid direction nearest a world vector, or null for none.
export function faceOf(G, dx, dz) {
  if (!dx && !dz) return null;
  let best = null, most = -Infinity;
  G.neighbors(ORIGIN).forEach((_, i) => { const u = faceStep(G, i), p = (u.x * dx + u.z * dz) / Math.hypot(u.x, u.z); if (p > most + 1e-9) { most = p; best = i; } });
  return best;
}
// The way a walk faced at its end: its last step that went somewhere on the map (not only up or down).
export function walkFace(G, walked) {
  for (let i = walked.length - 1; i > 0; i--) {
    const a = G.toWorld(walked[i - 1]), b = G.toWorld(walked[i]), f = faceOf(G, b.x - a.x, b.z - a.z);
    if (f !== null) return f;
  }
  return null;
}
// The leader's frame: where it stands, the step ahead (`u`) and the step to its right (`v`), in world units.
export function frameOf(G, pos, face) {
  const u = faceStep(G, face), w = G.toWorld(pos);
  return { x: w.x, z: w.z, u, v: { x: -u.z, z: u.x } };
}
// Where a slot is, in world units, and where a position is, as a slot (unrounded), in a frame.
export const slotPoint = (F, sl) => ({ x: F.x - sl.back * F.u.x + sl.side * F.v.x, z: F.z - sl.back * F.u.z + sl.side * F.v.z });
export function slotOf(G, F, h) {
  const w = G.toWorld(h), dx = w.x - F.x, dz = w.z - F.z, uu = F.u.x ** 2 + F.u.z ** 2;
  return { back: -(dx * F.u.x + dz * F.u.z) / uu, side: (dx * F.v.x + dz * F.v.z) / uu };
}
const half = (x, lo, hi) => Math.min(hi, Math.max(lo, Math.round(x * 2) / 2)) || 0;
// The shape these followers stand in around the leader, as slots (to the half cell, never ahead of
// it: one standing ahead is taken as beside it). The leader faces the way it last walked, else away
// from the middle of those following.
export function captureSlots(G, leader, followers, face = null) {
  if (face === null) {
    const l = G.toWorld(leader.pos), ws = followers.map((f) => G.toWorld(f.pos));
    face = ws.length ? faceOf(G, l.x - ws.reduce((a, w) => a + w.x, 0) / ws.length, l.z - ws.reduce((a, w) => a + w.z, 0) / ws.length) : null;
    face ??= 0;
  }
  const F = frameOf(G, leader.pos, face), slots = {};
  for (const f of followers) { const sl = slotOf(G, F, f.pos); slots[f.id] = { back: half(sl.back, 0, SLOT_MAX), side: half(sl.side, -SLOT_MAX, SLOT_MAX) }; }
  return { face, slots };
}
// A formation as one sent it or a saved game holds it: a known shape, slots of numbers in range, a direction.
export function validFormation(f) {
  if (!f || typeof f !== 'object' || Array.isArray(f)) return false;
  if (![...SHAPES, 'held', 'custom'].includes(f.shape)) return false;
  if (f.face !== undefined && !(Number.isInteger(f.face) && f.face >= 0 && f.face < 8)) return false;
  if (f.slots === undefined) return f.shape !== 'held' && f.shape !== 'custom';
  if (!f.slots || typeof f.slots !== 'object' || Array.isArray(f.slots) || SHAPES.includes(f.shape)) return false;
  return Object.values(f.slots).every(validSlot);
}
export const validSlot = (sl) => !!sl && typeof sl === 'object' && !Array.isArray(sl) && Object.keys(sl).length === 2 &&
  [sl.back, sl.side].every((x) => typeof x === 'number' && Number.isInteger(x * 2)) && sl.back >= 0 && sl.back <= SLOT_MAX && Math.abs(sl.side) <= SLOT_MAX;
// The slots of those following `leader` directly, by its formation, or null to walk as the column:
// no formation, the column, or a held shape that is single file (a column already, walked by the trail).
export function slotsFor(leader, followers) {
  const f = leader.formation;
  if (!f || f.shape === 'column') return null;
  let slots;
  if (SHAPES.includes(f.shape)) slots = presetSlots(f.shape, followers.map((x) => x.id));
  else { slots = {}; for (const x of followers) if (f.slots?.[x.id]) slots[x.id] = f.slots[x.id]; }
  const ids = Object.keys(slots);
  if (!ids.length || (f.shape === 'held' && ids.every((id) => slots[id].side === 0))) return null;
  return slots;
}

// Would a careful walker stop here? Not on a trap the party knows of that goes off on stepping there or
// coming near (as moveOptions keeps every way off a spotted trap), nor where a lasting zone the party
// knows of (its maker is not hidden from them) would take it in: Web, Spirit Guardians, Moonbeam. A
// trap or zone the party does not know of plays no part: it springs on a walk as on any walk.
export const peril = (s, f, h) => !!perilOf(s, f, h);
// `peril`, saying of what: { hazard } (the name players are told of the object, or a lasting effect), `hazard` null when players are not told of it (a trap in a place they have not seen); null for none (#1766).
export function perilOf(s, f, h) {
  const G = gridOf(s.map), far = measure(s, G), parts = footprint(f, h, G);
  for (const o of s.map.objects) {
    const def = objectDef(o);
    if (!def.triggers?.length || def.states[o.state]?.hidden || Math.abs(objectZ(s, o) - h.z) > STEP_MAX) continue;
    const near = Math.min(...parts.map((x) => far(x, o.at)));
    // A glyph's own distance and way of going off are the instance's (the cast's), not the definition's.
    const g = o.glyph;
    if (g) { if (g.on !== 'use' && def.triggers.some((t) => t.effects && t.from.includes(o.state)) && (g.on === 'enter' ? near === 0 : near * FT <= g.feet)) return { hazard: hazardName(s, o) }; continue; }
    if (def.triggers.some((t) => springs(s, o, t, f) && t.from.includes(o.state) && (t.who !== 'party' || f.side === 'party') && (t.on === 'enter' ? near === 0 : t.on !== 'leave' && near * FT <= t.feet))) return { hazard: hazardName(s, o) };
  }
  const there = { ...f, pos: h };
  const known = (o) => !!o && (o.side === 'party' || (!concealed(s.map, o, (c) => aloft(s, c)) && (sightRule(s) === 'rooms' || !unknown(s, o))));       // as view.js classifies it (its flight read from the state: #1513, DEBT T210)
  return zonesOf(s).some((fx) => known(s.entities[fx.source]) && (fx.zone.on ?? []).length > 0 && holds(s, fx, there) && !holds(s, fx, f)) ? { hazard: 'a lasting effect' } : null;
}
// A known hazard on the leader's trail between a follower and the one in front (a trap plate the leader went over, a zone it crossed): the way back to the column runs through it, and `moveOptions` runs no way across one,
// so a follower that cannot get through is told the way is perilous rather than that it was too far (#1766). Only a hazard the follower can walk up to counts: the trail cell on its own side of the hazard (or the hazard's
// cell) must be among the places it could reach (`reach`, its `moveOptions`), so a wall or a drop between them reads as too far, not as the hazard. { hazard } as `perilOf`, or null.
export function perilAlong(s, f, trail, frontI, G, reach) {
  const mine = along(trail, f.pos, G, s).i, lo = Math.min(mine, frontI), hi = Math.max(mine, frontI), toward = mine < frontI ? -1 : 1;
  const at = (i) => ({ ...trail[i], z: trail[i].z ?? f.pos.z });       // a trail cell has no height of its own: the follower's (`reach` is keyed by place, height and all)
  // The trail cell nearest the follower is on the way too when the follower stands beside it, not on it (a plate on the trail right next to it, between it and the one in front: #1797).
  const end = mine > frontI && G.dist(trail[mine], f.pos) > 0 ? hi + 1 : hi;
  for (let i = lo + 1; i < end; i++) {
    if (!(reach.has(key(at(i))) || i + toward === mine || reach.has(key(at(i + toward))))) continue;
    const pr = perilOf(s, f, at(i));
    if (pr) return pr;
  }
  return null;
}
const hazardName = (s, o) => ((sightRule(s) === 'rooms' ? objectShown(s.map, o) : objectKnown(s, o)) ? toldName(s, o) : null);
// E-P4: where `f` would stand in its leader's formation when a fight starts: the place nearest its slot's point (in the frame
// of the way the leader last faced), if it is one `catchUp` could use anyway (standable, in the arena, within CATCH_UP feet of
// the leader's walking), not ahead of the leader by more than half a cell, and free. It asks `moveOptions`, which knows every
// creature that stands, seen or not, so a place held by one the party cannot see is simply not free, as for any other
// occupant, and nothing is said. Null (today's trail) for no formation, no slot, no facing yet, a mount or its rider,
// or a follower that cannot walk (Grappled, Speed 0).
function formationPlace(s, f, leader, mine, theirs, arena) {
  const fm = leader.formation;
  if (!fm || fm.shape === 'column' || fm.face === undefined || mountOf(s, f) || riderOf(s, f) || f.cond?.grappled) return null;
  const members = living(s).filter((x) => x.side === 'party' && x.follow === leader.id && !draggedBy(s, x).length).sort(byMarch);
  const sl = slotsFor(leader, members)?.[f.id];
  if (!sl) return null;
  const G = gridOf(s.map), F = frameOf(G, leader.pos, fm.face), uu = F.u.x ** 2 + F.u.z ** 2, T = slotPoint(F, sl);
  const o0 = G.toWorld(ORIGIN), cell = Math.min(...G.neighbors(ORIGIN).map((n) => Math.hypot(G.toWorld(n).x - o0.x, G.toWorld(n).z - o0.z)));
  let best = null, bestKey = null;
  for (const [k, v] of mine) {
    if (!v.canStop || !arena[col(v.h)]) continue;
    const lc = theirs.get(k)?.cost;
    if (lc === undefined || lc > CATCH_UP || unseenAt(s.map, v.h)) continue;           // a place the party has not seen is no place for the shape: the trail, as if it were blocked (a place asked about, so `unseenAt`: #1449)
    if (lc > 2 * FT * (G.dist(leader.pos, v.h) + KEEP_UP) || peril(s, f, v.h)) continue;   // joined to the leader (no thin wall between) and no known trap or zone, as the walking layout asks
    const w = G.toWorld(v.h), d = Math.hypot(w.x - T.x, w.z - T.z) / cell, fwd = ((w.x - F.x) * F.u.x + (w.z - F.z) * F.u.z) / uu;
    if (d > 0.75 + 1e-9 || fwd > 0.5 + 1e-9) continue;
    const rank = [overUnder(s, f, v.h, leader) ? 1 : 0, d, fwd, Math.abs(v.h.z - f.pos.z), v.cost];
    if (!best || less(rank, bestKey)) { best = { k, v }; bestKey = rank; }
  }
  return best;
}

// The place nearest behind `leader` that `f` could have walked to inside `arena`: its place in the leader's formation when that is
// free (E-P4), else the nearest along the leader's trail. { best, mine } (`best` null when there is none; `mine` is f's walking options).
// `afoot`: the leader is in a fight that is running, where its options are the rest of its turn's movement (none off its turn): its walking is
// then measured as it would be outside combat, which is what "could have walked to" means for a hero joining a fight in progress. The joiner's
// own walk is capped at CATCH_UP feet too (its options are an exploring creature's, EXPLORE_BUDGET, and the walk spends nothing of any turn).
function placeBehind(s, f, leader, arena, walked, foes, G, afoot = false, cap = Infinity) {
  const foe = foes.slice().sort((a, b) => G.dist(a.pos, leader.pos) - G.dist(b.pos, leader.pos))[0];
  const trail = trailOf(walked?.id === leader.id ? walked.path : [leader.pos], foe?.pos ?? null, G);
  const mine = moveOptions(s, f);
  let theirs;
  if (afoot && s.encounter) { const enc = s.encounter; s.encounter = null; try { theirs = moveOptions(s, leader); } finally { s.encounter = enc; } } else theirs = moveOptions(s, leader);
  let best = null, bestKey = null, perilous = null;
  let slot = formationPlace(s, f, leader, mine, theirs, arena);       // E-P4: its place in the party's shape, when that is free
  if (slot && afoot && slot.v.cost > CATCH_UP) slot = null;
  if (slot && slot.v.cost > cap) slot = null;
  if (slot) { best = slot; bestKey = null; }
  else for (const [k, v] of mine) {
    if (!v.canStop || !arena[col(v.h)]) continue;
    if (afoot && v.cost > CATCH_UP) continue;                               // a hero joining a fight in progress walks at most CATCH_UP feet itself
    if (v.cost > cap) continue;                                             // one closing up before a fight walks no further than its Speed (catchUp)
    const lc = theirs.get(k)?.cost;
    if (lc === undefined || lc > CATCH_UP) continue;
    const pr = perilOf(s, f, v.h);                                          // no known trap or lasting zone (Web, Moonbeam), as the formation's places; asked last (it reads every object), and the first one barred is what #1766 tells of
    if (pr) { perilous ??= pr; continue; }
    const at = along(trail, v.h, G, s), rank = [overUnder(s, f, v.h, leader) ? 1 : 0, at.d, at.i, lc, v.cost];
    if (!best || less(rank, bestKey)) { best = { k, v }; bestKey = rank; }
  }
  return { best, mine, perilous };
}

// A fight is starting in `arena`. Everyone who was following a party member in it, and is not in
// it already, is brought up to the nearest free place behind its leader that it could have walked
// to (a path exists, and the place is at most CATCH_UP feet of walking from the leader).
// `walked` is { id, path } for a leader whose walk started the fight: the path from where it stands back.
export function catchUp(s, arena, walked, ev) {
  const G = gridOf(s.map);
  const inArena = (e) => !!arena[col(e.pos)];
  const party = new Set(living(s).filter((e) => e.side === 'party' && inArena(e)).map((e) => e.id));
  const pending = living(s).filter((e) => e.follow && e.side === 'party' && !inArena(e) && !draggedBy(s, e).length).sort(byMarch);      // one that holds a creature does not follow or keep a place (Decision 6; march says so)
  const foes = living(s).filter((o) => o.side !== 'party' && inArena(o) && !o.hiding && !unseenCreature(s.map, o, (c) => aloft(s, c)));       // a creature that took the Hide action stays hidden through the fight start and sets no trail; one the DM hid is revealed as the fight starts, straight after, and is a visible blocker here; one somewhere not seen sets none either, asked of the creature as `startEncounter` asks (`unseenCreature`, #1449: a foe flying over a loft not revealed sets the trail)
  // Arriving together (#1385): a walk that starts the fight stops the column where it is, so those following it who are already inside the arena may be a few cells behind (the
  // lockstep gives each one cell a tick, from a start in a bunch). Before Initiative is rolled each of them closes up behind the walker, as at the end of any walk, by at most its own Speed.
  // Only a walk does it (`walked`): a fight the DM or an attack starts finds the party where it stands. One that cannot (down, held, blocked, no gain) stays where it is, as before.
  const walking = new Set(walked ? [walked.id] : []);
  for (let grew = true; grew;) { grew = false; for (const x of living(s)) if (x.follow && x.side === 'party' && !walking.has(x.id) && walking.has(x.follow)) { walking.add(x.id); grew = true; } }
  const closing = walked ? living(s).filter((e) => e.follow && e.side === 'party' && e.id !== walked.id && walking.has(e.id) && inArena(e) && up(e) && !e.riding && !draggedBy(s, e).length).sort(byMarch) : [];
  for (;;) {
    const closer = closing.find((x) => G.dist(x.pos, s.entities[x.follow].pos) > KEEP_UP);
    if (closer) {
      closing.splice(closing.indexOf(closer), 1);
      const lead = s.entities[closer.follow];
      const { best, mine } = placeBehind(s, closer, lead, arena, walked, foes, G, false, speedOf(s, closer));
      if (!best || G.dist(best.v.h, lead.pos) >= G.dist(closer.pos, lead.pos) || best.k === key(closer.pos)) continue;
      closer.pos = best.v.h;
      ev.push({ type: 'moved', id: closer.id, path: route(mine, best.k).map((x) => x.h), caughtUp: true });
      const r = carry(s, closer);
      if (r) ev.push({ type: 'moved', id: r.id, path: route(mine, best.k).map((x) => x.h), caughtUp: true });
      lookAround(s, ev, r ? [closer, r] : [closer]);
      continue;
    }
    const f = pending.find((x) => party.has(x.follow));
    if (!f) return;
    pending.splice(pending.indexOf(f), 1);
    const leader = s.entities[f.follow];
    const { best, mine, perilous } = placeBehind(s, f, leader, arena, walked, foes, G);
    if (!best || !up(f)) { const k = keepUpWhy(f, mine, perilous); unfollow(s, f, ev, k.why, k.extra); continue; }
    f.pos = best.v.h;
    ev.push({ type: 'moved', id: f.id, path: route(mine, best.k).map((x) => x.h), caughtUp: true });
    const r = carry(s, f);                               // a mount brought up brings its rider
    if (r) ev.push({ type: 'moved', id: r.id, path: route(mine, best.k).map((x) => x.h), caughtUp: true });
    lookAround(s, ev, r ? [f, r] : [f]);
    party.add(f.id);
  }
}

// Why a hero is not brought into a fight, and what to do (#2051). Players are sent this note as it stands, so it names nothing the party does not know (a hazard is only "dangerous").
// Judged as `keepUpWhy` does: it could not act, then the way was barred, then no place in the fight is in its reach at all, else it was too far (the 60 ft rule: CATCH_UP). Every reason but the first
// ends in what the player can do: walk into the fight, which is the same as joining it.
function notBroughtIn(f, leader, ways, perilous, arena) {
  const walk = 'walk into the fight to join';
  if (!up(f)) return `${f.name} can't act, so can't be brought into the fight.`;
  if (!leader) return `${f.name} can't be brought in: nobody from the party is in the fight yet.`;
  if (perilous) return `${f.name} can't be brought in, the way is dangerous: ${walk}.`;
  if (![...ways.values()].some((v) => v.canStop && arena[col(v.h)])) return `${f.name} can't find a way into the fight from here: ${walk} once there is one.`;
  return `${f.name} is too far to be brought in: ${walk}.`;
}

// A fight is running and these party members stand outside it (`ids`, or all of them): each walks in to the nearest free place behind the
// party member in the fight that is closest to it, if it could have got there (as `catchUp`: a path, and at most CATCH_UP feet from that
// member, and at most CATCH_UP feet of its own walking), then joins and rolls Initiative as any creature arriving does (`joinEncounter`).
// One that cannot get in stays out and is told so. Returns { joined, refused }: the ids of each.
export function bringIn(s, ids, ev) {
  const arena = s.encounter.arena, G = gridOf(s.map), joined = [], refused = [];
  const foes = living(s).filter((o) => o.side !== 'party' && inFight(s, o.id) && !o.hidden && !o.hiding && !unseenCreature(s.map, o, (c) => aloft(s, c)));      // the foes the trail leads away from, as `catchUp` counts them (#1449; its flight read from the state, #1513)
  const out = living(s).filter((e) => e.side === 'party' && !inFight(s, e.id) && e.bond?.turn !== 'none' && !e.riding && !draggedBy(s, e).length && (ids ? ids.includes(e.id) : up(e))).sort(byMarch);      // one named that cannot act is told so; unnamed, the fallen are left be
  for (const f of out) {
    const near = living(s).filter((e) => e.side === 'party' && inFight(s, e.id)).sort((a, b) => G.dist(a.pos, f.pos) - G.dist(b.pos, f.pos));
    const leader = near[0];
    const { best, mine, perilous } = leader && up(f) ? placeBehind(s, f, leader, arena, null, foes, G, true) : { best: null };
    if (!best) { ev.push({ type: 'note', id: f.id, why: 'joinFight', text: notBroughtIn(f, leader, mine, perilous, arena) }); refused.push(f.id); continue; }
    f.pos = best.v.h;
    const path = route(mine, best.k).map((x) => x.h);
    ev.push({ type: 'moved', id: f.id, path, caughtUp: true });
    const r = carry(s, f);
    if (r) ev.push({ type: 'moved', id: r.id, path, caughtUp: true });
    lookAround(s, ev, r ? [f, r] : [f]);
    joinEncounter(s, f, ev); joined.push(f.id);
    if (r && !inFight(s, r.id)) { joinEncounter(s, r, ev); joined.push(r.id); }
  }
  return { joined, refused };
}

