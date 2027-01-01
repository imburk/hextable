// Places of a world (engine.js; docs/specs/travel.md, Decisions 1, 4 and 5; build row W2, V1): one place in play,
// the others parked as they were left. loadMap { node } (through engine/dm.js), enter, leave, goTo, forgetPlace,
// keepPlace, resetPlace, nodeAdd and place { node } (through engine/dm.js). The state's fields and the pure parts
// (arrivals, who goes with whom, what becomes of an effect, stale places) are in places.js.
//
// `jump` goes between the pins of the navigation node in play (W5; its times are travelrules.js). Every action here is the DM's, but `jump`, `enter` and `leave` on a navigation node are a
// player's too for their own characters, under the table rule `atlasMoves` (`mayMove`). Each is refused in a fight, and checks everything before it changes anything.
import { effectsOf, endEffect, LEAVING, MOST_MINUTES, tick } from '../durations.js';
import { holdingMap, lintMap, migrateMap } from '../map.js';
import { gridOf, key } from '../grid.js';
import { MONSTERS } from '../content/index.js';
import { fightMap, STOCK_MAPS } from '../content/maps/index.js';
import { noteRuns } from '../todo.js';
import { concealed, overlapAt, regionAt, under } from '../space.js';
import {
  arrivalSpots, battleRecord, CAP_TEXT, crossedBattles, crossedRecord, depthOf, effectFate, emptyWorld, goingWith, idFrom, isBattle, marchOrder, moduleOfId, NODE_KINDS, nodeIdFor,
  nodeOf, parkedBattles, parkedOf, pinOf, placeName, newRecord, setPin, ROAD, STALE_CHOICES, staleQuestion, TRAVEL_LIMITS, foldParked, isFolded, PREPARED, unfold,
} from '../places.js';
import { FOE_COUNT, indexProblem, lintRoute, madeKey, playedMap, WORLD_LIMITS } from '../worldpack.js';
import { knownOf, NO_SUCH_PLACE, playerNode, playerPin, showPlace as makeKnown, showRoute as routeKnown, sigilsOf, sigilText } from '../known.js';
import { DAY_MINUTES, routeMinutes, routesBetween, scaleMinutes } from '../travelrules.js';
import { endRoadScene } from '../scenes.js';
import { roll, RuleError } from '../rng.js';
import { sightRule, unknown } from '../vision.js';
import { able, ARENA_RADIUS, control, controllerOf, endRest, ent, fail, up } from './shared.js';
import { aloft, lookAround, nearObject, objectOf, placeCreature, revealRegion, unfollow } from './world.js';
import { makeEntity } from './sheets.js';
import { dawn } from './rests.js';
import { deathSavesOver } from './rolls.js';
import { endEncounter, endHold, startEncounter } from './resolve.js';
import { carryEdits, JOURNEY_WHERE, routeName, sameMap } from './atlasedit.js';
import { cameTo, carryKnowing, creatureAnywhere, forgetKnowing, pruneKnowing } from './knowing.js';

// The DM's refusal while a journey is under way says where it is ended (#2367).
export const JOURNEY_ON = `The party is on a journey: end it first ${JOURNEY_WHERE}.`;
// The place in play and every parked one, each as a state `ownerOf` can read (#2367): a hero left in another place is still their player's.
export const partyPlaces = (s) => [s, ...Object.entries(s.parked ?? {}).filter(([id]) => id !== s.place).map(([, r]) => ({ entities: r?.entities ?? {} }))];
const dmOnly = (ctx, what) => ctx.role === 'dm' || fail(`Only the DM can ${what}.`);
const noFight = (s) => !s.encounter || fail('Nobody can go anywhere in the middle of a fight.');
const own = (o, k) => !!o && typeof o === 'object' && typeof k === 'string' && Object.hasOwn(o, k);

// A map document that came with an action (the first visit of a battle node, a reset): brought up to date and linted,
// as `loadMap` checks one.
function readMap(doc) {
  let map;
  try { map = migrateMap(structuredClone(doc)); } catch { fail("That map can't be used. It is not a map document."); }
  const problems = lintMap(map);
  problems.length === 0 || fail(`That map can't be used. ${problems[0]}`);
  !map.holding || fail("That map can't be used. It is marked as a holding map, which is the engine's own.");
  return map;
}
// The map of a place of a module's world is that module's map (docs/specs/adventure-module.md, A11): marked `from: '<alias>/<map>'`, as `stage { begin }` marks the one it
// loads, so that the module's encounters are staged on it and its notes are read on it whichever way the party came. DM-only, as on any map.
function moduleMap(id, node, map) {
  if (moduleOfId(id) !== null && typeof node?.map === 'string' && moduleOfId(node.map) === moduleOfId(id)) map.from = node.map;
  return map;
}
// The party has come to a place of a module's world: the campaign's record of that module says so, as it does when `stage { begin }` takes them there. A retired module
// stays retired.
function moduleEntered(s, to, node) {
  const alias = moduleOfId(to), rec = alias !== null && own(s.campaign?.modules, alias) ? s.campaign.modules[alias] : null;
  if (!rec || !isBattle(node) || typeof node.map !== 'string' || moduleOfId(node.map) !== alias) return;
  s.campaign.current = alias;
  if (rec.status === 'added') rec.status = 'begun';
  if (rec.status !== 'retired') rec.begun ??= s.clock ?? 0;
  const map = node.map.slice(alias.length + 1);
  if (Array.isArray(rec.entered) && !rec.entered.includes(map)) rec.entered.push(map);
}
function nodeNamed(s, id) {
  typeof id === 'string' || fail('Name a place by its id.');
  return (id !== ROAD && nodeOf(s, id)) || fail(`There is no place "${id}" in this world.`);
}

// The `stale` answer an action carries into a stale place (Decision 5): refused with the question until it has one.
function staleGate(s, id, rec, a) {
  a.stale === undefined || STALE_CHOICES.includes(a.stale) || fail(`"stale" can be: ${STALE_CHOICES.join(', ')}.`);
  if (!rec || rec.stale === null || rec.stale === undefined) return null;
  a.stale !== undefined || fail(staleQuestion(s, id, rec));
  return a.stale;
}

// `who` as an action names it: a list of creatures of `here` (or one id), or by default `fallback`.
function named(here, who, fallback) {
  if (who === undefined) return fallback;
  const ids = typeof who === 'string' ? [who] : who;
  (Array.isArray(ids) && ids.length > 0 && ids.length <= 500 && ids.every((id) => typeof id === 'string')) || fail('Name who goes.');
  new Set(ids).size === ids.length || fail('Name each creature once.');
  for (const id of ids) own(here, id) || fail('No such creature.');
  return ids;
}
function movers(here, ids) {
  ids.length || fail('Nobody of the party is there.');
  const g = goingWith(here, ids);
  return g.ids ?? fail(g.problem);
}
// Who may send `jump`, `enter` and `leave` (Decision 4): the DM; under `atlasMoves: 'players'` (the default when absent) a player as well, for their own characters, while the
// table is on a navigation node. Everywhere else, and under 'dm', the answer to a player is one.
const mayMove = (s, ctx) => ctx.role === 'dm' || (s.settings?.atlasMoves !== 'dm' && nodeOf(s, s.place)?.kind === 'nav') || fail('Only the DM can move the party between places.');
// The creatures a player moves: those they named, or their characters who are up. Everyone who goes with them (a mount, its rider, a companion) must be theirs too.
function ownMovers(s, ctx, who) {
  const mine = (e) => controllerOf(s, e) === ctx.userId && typeof ctx.userId === 'string';
  const ids = named(s.entities, who, Object.values(s.entities).filter((e) => e.side === 'party' && mine(e) && up(e)).map((e) => e.id));
  ids.length || fail('None of your characters here can go.');
  for (const id of ids) {
    mine(s.entities[id]) || fail(`${s.entities[id].name} isn't yours to move.`);
    up(s.entities[id]) || fail(`${s.entities[id].name} is down.`);
  }
  for (const id of movers(s.entities, ids)) mine(s.entities[id]) || unknown(s, s.entities[id]) || fail(`${s.entities[id].name} isn't yours to move.`);
  return ids;
}
// A player's move into or out of a place. What stands in the way there (a map with no room, too many places kept) is the DM's to know: the player is told one sentence. A place gone stale is
// kept as left and the DM told, as for a portal: a player is told nothing of it (Decision 12), and nothing is chosen for the DM.
function arriveAs(s, a, ctx, ev, how) {
  if (ctx.role === 'dm') return arrive(s, a, ev, { ...how, ctx });
  a.stale === undefined || fail('Only the DM can say what becomes of a place.');
  !s.journey || fail('The party is on a journey.');
  // The table goes where they go: a player never takes it away from others of the party, who would be left in a place not in play. With everyone along, they may.
  const going = movers(s.entities, how.ids);
  partyIn(s.entities).every((x) => going.has(x)) || fail('That would leave others of the party behind. Ask the DM.');
  try { arrive(s, a, ev, { ...how, portal: true, ctx }); } catch (err) {
    throw err instanceof RuleError ? new RuleError("You can't go there just now. Ask the DM.") : err;
  }
}
const partyIn = (here) => Object.values(here).filter((e) => e.side === 'party').map((e) => e.id);

// Does the place in play hold anything of play? A battle map always does (its doors, what was seen); a navigation or
// scene node only if someone is there or its scene is.
const holdsAnything = (s) => (!!s.map && !s.map.holding) || Object.keys(s.entities).length > 0 || !!s.scene;

