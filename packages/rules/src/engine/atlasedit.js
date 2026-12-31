// The atlas editor's engine side (engine.js; docs/specs/travel.md, Decision 13; build row W5b): the DM's one action `atlasEdit { op, do?, ... }`, which draws in the index of the world the state keeps
// (`s.world`, places.js) and nowhere else: the pack in the table's record is never rewritten, so an edit is undone, saved and exported like anything else in the state. `worldFile` (worldpack.js) writes a new
// world file from the two together. Everything is checked before anything changes, with the pack linter's own rules for a pin, a route and a navigation map, inside WORLD_LIMITS.
//
//   { op: 'pin', do: 'add', node, at: [x, y], name, to?, entry?, battle? }              a pin on a navigation map
//   { op: 'pin', do: 'change', node, pin, at?, name?, to?, entry?, battle? }            moved, renamed, led elsewhere (`to: null`: nowhere)
//   `battle` is the map a fight at the pin may be fought on (Decision 7): a battle place of the world by its id, a map the world names already, or '@play', a copy of the map in play (while that is no place), kept
//   as a place under the pin's navigation map that the players are told nothing of; null for none. Kept as a world file has it, a list of map keys.
//   { op: 'table', do: 'set', route, table?, name?, die?, rows?, every?, roll? }         a route's encounter table, as a world file has one: written (new, or the route's own changed), or another table of the world taken (`table`)
//   { op: 'table', do: 'remove', route }                                                the route has no encounter checks; a table made here that no route names goes
//   { op: 'pin', do: 'show', node, pin }                                               told to the players, who are not sent it before (or until they stand at it)
//   { op: 'pin', do: 'remove', node, pin }                                             and the routes that end at it
//   { op: 'route', do: 'add', from, to, mode, node?, back?, name?, miles? | hours? | minutes?, mph?, terrain?, road?, aboard?, current?, hoursPerDay? }
//   { op: 'route', do: 'change', route, ...the same but its ends }                      (null takes a field away)
//   { op: 'route', do: 'remove', route }
//   { op: 'node', do: 'add', name, image, size: [w, h], scale, parent?, miles? | feet?, terrain? }     a navigation map from a picture the DM uploaded (`image`: the file's id)
//   { op: 'node', do: 'change', node, name?, scale?, terrain? }                         a navigation map's name, kind of scale and terrain
//   { op: 'node', do: 'remove', node }                                                  one made here, that nobody is at and nothing is kept of
//   `node` `change` (its name alone) and `remove` also take a battle map or a scene made at the table (`nodeAdd`): removed, what is kept of it goes with it, unless any creature is there
//   { op: 'scale', node, miles | feet, points?: [[x, y], [x, y]] }                      the distance for each 100 pixels, or between two points of the picture
//   { op: 'known', do: 'level' | 'false' | 'link' | 'sanctuary', ... }                  what a creature knows of a place, for Teleport and Word of Recall (engine/knowing.js)
//
// Marks, for the DM's screens and for a world that is loaded again (`carryEdits`): `added: true` on a place, pin or route made at the table, `edited: true` on one that was changed there, and `scaled: true` on a
// route whose miles are the scale's, which follow the scale and its pins. `held: true` on a pin put or led somewhere at the table: it is not known to the players for leading to a place they know, as a pack's is
// (known.js, `learn`), but only once the DM shows it or they stand at it. Players are sent none of them (view-places.js sends by allow list), and nothing of an edit but through the places, pins and routes they
// know (known.js): that is why an id that players may have been given a number for is never used again for another thing (`idFor`).
import { knownOf, showPlace } from '../known.js';
import { ASSET_ID, lintMap } from '../map.js';
import { CAP_TEXT, depthOf, emptyWorld, idFrom, isBattle, moduleOfId, newRecord, nodeIdFor, parkedBattles, parkedOf, placeName, TRAVEL_LIMITS } from '../places.js';
import { routeMiles } from '../travelrules.js';
import { budgetWorld, lintEncounters, lintNav, lintPin, keptMap, lintRoute, lintTable, madeKey, nameProblem, playedMap, WORLD_LIMITS } from '../worldpack.js';
import { fail } from './shared.js';
import { forgetKnowing, KNOWN_FIELDS, KNOWN_OPS } from './knowing.js';

const own = (o, k) => !!o && typeof o === 'object' && typeof k === 'string' && Object.hasOwn(o, k);
const isRec = (o) => !!o && typeof o === 'object' && !Array.isArray(o);
const several = (k, one) => `${k} ${one}${k === 1 ? '' : 's'}`;
const ROUTE_FIELDS = ['name', 'back', 'mode', 'miles', 'hours', 'minutes', 'mph', 'terrain', 'road', 'aboard', 'current', 'hoursPerDay'];
const FIELDS = {
  pin: { add: ['node', 'at', 'name', 'to', 'entry', 'battle'], change: ['node', 'pin', 'at', 'name', 'to', 'entry', 'battle'], show: ['node', 'pin'], remove: ['node', 'pin'] },
  route: { add: ['node', 'from', 'to', ...ROUTE_FIELDS], change: ['route', ...ROUTE_FIELDS], remove: ['route'] },
  node: { add: ['name', 'image', 'size', 'scale', 'parent', 'miles', 'feet', 'terrain'], change: ['node', 'name', 'scale', 'terrain'], remove: ['node'] },
  scale: { set: ['node', 'miles', 'feet', 'points'] },
  table: { set: ['route', 'table', 'name', 'die', 'rows', 'every', 'roll'], remove: ['route'] },
  known: KNOWN_FIELDS,
};

