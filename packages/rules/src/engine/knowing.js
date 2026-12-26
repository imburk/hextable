// What creatures know of the places of a world, for Teleport and Word of Recall (docs/specs/travel.md, Decision 9; build row W8, #2207): how well, what they took from there, and where a sanctuary is. It is the table's and
// not the pack's: kept beside `sigils` (known.js) on `s.world`, through a new pack (`carryKnowing`), and the DM's alone (view-fields.js, STATE_FIELDS). engine/teleports.js reads it; the DM sets it with `atlasEdit`
// (`op: 'known'`, engine/atlasedit.js); arrivals (`cameTo`, engine/travel.js) and a casting at a place (`setSanctuary`) set it in play.
//
//   s.world.familiar:    { [creature id]: { [node]: level } }, a level of FAMILIAR: `described` (never been there), `once`, `casual` and `very`
//   s.world.links:       { [creature id]: [{ item, node, at }] }: things taken from a place, and the clock when they were
//   s.world.sanctuary:   { [creature id]: { node, at: { q, r, z, level } | entry | pin } }: where Word of Recall takes it
//   s.world.falsePlaces: [node]: places that are not what they were thought to be, or are no more ("False destination")
import { pruneSigils, showPlace } from '../known.js';
import { isBattle, nodeOf, placeName, TRAVEL_LIMITS } from '../places.js';
import { fail } from './shared.js';

const own = (o, k) => !!o && typeof o === 'object' && typeof k === 'string' && Object.hasOwn(o, k);
const isRec = (o) => !!o && typeof o === 'object' && !Array.isArray(o);
export const FAMILIAR = ['described', 'once', 'casual', 'very'];
const KEPT = ['familiar', 'links', 'sanctuary'];
export const LINK_MINUTES = 180 * 1440;                   // "within the last six months", as 6 times 30 days
const MOST_LINKS = 50;

// Who a creature id names, in the place in play or in a parked place: the record, or null.
export function creatureAnywhere(s, id) {
  if (own(s.entities, id)) return s.entities[id];
  for (const rec of Object.values(s.parked ?? {})) if (own(rec?.entities, id)) return rec.entities[id];
  return null;
}
// The party's creatures have come to a place: seen once, then "more than once". Only the DM says a place is very familiar. A site made for a fight, and the road, are nowhere to go back to.
export function cameTo(s, to, creatures) {
  const n = own(s.world?.nodes, to) ? s.world.nodes[to] : null;
  if (!n || n.site) return;
  for (const e of creatures) {
    if (e.side !== 'party' || e.dead) continue;
    const f = ((s.world.familiar ??= {})[e.id] ??= {}), was = own(f, to) ? f[to] : null;
    if (was === null || was === 'described') f[to] = 'once'; else if (was === 'once') f[to] = 'casual';
  }
}
// A creature that has left the game takes what it knows with it, its sigils too (`pruneSigils`, which reads the same `{ [creature id]: ... }` of each).
export function pruneKnowing(s) {
  pruneSigils(s);
  for (const k of KEPT) {
    if (!isRec(s.world?.[k])) continue;
    const box = { entities: s.entities, parked: s.parked, world: { sigils: s.world[k] } };
    pruneSigils(box);
    if (!box.world.sigils) delete s.world[k];
  }
}
// A place thrown away (a site made for a fight) takes a sanctuary made there with it; nothing else names one.
export function forgetKnowing(s, node) {
  for (const [who, x] of Object.entries(s.world.sanctuary ?? {})) if (x?.node === node) delete s.world.sanctuary[who];
  if (s.world.sanctuary && !Object.keys(s.world.sanctuary).length) delete s.world.sanctuary;
}
// What a new pack leaves of it: the places it still has. Returns whether anything was dropped.
export function carryKnowing(old, next) {
  let lost = false;
  const has = (node) => (typeof node === 'string' && own(next.nodes, node)) || !(lost = true);
  for (const [id, f] of Object.entries(isRec(old?.familiar) ? old.familiar : {})) {
    const keep = Object.entries(isRec(f) ? f : {}).filter(([node]) => has(node));
    if (keep.length) (next.familiar ??= {})[id] = Object.fromEntries(keep);
  }
  for (const [id, l] of Object.entries(isRec(old?.links) ? old.links : {})) {
    const keep = (Array.isArray(l) ? l : []).filter((x) => has(x?.node));
    if (keep.length) (next.links ??= {})[id] = structuredClone(keep);
  }
  for (const [id, x] of Object.entries(isRec(old?.sanctuary) ? old.sanctuary : {})) if (has(x?.node)) (next.sanctuary ??= {})[id] = structuredClone(x);
  const gone = (Array.isArray(old?.falsePlaces) ? old.falsePlaces : []).filter(has);
  if (gone.length) next.falsePlaces = gone;
  return lost;
}

// The entry of a battle place, or the pin of a navigation one, that `a` names: { entry }, { pin } or neither.
export function spotNamed(s, id, a) {
  const n = nodeOf(s, id), name = placeName(s, id), has = (list, x) => (Array.isArray(list) ? list : []).some((y) => y?.id === x);
  if (a.entry !== undefined && a.entry !== null) {
    isBattle(n) || fail(`${name} is not a battle map: it has no entries.`);
    has(n.entries, a.entry) || fail(`${name} has no entry "${String(a.entry).slice(0, 60)}".`);
    return { entry: a.entry };
  }
  if (a.pin === undefined || a.pin === null) return {};
  n.kind === 'nav' || fail(`${name} is not a navigation map: it has no pins.`);
  has(n.pins, a.pin) || fail(`${name} has no pin "${String(a.pin).slice(0, 60)}".`);
  return { pin: a.pin };
}
export function setSanctuary(s, e, to) {
  (s.world.sanctuary ??= {})[e.id] = to;
  if (e.side === 'party') showPlace(s, { node: to.node });
}