// ---------- the parts of a move ----------
// What on a creature names another creature, and how a move between places keeps it whole (Risks, "Parking moves
// creatures out of s.entities"; travel-places.test.js reads the engine for any other such field):
//   follow             a follower whose leader is on the other side stops following (split)
//   bond.to            a companion goes with its master; one named without it is refused (places.js, goingWith)
//   riding.on, rider   a rider and its mount go together (goingWith)
//   pocket             a familiar in its master's pocket is in the master's record, and goes with it
//   formation.slots    a leader's places for its followers: a place for one who stopped following goes (world.js, unfollow)
//   cond.grappled.holds[].by   a grapple between one who goes and one who stays ends (split)
//   an effect's source and its parts' targets   it goes, stays or ends (places.js, effectFate)
// `s.journey.travellers` (W6) names creatures too, on the state and not on one of them: while a journey is under way nobody is moved on or off it, and it is over before its travellers arrive (closeJourney).
// A fight's order, a waiting reaction and a reaction instruction's target cannot hold an away creature: nothing moves
// between places in a fight or while an action waits (engine.js, WHILE_WAITING).
export const CREATURE_LINKS = ['follow', 'bond', 'riding', 'rider', 'pocket', 'formation', 'grappled'];
// Takes the movers out of a place (the place in play, `s`, or a parked record): followers whose leader is on the other
// side stop following; each lasting effect goes with them, stays or ends (places.js, effectFate). Returns what goes.
function split(place, ids, ev) {
  const here = place.entities;
  // A grapple between one who goes and one who stays ends (resolve.js, endHold).
  for (const t of Object.values(here)) for (const h of [...(t.cond?.grappled?.holds ?? [])]) if (own(here, h?.by) && ids.has(t.id) !== ids.has(h.by)) endHold(place, t, h.by, 'gone', ev);
  for (const x of Object.values(here)) if (typeof x.follow === 'string' && own(here, x.follow) && ids.has(x.id) !== ids.has(x.follow)) unfollow(place, x, ev);
  const go = [];
  for (const fx of [...(place.effects ?? [])]) {
    const f = effectFate(fx, ids, here);
    if (f === 'end') endEffect(place, ev, fx, 'the party moved on');
    else if (f === 'go') go.push(fx);
  }
  if (go.length) place.effects = place.effects.filter((fx) => !go.includes(fx));
  const creatures = [];
  for (const id of ids) { creatures.push(here[id]); delete here[id]; }
  return { creatures, effects: go };
}
// Sets the movers down in a place at `spots`, and at `pin` on a navigation node (null: at none). A navigation or scene
// node holds its creatures on its holding map (Decision 1), where they are set down as on any map; where they stand
// there means nothing (the screens draw the node's picture), and the map is never made again while the node is held.
function join(s, place, out, spots, pin) {
  out.creatures.forEach((e, i) => {
    place.entities[e.id] = e;
    e.pos = spots[i];
    setPin(s, e.id, pin);
  });
  if (out.effects.length) (place.effects ??= []).push(...out.effects);
}
// Where `list` is set down on `map` among `others` (creatures already there), at `entry` (a battle map) or anywhere (a
// holding map): positions, one for each of `list` in its order, or the refusal. A rider arriving with its mount takes no
// cell of its own: it is set down on its mount's, still riding (#2231, DEBT T422).
function spotsFor(map, list, entry, others, at = null) {
  const mountOfIn = (e) => (e.dead ? null : list.find((m) => m.id === e.riding?.on && m.rider === e.id && !m.dead) ?? null);
  const foot = list.filter((e) => !mountOfIn(e));
  const r = landingSpots(map, foot.length, entry, at, new Set(others.filter((e) => !e.dead).map((e) => key(e.pos))));
  const spots = r.spots ?? fail(r.problem);
  return list.map((e) => ({ ...spots[foot.indexOf(mountOfIn(e) ?? e)] }));
}
// A spot of a map (a sanctuary of Word of Recall: { q, r, z, level }) as an arrival takes one: a copy of the map with a circle's entry there, whose arrivals spiral out from it, so `arrivalSpots` gives the nearest free
// cells to the spot. Null where the ground there is gone: then the map's own arrival is used.
const SPOT = '@spot';                                     // no id of a map can be this
function spotMap(map, at) {
  const level = map.levels.find((l) => l.id === at.level);
  if (!level || !own(level.tiles, `${at.q},${at.r}`)) return null;
  return { ...map, entries: [...(map.entries ?? []), { id: SPOT, name: 'the spot', kind: 'circle', object: SPOT }], starts: [...map.starts, { q: at.q, r: at.r, z: at.z, level: level.id, entry: SPOT }],
    objects: [...map.objects, { id: SPOT, def: 'teleportation-circle', state: 'inscribed', at: { q: at.q, r: at.r }, level: level.id }] };
}
// The `count` cells for creatures set down at `entry` of a map, or at the spot `at`; `taken` as `arrivalSpots` has it.
export function landingSpots(map, count, entry, at, taken) {
  const m = at ? spotMap(map, at) : null;
  return m ? arrivalSpots(m, count, SPOT, taken) : arrivalSpots(map, count, at ? null : entry, taken);
}
// Does the party not know of this creature of a place it is arriving at (#1332, DEBT W78 (6))? The party is not there, so `unknown()` (which reads the party's view of the place in play) cannot be asked; the same
// record is read for the place arrived at: hidden, hiding, melded, or in a region not revealed (`concealed`, as `unknown` does); a creature that came into a parked record after the party left it (`rec.sinceOf`) was never seen; and under
// the los and light rules any creature, as the party's memory (`map.seen`) holds no creatures. Under `rooms` a creature that is not concealed is known, as `unknown` says. A place the party has not been to (no record, or one made by creatures crossing alone, `crossedRecord`) holds nothing it knows.
// The landing cells skip only creatures the party knows of, so the cells never say whether one it does not know of stands there; the party may share a cell with one, and `arrive` tells the DM alone.
function unknownThere(s, rec, map, e) {
  if (e.side === 'party') return false;
  // Whether a creature there flies is read from that place's own creatures and effects (`aloft`, #1513, DEBT T210: the Fly spell, a mount that flies), not the place in play's.
  const there = { ...s, map, entities: rec?.entities ?? {}, effects: rec?.effects ?? [] };
  if (!rec || crossedRecord(rec) || e.melded || concealed(map, e, (c) => aloft(there, c)) || own(rec.sinceOf, e.id)) return true;
  return sightRule(s) !== 'rooms';     // under los and light the party remembers tiles and objects, never creatures (`vision.js`): none away from it is known
}

// The creatures that were in a parked place catch up when it comes into play (Decision 5): nothing is simulated for the
// time it was away (no monster walks), then its lasting effects whose time is up end, and each creature there gets the
// dawns it missed, through the same code as `rest` and `advanceTime`.
// `rec` is the record they come out of: each creature is counted from when it was parked (the record's `since`, or its own
// in `sinceOf`, for one that came into the record later or stayed there through a reset).
function catchUp(s, rec, who, ev) {
  const by = new Map();
  for (const e of who) { const t = awaySince(rec, e.id); by.set(t, [...(by.get(t) ?? []), e]); }
  for (const [t, list] of [...by].sort((x, y) => x[0] - y[0])) dawn(s, t, ev, list);
  tick(s, ev);
}
const awaySince = (rec, id) => (own(rec.sinceOf, id) ? rec.sinceOf[id] : rec.since);
// Creatures put into a parked record keep the clock they were parked from (Decision 5: what they missed is counted from
// it): from play, now; from another parked record, that record's count for them.
function sinceInto(s, into, from, ids) {
  for (const id of ids) {
    const t = from ? awaySince(from, id) : s.clock;
    if (t !== into.since) (into.sinceOf ??= {})[id] = t; else if (own(into.sinceOf, id)) delete into.sinceOf[id];
  }
}

// A module's maps as the table lends them (A11, places.js `foldParked`): nothing where the caller lends none, and then nothing is folded.
const lender = (ctx) => (typeof ctx?.nodeMap === 'function' ? (from) => ctx.nodeMap(PREPARED + from) : null);
// The whole map of a parked record: its own, or the module's with the changes kept. Nothing is changed: the caller puts it in the record once every check is made.
function wholeMap(s, id, rec, ctx) {
  if (!isFolded(rec.map)) return rec.map;
  const alias = moduleOfId(rec.map.from), current = own(s.campaign?.modules, alias) && s.campaign.modules[alias].version === rec.map.edition;
  return (current ? unfold(rec.map, lender(ctx)?.(rec.map.from)) : null)
    ?? fail(`${placeName(s, id)} is kept as the changes to its module's map, and that map is not at hand. Go there from the atlas; if the table has lost the module's file, add the module again first.`);
}

// Parks the place in play (Decision 5: "leaving parks"), as it is now, with whoever is still in it.
function park(s, from, ev) {
  (s.parked ??= {})[from] = newRecord(s.map, s.clock, { entities: s.entities, effects: effectsOf(s), scene: s.scene ?? null });
  ev.push({ type: 'parked', node: from });
}
// Makes `to` the place in play, with `target`'s map, creatures, effects and scene.
function bring(s, to, target) {
  s.map = target.map; s.entities = target.entities; s.effects = target.effects; s.scene = target.scene;
  s.place = to;
}
const unparked = (rec) => ({ map: rec.map, entities: rec.entities, effects: rec.effects ?? [], scene: rec.scene ?? null });

// The target of an arrival, as it will be: its map, its creatures, its effects and scene, and, for a parked place, when
// it was parked. Nothing is changed: a parked record is read, not taken.
function targetOf(s, to, node, a) {
  const rec = parkedOf(s, to);
  if (rec) return { rec, map: rec.map, entities: rec.entities, since: rec.since };
  if (isBattle(node)) {
    a.map !== undefined || fail(`Nobody has been to ${placeName(s, to)} yet: its map must come with the action.`);
    return { rec: null, map: moduleMap(to, node, readMap(a.map)), entities: {}, since: null };
  }
  return { rec: null, map: holdingMap(), entities: {}, since: null };
}

// The parked cap (Decision 5): a move that would leave more battle places parked than TRAVEL_LIMITS.parked is refused. Only
// parked records count: the place in play does not, a first visit to a battle node does not (it is in play), and a battle
// place added at the table with its map does (nodeAdd parks it).
function capCheck(s, { parkingFrom, unparking, adding }) {
  const n = parkedBattles(s) + (parkingFrom ? 1 : 0) - (unparking ? 1 : 0) + (adding ? 1 : 0);
  n <= TRAVEL_LIMITS.parked || fail(CAP_TEXT);
}

// ---------- the stale answer, and a reset ----------
// An `effectEnd` may reach the player whose creature was its source (view.js), so the reasons given here never name a place.
function resetPlan(s, id, rec, doc) {
  const node = nodeOf(s, id), name = placeName(s, id);
  battleRecord(rec) || fail(`${name} is not a battle map: there is nothing to put back.`);
  (node && !node.gone) || fail(`${name} is not in the world pack any more: there is nothing to put it back to.`);
  !node.added || fail(`${name} was made at the table and is not in the world pack: there is nothing to put it back to.`);
  doc !== undefined || fail(`The prepared map of ${name} did not come with the action.`);
  const map = moduleMap(id, node, readMap(doc));
  const g = goingWith(rec.entities, partyIn(rec.entities));
  g.ids || fail(g.problem);
  const order = marchOrder([...g.ids].map((x) => rec.entities[x]), Object.values(rec.entities));
  let came = s.world?.came && own(s.world.came, id) ? s.world.came[id] : null;
  if (!(map.entries ?? []).some((en) => en.id === came)) came = null;     // the entry they came by, or the map's default
  const r = arrivalSpots(map, order.length, came);
  r.spots || fail(r.problem);
  return { map, order, spots: r.spots, name };
}
function applyReset(s, id, rec, plan, ev) {
  const keep = new Set(plan.order.map((e) => e.id));
  let ended = 0, dropped = 0;
  for (const fx of [...rec.effects]) if (effectFate(fx, keep, rec.entities) !== 'go') { endEffect(rec, ev, fx, 'the place was put back as prepared'); ended++; }
  for (const x of Object.keys(rec.entities)) if (!keep.has(x)) { delete rec.entities[x]; dropped++; }
  const was = new Map([...keep].map((x) => [x, awaySince(rec, x)]));
  plan.order.forEach((e, i) => { e.pos = plan.spots[i]; setPin(s, e.id, null); });
  Object.assign(rec, { map: plan.map, scene: null, since: s.clock, kept: null, stale: null });
  delete rec.sinceOf;
  for (const [x, t] of was) if (t !== rec.since) (rec.sinceOf ??= {})[x] = t;          // the party there still missed what it missed
  const n = (k, one, many) => `${k} ${k === 1 ? one : many}`;
  ev.push({ type: 'placeReset', node: id, name: plan.name,
    text: `${plan.name} was put back as the world pack has it: ${n(dropped, 'creature', 'creatures')} not of the party, ${n(ended, 'lasting effect', 'lasting effects')} and every change to its map (doors, what was seen, the DM's edits) were dropped.${keep.size ? ` ${n(keep.size, 'creature', 'creatures')} of the party there ${keep.size === 1 ? 'was' : 'were'} set down at its entry.` : ''}` });
}
// The DM's answer carried by a move into a stale place: keep (the ten days count again), edit (kept as left, the
// mark cleared: the DM edits it there), or reset (`plan`, made beforehand); or, with no answer to be had, a portal's
// arrival, kept as left.
function answerStale(s, id, rec, answer, plan, ev) {
  if (answer === 'reset') return applyReset(s, id, rec, plan, ev);
  rec.stale = null;
  if (answer === 'keep' || answer === 'portal') rec.kept = s.clock;
  ev.push({ type: 'placeKept', node: id, name: placeName(s, id), how: answer });
}