// ---------- reading the index ----------
const nodesOf = (w) => (isRec(w?.nodes) ? w.nodes : {});
const routesOf = (w) => (Array.isArray(w?.routes) ? w.routes : []);
const pinsOf = (n) => (Array.isArray(n?.pins) ? n.pins : []);
// Where the linter's rules look things up: an index (worldpack.js, `lintPin`).
const lookup = (w) => ({ of: 'this world', node: (id) => (own(nodesOf(w), id) ? w.nodes[id] : null), hasPin: (n, pin) => pinsOf(n).some((p) => p?.id === pin), hasEntry: (n, en) => (n.entries ?? []).some((x) => x?.id === en) });
// Whether players were told of a pin (`known`: s.known).
const toldOf = (known, node, pin) => own(known?.pins, node) && known.pins[node].includes(pin);
// The first thing `lint(say)` says is the refusal.
function lint(check) { const bad = []; check((m) => bad.push(m)); bad.length === 0 || fail(bad[0]); }
function navOf(s, id) {
  typeof id === 'string' || fail('Name a place by its id.');
  const n = (own(nodesOf(s.world), id) && s.world.nodes[id]) || fail(`There is no place "${id.slice(0, 60)}" in this world.`);
  return n.kind === 'nav' ? n : fail(`${placeName(s, id)} is not a navigation map: it has no picture to draw on.`);
}
function pinNamed(s, n, id) {
  typeof id === 'string' || fail('Name a pin by its id.');
  return pinsOf(n).find((p) => p?.id === id) ?? fail(`${placeName(s, n.id)} has no pin "${id.slice(0, 60)}".`);
}
function routeNamed(s, id) {
  typeof id === 'string' || fail('Name a route by its id.');
  return routesOf(s.world).find((r) => r?.id === id) ?? fail(`There is no route "${id.slice(0, 60)}" in this world.`);
}
// An id made from a name that nothing has and that players were never given a number for: a pin removed and another made with its name must not be known to them because the first was.
function idFor(s, name, what) {
  const k = isRec(s.known) ? s.known : {}, used = new Set(['constructor', 'prototype']);
  if (what === 'pin') {
    for (const n of Object.values(nodesOf(s.world))) for (const p of pinsOf(n)) used.add(p?.id);
    for (const list of Object.values(isRec(k.pins) ? k.pins : {})) for (const id of Array.isArray(list) ? list : []) used.add(id);
    for (const id of Object.values(isRec(s.world?.at) ? s.world.at : {})) used.add(id);
  } else for (const id of [...routesOf(s.world).map((r) => r?.id), ...(Array.isArray(k.routes) ? k.routes : [])]) used.add(id);
  return idFrom(name, (id) => used.has(id), what);
}

// ---------- routes and their ends ----------
// Where the DM ends a journey, said by every refusal that waits on one (#2367, #2389). Here, since travel.js imports this module and not the other way.
export const JOURNEY_WHERE = '(open the atlas, then "End the journey")';
const ends = (r) => (typeof r.node === 'string' ? [{ node: r.node, pin: r.from }, { node: r.node, pin: r.to }] : [r.from, r.to, r.back].filter((e) => e !== undefined).map((e) => (typeof e === 'string' ? { node: e } : e)));
// What a route is called in words (#2392): its name, else what stands at its ends ("Bridgewick to Towermere"), never its id. Only the DM reads these words: a pin the players do not know is in none of theirs.
export function routeName(w, r) {
  if (r.name) return r.name;
  const called = (e) => { const n = nodesOf(w)[e?.node]; return pinsOf(n).find((p) => p?.id === e.pin)?.name || n?.name; };
  const [a, b] = ends(r).map(called);
  return a && b ? `${a} to ${b}` : 'a route with no name';
}
const routesAt = (w, node, pin) => routesOf(w).filter((r) => isRec(r) && ends(r).some((e) => e?.node === node && (pin === undefined || e.pin === pin)));
function notTravelled(s, routes) {
  !s.journey || !routes.some((r) => r.id === s.journey.route) || fail(`The party is on a journey by that route: end it first ${JOURNEY_WHERE}.`);
}
// A scale's distance as the atlas says it (client/atlas.js `about`, #2181): one typed to a tenth stays; 19.1644 is 19, 1.9164 is 1.9. The number kept is not changed.
const about = (n) => (Number.isInteger(n * 10) ? n : n >= 10 ? Math.round(n) : Number(n.toPrecision(2)));
// The miles of a route between two pins of one map, as its scale has them; null with no scale. A tenth of a thousandth of a mile (half a foot) is the least.
function scaled(w, r) {
  const n = own(nodesOf(w), r.node) ? w.nodes[r.node] : null, pin = (id) => pinsOf(n).find((p) => p?.id === id);
  const m = n ? routeMiles({}, n, pin(r.from), pin(r.to)) : null;
  return m === null ? null : Math.max(0.0001, Math.round(m * 10000) / 10000);
}
// The routes of a map whose miles are the scale's, after the scale or a pin was changed.
function rescale(w, node) {
  for (const r of routesOf(w)) if (r?.scaled && r.node === node) { const m = scaled(w, r); if (m !== null) r.miles = m; }
}
// A route as it will be, given no distance or time of its own: the scale's miles, if it is between two pins of a map with a scale.
function measured(s, r) {
  delete r.scaled;
  if (['miles', 'hours', 'minutes'].some((k) => r[k] !== undefined)) return r;
  const m = scaled(s.world, r);
  if (m !== null) { r.miles = m; r.scaled = true; }
  return r;
}
// `o` with the fields the action gives: null takes one away.
function merged(o, a, keys) {
  const out = { ...o };
  for (const k of keys) if (a[k] === null) delete out[k]; else if (a[k] !== undefined) out[k] = k === 'name' && typeof a[k] === 'string' ? a[k].trim() : structuredClone(a[k]);
  return out;
}
const nameOk = (v, what) => { const p = nameProblem(v, what); p === null || fail(p); };
const something = (a, keys) => keys.some((k) => a[k] !== undefined) || fail('Say what to change.');

