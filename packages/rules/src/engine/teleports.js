// Teleport and Word of Recall across the world (docs/specs/travel.md, Decision 9; build row W8, #2207). A cast that names a place of the atlas (`node`, and an `entry` or a `pin` of it), or that goes to the caster's
// sanctuary, takes the caster and those it names there by the arrival every other way of travelling has (`engine/travel.js`, `arrive` and `placeIn`).
//
//  - `planFar` checks the cast whole before anything is spent. A refusal says only what the caster knows: never whether the far place has been visited, is full, is false, or holds a creature.
//  - Teleport's dice are the step's (effects.js, `teleportRolled`): it leaves what came of them in `s.teleporting`, as a recall's cast does (`recall`), and nobody is moved while the cast still holds the map and its creatures.
//  - `takeFar`, called once after every action's handler (engine/crossing.js, `crossOver`), moves them, or tells the DM what the roll was and that nobody has been moved. `s.teleporting` is empty between actions.
//
// Out of a fight: when nobody of the party who can still fight stays, the fight ends and the table goes with them; when some stay, those who go leave the order and the fight goes on without them (`placeIn`, the table stays).
import { col, gridOf, key } from '../grid.js';
import { FT, under } from '../space.js';
import { unknown } from '../vision.js';
import { DiceError } from '../rng.js';
import { goingWith, isBattle, nodeOf, parkedOf, pinOf, placeName } from '../places.js';
import { hasWorld, knownOf, sigilsOf } from '../known.js';
import { dying, fail, fighters, inFight, living, partyOf, RuleError, up } from './shared.js';
import { creatures } from './world.js';
import { incapacitated } from '../modifiers.js';
import { outOfOrder } from './companionsteps.js';
import { advanceTurn, checkEnd, endEncounter, KIT } from './resolve.js';
import { arrive, landingSpots, placeIn } from './travel.js';
import { LINK_MINUTES, setSanctuary, spotNamed } from './knowing.js';

const own = (o, k) => !!o && typeof o === 'object' && typeof k === 'string' && Object.hasOwn(o, k);
const names = (list) => (list.length < 2 ? list[0] ?? '' : `${list.slice(0, -1).join(', ')} and ${list.at(-1)}`);
const stepOf = (def) => (def?.effects ?? []).find((st) => 'teleport' in st) ?? null;
export const isRecall = (def) => stepOf(def)?.teleport === 'sanctuary';
// The level a creature knows a place at (engine/knowing.js, FAMILIAR), as the row of the Teleportation Outcome table.
const ROWS = { very: 'very-familiar', casual: 'seen-casually', once: 'viewed-once-or-described', described: 'viewed-once-or-described' };

// The row of the table for `e` going to `entry` of `node`, or null when it does not know the place. A false destination is one whoever goes there; a sigil is good only for its own circle. A place the DM has told the
// players of (it is in their atlas) is one the party's creatures have had described to them.
export function familiarityOf(s, e, node, entry = null) {
  const w = s.world;
  if (Array.isArray(w?.falsePlaces) && w.falsePlaces.includes(node)) return 'false-destination';
  if (entry !== null && sigilsOf(s, e.id).some((g) => g.node === node && g.entry === entry)) return 'permanent-circle';
  const links = own(w?.links, e.id) && Array.isArray(w.links[e.id]) ? w.links[e.id] : [];
  if (links.some((x) => x?.node === node && s.clock - x.at <= LINK_MINUTES)) return 'linked-object';
  const f = own(w?.familiar, e.id) ? w.familiar[e.id] : null, level = own(f, node) ? f[node] : null;
  if (own(ROWS, level)) return ROWS[level];
  return e.side === 'party' && knownOf(s)?.nodes.includes(node) ? ROWS.described : null;
}