// ---------- arriving ----------
// Moves `ids` (creatures in play, with their companions) from the place in play to the node `to`, at `entry` (a battle
// node) or `pin` (a navigation node). The place they leave is parked with whoever stays (or, if it is not a place of the
// world, thrown away as `loadMap` throws a map away: then the whole party must go). Every check is made before anything
// changes. `a` is the action, for its `map` and `stale`. `portal`: an arrival by a portal or spell (W8), see below.
// `road`: onto the road of a journey (engine/journeys.js); nobody "arrives" there, so no such event is told. The road itself is never parked: everyone of the party goes on from it together, and who else is there is
// left behind, with the DM told.
// `along`: creatures that go too but are not set down here (the foes of a fight, `takeOf`): they leave with the movers, their lasting effects with them, and the caller sets them down (`placeFoes`).
// `at`: a spot of the map to arrive at instead of an entry (a sanctuary). `leaving`: they teleport away (engine/teleports.js) out of a fight none of the party stays in, or off a journey they are all on: either ends as they go.
// `wayside`: off the road to a fight on the way, or back from it (journeys.js): the journey is still under way. `drop`: the place they leave is a site made for a fight, thrown away with whatever is left there, unless someone of the party stays.
export function arrive(s, a, ev, { to, ids, entry = null, pin = null, portal = false, road = false, wayside = false, drop = false, named = null, at = null, leaving = false, ctx = null, along = [] }) {
  leaving || noFight(s);
  !s.journey || wayside || leaving || fail(JOURNEY_ON);
  const node = road ? nodeOf(s, to) : nodeNamed(s, to), name = placeName(s, to), from = s.place ?? null;
  to !== from || fail(`The table is already at ${name}.`);
  const going = movers(s.entities, ids), taken = new Set(along.map((e) => e.id)), leaves = taken.size ? new Set([...going, ...taken]) : going;
  if (from === null) partyIn(s.entities).every((x) => going.has(x)) || fail('The map in play is not a place of the world: the whole party goes together. Add it as a place first (nodeAdd with here) to leave someone there.');
  const t = targetOf(s, to, node, a), lone = from === ROAD ? Object.values(s.entities).filter((e) => !leaves.has(e.id) && !e.dead).map((e) => e.name) : [];
  from !== ROAD || partyIn(s.entities).every((x) => going.has(x)) || fail('The party is on the road: everyone goes on together.');
  // A creature that arrives by a portal or a spell the DM was not at the table for (the `travel` step, W8) goes in with the
  // place kept as left, the mark cleared and the DM told: the engine may not choose to reset for them.
  const answer = portal && t.rec?.stale !== null && t.rec?.stale !== undefined ? 'portal' : staleGate(s, to, t.rec, a);
  const plan = answer === 'reset' ? resetPlan(s, to, t.rec, a.map) : null;
  const theirMap = t.rec && !plan ? wholeMap(s, to, t.rec, ctx) : t.map;
  // Where they are set down.
  const battle = isBattle(node);
  entry === null || typeof entry === 'string' || fail('Name an entry by its id.');
  pin === null || typeof pin === 'string' || fail('Name a pin by its id.');
  !(entry !== null && !battle) || fail(`${name} is not a battle map: it has no entries.`);
  !(pin !== null && node.kind !== 'nav') || fail(`${name} is not a navigation map: it has no pins.`);
  pin === null || (node.pins ?? []).some((p) => p.id === pin) || fail(`${name} has no pin "${pin}".`);
  const order = marchOrder([...going].map((x) => s.entities[x]), Object.values(s.entities));
  const there = plan ? plan.order.map((e, i) => ({ ...e, pos: plan.spots[i] })) : Object.values(t.entities);
  const stays = new Set(Object.keys(s.entities).filter((x) => !leaves.has(x)));
  const dropping = drop && ![...stays].some((x) => s.entities[x].side === 'party');
  // Those taken along to a site that is let go come home (`goingHome`). Where that is here, one the party can see has its spot already; a hidden one moves nobody.
  const homes = dropping ? goingHome(nodeOf(s, from), s.entities, leaves) : [], back = homes.filter((h) => h.node === to).map((h) => ({ ...h.e, pos: h.pos }));
  const party = order.some((e) => e.side === 'party');
  const hid = party ? [...there.filter((e) => !e.dead && unknownThere(s, plan ? null : t.rec, plan ? plan.map : theirMap, e)), ...back.filter((e) => e.hidden)] : [];
  const spots = spotsFor(plan ? plan.map : theirMap, order, entry, [...there, ...back.filter((e) => !e.hidden)].filter((e) => !hid.includes(e)), battle ? at : null);
  const shared = hid.filter((e) => spots.some((p) => key(p) === key(e.pos))).map((e) => e.name);
  const parking = from !== null && from !== ROAD && !dropping && (!s.map.holding || stays.size > 0 || !!s.scene);
  capCheck(s, { parkingFrom: parking && !s.map.holding, unparking: battleRecord(t.rec) && !crossedRecord(t.rec), adding: false });   // the place arrived at is in play, not parked
  // Nothing has changed so far. Now: out of the place in play,
  if (leaving && s.encounter) endEncounter(s, ev, 'ended');
  if (leaving && s.journey) { const j = closeJourney(s, ev); ev.push({ type: 'journeyEnded', route: j.route, how: 'left' }); }
  // A map that is not a place of the world is thrown away with whoever stays on it: no `afterEnd` runs on them as their effects end here.
  const thrown = from === null ? Object.keys(s.entities).filter((x) => !going.has(x)) : [];
  for (const x of thrown) LEAVING.add(x);
  let out;
  try { out = split(s, leaves, ev); } finally { for (const x of thrown) LEAVING.delete(x); }
  const homeward = homes.length ? split(s, new Set(homes.map((h) => h.e.id)), ev) : null;
  if (from === null) {
    // a map that is not a place of the world is thrown away, as `loadMap` does (the creatures of the old place stay
    // behind with it, and so do its lasting effects).
    const gone = Object.keys(s.entities);
    for (const x of gone) LEAVING.add(x);      // they are about to be deleted: no `afterEnd` runs on them
    try { for (const fx of [...effectsOf(s)]) endEffect(s, ev, fx, 'the party moved on'); } finally { for (const x of gone) LEAVING.delete(x); }
    for (const x of gone) delete s.entities[x];
    pruneKnowing(s);
  }
  // the stale answer, the place parked and the target brought into play (a parked one catches up),
  const rec = t.rec;
  if (rec && !plan) rec.map = theirMap;
  if (answer) answerStale(s, to, rec, answer, plan, ev);
  if (rec) delete s.parked[to];
  if (parking) park(s, from, ev);
  else {
    const left = Object.keys(s.entities);
    for (const x of left) LEAVING.add(x);      // bring() replaces them: no `afterEnd` runs on them
    try { for (const fx of [...effectsOf(s)]) endEffect(s, ev, fx, 'the party moved on'); } finally { for (const x of left) LEAVING.delete(x); }
  }   // a navigation or scene node nobody stays at is let go; what was left of its effects ends
  bring(s, to, rec ? unparked(rec) : { map: theirMap, entities: {}, effects: [], scene: null });
  if (rec) catchUp(s, rec, Object.values(rec.entities), ev);
  // and the movers set down.
  join(s, s, { creatures: order, effects: out.effects }, spots, battle ? null : pin);
  if (homeward) sendHome(s, homes, homeward.effects, ev);
  if (battle) ((s.world ??= emptyWorld()).came ??= {})[to] = entry;
  cameTo(s, to, order);
  if (order.some((e) => e.side === 'party')) moduleEntered(s, to, node);
  if (from === ROAD || dropping) pruneKnowing(s);
  if (dropping) { const was = placeName(s, from); forgetSite(s, from); ev.push({ type: 'placeForgotten', node: from, name: was }); }
  ev.push({ type: 'map', map: s.map.id, name: s.map.name });
  if (!road) ev.push({ type: 'arrived', node: to, name: named ?? name, from,      // `named`: the pin a journey ends at (journeys.js), which the DM reads; view-events.js tells a player of it only if they know the pin
    ids: [...going], ...(entry !== null ? { entry } : {}), ...(pin !== null ? { pin } : {}) });
  if (shared.length) ev.push({ type: 'manual', actor: order[0].id, name: 'Arrival', partial: true, text: `${shared.join(', ')} stands where the party was set down at ${name}: the party did not know of ${shared.length === 1 ? 'it' : 'them'}, so they share a cell. Move ${shared.length === 1 ? 'it' : 'them'} or the party as you judge.` });
  if (lone.length) ev.push({ type: 'manual', actor: null, name: 'Left on the road', partial: true, text: `${lone.join(', ')} did not set out with the travellers, and stayed on the road: the engine keeps nobody there. Add ${lone.length === 1 ? 'it' : 'them'} again at ${name} if you want ${lone.length === 1 ? 'it' : 'them'}.` });
  lookAround(s, ev);
  foldParked(s, lender(ctx));
}

// ---------- the end of a journey (Decision 6, W6) ----------
// The lasting effects of the travellers' pace (engine/journeys.js puts them on) are the journey's and go with it, told by its events: they hold nothing but modifiers, so nothing is left to undo.
export const endPace = (s) => { if (effectsOf(s).some((fx) => fx.journey)) s.effects = s.effects.filter((fx) => !fx.journey); };
// The journey is over: its effects and its road scene end, and how long each of the party has travelled today is kept for the next one (`s.world.walked`). The travellers are still where the journey was played.
export function closeJourney(s, ev) {
  const j = s.journey;
  endPace(s);
  if (j.today > 0) for (const id of partyIn(s.entities)) (s.world.walked ??= {})[id] = { minutes: j.today, at: s.clock };
  s.journey = null;
  if (s.place === ROAD) endRoadScene(s, ev);
  return j;
}

// `loadMap { node, entry?, pin?, who?, stale?, map? }` (engine/dm.js sends it here): the party, or `who`, goes to `node`; on a navigation map, to `pin` (#2361).
export function loadNode(s, a, ctx, ev) {
  const ids = named(s.entities, a.who, partyIn(s.entities));
  // Travellers the DM has stopped on the way (`journeyEnd { arrive: false }`) may be set down anywhere: their journey is over.
  if (s.journey?.stopped === 'dm') {
    const j = closeJourney(s, ev), { node, pin } = j.to;
    // A way they were shown the end of while on it is in their atlas (view-places.js, routeList), and stays there (#2187).
    if (playerNode(s, node) && (!pin || playerPin(s, node, pin))) routeKnown(s, { route: j.route });
    ev.push({ type: 'journeyEnded', route: j.route, how: 'left' });
  }
  arrive(s, a, ev, { to: a.node, ids, entry: a.entry ?? null, pin: a.pin ?? null, ctx });
}

// `place { who | actor, node, pin?, entry? }` (engine/dm.js sends it here): creatures put anywhere in the atlas, from the
// place in play or a parked one, into the place in play or a parked one, at a pin or an entry. Nothing is walked and no
// time passes. A creature taken out of a parked place into play catches up on what it missed (dawns).
// `opts` is the engine's own, never an action's: `map` (below), `at` (a spot instead of an entry), and `leave`: creatures teleporting out of a fight that goes on (engine/teleports.js); it is called once every check is
// made and before anything else changes, to take them out of the order.
export function placeIn(s, a, ctx, ev, opts = {}) {
  opts.leave || noFight(s);
  const node = nodeNamed(s, a.node), to = a.node, name = placeName(s, to);
  const ids = a.who !== undefined ? a.who : a.actor;
  const list = typeof ids === 'string' ? [ids] : ids;
  (Array.isArray(list) && list.length > 0 && list.length <= 500 && list.every((id) => typeof id === 'string')) || fail('Name who is placed.');
  new Set(list).size === list.length || fail('Name each creature once.');
  // Where they are now: all in one place.
  const where = (id) => (own(s.entities, id) ? null : Object.keys(s.parked ?? {}).find((p) => own(s.parked[p].entities, id)));
  const fromKey = where(list[0]);
  fromKey !== undefined || fail('No such creature.');
  list.every((id) => where(id) === fromKey) || fail('Place creatures from one place at a time.');
  const src = fromKey === null ? s : s.parked[fromKey];
  const going = movers(src.entities, named(src.entities, list, list));
  const fromNode = fromKey === null ? s.place ?? null : fromKey;
  // Where they go.
  const entry = a.entry ?? null, pin = a.pin ?? null, battle = isBattle(node);
  entry === null || typeof entry === 'string' || fail('Name an entry by its id.');
  pin === null || typeof pin === 'string' || fail('Name a pin by its id.');
  !(entry !== null && !battle) || fail(`${name} is not a battle map: it has no entries.`);
  !(pin !== null && node.kind !== 'nav') || fail(`${name} is not a navigation map: it has no pins.`);
  pin === null || (node.pins ?? []).some((p) => p.id === pin) || fail(`${name} has no pin "${pin}".`);
  const inPlay = to === s.place;
  !s.journey || (fromKey === null) === inPlay || fail(JOURNEY_ON);
  const rec = inPlay ? null : parkedOf(s, to);
  // `opts.map`: the pack's map of a place nobody has visited, lent by a portal's crossing (engine/crossing.js, from `ctx.nodeMap`); a `place` action never carries one.
  const fresh = battle && !inPlay && !rec && opts.map !== undefined ? moduleMap(to, node, readMap(opts.map)) : null;
  !(battle && !inPlay && !rec && !fresh) || fail(`Nobody has been to ${name} yet: go there first.`);
  // A crossing alone into an unvisited place has an allowance of its own; the party's count is not touched. A party creature first entering such a record is checked as if it made a new place.
  const withParty = [...going].some((x) => src.entities[x].side === 'party');
  if (fresh && withParty) capCheck(s, { adding: true });
  else if (fresh) crossedBattles(s) < TRAVEL_LIMITS.crossed || fail(`${TRAVEL_LIMITS.crossed} places made by creatures crossing alone are waiting; nobody else can be taken into a new one until the party has been to one.`);
  const claims = crossedRecord(rec) && withParty;
  if (claims) capCheck(s, { adding: true });
  const dst = inPlay ? s : rec;                                           // null: a navigation or scene node not yet held
  const same = (fromKey === null && inPlay) || (fromKey !== null && fromKey === to);
  const order = marchOrder([...going].map((x) => src.entities[x]), Object.values(src.entities));
  const map = rec ? wholeMap(s, to, rec, ctx) : dst?.map ?? fresh ?? holdingMap();
  const spots = spotsFor(map, order, entry, Object.values(dst?.entities ?? {}).filter((e) => !(same && going.has(e.id))), battle ? opts.at ?? null : null);
  opts.leave?.([...going]);
  if (rec) rec.map = map;
  if (same) {
    order.forEach((e, i) => { e.pos = spots[i]; setPin(s, e.id, pin); });
    ev.push({ type: 'relocated', node: to, name, ids: [...going], ...(entry !== null ? { entry } : {}), ...(pin !== null ? { pin } : {}) });
    if (inPlay) { for (const e of order) ev.push({ type: 'placed', id: e.id, to: e.pos }); lookAround(s, ev); }
    foldParked(s, lender(ctx));
    return;
  }
  // From one place to another. What is left of a parked navigation or scene node that holds nobody and no scene is let go.
  const out = split(src, going, ev);
  const into = dst ?? ((s.parked ??= {})[to] = newRecord(map, s.clock));
  if (fresh && !withParty) into.crossed = true;
  else if (claims) delete into.crossed;
  join(s, into, { creatures: order, effects: out.effects }, spots, battle ? null : pin);
  cameTo(s, to, order);
  if (fromKey !== null && inPlay) catchUp(s, src, out.creatures, ev);
  if (!inPlay) sinceInto(s, into, fromKey === null ? null : src, out.creatures.map((e) => e.id));
  if (fromKey !== null && src.map.holding && !Object.keys(src.entities).length && !src.scene) {
    for (const fx of [...(src.effects ?? [])]) endEffect(src, ev, fx, 'the party moved on');
    delete s.parked[fromKey];
  }
  ev.push({ type: 'relocated', node: to, name, from: fromNode, ids: [...going], ...(entry !== null ? { entry } : {}), ...(pin !== null ? { pin } : {}) });
  if (inPlay) { for (const e of out.creatures) ev.push({ type: 'placed', id: e.id, to: e.pos }); lookAround(s, ev); }
  foldParked(s, lender(ctx));
}