// ---------- battle maps and encounter tables ----------
const tablesOf = (w) => (Array.isArray(w?.tables) ? w.tables : []);
// Every map key the index names: the maps of its battle places and those bound to a pin or a place.
const namedMaps = (w) => new Set(Object.values(nodesOf(w)).flatMap((n) => [n.map, ...(n.battle ?? []), ...pinsOf(n).flatMap((p) => p.battle ?? [])]).filter((k) => typeof k === 'string'));
// The key a pin keeps for the battle map the action names: a battle place's (a place made at the table has the key its map is written under, `madeKey`), a key the index names already, or a copy of the map in
// play. { key, make }: `make` keeps the copy, and is called once everything else of the action has been checked, so that a refused pin leaves no place behind.
function bound(s, v, nav) {
  typeof v === 'string' || fail('Name a battle map by its place, or null for none.');
  if (v === '@play') return copyOfPlay(s, nav);
  const n = own(nodesOf(s.world), v) ? s.world.nodes[v] : null;
  if (!n) return namedMaps(s.world).has(v) ? { key: v } : fail(`There is no battle map "${v.slice(0, 60)}" in this world.`);
  (isBattle(n) && !n.gone && !n.site && moduleOfId(n.id) === null) || fail(`${placeName(s, v)} is not a battle map a pin can take.`);
  if (typeof n.map === 'string') return { key: n.map };
  playedMap(s, v) !== null || fail(`${placeName(s, v)} has no map at this table.`);
  return { key: madeKey(v) };
}
// The map in play kept as a place under `nav` that nobody is at, as `nodeAdd` keeps a map it is given. The table is not moved (`here` would), so the players are told nothing.
function copyOfPlay(s, nav) {
  (s.place ?? null) === null || fail(`The map in play is ${placeName(s, s.place)} already: name that place.`);
  const map = keptMap(s.map) ?? fail('The table is on no battle map.'), bad = lintMap(map);
  bad.length === 0 || fail(`The map in play cannot be kept. ${bad[0]}`);
  Object.keys(nodesOf(s.world)).length < TRAVEL_LIMITS.nodes || fail(`A world has at most ${TRAVEL_LIMITS.nodes} places.`);
  depthOf(s, nav.id) + 1 <= TRAVEL_LIMITS.depth || fail(`Places nest ${TRAVEL_LIMITS.depth} deep at most.`);
  parkedBattles(s) < TRAVEL_LIMITS.parked || fail(CAP_TEXT);
  const name = String(map.name ?? '').slice(0, TRAVEL_LIMITS.name).trim() || 'The map';
  nameOk(name, 'A place');
  const id = nodeIdFor(s, name);
  return { key: madeKey(id), name, make() {
    const entries = map.entries?.map((en) => ({ id: en.id, name: en.name, kind: en.kind }));
    s.world.nodes[id] = { id, kind: 'map', name, parent: nav.id, ...(entries ? { entries } : {}), added: true };
    (s.parked ??= {})[id] = newRecord(map, s.clock);
  } };
}
const keptText = (b) => (b?.name ? ` (the map in play is kept as a place too: ${b.name})` : '');
// A pin that no longer leads to a battle place must not be the way back to anyone of the party kept there: refused, unless another pin leads there too. (Those at the place in play are on the table, and go out of it as ever.)
function notStranded(s, pin) {
  const to = pin.to, n = own(nodesOf(s.world), to) ? s.world.nodes[to] : null;
  if (!isBattle(n) || Object.values(s.world.nodes).some((x) => pinsOf(x).some((p) => p !== pin && p.to === to))) return;
  const there = Object.values(parkedOf(s, to)?.entities ?? {}).filter((e) => e.side === 'party').map((e) => e.name);
  there.length === 0 || fail(`${there.join(', ')} ${there.length === 1 ? 'is' : 'are'} at ${placeName(s, to)}, and only this pin leads there. Bring ${there.length === 1 ? 'that one' : 'them'} away first.`);
}
const routesUsing = (w, id) => routesOf(w).filter((r) => r?.encounters?.table === id);