// Who goes: the caster, those the cast names (`targets`), and whoever goes with any of them on every way between places (a companion with its master, a mount with its rider). Willing is the party's side or a creature bonded
// to the caster (Decision 9); for anyone else, and for one that cannot say so, the DM's word is wanted, which the DM gives by casting it.
function travellers(s, e, name, w, a, dm) {
  const ids = a.targets ?? [];
  Array.isArray(ids) || fail(`Pick who ${name} brings.`);
  ids.length <= w.count || fail(`${name} brings up to ${w.count} creatures.`);
  if (ids.length) {
    !ids.includes(e.id) || fail(`${e.name} goes without being named.`);
    const holding = !!s.map?.holding;      // on an atlas picture or in a scene nobody stands anywhere that means anything: those at the same pin are near
    const list = creatures(s, e, name, { range: holding ? Infinity : w.within, harmful: false, most: w.count }, { targets: ids });
    for (const c of list) {
      !holding || pinOf(s, c.id) === pinOf(s, e.id) || fail(`${c.name} is not where ${e.name} is.`);
      if (dm) continue;
      c.side === 'party' || c.bond?.to === e.id || fail(`${c.name} does not go with ${e.name} unless the DM says it is willing. Ask the DM, who can cast it for you.`);
      up(c) && !incapacitated(c) || fail(`${c.name} cannot be willing: it is unconscious or incapacitated. Ask the DM, who can cast it for you.`);      // as within a map (world.js `carryPlan`)
    }
  }
  const g = goingWith(s.entities, [e.id, ...ids]);
  g.ids || fail(g.problem);
  g.ids.size - 1 <= w.count || fail(`${name} brings up to ${w.count} creatures, and ${g.ids.size - 1} would go, with the mounts and companions of those named.`);
  return [...g.ids];
}

// What a cast of a teleport spell does beyond the map it is cast on, or null where it does nothing of the kind (a Teleport that names no place, or a table with no world: the DM's, as ever). Checked before anything is
// spent. { kind: 'go', row?, node, entry, pin, at, ids } | { kind: 'designate', to } | { kind: 'none' }.
export function planFar(s, e, sp, a, ctx) {
  const step = stepOf(sp.def), dm = ctx.role === 'dm';
  if (!step) return null;
  const recall = step.teleport === 'sanctuary', world = hasWorld(s);
  a.designate === undefined || (recall && typeof a.designate === 'boolean') || fail(recall ? '"designate" is true, to make this place the sanctuary, or left out.' : `${sp.name} makes no sanctuary.`);
  if (recall) {
    if (!world) return null;
    a.node === undefined || fail(`${sp.name} goes to the sanctuary and nowhere else: name no place.`);
  } else {
    if (a.node === undefined || step.node !== true) return null;
    world || fail('This table has no world: there is no place to name.');
    a.hex === undefined || fail(`Name a place of the world or a space on this map for ${sp.name}, not both.`);
  }
  (typeof s.place === 'string' && nodeOf(s, s.place)) || fail(`The map in play is not a place of the world, and ${sp.name} goes from one to another. Add it as a place first.`);
  if (recall && a.designate) {
    !s.journey || fail('Nobody can make a sanctuary on the road.');
    const pin = pinOf(s, e.id);
    return { kind: 'designate', to: { node: s.place, ...(!s.map.holding ? { at: { q: e.pos.q, r: e.pos.r, z: e.pos.z ?? 0, level: under(s.map, e.pos)?.level.id ?? s.map.levels[0].id } } : pin ? { pin } : {}) } };
  }
  const kept = recall && own(s.world.sanctuary, e.id) ? s.world.sanctuary[e.id] : null;
  if (recall && !(kept && nodeOf(s, kept.node))) return { kind: 'none' };
  const ids = travellers(s, e, sp.name, step.bring ?? { count: 0, within: FT }, a, dm);
  if (s.journey) Object.values(s.entities).every((x) => x.side !== 'party' || x.dead || ids.includes(x.id)) || fail('The party is on a journey: everyone goes together, or the DM ends it first.');
  if (recall) return { kind: 'go', node: kept.node, entry: kept.entry ?? null, pin: kept.pin ?? null, at: kept.at ?? null, ids };
  typeof a.node === 'string' && a.node !== '@road' && nodeOf(s, a.node) || fail(`There is no place "${String(a.node).slice(0, 60)}" in this world.`);
  const spot = spotNamed(s, a.node, a);
  a.node !== s.place || nodeOf(s, a.node).kind === 'nav' || fail(`${e.name} is at ${placeName(s, a.node)}: name a space on this map instead.`);
  // No entry named, and the caster knows the sigil of a circle there: that is where it aims.
  const entry = spot.entry ?? (isBattle(nodeOf(s, a.node)) ? sigilsOf(s, e.id).find((g) => g.node === a.node)?.entry : null) ?? null;
  const row = dm && a.choice !== undefined ? a.choice : familiarityOf(s, e, a.node, entry);
  row || fail(`${e.name} does not know that place.${dm ? ' Say how well it does for this casting, or show the players the place in the atlas.' : ''}`);
  return { kind: 'go', row, node: a.node, entry, pin: spot.pin ?? null, at: null, ids };
}