// ---------- the index of an imported world (W3) ----------
// `worldIndex { index }`: the table server (and the solo transport) send it once the DM's world pack has passed the
// linter and its pictures are in the table's store (worldpack.js builds the index); a client cannot (the server refuses it
// in an `act`, as it refuses `setPacks`). With a world already here it replaces it (Decision 11): the places made at the
// table (`added`) are kept, with the pins and routes the DM drew (`carryEdits`); a place in play or parked that the new pack lacks keeps its record and is marked `gone`; where
// the party stands (`at`) and the entries it came by (`came`) are kept. The DM, only the DM, is told what changed.
//
// `worldIndex { module: alias, index | null, links }` (docs/specs/adventure-module.md, A11; travel.md, "Adventure modules"): the world of a module of the campaign joins the
// table's atlas, or takes the place of what that module joined before (`null`: the module has no world any more). Everything of it is `<alias>/<id>` (adventure.js,
// `moduleAtlas`), so the world pack's own places, the table's and every other module's are left exactly as they are; and a world pack loaded later leaves the modules'
// places alone in the same way. `links` are the routes between two modules' places (adventure.js, `linkRoutes`), each marked `link`: the table works all of them out
// again whenever a module joins, so they replace those there were. A module may join in a fight; on a journey only if the route travelled is still there after.
const n = (k, one, many = `${one}s`) => `${k} ${k === 1 ? one : many}`;
const lookup = (w) => ({ of: 'this world', node: (id) => (own(w.nodes, id) ? w.nodes[id] : null), hasPin: (x, pin) => (x.pins ?? []).some((p) => p?.id === pin), hasEntry: (x, en) => (x.entries ?? []).some((e) => e?.id === en) });
function worldIndex(s, a, ctx, ev) {
  ctx.role === 'dm' || fail('Only the DM can load a world.');
  const alias = a.module ?? null, joins = alias !== null;
  const rec = joins ? ((typeof alias === 'string' && own(s.campaign?.modules, alias) && s.campaign.modules[alias]) || fail('No such module in this campaign.')) : null;
  if (!joins) {
    !s.encounter || fail('A world cannot be loaded in the middle of a fight.');
    !s.journey || fail(JOURNEY_ON);
  }
  const ix = joins && a.index === null ? null : a.index;
  const problem = ix === null ? null : indexProblem(ix, { alias });
  problem === null || fail(`That world can't be used. ${problem}`);
  !joins || Array.isArray(a.links) || fail('The routes between modules come with the action: the table works them out.');
  const old = s.world ?? null, oldNodes = old?.nodes ?? {};
  if (!joins && old?.id === ix.id && Number.isInteger(old.version) && ix.version < old.version) fail(`This table has version ${old.version} of ${old.name ?? ix.name}; a world can be replaced by the same version or a newer one, not an older one.`);
  // What this index does not replace: a world pack leaves every module's places, routes and tables; a module leaves everything but its own.
  const theirs = (id) => (joins ? moduleOfId(id) !== alias : moduleOfId(id) !== null);
  const next = joins ? { ...emptyWorld(), ...Object.fromEntries(['id', 'name', 'version', 'hash', 'root'].filter((k) => old?.[k] !== undefined).map((k) => [k, old[k]])),
    nodes: structuredClone(ix?.nodes ?? {}), routes: structuredClone(ix?.routes ?? []), tables: structuredClone(ix?.tables ?? []) } : structuredClone(ix);
  const held = new Set([s.place, ...Object.keys(s.parked ?? {})].filter((x) => typeof x === 'string'));
  const gone = [];
  for (const [id, was] of Object.entries(oldNodes)) {
    if (theirs(id)) next.nodes[id] = structuredClone(was);
    else if (was.added) {
      // A place made here that the pack has too (a world file written from this table; engine/atlasedit.js, `sameMap`) is the pack's from now on; one that only shares its id is not, and is refused below.
      if (own(next.nodes, id) && sameMap(was, next.nodes[id])) continue;
      !own(next.nodes, id) || fail(`The pack has a place "${id}", and a place of that id was made at this table (${was.name ?? id}). Give the pack's place another id.`);
      next.nodes[id] = structuredClone(was);
    } else if (held.has(id)) {
      if (!own(next.nodes, id)) { next.nodes[id] = { ...structuredClone(was), gone: true }; gone.push(id); }
      else isBattle(was) === isBattle(next.nodes[id]) || fail(`${placeName(s, id)} is kept at this table as ${isBattle(was) ? 'a battle map' : 'a navigation map or a scene'}, and the new ${joins ? 'edition' : 'pack'} makes it ${isBattle(was) ? 'a navigation map or a scene' : 'a battle map'}. Give ${joins ? "the module's" : "the pack's"} place another id, or let the place go first.`);
    }
  }
  // A place carried over whose parent the new pack lacks is put at the top.
  for (const x of Object.values(next.nodes)) if (x.parent !== undefined && !own(next.nodes, x.parent)) delete x.parent;
  // The routes and tables this index does not replace stay. A route between two modules stays unless this module is at one of its ends or the table sent it again (below): the
  // table can only work out the links of the modules whose files it holds, so one of a module whose file is lost for now is not taken away by another module joining.
  const endOf = (e) => (typeof e === 'string' ? e : e?.node), ofThis = (r) => [r.id, endOf(r.from), endOf(r.to)].some((x) => moduleOfId(x) === alias);
  const sent = new Set(joins && Array.isArray(a.links) ? a.links.map((r) => r?.id) : []);
  const kept = (old?.routes ?? []).filter((r) => isRec(r) && theirs(r.id) && !(joins && r.link && (ofThis(r) || sent.has(r.id)))), mine = (old?.routes ?? []).filter((r) => isRec(r) && !kept.includes(r) && !r.link);
  next.routes.push(...structuredClone(kept));
  next.tables.push(...structuredClone((old?.tables ?? []).filter((t) => isRec(t) && theirs(t.id))));
  next.tables.length <= WORLD_LIMITS.tables || fail(`With the modules' own, the world would have ${next.tables.length} encounter tables; a world has at most ${WORLD_LIMITS.tables}.`);
  const edits = old ? carryEdits({ ...old, nodes: Object.fromEntries(Object.entries(oldNodes).filter(([id]) => !theirs(id))), routes: mine }, next, s.known) : '';            // the pins and routes the DM drew (engine/atlasedit.js)
  let links = 0, loose = 0;
  if (joins) {
    const C = lookup(next);
    for (const r of a.links) {
      (isRec(r) && typeof r.id === 'string' && moduleOfId(r.id) !== null && own(s.campaign.modules, moduleOfId(r.id)) && r.link === true && r.node === undefined && !next.routes.some((x) => x.id === r.id)) || fail('A route between modules is not one the table makes.');
      const bad = [];
      lintRoute(r, C, (m) => bad.push(m));
      bad.length === 0 || fail(`That world can't be used. ${bad[0]}`);
      next.routes.push(structuredClone(r));
      links++;
    }
    // A route drawn at the table, or kept from another module, that ends at a place, a pin or an entry this edition no longer has goes with it: each is read as a
    // route of the atlas is read when it is drawn (`lintRoute`). The module's own routes and the links were read already.
    const fresh = new Set([...(ix?.routes ?? []), ...a.links].map((r) => r.id)), sound = (r) => { const bad = []; lintRoute(r, C, (m) => bad.push(m)); return bad.length === 0; };
    const before = next.routes.length;
    next.routes = next.routes.filter((r) => fresh.has(r.id) || sound(r));
    loose = before - next.routes.length;
    next.routes.length <= WORLD_LIMITS.routes || fail(`With this module's routes, the world would have ${next.routes.length} routes; a world has at most ${WORLD_LIMITS.routes}.`);
    !s.journey || s.journey.route === undefined || next.routes.some((r) => r.id === s.journey.route) || fail(`The party is on a journey along a route this would take away: end it first ${JOURNEY_WHERE}.`);
  }
  // A module's places come after those already here, whose order is as it was.
  if (joins) next.nodes = Object.fromEntries([...Object.keys(oldNodes).filter((id) => own(next.nodes, id)), ...Object.keys(next.nodes).filter((id) => !own(oldNodes, id))].map((id) => [id, next.nodes[id]]));
  const count = Object.keys(next.nodes).length;
  count <= TRAVEL_LIMITS.nodes || fail(`With the places made or kept at this table, the world would have ${count} places; a world has at most ${TRAVEL_LIMITS.nodes}.`);
  if (old?.at) next.at = structuredClone(old.at);
  if (old?.came) next.came = structuredClone(old.came);
  for (const k of ['walked', 'galloped']) if (old?.[k]) next[k] = structuredClone(old[k]);      // what the day's travel has cost the creatures of the table (engine/journeys.js)
  // The worlds the modules of the campaign brought, by alias: what each is, and the top of its own places.
  const atlases = { ...(isRec(old?.atlases) ? structuredClone(old.atlases) : {}) };
  if (joins) { if (ix) atlases[alias] = { id: ix.id, name: ix.name, version: ix.version, hash: ix.hash, root: ix.root }; else delete atlases[alias]; }
  if (Object.keys(atlases).length) next.atlases = atlases;
  // The sigils creatures know are the table's: kept through a new pack, but only those circles the new pack still has (with a sigil).
  const lost = [];
  if (isRec(old?.sigils)) {
    for (const [who, list] of Object.entries(old.sigils)) {
      const keep = (Array.isArray(list) ? list : []).filter((g) => isRec(g) && typeof g.node === 'string' && (next.nodes[g.node]?.entries ?? []).some((en) => en.id === g.entry && typeof en.sigil === 'string'));
      if (keep.length !== (Array.isArray(list) ? list.length : 0)) lost.push(who);
      if (keep.length) (next.sigils ??= {})[who] = structuredClone(keep);
    }
  }
  const forgot = carryKnowing(old, next);
  s.world = next;
  const goneText = gone.length ? ` ${gone.map((id) => placeName(s, id)).join(', ')} ${gone.length === 1 ? 'is' : 'are'} not in it: kept as left, marked gone.` : '';
  const after = `${goneText}${edits}${lost.length ? ` A circle the new pack lacks (or has with no sigil) was dropped from what ${lost.length === 1 ? 'one creature knows' : `${lost.length} creatures know`}.` : ''}${forgot ? ' What creatures knew of places the new pack lacks (familiarity, things taken from them, a sanctuary) was dropped.' : ''}`;
  if (joins) {
    const had = own(old?.atlases, alias);
    ev.push({ type: 'worldLoaded', module: alias, ...(ix ? { id: ix.id, name: ix.name, version: ix.version } : {}), ...(had ? { replaced: true } : {}), gone,
      text: `${ix ? `${ix.name}, the atlas of ${rec.title}, ${had ? 'took the place of the one it had' : 'joined the atlas of this table'}: ${n(Object.keys(ix.nodes).length, 'place')}, ${n(ix.routes.length, 'route')}, ${n(ix.tables.length, 'encounter table')}.` : `${rec.title} has no atlas any more: its places left the atlas of this table.`}${links ? ` ${n(links, 'route joins', 'routes join')} the modules of this campaign.` : ''}${loose ? ` ${n(loose, 'route', 'routes')} that ended at a place, a pin or an entry it no longer has ${loose === 1 ? 'is' : 'are'} gone.` : ''}${after}` });
    return;
  }
  const replaced = !!old?.id;
  ev.push({ type: 'worldLoaded', id: ix.id, name: ix.name, version: ix.version, ...(replaced ? { replaced: true } : {}), gone,
    text: `${ix.name}, version ${ix.version}, was ${replaced ? 'loaded in place of the world this table had' : 'loaded'}: ${n(Object.keys(ix.nodes).length, 'place')}, ${n(ix.routes.length, 'route')}, ${n(ix.tables.length, 'encounter table')}.${after}` });
}