// ---------- a battle map or a scene made at the table ----------
const madePlace = (s, id) => (typeof id === 'string' && own(nodesOf(s.world), id) && s.world.nodes[id].added && s.world.nodes[id].kind !== 'nav' ? s.world.nodes[id] : null);
// The pins that led to a place lead nowhere now, and the routes that ended there go with it: what both kinds of removal say.
function unlink(s, id, gone) {
  let pins = 0;
  for (const x of Object.values(s.world.nodes)) for (const p of pinsOf(x)) if (p.to === id) { delete p.to; delete p.entry; p.edited = true; pins++; }
  if (gone.length) s.world.routes = routesOf(s.world).filter((r) => !gone.includes(r));
  const and = [pins ? `${several(pins, 'pin')} that led there ${pins === 1 ? 'leads' : 'lead'} nowhere now` : '', gone.length ? `${several(gone.length, 'route')} went with it` : ''].filter(Boolean).join(', ');
  return and ? ` (${and})` : '';
}
function removeMade(s, n) {
  const name = placeName(s, n.id), kids = Object.values(s.world.nodes).filter((x) => x.parent === n.id), gone = routesAt(s.world, n.id);
  s.place !== n.id || fail(`The table is at ${name}. Go somewhere else first.`);
  const there = Object.values(parkedOf(s, n.id)?.entities ?? {}).map((e) => e.name);
  there.length === 0 || fail(`${there.join(', ')} ${there.length === 1 ? 'is' : 'are'} at ${name}. Bring ${there.length === 1 ? 'that one' : 'them'} away, or remove ${there.length === 1 ? 'it' : 'them'}, first.`);
  kids.length === 0 || fail(`${kids.map((x) => placeName(s, x.id)).join(', ')} ${kids.length === 1 ? 'is' : 'are'} under ${name}: it can't be removed.`);
  [s.journey?.from?.node, s.journey?.to?.node].every((x) => x !== n.id) || fail(`The party is on a journey to or from ${name}: end it first ${JOURNEY_WHERE}.`);
  notTravelled(s, gone);
  [s, ...Object.values(s.parked ?? {})].every((x) => (x.effects ?? []).every((fx) => fx.portal?.node !== n.id)) || fail(`A portal that is open leads to ${name}.`);
  const and = unlink(s, n.id, gone);
  delete s.world.nodes[n.id];
  // Its map is no more: a pin or a place that had it as a battle map has it no longer.
  const key = madeKey(n.id);
  if (!Object.values(s.world.nodes).some((x) => x.map === key)) for (const x of Object.values(s.world.nodes).flatMap((y) => [y, ...pinsOf(y)])) {
    if (!x.battle?.includes(key)) continue;
    x.battle = x.battle.filter((k) => k !== key);
    if (!x.battle.length) delete x.battle;
    x.edited = true;
  }
  if (s.parked) delete s.parked[n.id];
  // Nothing kept of it may pass to another place made with its name, and so with its id.
  if (s.world.came) delete s.world.came[n.id];
  forgetKnowing(s, n.id);
  for (const f of Object.values(s.world.familiar ?? {})) delete f[n.id];
  for (const k of ['links', 'sigils']) for (const [who, list] of Object.entries(s.world[k] ?? {})) {
    const keep = list.filter((x) => x.node !== n.id);
    if (keep.length) s.world[k][who] = keep; else delete s.world[k][who];
  }
  return { node: n.id, text: `A place was removed: ${name}${and}` };
}