// The cast has run and was not countered: a sanctuary is made, nothing happens for want of one, or the caster is on its way (moved by `takeFar`). A Teleport's own way was left by its dice.
export function recall(s, e, name, plan, ev) {
  if (plan.kind === 'designate') {
    setSanctuary(s, e, plan.to);
    ev.push({ type: 'note', id: e.id, why: 'teleport', text: `${e.name} makes this place the sanctuary of its ${name}` });
  } else if (plan.kind === 'none') {
    ev.push({ type: 'note', id: e.id, why: 'teleport', text: `${name} has no effect: ${e.name} has made no sanctuary` });
    ev.push({ type: 'manual', actor: e.id, name, partial: true, text: `${e.name} has no sanctuary, so the spell did nothing and its slot is spent. Casting it at a place makes one there (designate), or you set one in the atlas.` });
  } else s.teleporting = { ...plan, by: e.id, name };
}

const COMPASS = { east: [1, 0], southeast: [1, 1], south: [0, 1], southwest: [-1, 1], west: [-1, 0], northwest: [-1, -1], north: [0, -1], northeast: [1, -1] };
// The pins nearest the spot `miles` in the direction `dir` from the place gone for, on the map above it, where that map has a scale: what the DM may choose from. '' where the numbers do not say.
function nearText(s, f) {
  const here = nodeOf(s, f.node), nav = f.pin ? here : nodeOf(s, here?.parent);
  const per = typeof nav?.miles === 'number' ? nav.miles : typeof nav?.feet === 'number' ? nav.feet / 5280 : 0;      // miles for each 100 pixels
  const pins = (nav?.pins ?? []).filter((p) => Array.isArray(p?.at)), from = pins.find((p) => (f.pin ? p.id === f.pin : p.to === f.node));
  if (!from || !(per > 0)) return '';
  const [x, y] = COMPASS[f.dir], n = Math.hypot(x, y), px = (f.miles / per) * 100, to = [from.at[0] + (x / n) * px, from.at[1] + (y / n) * px];
  const near = pins.filter((p) => p !== from).map((p) => ({ p, d: (Math.hypot(p.at[0] - to[0], p.at[1] - to[1]) / 100) * per })).sort((a, b) => a.d - b.d).slice(0, 3);
  return near.length ? ` On ${placeName(s, nav.id)} the pins nearest that spot are ${names(near.map((x) => `${x.p.name ?? x.p.id} (${Math.max(1, Math.round(x.d))} miles from it)`))}.` : '';
}