const isRec = (o) => !!o && typeof o === 'object' && !Array.isArray(o);
export const SIGIL_CAP = 50;

// `sigil { who, node, entry, take? }`: the DM gives a creature the sigil of a permanent circle (the `sigil` of an entry of kind
// `circle` of a battle place of the world), or takes it away. A party creature that is given one makes its place and circle known to the
// table (so a player can name it, and is sent it in the ids they were given); a monster's is the DM's alone. Everything is checked first.
function sigil(s, a, ctx, ev) {
  dmOnly(ctx, 'give or take a sigil');
  Object.keys(s.world?.nodes ?? {}).length > 0 || fail('This table has no world.');
  typeof a.who === 'string' || fail('Name who.');
  const e = creatureAnywhere(s, a.who) || fail('No such creature.');
  const n = nodeNamed(s, a.node);
  typeof a.entry === 'string' || fail('Name the circle by its entry id.');
  const en = isBattle(n) ? (n.entries ?? []).find((x) => x.id === a.entry && x.kind === 'circle' && typeof x.sigil === 'string') : null;
  en || fail(`${placeName(s, a.node)} has no circle with a sigil called "${String(a.entry).slice(0, 60)}".`);
  a.take === undefined || typeof a.take === 'boolean' || fail('"take" is true or false.');
  const have = sigilsOf(s, e.id), has = have.some((g) => g.node === a.node && g.entry === a.entry);
  if (a.take) has || fail(`${e.name} does not know that sigil.`);
  else {
    !has || fail(`${e.name} already knows that sigil.`);
    have.length < SIGIL_CAP || fail(`${e.name} knows ${SIGIL_CAP} sigils already.`);
  }
  const list = (own(s.world.sigils, e.id) && Array.isArray(s.world.sigils[e.id]) ? s.world.sigils[e.id] : []).filter((g) => !(isRec(g) && g.node === a.node && g.entry === a.entry));
  if (!a.take) list.push({ node: a.node, entry: a.entry });
  if (list.length) (s.world.sigils ??= {})[e.id] = list;
  else if (own(s.world.sigils, e.id)) { delete s.world.sigils[e.id]; if (!Object.keys(s.world.sigils).length) delete s.world.sigils; }
  if (!a.take && e.side === 'party') makeKnown(s, { node: a.node, entry: a.entry });
  ev.push({ type: a.take ? 'sigilTaken' : 'sigilGiven', who: e.id, name: e.name, node: a.node, entry: a.entry, place: placeName(s, a.node), circle: en.name, sigil: sigilText(s, { node: a.node, entry: a.entry }) });
}

// Time that passes while a creature does something that takes minutes outside a fight (a long casting, studying a circle): the clock moves on as an hour's rest or the DM's
// `advanceTime` moves it (the dying roll their saves, the dawns pass, what ran out ends). It is here, not in casting.js, because both import this module and neither imports the other.
export function timePasses(s, ev, minutes) {
  if (!Number.isFinite(s.clock)) return;
  endRest(s, ev);                                          // an open Short Rest ends when time passes (#1238), and the log says so (#1587)
  const from = s.clock;
  deathSavesOver(s, minutes, ev);
  s.clock += minutes;
  ev.push({ type: 'time', minutes });
  dawn(s, from, ev);
  tick(s, ev);
}

// The circle a creature may study: the object `id` of the place in play, of the `teleportation-circle` definition, within 5 feet of the creature, that a `circle` entry of the place names and gives a sigil.
// A player is told "No such object." of anything it cannot see (`objectOf`).
function circleStudied(s, e, id, ctx) {
  const o = objectOf(s, id, ctx);
  o.def === 'teleportation-circle' || fail(`There is nothing about the ${String(o.def).replace(/-/g, ' ')} to study.`);
  nearObject(s, e, o) || fail(`${e.name} is too far from the circle: studying it takes standing within 5 feet.`);
  // The map in play says which entry names the object; the world's entry of that id carries the sigil (known.js reads it there).
  const entryOf = (s.map.entries ?? []).find((x) => x?.kind === 'circle' && x.object === o.id), en = (nodeOf(s, s.place)?.entries ?? []).find((x) => entryOf && x?.id === entryOf.id && x.kind === 'circle' && typeof x.sigil === 'string');
  en || fail('This circle has no sigil to learn.');
  return en;
}
// `study { actor, object }`: a creature within 5 feet of a permanent circle studies it for 1 minute (outside a fight) and learns its sigil, as the DM's `sigil` gives it (a party creature
// makes the place and circle known to the table; a monster's learning is the DM's alone). Everything is checked first; the minute passes after.
function study(s, a, ctx, ev) {
  const e = ent(s, a.actor); control(s, e, ctx);
  !s.encounter || fail('A circle takes a minute to study: there is no time for it in a fight.');
  up(e) || fail(`${e.name} is down.`);
  able(e);
  Object.keys(s.world?.nodes ?? {}).length > 0 || fail('This table has no world.');
  const en = circleStudied(s, e, a.object, ctx), node = s.place;
  const have = sigilsOf(s, e.id);
  !have.some((g) => g.node === node && g.entry === en.id) || fail(`${e.name} already knows that sigil.`);
  have.length < SIGIL_CAP || fail(`${e.name} knows ${SIGIL_CAP} sigils already.`);
  // The minute moves the clock as anyone's does (DEBT W82 (1)). For a creature the party does not know of, players are sent what `advanceTime` of one minute sends and nothing of the creature
  // (view.js leaves its own events out); the DM alone is told the clock moved because of it.
  const quiet = unknown(s, e);
  timePasses(s, ev, 1);
  if (quiet) ev.push({ type: 'manual', actor: e.id, name: 'Study', partial: true, text: `${e.name} studied the circle for a minute. The party does not know of ${e.name}, so the engine moved the clock as a minute of advanceTime would: players are told the time passed and nothing of ${e.name}.` });
  const list = (own(s.world.sigils, e.id) && Array.isArray(s.world.sigils[e.id]) ? s.world.sigils[e.id] : []).filter((g) => !(isRec(g) && g.node === node && g.entry === en.id));
  list.push({ node, entry: en.id });
  (s.world.sigils ??= {})[e.id] = list;
  if (e.side === 'party') makeKnown(s, { node, entry: en.id });
  ev.push({ type: 'studied', who: e.id, name: e.name, node, entry: en.id, place: placeName(s, node), circle: en.name, sigil: sigilText(s, { node, entry: en.id }) });
}