// ---------- the operations: each checks everything, changes the index and returns what the DM is told ----------
const OPS = {
  pin: {
    add(s, a) {
      const n = navOf(s, a.node);
      pinsOf(n).length < WORLD_LIMITS.pins || fail(`${placeName(s, n.id)} has ${WORLD_LIMITS.pins} pins; a place has at most ${WORLD_LIMITS.pins}.`);
      nameOk(a.name, 'A pin');
      const pinId = idFor(s, a.name.trim(), 'pin'), b = (a.battle ?? null) === null ? null : bound(s, a.battle, n);
      const p = { ...merged({ id: pinId }, a, ['at', 'name', 'to', 'entry']), ...(b ? { battle: [b.key] } : {}), added: true, edited: true, held: true };
      lint((say) => lintPin(p, n, lookup(s.world), say));
      n.pins = [...pinsOf(n), p];
      b?.make?.();
      return { node: n.id, pin: p.id, text: `A pin was put on ${placeName(s, n.id)}: ${p.name}${keptText(b)}` };
    },
    change(s, a) {
      const n = navOf(s, a.node), was = pinNamed(s, n, a.pin);
      something(a, ['at', 'name', 'to', 'entry', 'battle']);
      if (a.name !== undefined) nameOk(a.name, 'A pin');
      const p = merged(was, a, ['at', 'name', 'to', 'entry']);
      if (a.to !== undefined && p.to !== was.to && a.entry === undefined) delete p.entry;      // the entry was the other place's
      const b = (a.battle ?? null) === null ? null : bound(s, a.battle, n);
      if (a.battle === null) delete p.battle; else if (b) p.battle = [b.key];
      p.edited = true;
      if (p.to !== was.to && !toldOf(s.known, n.id, p.id)) p.held = true;      // led elsewhere, a pin nobody was told of is still nobody's; one they know is sent as it is
      lint((say) => lintPin(p, n, lookup(s.world), say));
      if (p.to !== was.to) notStranded(s, was);
      n.pins = pinsOf(n).map((x) => (x === was ? p : x));
      if (a.at !== undefined) rescale(s.world, n.id);
      b?.make?.();
      return { node: n.id, pin: p.id, text: a.name !== undefined && p.name !== was.name ? `A pin of ${placeName(s, n.id)} was renamed from ${was.name} to ${p.name}` : `A pin of ${placeName(s, n.id)} was ${a.to === undefined && a.entry === undefined && a.battle === undefined ? 'moved' : 'changed'}: ${p.name}${keptText(b)}` };
    },
    show(s, a) {
      const n = navOf(s, a.node), p = pinNamed(s, n, a.pin);
      !toldOf(knownOf(s), n.id, p.id) || fail(`The players know of ${p.name} already.`);
      delete p.held;
      const no = showPlace(s, { node: n.id, pin: p.id });      // and the map it is on, with those above it
      no === null || fail(no);
      return { node: n.id, pin: p.id, text: `A pin of ${placeName(s, n.id)} was shown to the players: ${p.name}` };
    },
    remove(s, a) {
      const n = navOf(s, a.node), p = pinNamed(s, n, a.pin), here = s.place === n.id ? s.entities : parkedOf(s, n.id)?.entities ?? {};
      const there = Object.values(here).filter((e) => own(s.world.at, e.id) && s.world.at[e.id] === p.id).map((e) => e.name);
      there.length === 0 || fail(`${there.join(', ')} ${there.length === 1 ? 'stands' : 'stand'} at ${p.name}. Move ${there.length === 1 ? 'them' : 'them all'} first.`);
      const gone = routesAt(s.world, n.id, p.id);
      notTravelled(s, gone);
      notStranded(s, p);
      n.pins = pinsOf(n).filter((x) => x !== p);
      if (!p.added) n.edited = true;
      if (gone.length) s.world.routes = routesOf(s.world).filter((r) => !gone.includes(r));
      return { node: n.id, pin: p.id, text: `A pin of ${placeName(s, n.id)} was removed: ${p.name}${gone.length ? ` (and ${several(gone.length, 'route')} that ended there)` : ''}` };
    },
  },
  route: {
    add(s, a) {
      routesOf(s.world).length < WORLD_LIMITS.routes || fail(`This world has ${WORLD_LIMITS.routes} routes; a world has at most ${WORLD_LIMITS.routes}.`);
      if (a.name !== undefined && a.name !== null) nameOk(a.name, 'A route');
      const C = lookup(s.world);
      let r = merged({}, a, ['node', 'from', 'to', ...ROUTE_FIELDS]);
      // Two pins of one map, tapped one after the other: the pack writes such a route on the map, and it goes both ways.
      if (r.node === undefined && isRec(r.from) && isRec(r.to) && typeof r.from.pin === 'string' && typeof r.to.pin === 'string' && r.from.node === r.to.node && [r.from, r.to].every((e) => Object.keys(e).length === 2) && r.back === undefined) r = { ...r, node: r.from.node, from: r.from.pin, to: r.to.pin };
      // Its id is made from its name, or from what its ends are called.
      const called = (e) => { const n = C.node(typeof e === 'string' ? e : e?.node); return (typeof e?.pin === 'string' ? pinsOf(n).find((p) => p?.id === e.pin)?.name : null) ?? n?.name ?? 'route'; };
      const [x, y] = ends(r), id = idFor(s, r.name ?? `${called(x).slice(0, 18)} ${called(y).slice(0, 18)}`, 'route');
      const { node, from, to, back, ...rest } = r;
      r = { id, ...(node !== undefined ? { node } : {}), from, to, ...(back !== undefined ? { back } : {}), ...rest };
      if (isRec(x) && isRec(y)) x.node !== y.node || x.pin !== y.pin || x.entry !== y.entry || typeof x.node !== 'string' || fail('A route joins two different places or pins.');
      if (typeof r.node === 'string') measured(s, r);
      lint((say) => lintRoute(r, C, say));
      Object.assign(r, { added: true, edited: true });
      s.world.routes = [...routesOf(s.world), r];
      return { route: r.id, text: `A route was drawn: ${r.name ?? `from ${called(x)} to ${called(y)}`}` };
    },
    change(s, a) {
      const was = routeNamed(s, a.route);
      something(a, ROUTE_FIELDS);
      notTravelled(s, [was]);
      if (a.name !== undefined && a.name !== null) nameOk(a.name, 'A route');
      const base = { ...was }, given = ['miles', 'hours', 'minutes'].filter((k) => a[k] !== undefined);
      if (given.some((k) => a[k] !== null)) for (const k of ['miles', 'hours', 'minutes']) delete base[k];         // one of the three takes the place of another
      const r = merged(base, a, ROUTE_FIELDS);
      if (given.length) measured(s, r);
      r.edited = true;
      lint((say) => lintRoute(r, lookup(s.world), say));
      s.world.routes = routesOf(s.world).map((x) => (x === was ? r : x));
      return { route: r.id, text: `A route was changed: ${routeName(s.world, r)}` };
    },
    remove(s, a) {
      const r = routeNamed(s, a.route);
      notTravelled(s, [r]);
      s.world.routes = routesOf(s.world).filter((x) => x !== r);
      return { route: r.id, text: `A route was removed: ${routeName(s.world, r)}` };
    },
  },
  node: {
    add(s, a) {
      nameOk(a.name, 'A navigation map');
      typeof a.image === 'string' && ASSET_ID.test(a.image) || fail("That picture isn't a file of this table.");
      Object.keys(nodesOf(s.world)).length < WORLD_LIMITS.nodes || fail(`A world has at most ${WORLD_LIMITS.nodes} places.`);
      const C = lookup(s.world), parent = a.parent ?? null, top = own(nodesOf(s.world), s.world?.root) ? s.world.root : null;
      parent === null || C.node(parent) || fail(typeof parent === 'string' ? `There is no place "${parent.slice(0, 60)}" to put it under.` : 'Name the place it is under by its id.');
      parent !== null || top === null || fail(`Say which place it is under: ${placeName(s, top)} is the top of this world.`);
      (parent === null ? 1 : depthOf(s, parent) + 1) <= TRAVEL_LIMITS.depth || fail(`Places nest ${TRAVEL_LIMITS.depth} deep at most.`);
      const n = { ...merged({ id: nodeIdFor(s, a.name.trim()), kind: 'nav' }, a, ['name', 'scale', 'parent', 'image', 'size', 'miles', 'feet', 'terrain']), pins: [], added: true, edited: true };
      lint((say) => lintNav(n, n.name, say));
      ((s.world ??= emptyWorld()).nodes ??= {})[n.id] = n;
      return { node: n.id, text: `A navigation map was added: ${n.name}` };
    },
    change(s, a) {
      const made = madePlace(s, a.node);
      if (made) {
        a.scale === undefined && a.terrain === undefined || fail('Only the name of a place made at this table is changed here.');
        something(a, ['name']);
        nameOk(a.name, 'A place');
        const was = placeName(s, made.id);
        made.name = a.name.trim();
        return { node: made.id, text: `${was} was renamed ${made.name}` };
      }
      const n = navOf(s, a.node), was = placeName(s, n.id);
      something(a, ['name', 'scale', 'terrain']);
      if (a.name !== undefined) nameOk(a.name, 'A navigation map');
      const next = { ...merged(n, a, ['name', 'scale', 'terrain']), edited: true };
      lint((say) => lintNav(next, next.name, say));
      s.world.nodes[n.id] = next;
      return { node: n.id, text: next.name !== was ? `${was} was renamed ${next.name}` : `${was} was changed in the atlas` };
    },
    remove(s, a) {
      const made = madePlace(s, a.node);
      if (made) return removeMade(s, made);
      const n = navOf(s, a.node), name = placeName(s, n.id), kids = Object.values(s.world.nodes).filter((x) => x.parent === n.id), gone = routesAt(s.world, n.id);
      n.added || fail(`${name} is the world pack's: only a navigation map made at this table can be removed.`);
      s.place !== n.id || fail(`The table is at ${name}. Go somewhere else first.`);
      !parkedOf(s, n.id) || fail(`Someone or something is kept at ${name}. Bring them away, or let the place go first.`);
      kids.length === 0 || fail(`${kids.map((x) => placeName(s, x.id)).join(', ')} ${kids.length === 1 ? 'is' : 'are'} under ${name}: it can't be removed.`);
      notTravelled(s, gone);
      const and = unlink(s, n.id, gone);
      delete s.world.nodes[n.id];
      return { node: n.id, text: `A navigation map was removed: ${name}${and}` };
    },
  },
  scale: {
    set(s, a) {
      const n = navOf(s, a.node), unit = a.miles !== undefined ? 'miles' : 'feet';
      (a.miles !== undefined) !== (a.feet !== undefined) || fail('Give the distance in miles or in feet, one of the two.');
      (typeof a[unit] === 'number' && Number.isFinite(a[unit]) && a[unit] > 0) || fail(`Give the ${unit} as a number above 0.`);
      let per = a[unit];
      if (a.points !== undefined) {
        const on = (p) => Array.isArray(p) && p.length === 2 && p.every((x, i) => typeof x === 'number' && x >= 0 && x <= (n.size?.[i] ?? 50000));
        (Array.isArray(a.points) && a.points.length === 2 && a.points.every(on)) || fail('Give two points on the picture.');
        const [p, q] = a.points, pixels = Math.hypot(p[0] - q[0], p[1] - q[1]);
        pixels >= 1 || fail('Those two points are the same: tap two that are apart.');
        per = Number(((a[unit] * 100) / pixels).toPrecision(6));
      }
      const { miles, feet, ...bare } = n, next = { ...bare, [unit]: per, edited: true };
      lint((say) => lintNav(next, placeName(s, n.id), say));
      s.world.nodes[n.id] = next;
      rescale(s.world, n.id);
      return { node: n.id, text: `The scale of ${placeName(s, n.id)} was set: 100 pixels are ${about(per)} ${unit}` };
    },
  },
  table: {
    // The table of a route: with no `name`, `die` or `rows` a table of the world is taken as it is; with them it is written, the route's own (or `table`) changed for every route that rolls on it, or a new one made.
    set(s, a) {
      const r = routeNamed(s, a.route);
      (a.table ?? '') === '' || typeof a.table === 'string' || fail('Name an encounter table by its id.');
      const id = a.table ?? r.encounters?.table;
      const was = id === undefined ? null : tablesOf(s.world).find((t) => t?.id === id) ?? fail(`There is no encounter table "${String(id).slice(0, 60)}" in this world.`);
      // A world file leaves a module's tables out: a route of the pack that rolled on one could not be written.
      was === null || moduleOfId(was.id) === null || moduleOfId(was.id) === moduleOfId(r.id) || fail(`${was.name} is an adventure module's own table: only that module's routes roll on it.`);
      const written = ['name', 'die', 'rows'].some((k) => a[k] !== undefined);
      was !== null || written || fail('Give the table its name, its die and its rows.');
      notTravelled(s, [r, ...(was && written ? routesUsing(s.world, was.id) : [])]);
      let t = was;
      if (written) {
        moduleOfId(was?.id) === null || fail(`${was.name} is an adventure module's own table.`);
        was !== null || tablesOf(s.world).length < WORLD_LIMITS.tables || fail(`This world has ${WORLD_LIMITS.tables} encounter tables; a world has at most ${WORLD_LIMITS.tables}.`);
        const name = typeof a.name === 'string' ? a.name.trim() : a.name ?? was?.name;
        nameOk(name, 'An encounter table');
        const used = new Set([...tablesOf(s.world).map((x) => x?.id), 'constructor', 'prototype']);
        const next = { id: was?.id ?? idFrom(name, (x) => used.has(x), 'table'), name, die: a.die ?? was?.die, rows: a.rows ?? was?.rows };
        const over = budgetWorld({ tables: [next] });      // plain data within the pack's own limits
        over.length === 0 || fail(over[0]);
        lint((say) => lintTable(next, undefined, say));
        t = { ...structuredClone(next), ...(was === null || was.added ? { added: true } : {}), edited: true };
      }
      const roll = a.roll === null ? undefined : a.roll ?? r.encounters?.roll;
      const e = { table: t.id, every: a.every ?? r.encounters?.every, ...(roll !== undefined ? { roll } : {}) };
      lint((say) => lintEncounters(e, routeName(s.world, r), 'this world', (x) => x === t.id, say));
      if (written) s.world.tables = was ? tablesOf(s.world).map((x) => (x === was ? t : x)) : [...tablesOf(s.world), t];
      r.encounters = e;
      r.edited = true;
      return { route: r.id, table: t.id, text: `The encounter table of ${routeName(s.world, r)} was set: ${t.name}` };
    },
    remove(s, a) {
      const r = routeNamed(s, a.route), id = r.encounters?.table;
      r.encounters !== undefined || fail('That route has no encounter table.');
      notTravelled(s, [r]);
      delete r.encounters;
      r.edited = true;
      s.world.tables = tablesOf(s.world).filter((t) => !(t?.id === id && t.added && !routesUsing(s.world, id).length));
      return { route: r.id, text: `The encounter table of ${routeName(s.world, r)} was taken off it` };
    },
  },
  known: KNOWN_OPS,
};