// ---------- after the action ----------
export function takeFar(s, ev, ctx) {
  const f = s.teleporting;
  delete s.teleporting;
  if (!f) return;
  const ids = f.ids.filter((id) => own(s.entities, id)), e = own(s.entities, f.by) ? s.entities[f.by] : null;
  if (!e || !ids.length) return;
  const all = names(ids.map((id) => s.entities[id].name)), place = placeName(s, f.node), tell = (text) => ev.push({ type: 'manual', actor: e.id, name: f.name, partial: true, text });
  const row = f.row ? `${f.name} to ${place} (${f.row.replace(/-/g, ' ')})` : `${f.name} to ${place}`;
  const hurt = f.mishaps ? ` ${f.mishaps === 1 ? 'A Mishap' : `${f.mishaps} Mishaps`} first: each traveller took 3d10 Force damage${f.mishaps === 1 ? '' : ' each time'}, rolled for each.` : '';
  if (f.outcome && f.outcome !== 'on') {
    const send = `Nobody has been moved: ${s.encounter ? 'end the fight, then ' : ''}send ${all} to where you say they are (go to a place with those who went, or add a place for it).`;
    ev.push({ type: 'note', id: e.id, why: 'teleport', text: `${e.name}'s ${f.name} goes astray: this is not where they meant to be. The DM says where they are` });
    if (f.outcome === 'mishap') return tell(`${row}: ${f.mishaps} Mishaps in a row.${hurt} The engine stops there; you decide what becomes of it. ${send}`);
    if (f.outcome === 'similar') return tell(`${row}: Similar Area.${hurt} They appear in the closest place that looks or feels like it. ${send}`);
    return tell(`${row}: Off Target.${hurt} They appear ${f.miles} miles ${f.dir} of it.${nearText(s, f)} ${send}`);
  }
  if (f.row) tell(`${row}: On Target.${hurt}`);
  // What stands in the way of an arrival, or that something does, is the DM's to know; the players are told that they are still here.
  const notYet = () => { if (!unknown(s, e)) ev.push({ type: 'note', id: e.id, why: 'teleport', text: `${e.name}'s ${f.name} has not taken anyone anywhere yet: the DM settles it` }); };
  const node = nodeOf(s, f.node), here = f.node === s.place, party = ids.some((id) => s.entities[id].side === 'party');
  try {
    if (here && !s.map.holding) return sameMap(s, e, ids, f, ev);
    const map = isBattle(node) && !here && !parkedOf(s, f.node) && typeof ctx?.nodeMap === 'function' ? ctx.nodeMap(f.node) : undefined, lent = map === undefined ? {} : { map };
    const from = s.place, stays = s.encounter ? staying(s, ids) : [];
    if (here || !party || stays.length) {
      // Nobody can see a creature the party does not know of leave the order, and its place there would tell them something was: the DM's.
      if (s.encounter && ids.some((id) => inFight(s, id) && unknown(s, s.entities[id]))) { notYet(); return tell(`${all} would be gone to ${place}, and the party does not know of ${ids.length > 1 ? 'all of them' : e.name}: the engine takes nobody unseen out of a fight. End the fight, then place ${ids.length > 1 ? 'them' : 'it'} there.`); }
      let turn = false;
      const known = ids.map((id) => s.entities[id]).filter((x) => x.side !== 'party' && !unknown(s, x));
      placeIn(s, { who: ids, node: f.node, entry: f.at ? null : f.entry, pin: f.pin }, ctx, ev, { ...lent, at: f.at, leave: (going) => { turn = leaveFight(s, going); } });
      if (here) ev.push({ type: 'jumped', node: f.node, pin: f.pin, name: (node.pins ?? []).find((p) => p.id === f.pin)?.name ?? place, from: null, ids, minutes: 0, by: 'spell' });
      else for (const x of known) ev.push({ type: 'vanished', id: x.id, name: x.name, why: 'teleport', seen: true });      // the players see it go, not where
      if (!here && party) ev.push({ type: 'arrived', node: f.node, name: place, from, ids });
      if (s.encounter) checkEnd(s, ev);
      if (s.encounter && turn) advanceTurn(s, ev);
    } else arrive(s, lent, ev, { to: f.node, ids, entry: f.at ? null : f.entry, pin: f.pin, at: f.at, portal: true, leaving: true, drop: !!nodeOf(s, from)?.site, ctx });
  } catch (err) {
    // As for a portal's crossing (crossing.js, `through`): what stands in the way there is the DM's to know. Dice `roll` will not throw go on up, and the game is put back.
    if (!(err instanceof RuleError) || err instanceof DiceError) throw err;
    notYet();
    tell(`${all} could not be taken to ${place}: ${err.message} They stay where they were. Send them there when that is settled.`);
  }
}
// Those who go are out of the fight, as one it is over for: true if it was the turn of one of them.
function leaveFight(s, ids) {
  let turn = false;
  if (!s.encounter) return turn;
  for (const id of ids) {
    const x = s.entities[id];
    if (!x) continue;
    if (outOfOrder(s, x)) turn = true;
    delete x.cond?.dodging; delete x.cond?.disengaged; delete x.away; x.reactionUsed = false;
  }
  return turn;
}
// Word of Recall within the sanctuary's own map: each to the nearest free space to the spot (a creature the caster's side does not know of is not counted: resolve.js `teleport` shares its space and tells the DM).
function sameMap(s, e, ids, f, ev) {
  const taken = new Set(living(s).filter((x) => !ids.includes(x.id) && !(e.side === 'party' && unknown(s, x))).map((x) => key(x.pos)));
  const r = landingSpots(s.map, ids.length, f.entry, f.at, taken);
  r.spots || fail(r.problem);
  const step = { teleport: 'sanctuary', name: f.name }, rest = ids.filter((id) => id !== e.id);
  const was = key(e.pos);
  KIT.teleport(s, e, step, r.spots[0], ev, true);
  if (key(e.pos) === was && was !== key(r.spots[0])) return;        // stopped (a Magic Circle, Hallow): nobody goes, and that was told
  KIT.bringAlong(s, e, step, rest.map((id, i) => ({ c: s.entities[id], at: r.spots[i + 1] })), ev);
  const party = ids.map((id) => s.entities[id]).filter((x) => x.side === 'party').map((x) => x.name);
  if (e.side === 'party') ev.push({ type: 'note', id: e.id, why: 'teleport', text: `${names(party)} ${party.length > 1 ? 'arrive' : 'arrives'} at the sanctuary of ${e.name}` });
  outOfArena(s, ids, f.name, ev);
}
// Those a sanctuary on the same map set down beyond the arena of the fight they were in are out of it, as those who go to another place are: the arena is locked, so they could do nothing there on their turns (a Teleport to
// a space beyond the arena is refused when it is cast, as Dimension Door is: world.js `roomAt`). They may walk
// back in, which joins it again (movement.js). When nobody of the party who is up or dying is left in it, it ends.
function outOfArena(s, ids, name, ev) {
  if (!s.encounter) return;
  const out = ids.filter((id) => own(s.entities, id) && inFight(s, id) && !s.encounter.arena[col(s.entities[id].pos)]), going = out.filter((id) => !unknown(s, s.entities[id]));
  for (const id of out) if (!going.includes(id)) ev.push({ type: 'manual', actor: null, name, partial: true, text: `${s.entities[id].name} teleported out of the arena, and the party does not know of it: the engine leaves it in the order, so that the players learn nothing.` });
  if (!going.length) return;
  const left = going.map((id) => s.entities[id]).filter((x) => x.side === 'party');
  if (left.length) ev.push({ type: 'note', id: left[0].id, why: 'teleport', text: `${names(left.map((x) => x.name))} ${left.length > 1 ? 'are' : 'is'} out of the fight` });
  if (left.length && !staying(s, going).length) return endEncounter(s, ev, 'ended');
  const turn = leaveFight(s, going);
  checkEnd(s, ev);
  if (s.encounter && turn) advanceTurn(s, ev);
}
// The party's creatures who are up or dying and stay in the fight when `ids` go.
const staying = (s, ids) => partyOf(fighters(s).filter((x) => !ids.includes(x.id))).filter((x) => x.side === 'party' && (up(x) || dying(x)));