// ---------- a fight at any level (Decision 7, W7) ----------
// A fight happens on a battle map alone, so one called on a navigation map, in a scene or on the road is fought on a map bound to the spot, a stock map of its terrain, or one the DM drew now. It becomes a **site**: a battle place
// made at the table (`added`), under the place in play, with `site: true` and `pin`, the pin its party stood at. `leave` (or `journeyResume`) takes them back and throws the site away, unless it is kept.
const has = (list, id) => (Array.isArray(list) ? list : []).some((x) => x?.id === id);
// The terrain of a place: its own, or the nearest above it that has one.
function terrainOf(s, id) {
  for (let at = id, k = 0; typeof at === 'string' && k < 16; at = nodeOf(s, at)?.parent, k++) { const t = nodeOf(s, at)?.terrain; if (t) return t; }
  return null;
}
// What the "Fight here" chooser offers the DM, in the spec's order: { pin, terrain, bound, stock }, or null where a fight can start as it is (a battle map) or the map in play is no place of the world.
//   bound: [{ kind: 'place', pin, node, name }]   a pin whose place is a battle map: `enter` it
//          [{ kind: 'aboard', node, name }]       the vessel of the journey: `journeyFight` with no map
//          [{ kind: 'map', bound, name }]         a map of the world pack (or, on a route, a stock map) bound to the pin, the place or the route: `nodeAdd` with `node.site`, or `journeyFight`, and `bound`
//   stock: [{ stock, name, text, fits }]          every stock map, those of the spot's terrain first (`fits`)
// `who`: the creatures the fight is for (default the party there); standing at several pins, they are at none.
export function fightChoices(s, who = null) {
  const j = s.journey ?? null, here = nodeOf(s, s.place ?? null);
  if (!here || (isBattle(here) && !(j && !j.wayside))) return null;
  const nodes = Object.values(s.world?.nodes ?? {}), bound = [], seen = new Set();
  const calls = (ref) => nodes.find((x) => (x.map === ref || (x.added && madeKey(x.id) === ref)) && x.name)?.name ?? STOCK_MAPS.find((m) => m.id === ref)?.name ?? ref.replace(/-/g, ' ').replace(/^./, (c) => c.toUpperCase());
  const maps = (list) => { for (const ref of Array.isArray(list) ? list : []) if (typeof ref === 'string' && !seen.has(ref)) { seen.add(ref); bound.push({ kind: 'map', bound: ref, name: calls(ref) }); } };
  let pin = null, terrain;
  if (j) {
    const r = (s.world?.routes ?? []).find((x) => x?.id === j.route);
    if (s.place !== ROAD) bound.push({ kind: 'aboard', node: s.place, name: placeName(s, s.place) });
    maps(r?.wayside);
    terrain = r?.terrain ?? (r?.mode === 'boat' ? 'waterborne' : null);
  } else {
    const at = new Set((Array.isArray(who) ? who : partyIn(s.entities)).map((id) => pinOf(s, id)));
    const p = at.size === 1 ? (here.pins ?? []).find((x) => at.has(x.id)) ?? null : null, kid = typeof p?.to === 'string' ? nodeOf(s, p.to) : null;
    pin = p?.id ?? null;
    if (isBattle(kid) && !kid.gone) { bound.push({ kind: 'place', pin: p.id, node: kid.id, name: placeName(s, kid.id) }); }
    maps(p?.battle); maps(here.battle);
    terrain = kid?.terrain ?? terrainOf(s, s.place);
  }
  const stock = STOCK_MAPS.map((m) => ({ stock: m.id, name: m.name, text: m.text, fits: m.terrain.includes(terrain) }));
  return { pin, terrain, bound, stock: [...stock.filter((m) => m.fits), ...stock.filter((m) => !m.fits)] };
}
// The map a fight's action chose, as a document: `bound` (one of the spot's, which the transport puts in `a.map` where it is the pack's), `stock`, or `map` alone, the DM's own.
export function chosenMap(s, a, choices) {
  for (const k of ['bound', 'stock']) a[k] === undefined || typeof a[k] === 'string' || fail(`"${k}" names a map by its id.`);
  !(a.bound !== undefined && a.stock !== undefined) && !(a.stock !== undefined && a.map !== undefined) || fail('Choose one map to fight on.');
  if (a.stock !== undefined) return fightMap(a.stock) ?? fail(`There is no stock map "${a.stock.slice(0, 60)}".`);
  if (a.bound !== undefined) {
    choices.bound.some((x) => x.bound === a.bound) || fail(`No map "${a.bound.slice(0, 60)}" is bound to this spot.`);
    // A map made at the table (the atlas editor binds one to a pin) is not the world file's: it is read from its place.
    const made = Object.values(s.world?.nodes ?? {}).find((x) => x.added && !x.map && madeKey(x.id) === a.bound);
    return a.map ?? (made ? playedMap(s, made.id) : null) ?? fightMap(a.bound) ?? fail('That map must come with the action.');
  }
  return a.map ?? fail('Choose a map to fight on: one bound to the spot, a stock map, or one drawn now.');
}
// Makes the site and sets `ids` down on it, at its `near` entry unless `entry` names another. Returns its id.
export function intoSite(s, { doc, name, parent, pin, ids, entry, along }, ev, wayside = false) {
  Object.keys(s.world?.nodes ?? {}).length < TRAVEL_LIMITS.nodes || fail(`A world has at most ${TRAVEL_LIMITS.nodes} places.`);
  const up = parent !== null && depthOf(s, parent) + 1 <= TRAVEL_LIMITS.depth ? parent : null;
  up !== null || wayside || fail(`Places nest ${TRAVEL_LIMITS.depth} deep at most.`);
  // The map goes by the site's name: a stock map's own ("forest ambush") would tell the players of the foes.
  const map = readMap(doc), id = nodeIdFor(s, name);
  map.name = name;
  const at = entry ?? (map.entries ?? []).find((en) => en.kind === 'near')?.id ?? null;
  // Where each of those taken along came from: the DM's, on the site, until it is let go or kept.
  const took = along?.length ? Object.fromEntries(along.map((e) => [e.id, { node: s.place, pin: pinOf(s, e.id), pos: { ...e.pos } }])) : null;
  s.world.nodes[id] = { id, kind: 'map', name, ...(up !== null ? { parent: up } : {}), added: true, site: true, ...(pin ? { pin } : {}), ...(took ? { took } : {}) };
  arrive(s, { map }, ev, { to: id, ids, entry: at, wayside, along });
  if (own(s.world.came, id)) delete s.world.came[id];        // which end of the map they were set down at is nobody's to know but the DM's
  return id;
}
function forgetSite(s, id) {
  delete s.world.nodes[id];
  if (own(s.world.came, id)) delete s.world.came[id];
  forgetKnowing(s, id);
}
// A site the DM keeps is a place like any made at the table, with a pin on the map above it beside the one they stood at (none, if they stood at none).
export function keepSite(s, node) {
  const up = nodeOf(s, node.parent), by = up?.kind === 'nav' ? (up.pins ?? []).find((p) => p.id === node.pin) : null;
  if (by && Array.isArray(by.at)) {
    up.pins.length < WORLD_LIMITS.pins || fail(`${placeName(s, up.id)} has ${WORLD_LIMITS.pins} pins, the most there may be: remove one to keep this place.`);
    const taken = (id) => Object.values(s.world.nodes).some((x) => has(x.pins, id)) || Object.values(s.known?.pins ?? {}).some((l) => Array.isArray(l) && l.includes(id));
    const wide = Array.isArray(up.size) ? up.size[0] : by.at[0] + 100, step = Math.max(1, Math.round(wide / 50));
    up.pins.push({ id: idFrom(node.name, taken, 'pin'), at: [by.at[0] + step <= wide ? by.at[0] + step : Math.max(0, by.at[0] - step), by.at[1]], name: node.name, to: node.id, added: true, edited: true });
  }
  delete node.site; delete node.pin; delete node.took;                       // whoever is there stays there
}
// Who of those taken along to a site (`node.took`) goes back when it is let go: the living who are still among its creatures, `here`, and are not leaving with the party (`leaving`).
function goingHome(node, here, leaving = new Set()) {
  return Object.entries(node?.took ?? {}).filter(([id]) => own(here, id) && !here[id].dead && !leaving.has(id)).map(([id, was]) => ({ ...was, e: here[id] }));
}
// Puts them back, out of the site already (`split`, which gave `effects`): where they stood and at their pin, in the place in play or a parked one. The road keeps nobody once the party is off it: the DM is told who is lost.
function sendHome(s, homes, effects, ev) {
  const ids = new Set(homes.map((h) => h.e.id)), lost = [];
  for (const { e, node, pin, pos } of homes) {
    if (e.riding && !ids.has(e.riding.on)) delete e.riding;                  // a mount or a rider that stays behind
    if (e.rider && !ids.has(e.rider)) delete e.rider;
    const up = node === ROAD ? null : nodeOf(s, node);
    const into = node === s.place ? s : s.parked?.[node] ?? (up && !isBattle(up) ? ((s.parked ??= {})[node] = newRecord(holdingMap(), s.clock)) : null);
    if (!into) { lost.push(e.name); continue; }
    e.pos = { ...pos };
    into.entities[e.id] = e;
    if (into !== s) sinceInto(s, into, null, [e.id]);
    setPin(s, e.id, (up?.pins ?? []).some((p) => p.id === pin) ? pin : null);
  }
  for (const fx of effects) {
    const into = homes.map((h) => (own(s.entities, h.e.id) ? s : Object.values(s.parked ?? {}).find((r) => own(r.entities, h.e.id)))).find((p, i) => p && (homes[i].e.id === fx.source || (fx.parts ?? []).some((x) => x.target === homes[i].e.id)));
    if (into) (into.effects ??= []).push(fx);
  }
  if (lost.length) ev.push({ type: 'manual', actor: null, name: 'Taken along', partial: true, text: `${lost.join(', ')} could not be taken back: the party is off the road ${lost.length === 1 ? 'it was' : 'they were'} taken from, and ${lost.length === 1 ? 'is' : 'are'} gone with that place. Add ${lost.length === 1 ? 'it' : 'them'} again if you want ${lost.length === 1 ? 'it' : 'them'}.` });
}
// `nodeAdd { node: { site: true, name? }, bound? | stock? | map?, who?, entry?, foes?, take?, hidden?, start? }`: "Fight here". The group (the party, or `who`) goes from the navigation map or scene in play into a site made at its pin; the
// foes, if any are named, and those the DM takes along (`take`), are set down at its far end.
function siteAdd(s, a, ev) {
  const n = a.node;
  noFight(s);
  n.site === true || fail('"site" is true or left out.');
  !s.journey || fail('The party is on a journey: call the fight with journeyFight.');
  (n.kind === undefined || n.kind === 'map') && n.parent === undefined && a.here === undefined || fail('A place to fight at is a battle map, under the place in play.');
  const here = nodeOf(s, s.place ?? null) || fail('The table is not at a place of the world.');
  !isBattle(here) || fail(`${placeName(s, s.place)} is a battle map already: the fight can start here.`);
  const ids = named(s.entities, a.who, partyIn(s.entities)), pins = new Set(ids.map((id) => pinOf(s, id)));
  ids.length || fail('Nobody of the party is there.');
  pins.size === 1 || fail('They stand at different pins: name who fights, one group at a time.');
  const pin = [...pins][0], p = (here.pins ?? []).find((x) => x.id === pin) ?? null;
  const name = siteName(n.name, p?.name ?? here.name ?? 'The place'), foes = foesOf(s, a);
  const taken = takeOf(s, a, goingWith(s.entities, ids).ids ?? new Set(ids));
  const doc = chosenMap(s, a, fightChoices(s, ids));
  const id = intoSite(s, { doc, name, parent: s.place, pin, ids, entry: a.entry, along: taken }, ev);
  ev.push({ type: 'nodeAdded', node: id, name, kind: 'map', site: true });
  if (foes.list.length || taken.length) placeFoes(s, foes, null, ev, taken);
}
export function siteName(given, otherwise) {
  if (given === undefined) return String(otherwise).slice(0, TRAVEL_LIMITS.name);
  (typeof given === 'string' && given.trim() && given.length <= TRAVEL_LIMITS.name) || fail(`A place needs a name of 1 to ${TRAVEL_LIMITS.name} letters.`);
  return given.trim();
}