export const handlers = {
  atlasEdit(s, a, ctx, ev) {
    ctx.role === 'dm' || fail('Only the DM can change the atlas.');
    own(OPS, a.op) || fail(`The atlas editor changes a pin, a route, a node or a scale, writes a route's encounter table, or says what is known of a place ("op": ${Object.keys(OPS).join(', ')}).`);
    const what = a.op === 'scale' && a.do === undefined ? 'set' : a.do;
    own(OPS[a.op], what) || fail(`"do" can be: ${Object.keys(OPS[a.op]).join(', ')}.`);
    // Nothing is passed over in silence: what the editor does not change (a wayside map, a vessel) is the pack's.
    for (const k of Object.keys(a)) ['type', 'op', 'do', ...FIELDS[a.op][what]].includes(k) || a[k] === undefined || fail(`The atlas editor does not set "${k.slice(0, 60)}" there.`);
    if (a.op !== 'node' || what !== 'add') Object.keys(nodesOf(s.world)).length > 0 || fail('This table has no world.');
    ev.push({ type: 'atlasEdited', op: a.op, do: what, ...OPS[a.op][what](s, a) });
  },
};

// ---------- a world loaded again (Decisions 11 and 13) ----------
// What the DM drew, put into the index `next` of the pack that takes the old world's place: pins added to the pack's own maps and added routes are kept, unless the new pack has them already (a file written
// from this table does). What the DM changed of the pack's own is as the new pack has it. The places kept by `worldIndex` itself (made at the table, or gone from the pack) are in `next` already, and what
// they point to that is not is taken off. Everything lost is in the sentence the DM is told; what cannot be told apart is refused. Nothing but `next` is changed.
// A pin the players had not been told of (`known`: s.known as it was) stays held back, a pack's that is the DM's own come back included.
// A battle map is known by the key the file has its map under, whatever either is called now.
export const sameMap = (was, now) => now?.kind === was.kind && (was.kind === 'nav' ? was.name === now.name && [0, 1].every((i) => was.size?.[i] === now.size?.[i])
  : was.kind === 'scene' ? was.name === now.name : !was.site && now.map === madeKey(was.id));