// ---------- the DM's word (`atlasEdit { op: 'known', do, ... }`) ----------
// Telling a party creature of a place makes it known to the table, as a sigil does, so that its player can name it. Each returns what the event says; everything is checked first.
const named = (s, id) => (typeof id === 'string' && own(s.world.nodes, id) ? s.world.nodes[id] : fail(typeof id === 'string' ? `There is no place "${id.slice(0, 60)}" in this world.` : 'Name a place by its id.'));
const whoOf = (s, id) => (typeof id === 'string' ? creatureAnywhere(s, id) ?? fail('No such creature.') : fail('Name who.'));
const takeOf = (a) => (a.take === undefined || typeof a.take === 'boolean' ? a.take === true : fail('"take" is true or false.'));
const LEVEL_TEXT = { described: 'has had it described', once: 'has seen it once', casual: 'has seen it more than once', very: 'knows it very well', none: 'does not know it' };
// Puts `value` under a creature's id in one of KEPT, or takes it away when there is nothing of it.
function put(s, k, id, value) {
  if (value) (s.world[k] ??= {})[id] = value;
  else if (own(s.world[k], id)) { delete s.world[k][id]; if (!Object.keys(s.world[k]).length) delete s.world[k]; }
}
export const KNOWN_FIELDS = { level: ['who', 'node', 'level'], false: ['node', 'false'], link: ['who', 'node', 'item', 'take'], sanctuary: ['who', 'node', 'entry', 'pin', 'take'] };
export const KNOWN_OPS = {
  // { who, node, level }: how well a creature knows a place, one of FAMILIAR, or 'none'.
  level(s, a) {
    const e = whoOf(s, a.who), n = named(s, a.node);
    own(LEVEL_TEXT, a.level) || fail(`"level" can be: ${Object.keys(LEVEL_TEXT).join(', ')}.`);
    const f = own(s.world.familiar, e.id) ? { ...s.world.familiar[e.id] } : {};
    if (a.level === 'none') delete f[n.id]; else f[n.id] = a.level;
    put(s, 'familiar', e.id, Object.keys(f).length ? f : null);
    if (a.level !== 'none' && e.side === 'party') showPlace(s, { node: n.id });
    return { node: n.id, who: e.id, text: `${placeName(s, n.id)}: ${e.name} ${LEVEL_TEXT[a.level]}` };
  },
  // { node, false }: whether the place is a false destination, for whoever teleports there.
  false(s, a) {
    const n = named(s, a.node);
    typeof a.false === 'boolean' || fail('"false" is true or false.');
    const list = (s.world.falsePlaces ?? []).filter((x) => x !== n.id);
    if (a.false) list.push(n.id);
    if (list.length) s.world.falsePlaces = list; else delete s.world.falsePlaces;
    return { node: n.id, text: `${placeName(s, n.id)} is ${a.false ? 'a false destination' : 'what it seems'}` };
  },
  // { who, node, item, take? }: the creature has a thing taken from the place just now (`item`, the DM's words), good for LINK_MINUTES. `take`: it has it no more.
  link(s, a) {
    const e = whoOf(s, a.who), n = named(s, a.node), take = takeOf(a);
    (typeof a.item === 'string' && a.item.trim() && a.item.length <= TRAVEL_LIMITS.name) || fail(`Name the thing in 1 to ${TRAVEL_LIMITS.name} letters.`);
    const item = a.item.trim(), have = own(s.world.links, e.id) && Array.isArray(s.world.links[e.id]) ? s.world.links[e.id] : [], rest = have.filter((x) => !(x?.item === item && x.node === n.id));
    if (take) rest.length < have.length || fail(`${e.name} has no "${item}" from ${placeName(s, n.id)}.`);
    else { rest.length < MOST_LINKS || fail(`${e.name} has ${MOST_LINKS} such things already.`); rest.push({ item, node: n.id, at: s.clock }); }
    put(s, 'links', e.id, rest.length ? rest : null);
    if (!take && e.side === 'party') showPlace(s, { node: n.id });
    return { node: n.id, who: e.id, text: `${e.name} ${take ? 'no longer has' : 'has'} "${item}", taken from ${placeName(s, n.id)}` };
  },
  // { who, node, entry? | pin?, take? }: where Word of Recall takes the creature (its own casting there does it too), or nowhere any more.
  sanctuary(s, a) {
    const e = whoOf(s, a.who);
    if (takeOf(a)) {
      own(s.world.sanctuary, e.id) || fail(`${e.name} has no sanctuary.`);
      put(s, 'sanctuary', e.id, null);
      return { who: e.id, text: `${e.name} has no sanctuary any more` };
    }
    const n = named(s, a.node);
    setSanctuary(s, e, { node: n.id, ...spotNamed(s, n.id, a) });
    return { node: n.id, who: e.id, text: `${placeName(s, n.id)} is the sanctuary of ${e.name}` };
  },
};