// ---------- the foes of such a fight ----------
export const MOST_FOES = 40;
// How far off foes stand where the DM asks for them close (`close`: an ambush, #2367): one move of most heroes.
export const CLOSE_FEET = 30;
// Puts one creature of the monster `tpl` (its record; `key`, its id) at a place already checked. `spawn` (dm.js) and the foes below are put on the map by it.
export function putCreature(s, key, tpl, pos, { name, type, hidden }, ev) {
  const id = `m${++s.seq}`;
  s.entities[id] = makeEntity(tpl, { id, tpl: key, name, pos, ...(type ? { type } : {}), ...(hidden ? { hidden: true } : {}) });
  ev.push({ type: 'spawned', id });
  noteRuns(s, s.entities[id], 'added');                   // abilities the DM runs for it (todo.js)
  return s.entities[id];
}
// The foes an action names, or a table's row (`given`), with `hidden` (the DM shows them when they like), `start` (false: they are set down and no fight starts yet) and `close` (they stand at most CLOSE_FEET off,
// whatever the distance rolled or the far end). Checked before anything is changed; the dice of a count are rolled as they are placed.
export function foesOf(s, a, given = null) {
  for (const k of ['hidden', 'start', 'close']) a[k] === undefined || typeof a[k] === 'boolean' || fail(`"${k}" is true or false.`);
  !(a.hidden && a.start) || fail('A fight does not start with foes nobody has seen: show them first, or leave out "hidden".');
  const list = a.foes ?? given ?? [];
  (Array.isArray(list) && list.length <= WORLD_LIMITS.foes) || fail(`"foes" is a list of at most ${WORLD_LIMITS.foes} monsters.`);
  for (const f of list) {
    (isRec(f) && typeof f.monster === 'string' && Object.hasOwn(MONSTERS, f.monster)) || fail(`There is no monster "${String(f?.monster).slice(0, 60)}".`);
    (f.count === undefined || (Number.isInteger(f.count) && f.count >= 1 && f.count <= WORLD_LIMITS.foeCount) || (typeof f.count === 'string' && FOE_COUNT.test(f.count))) || fail(`A foe's "count" is a whole number from 1 to ${WORLD_LIMITS.foeCount}, or dice such as "1d4+1".`);
  }
  return { list, hidden: a.hidden === true, start: a.start !== false && a.hidden !== true, close: a.close === true };
}
// `take: [ids]`: creatures not of the party that stand on the place in play, brought along to the fight as they are (id, name, Hit Points, conditions, hidden or not), with whoever goes with them (a mount, its rider, a
// companion). `going`: the ids of the party's group. Checked before anything is changed; returns the creatures.
export function takeOf(s, a, going) {
  const list = a.take ?? [];
  (Array.isArray(list) && list.length <= 500 && list.every((id) => typeof id === 'string')) || fail('"take" is a list of creatures.');
  new Set(list).size === list.length || fail('Name each creature once.');
  const other = (id) => {
    const e = s.entities[id];
    e.side !== 'party' || fail(`${e.name} is of the party: only others are taken along.`);
    !going.has(id) || fail(`${e.name} goes with the party already.`);
  };
  for (const id of list) {
    if (!own(s.entities, id)) {
      const away = Object.values(s.parked ?? {}).find((r) => own(r.entities, id));
      fail(away ? `${away.entities[id].name} does not stand here: only a creature of this place can be taken along.` : 'No such creature.');
    }
    other(id);
    !s.entities[id].dead || fail(`${s.entities[id].name} is dead: it stays where it lies.`);
  }
  if (!list.length) return [];
  const g = goingWith(s.entities, list);
  g.ids || fail(g.problem);
  for (const id of g.ids) other(id);
  // A companion already dead stays where it lies when its master is taken (#2409).
  const taken = [...g.ids].map((id) => s.entities[id]).filter((e) => !(e.dead && g.ids.has(e.bond?.to)));
  taken.length <= MOST_FOES || fail(`A fight is given at most ${MOST_FOES} foes at once: take fewer along.`);
  return taken;
}
// Sets foes down: `distance` ({ feet, dice }) from the first of the party in the marching order, on the line to the map's far end, at the nearest places that fit; at the far end where there is no distance, or the map is too
// small for it (the DM is told). With `close` the distance is CLOSE_FEET at most, and the arena keeps its usual size. Then their rooms are shown and the fight starts, unless they are hidden or `start` is false.
// `into` (`enter`, #2412): the ids of those who came in, where the map is a place that may hold creatures already. They stay where they stand. A hidden one of them changes nothing a player sees: a creature that is seen
// takes no other cell and no other name for it (the DM is told if they share one), and it is left out of a fight that starts.
export function placeFoes(s, { list, hidden, start, close }, distance, ev, taken = [], into = null) {
  if (close && !(distance?.feet <= CLOSE_FEET)) distance = { feet: CLOSE_FEET };
  const G = gridOf(s.map), party = Object.values(s.entities).filter((e) => e.side === 'party' && !e.dead && (!into || into.has(e.id)));
  party.length || fail('Nobody of the party is there.');
  const lurks = (e) => !!into && e.side !== 'party' && !!e.hidden;
  const lay = Object.values(s.entities).filter((e) => lurks(e) && !e.dead);           // hidden here before anyone is set down
  const from = { ...marchOrder(party)[0].pos }, far = farEnd(s, G, from, into ? lurks : null), full = G.dist(from, far), cells = distance ? Math.max(1, Math.round(distance.feet / (s.map.cellFeet ?? 5))) : Infinity;
  const small = distance && cells > full;
  let at = far;
  if (cells < full) { const a = G.toWorld(from), b = G.toWorld(far), t = cells / full; at = G.fromWorld(a.x + (b.x - a.x) * t, a.z + (b.z - a.z) * t); }
  // The places near that spot, ring by ring; in a ring, those that keep the distance best.
  const off = (h) => Math.abs(G.dist(from, h) - Math.min(cells, full));
  const spots = G.range(at, 12).map((h) => ({ q: h.q, r: h.r, z: from.z, n: G.dist(h, at), off: off(h) })).sort((x, y) => x.n - y.n || x.off - y.off || x.q - y.q || x.r - y.r);
  // As many as a fight is given (MOST_FOES) and the map has room for: a table's row may ask for more (its counts are the pack's, or dice), and then the DM is told who is left out.
  const placed = [], left = [];
  // `blind`: one the players will see, whose cell a hidden creature already there does not move.
  const spotFor = (body, blind = false) => {
    for (const c of spots) { try { return placeCreature(s, body, { q: c.q, r: c.r, z: c.z }, blind && into ? { ignore: lurks } : {}); } catch (err) { if (!(err instanceof RuleError)) throw err; } }
    return null;
  };
  // Those taken along come as they are; a rider takes no cell of its own, as in `spotsFor`. What is nobody's to see is set down after all that is seen, so that it moves no visible foe's place and gives no name a number.
  const mountOf = (e) => taken.find((m) => m.id === e.riding?.on && m.rider === e.id) ?? null;
  const riderOf = (m) => taken.find((e) => mountOf(e) === m) ?? null;
  const units = taken.filter((e) => !mountOf(e)).map((m) => [m, ...(riderOf(m) ? [riderOf(m)] : [])]);
  const bring = (unseen) => {
    for (const unit of units.filter((u) => u.every((e) => e.hidden) === unseen)) {
      const pos = spotFor(unit[0], !unseen) ?? fail(`There is no room on this map for ${unit[0].name}: choose another, or leave it where it is.`);
      for (const e of unit) { e.pos = { ...pos }; s.entities[e.id] = e; setPin(s, e.id, null); placed.push(e); }
    }
  };
  const named = () => {
    let made = 0;
    for (const f of list) {
      const tpl = MONSTERS[f.monster], count = Math.max(1, typeof f.count === 'string' ? roll(s, f.count).total : f.count ?? 1);
      let n = 0;
      for (; n < count && made < MOST_FOES - taken.length; n++, made++) {
        const pos = spotFor({ size: tpl.size }, !hidden);
        if (!pos) break;
        const counted = Object.values(s.entities).filter((o) => hidden || !lurks(o));
        let k = counted.filter((o) => o.tpl === f.monster).length + 1;
        while ((taken.length || into) && Object.values(s.entities).some((o) => (hidden || !lurks(o)) && o.name === `${tpl.name} ${k}`)) k++;      // one taken along, or there already, keeps its name
        placed.push(putCreature(s, f.monster, tpl, pos, { name: `${tpl.name} ${k}`, hidden }, ev));
      }
      if (n < count) left.push({ name: tpl.name, n: count - n, of: count });
    }
  };
  bring(false);
  if (hidden) { bring(true); named(); } else { named(); bring(true); }
  placed.length || fail('There is no room on this map for any of the foes: choose another.');
  if (left.length) ev.push({ type: 'manual', actor: null, name: 'Foes left out', partial: true, text: `${left.reduce((t, x) => t + x.n, 0)} of the foes were not set down: ${left.map((x) => `${x.name}, ${x.n} of ${x.of}`).join('; ')}. A fight is given at most ${MOST_FOES} foes at once, and no more than the map has room for. Add the rest as you like.` });
  const ids = placed.map((e) => e.id);
  ev.push({ type: 'foesPlaced', ids, ...(distance ? { feet: distance.feet, ...(distance.dice ? { dice: distance.dice } : {}) } : {}), far: !distance || !!small });
  if (small) ev.push({ type: 'manual', actor: null, name: 'Encounter distance', partial: true, text: `The foes are met ${distance.feet} feet away, and this map is not that long: they stand at its far end, ${full * (s.map.cellFeet ?? 5)} feet away.` });
  // Nothing is shown, and no fight starts, for the sake of what nobody sees: not a room, not the arena's middle or size.
  const seen = placed.filter((e) => !e.hidden);
  const shared = seen.filter((e) => lay.some((h) => overlapAt(h, h.pos, e, e.pos, G)));
  if (shared.length) ev.push({ type: 'manual', actor: null, name: 'Arrival', partial: true, text: `${shared.map((e) => e.name).join(', ')} ${shared.length === 1 ? 'was' : 'were'} set down where a hidden creature stands, so they share a cell. Move one as you judge.` });
  if (!seen.length) {
    const others = into && Object.values(s.entities).some((e) => e.side === 'foe' && !e.hidden && !e.dead);
    if (start && !list.length) ev.push({ type: 'manual', actor: null, name: 'Initiative', partial: true, text: others ? 'No fight has started: those you brought are hidden. Call for initiative when you mean to.' : 'No fight has started: all the foes here are hidden. Show one, or call for initiative when you mean to.' });
    return ids;
  }
  for (const e of seen) { const sf = under(s.map, e.pos), r = sf ? regionAt(s.map, sf.level.id, e.pos) : null; if (r && !r.revealed) revealRegion(s, r, ev); }
  lookAround(s, ev);
  if (start) {
    const a = G.toWorld(from), b = G.toWorld(seen[0].pos), center = G.fromWorld((a.x + b.x) / 2, (a.z + b.z) / 2);
    // A hidden one taken along is left out of this fight, as whatever a staged fight leaves out is (`only`, #2078): a fight that holds it would show it.
    const lurking = [...lay, ...placed].filter((e) => e.hidden);
    // Into a prepared place the arena is at least a hand-called fight's, and holds the foes there that the party sees within such a fight's reach of anyone coming into it. Nothing unseen sizes it.
    const near = into ? Object.values(s.entities).filter((o) => o.side === 'foe' && !o.dead && !concealed(s.map, o, (c) => aloft(s, c)) && [...party, ...seen].some((e) => G.dist(o.pos, e.pos) <= ARENA_RADIUS)) : [];
    startEncounter(s, { q: center.q, r: center.r }, ev, Math.min(100, Math.max(close || into ? ARENA_RADIUS : 4, ...[...party, ...seen, ...near].map((e) => G.dist(center, e.pos) + 1))), null, { dm: true, ...(lurking.length ? { only: (e) => !lurking.includes(e) } : {}) });
    if (lurking.length) ev.push({ type: 'manual', actor: null, name: 'Initiative', partial: true, text: `Still hidden and out of this fight: ${lurking.map((e) => e.name).join(', ')}. Show ${lurking.length === 1 ? 'it' : 'them'} when you choose, then bring ${lurking.length === 1 ? 'it' : 'them'} in.` });
  }
  return ids;
}
// The end of the map foes come from: its `far` entry, or, where it has none, the cell of the party's own level that is farthest from them and can be stood on. Into a prepared place (`ignore`, #2412) a party that came
// in by the `far` entry gets the farthest cell too, and a creature there that `ignore` names does not count.
function farEnd(s, G, from, ignore = null) {
  const en = (s.map.entries ?? []).find((x) => x.kind === 'far'), st = en && s.map.starts.find((x) => x.entry === en.id);
  if (st && !(ignore && s.map.starts.some((x) => x.entry === en.id && x.q === from.q && x.r === from.r))) return { q: st.q, r: st.r };
  const level = under(s.map, from)?.level ?? s.map.levels[0];
  const cells = Object.keys(level.tiles).map((k) => { const [q, r] = k.split(',').map(Number); return { q, r, z: from.z, n: G.dist(from, { q, r }) }; }).sort((x, y) => y.n - x.n || x.q - y.q || x.r - y.r);
  for (const c of cells) { try { placeCreature(s, { size: 'medium' }, c, ignore ? { ignore } : {}); return { q: c.q, r: c.r }; } catch (err) { if (!(err instanceof RuleError)) throw err; } }
  return { q: from.q, r: from.r };
}