export function carryEdits(old, next, known) {
  const C = lookup(next), lost = [], loose = [], theirs = [], ids = new Map();
  // The maps a pin of the new atlas may still name: the pack's, and those of places made at the table.
  const maps = new Set(Object.values(next.nodes).filter((n) => !n.gone).flatMap((n) => [n.map, ...(n.added && isBattle(n) ? [madeKey(n.id)] : []), ...(n.added ? [] : [...(n.battle ?? []), ...pinsOf(n).flatMap((p) => p.battle ?? [])])]));
  // Encounter tables written at the table are kept; one the new pack has too, word for word, is the pack's from now on, and one that only shares its id takes another.
  const renamed = new Map(), words = (t) => JSON.stringify([t.name, t.die, t.rows]);
  for (const t of tablesOf(old)) {
    const now = tablesOf(next).find((x) => x?.id === t?.id);
    if (!t?.added) { if (now && t?.edited && !now.edited && words(now) !== words(t)) theirs.push(t.name); continue; }
    if (now && (now.added || words(now) === words(t))) continue;
    const id = now ? idFrom(t.name, (x) => [...tablesOf(next), ...tablesOf(old)].some((y) => y?.id === x), 'table') : t.id;
    renamed.set(t.id, id);
    (next.tables ??= []).push({ ...structuredClone(t), id });
  }
  // A module's route is kept as it was, so it follows a table made here to its new id (a pack's route of that id rolls on the new pack's table).
  for (const r of routesOf(next)) if (moduleOfId(r?.id) !== null && renamed.has(r.encounters?.table)) r.encounters.table = renamed.get(r.encounters.table);
  tablesOf(next).length <= WORLD_LIMITS.tables || fail(`With the encounter tables made at this table, the world would have ${tablesOf(next).length}; a world has at most ${WORLD_LIMITS.tables}.`);
  const twice = (p) => fail(`The pack has a pin "${p.id}", and a pin of that id was made at this table (${p.name}). Give the pack's pin another id.`);
  for (const n of Object.values(next.nodes)) if (!n.added && !n.gone) for (const p of pinsOf(n)) ids.set(p.id, n.id);
  for (const n of Object.values(next.nodes)) if (n.added || n.gone) for (const p of pinsOf(n)) if (!ids.has(p.id)) ids.set(p.id, n.id); else if (p.added) twice(p);
  for (const [id, was] of Object.entries(nodesOf(old))) {
    const now = C.node(id), packs = now && !now.added && !now.gone;
    if (packs && was.edited && !was.added) theirs.push(was.name ?? id);
    if (now && !packs) continue;                                     // kept whole
    for (const p of pinsOf(was)) {
      const same = packs && p?.held && !toldOf(known, id, p.id) ? pinsOf(now).find((x) => x?.id === p.id && x.to === p.to) : null;
      if (same) same.held = true;
      if (!p?.added) { if (packs && p?.edited) theirs.push(p.name ?? p.id); continue; }
      if (packs && ids.get(p.id) === id) continue;                   // the new pack has it
      if (now?.kind !== 'nav') { lost.push(p.name); continue; }
      !ids.has(p.id) || twice(p);
      ids.set(p.id, id);
      const at = p.at.map((x, i) => Math.min(x, now.size?.[i] ?? x));      // a smaller picture: on its edge
      now.pins = [...pinsOf(now), { ...structuredClone(p), at }];
    }
    pinsOf(now).length <= WORLD_LIMITS.pins || fail(`With the pins made at this table, ${now.name ?? id} would have ${pinsOf(now).length} pins; a place has at most ${WORLD_LIMITS.pins}.`);
  }
  for (const n of Object.values(next.nodes)) for (const p of pinsOf(n)) {
    if (p.battle) {
      const keep = p.battle.filter((k) => maps.has(k));
      if (keep.length < p.battle.length) lost.push(`The battle map of ${p.name ?? p.id}`);
      if (keep.length) p.battle = keep; else delete p.battle;
    }
    if (p.held && toldOf(known, n.id, p.id)) delete p.held;      // told once: the new record of what they know learns it as any other
    if (p.to !== undefined && !C.node(p.to)) { delete p.to; delete p.entry; loose.push(p.name ?? p.id); }
    else if (p.entry !== undefined && !C.hasEntry(C.node(p.to), p.entry)) delete p.entry;      // they arrive at the map's default
  }
  for (const r of routesOf(old)) {
    if (!isRec(r)) continue;
    const packs = next.routes.some((x) => x?.id === r.id);
    if (!r.added) { if (packs && r.edited) theirs.push(routeName(old, r)); continue; }
    if (packs) continue;
    const bad = [], keep = structuredClone(r);
    if (keep.encounters) {
      keep.encounters.table = renamed.get(keep.encounters.table) ?? keep.encounters.table;
      if (!tablesOf(next).some((t) => t?.id === keep.encounters.table)) { delete keep.encounters; lost.push(`The encounter table of ${routeName(old, keep)}`); }
    }
    if (keep.scaled) { const m = scaled(next, keep); if (m !== null) keep.miles = m; }
    lintRoute(keep, C, (m) => bad.push(m));
    if (bad.length) lost.push(routeName(old, r)); else next.routes.push(keep);
  }
  next.routes.length <= WORLD_LIMITS.routes || fail(`With the routes made at this table, the world would have ${next.routes.length} routes; a world has at most ${WORLD_LIMITS.routes}.`);
  const said = (list, one, many) => (list.length ? ` ${list.join(', ')} ${list.length === 1 ? one : many}` : '');
  return `${said(loose, 'led to a place the new pack lacks, and leads nowhere now.', 'led to places the new pack lacks, and lead nowhere now.')}${said(lost, 'was drawn at this table on what the new pack lacks, and is gone.', 'were drawn at this table on what the new pack lacks, and are gone.')}${said(theirs, 'was changed at this table, and is as the new pack has it.', 'were changed at this table, and are as the new pack has them.')}`;
}