export const handlers = {
  worldIndex,
  sigil,
  study,
  // { type: 'enter', pin, who?, map?, stale?, foes?, take?, hidden?, start?, close? }: from the navigation node in play into the place a pin leads to, at the
  // pin's entry (or that place's default). `who` defaults to the party at that pin or at no pin, or, with nobody there,
  // the whole party in the node (going between pins is `jump`, W5).
  // A player goes in from the pin they stand at, so that going in never saves the way there.
  // `foes`, `take`, `hidden`, `start`, `close` are the DM's alone (#2412): "Fight here" on the pin's own battle map, as `nodeAdd` with `site` takes them. The place is not thrown away, so those taken along stay.
  enter(s, a, ctx, ev) {
    mayMove(s, ctx);
    const fighting = ['foes', 'take', 'hidden', 'start', 'close'].some((k) => a[k] !== undefined);
    ctx.role === 'dm' || !fighting || fail('Only the DM can set foes down or start a fight on the way in.');
    noFight(s);
    const here = nodeOf(s, s.place) || fail('The table is not at a place of the world.');
    here.kind === 'nav' || fail(`${placeName(s, s.place)} is not a navigation map: there is nothing to go into.`);
    typeof a.pin === 'string' || fail('Name a pin by its id.');
    const p = (here.pins ?? []).find((x) => x.id === a.pin) || fail(ctx.role === 'dm' ? `${placeName(s, s.place)} has no pin "${a.pin}".` : NO_SUCH_PLACE);
    (typeof p.to === 'string' && nodeOf(s, p.to)) || fail(`${p.name ?? 'That pin'} leads nowhere.`);
    if (ctx.role !== 'dm') {
      const near = (id) => pinOf(s, id) === p.id, asked = ownMovers(s, ctx, a.who), far = asked.find((id) => !near(id));
      const ids = a.who === undefined ? asked.filter(near) : asked;
      (ids.length && (a.who === undefined || far === undefined)) || fail(`${s.entities[far].name} is not there. Go there first.`);
      return arriveAs(s, a, ctx, ev, { to: p.to, ids, entry: isBattle(nodeOf(s, p.to)) ? p.entry ?? null : null });
    }
    const at = Object.values(s.entities).filter((e) => e.side === 'party' && [p.id, null].includes(pinOf(s, e.id))).map((e) => e.id);
    const ids = named(s.entities, a.who, at.length ? at : partyIn(s.entities));
    const battle = isBattle(nodeOf(s, p.to));
    battle || !fighting || fail(`${placeName(s, p.to)} is not a battle map: there is no fight to start there. Leave out the foes to go in.`);
    const foes = foesOf(s, a), going = goingWith(s.entities, ids).ids ?? new Set(ids), taken = takeOf(s, a, going);
    arrive(s, a, ev, { to: p.to, ids, entry: battle ? p.entry ?? null : null, ctx, along: taken });
    if (foes.list.length || taken.length) placeFoes(s, foes, null, ev, taken, going);
  },
  // { type: 'leave', who?, keep?, map?, stale? }: from the place in play up to the place above it, at the pin there that leads
  // back (on a navigation node), or that place's default. `who` defaults to the whole party. Out of a site made for a fight (`nodeAdd` with `site`) they come back to the pin they stood at, and the site is
  // thrown away once nobody of the party is left there, unless `keep` says it is to stay, with a pin of its own.
  leave(s, a, ctx, ev) {
    mayMove(s, ctx);
    noFight(s);
    const here = nodeOf(s, s.place) || fail('The table is not at a place of the world.');
    !(s.journey && s.journey.wayside === s.place) || fail('They are on a journey: take them back to the road (journeyResume).');
    a.keep === undefined || (typeof a.keep === 'boolean' && ctx.role === 'dm' && here.site) || fail('"keep" is the DM\'s, for a place made for a fight: true to keep it, or left out.');
    const up = (typeof here.parent === 'string' && nodeOf(s, here.parent)) || fail(`${placeName(s, s.place)} has no place above it.`);
    const stood = up.kind === 'nav' && (up.pins ?? []).some((x) => x.id === here.pin) ? here.pin : null;      // a site: the pin they were at when the fight was called
    if (a.keep) keepSite(s, here);
    const back = here.site || a.keep ? stood : up.kind === 'nav' ? ((up.pins ?? []).find((x) => x.to === s.place && !x.held) ?? (up.pins ?? []).find((x) => x.to === s.place))?.id ?? null : null;      // by a pin the DM holds back only if there is no other
    const ids = ctx.role === 'dm' ? named(s.entities, a.who, partyIn(s.entities)) : ownMovers(s, ctx, a.who);
    arriveAs(s, a, ctx, ev, { to: here.parent, ids, pin: back, drop: !!here.site });
  },
  // { type: 'jump', pin, who?, minutes? }: to another pin of the navigation node in play (Decision 1). It takes the DM's `minutes` (0 is none); else the time of the route that joins the two
  // pins; else the straight way by the node's scale at Normal pace; else none. `who` defaults to the group: the party at one pin (for a player, their characters there).
  jump(s, a, ctx, ev) {
    mayMove(s, ctx);
    noFight(s);
    !s.journey || fail(JOURNEY_ON);
    const id = s.place, here = nodeOf(s, id) || fail('The table is not at a place of the world.');
    here.kind === 'nav' || fail(`${placeName(s, id)} is not a navigation map: there are no pins to go between.`);
    const dm = ctx.role === 'dm', pins = here.pins ?? [];
    typeof a.pin === 'string' || fail('Name a pin by its id.');
    const to = pins.find((x) => x.id === a.pin) || fail(dm ? `${placeName(s, id)} has no pin "${a.pin}".` : NO_SUCH_PLACE);
    if (a.minutes !== undefined) {
      dm || fail('Only the DM can say how long it takes.');
      (typeof a.minutes === 'number' && Number.isFinite(a.minutes) && a.minutes >= 0 && a.minutes <= MOST_MINUTES) || fail(`Give the minutes as a number from 0 to ${MOST_MINUTES.toLocaleString('en-US')}.`);
    }
    // Who goes, and the one pin they set out from (null: they stand at none, so there is no way to measure).
    const elsewhere = (ids) => ids.filter((x) => pinOf(s, x) !== to.id);
    const asked = dm ? named(s.entities, a.who, null) : ownMovers(s, ctx, a.who);
    const ids = a.who !== undefined ? asked : elsewhere(asked ?? partyIn(s.entities));
    ids.length || fail(`${dm ? 'Nobody of the party is anywhere else on this map' : 'You are already there'}.`);
    const there = ids.find((x) => pinOf(s, x) === to.id);
    there === undefined || fail(`${s.entities[there].name} is already there.`);
    const from = pinOf(s, ids[0]);
    ids.every((x) => pinOf(s, x) === from) || fail('They stand at different pins: name who goes, one group at a time.');
    dm || from !== null || fail('You stand at no pin of this map, so nothing says how far it is. Ask the DM.');
    const going = movers(s.entities, ids);
    // How long. A player's way is judged by the routes they know alone: one they were not shown is not taken, not refused and not hinted at; the DM is told of it. The DM's takes one the players know first.
    const start = pins.find((x) => x.id === from) ?? null, known = new Set(knownOf(s)?.routes ?? []);
    const joined = start ? routesBetween(s.world?.routes, id, from, to.id) : [];
    const way = joined.find((x) => known.has(x.route.id)) ?? (dm ? joined[0] : undefined) ?? null;
    let minutes = 0, by = 'none';
    if (a.minutes !== undefined) { minutes = a.minutes; by = 'given'; }
    else if (way) {
      const vessel = typeof way.route.aboard === 'string' ? nodeOf(s, way.route.aboard)?.vessel ?? null : null;
      minutes = routeMinutes(way.route, here, start, to, { vessel, back: way.back }); by = 'route';
      minutes !== null || fail(dm ? `Nothing says how long ${routeName(s.world, way.route)} takes this way: give the minutes.` : 'Only the DM can say how long that way takes. Ask the DM.');
    } else if (start) { const m = scaleMinutes(here, start, to); if (m !== null) { minutes = m; by = 'scale'; } }
    minutes <= MOST_MINUTES || fail('That is too far for one step: give the minutes.');
    dm || minutes <= DAY_MINUTES || fail('That is more than a day of travel (8 hours): a journey is the DM\'s to start.');
    // Everything is checked: the time passes, then they are there.
    if (minutes > 0) timePasses(s, ev, minutes);
    const gone = [...going].filter((x) => own(s.entities, x));
    for (const x of gone) setPin(s, x, to.id);
    if (by === 'route' && gone.some((x) => s.entities[x].side === 'party')) routeKnown(s, { route: way.route.id });      // travelled, so known (Decision 12)
    ev.push({ type: 'jumped', node: id, pin: to.id, name: to.name ?? placeName(s, to.to ?? id), from, ids: gone, minutes, by, ...(by === 'route' ? { route: way.route.id } : {}) });
    // A step from pin to pin rolls no check, and a player's Go there may take a way that has an encounter table (#2392): the DM alone is told, after the move, and nothing else differs.
    const tabled = dm ? null : (way ?? joined[0])?.route;
    if (tabled?.encounters?.roll) ev.push({ type: 'manual', actor: ids[0], name: 'Travel', partial: true, waits: true,
      text: `${gone.filter((x) => s.entities[x].side === 'party').map((x) => s.entities[x].name).join(', ')} went from ${start.name ?? placeName(s, start.to ?? id)} to ${to.name ?? placeName(s, to.to ?? id)}. That way has an encounter table, and no check was rolled. One Undo takes the move back.` });
    if (!dm && !way && joined.length) ev.push({ type: 'manual', actor: ids[0], name: 'Travel', partial: true,
      text: `${routeName(s.world, joined[0].route)} joins these two pins, but the players have not been shown it: the way was counted ${by === 'scale' ? 'by the map\'s scale' : 'as taking no time'}.` });
  },
  // { type: 'goTo', node, stale?, map? }: the table's focus moves to a parked place, with everyone in it; the place in
  // play is parked with everyone in it. The clock does not move. Into a stale place it carries `stale`.
  goTo(s, a, ctx, ev) {
    dmOnly(ctx, 'move the table to another place');
    noFight(s);
    !s.journey || fail(JOURNEY_ON);
    const from = s.place ?? null;
    from !== null || fail('The map in play is not a place of the world. Add it as a place first (nodeAdd with here), so that it is kept.');
    nodeNamed(s, a.node);
    const to = a.node, name = placeName(s, to);
    to !== from || fail(`The table is already at ${name}.`);
    const rec = parkedOf(s, to) || fail(`Nobody and nothing is kept at ${name}.`);
    const answer = staleGate(s, to, rec, a);
    const plan = answer === 'reset' ? resetPlan(s, to, rec, a.map) : null;
    const map = plan ? null : wholeMap(s, to, rec, ctx);
    const parking = holdsAnything(s);
    capCheck(s, { parkingFrom: parking && !s.map.holding, unparking: battleRecord(rec) && !crossedRecord(rec), adding: false });
    if (map) rec.map = map;
    if (answer) answerStale(s, to, rec, answer, plan, ev);
    delete s.parked[to];
    if (parking) park(s, from, ev);
    else for (const fx of [...effectsOf(s)]) endEffect(s, ev, fx, 'the party moved on');
    bring(s, to, unparked(rec));
    catchUp(s, rec, Object.values(rec.entities), ev);
    ev.push({ type: 'map', map: s.map.id, name: s.map.name });
    ev.push({ type: 'cut', node: to, name, from });
    lookAround(s, ev);
    foldParked(s, lender(ctx));
  },
  // { type: 'forgetPlace', node }: a parked place's changes are let go (it will be built from the world pack, or the map
  // the DM gives, next time). Refused while anyone of the party is there.
  forgetPlace(s, a, ctx, ev) {
    dmOnly(ctx, 'let a place go');
    typeof a.node === 'string' || fail('Name a place by its id.');
    const name = placeName(s, a.node), rec = parkedOf(s, a.node) || fail(`Nothing is kept at ${name}.`);
    const there = Object.values(rec.entities).filter((e) => e.side === 'party');
    !there.length || fail(`${there.map((e) => e.name).join(', ')} ${there.length === 1 ? 'is' : 'are'} at ${name}. Bring ${there.length === 1 ? 'them' : 'them'} away first.`);
    const homes = goingHome(nodeOf(s, a.node), rec.entities), homeward = homes.length ? split(rec, new Set(homes.map((h) => h.e.id)), ev) : null;
    for (const fx of [...(rec.effects ?? [])]) endEffect(rec, ev, fx, 'the place was let go');
    delete s.parked[a.node];
    if (homeward) sendHome(s, homes, homeward.effects, ev);
    if (nodeOf(s, a.node)?.site) forgetSite(s, a.node);
    ev.push({ type: 'placeForgotten', node: a.node, name });
  },
  // { type: 'keepPlace', node }: the DM's answer to a stale place, keep it as left: the mark clears and the ten days
  // count again from now. Any parked battle place may be kept so.
  keepPlace(s, a, ctx, ev) {
    dmOnly(ctx, 'keep a place');
    typeof a.node === 'string' || fail('Name a place by its id.');
    const name = placeName(s, a.node), rec = parkedOf(s, a.node) || fail(`Nothing is kept at ${name}.`);
    battleRecord(rec) || fail(`${name} is not a battle map: it does not go stale.`);
    rec.stale = null; rec.kept = s.clock;
    ev.push({ type: 'placeKept', node: a.node, name, how: 'keep' });
  },
  // { type: 'resetPlace', node, map }: the other answer, put it back as prepared. `map` is the world pack's map of the
  // node, which the transport puts in the action (Decision 2; W3). The creatures not of the party, its lasting effects and
  // every change to its map are dropped; the party there is set down at the entry it came by.
  resetPlace(s, a, ctx, ev) {
    dmOnly(ctx, 'put a place back');
    typeof a.node === 'string' || fail('Name a place by its id.');
    const rec = parkedOf(s, a.node) || fail(`Nothing is kept at ${placeName(s, a.node)}.`);
    const plan = resetPlan(s, a.node, rec, a.map);
    applyReset(s, a.node, rec, plan, ev);
  },
  // { type: 'nodeAdd', node: { name, kind: 'map' | 'scene', parent? }, map?, here? }: a place made at the table, kept in
  // the index (`added: true`) and never written back to the world pack. A battle place takes its map now, kept as a parked
  // place nobody is at yet; `here: true` makes the map in play the place instead (the table is then at it). A pin on a
  // navigation node is `atlasEdit`'s (W5b). `node.site: true` is "Fight here" (Decision 7): see `siteAdd`.
  nodeAdd(s, a, ctx, ev) {
    dmOnly(ctx, 'add a place');
    const n = a.node;
    (n && typeof n === 'object' && !Array.isArray(n)) || fail('Describe the place: its name and kind.');
    if (n.site !== undefined) return siteAdd(s, a, ev);
    (typeof n.name === 'string' && n.name.trim() && n.name.length <= TRAVEL_LIMITS.name) || fail(`A place needs a name of 1 to ${TRAVEL_LIMITS.name} letters.`);
    ['map', 'scene'].includes(n.kind) || fail(NODE_KINDS.includes(n.kind) ? 'A navigation map is added with its picture in the atlas editor.' : 'A place made at the table is a battle map (map) or a scene.');
    n.parent === undefined || n.parent === null || nodeOf(s, n.parent) || fail(`There is no place "${n.parent}" to put it under.`);
    Object.keys(s.world?.nodes ?? {}).length < TRAVEL_LIMITS.nodes || fail(`A world has at most ${TRAVEL_LIMITS.nodes} places.`);
    const parent = n.parent ?? null;
    (parent === null ? 1 : depthOf(s, parent) + 1) <= TRAVEL_LIMITS.depth || fail(`Places nest ${TRAVEL_LIMITS.depth} deep at most.`);
    let map = null;
    if (a.here === true) {
      noFight(s);
      n.kind === 'map' || fail('Only a battle map can be the map in play.');
      a.map === undefined || fail('The map in play is the map: give no other.');
      (s.place ?? null) === null || fail(`The map in play is already ${placeName(s, s.place)}.`);
      !s.map.holding || fail('The table is on no battle map.');
    } else if (a.here !== undefined) fail('"here" is true or left out.');
    else if (n.kind === 'map') {
      a.map !== undefined || fail('A battle place needs its map.');
      map = readMap(a.map);
      capCheck(s, { adding: true });
    } else a.map === undefined || fail('A scene has no map.');
    const id = nodeIdFor(s, n.name.trim());
    const entries = (a.here === true ? s.map : map)?.entries;
    const node = { id, kind: n.kind, name: n.name.trim(), ...(parent !== null ? { parent } : {}), ...(entries ? { entries: entries.map((en) => ({ id: en.id, name: en.name, kind: en.kind })) } : {}), added: true };
    ((s.world ??= emptyWorld()).nodes ??= {})[id] = node;
    if (a.here === true) s.place = id;
    if (map) (s.parked ??= {})[id] = newRecord(map, s.clock);
    ev.push({ type: 'nodeAdded', node: id, name: node.name, kind: node.kind, ...(a.here === true ? { here: true } : {}) });
  },
};
