// The atlas as this viewer may read it, and the words of travel (docs/specs/travel.md, "The screens"; stage W9). Pure: atlas.js draws from it and sends the actions.
// A DM's (or a solo game's) state holds the world (`S.world`, the pack's own ids); a player's view holds `S.atlas` (the ids they were given). `atlasOf` makes one shape of both:
//   { name, root, here, nodes: { id: { id, name, kind, parent, image, size, pins: [{ id, at, name, to, entry, known }], known } }, routes: [{ id, name, mode, ends: { to, back }, known, raw }],
//     groups: [{ node, pin, ids }], journey }
// `known` is the DM's alone: whether the players have been told of it.
import { knownOf, partyAt } from './shared/known.js';
import { DAY_MINUTES, hasPace, journeyMph, milesMinutes, routeMiles } from './shared/travelrules.js';
import { ROAD } from './shared/places.js';

const own = (o, k) => !!o && typeof k === 'string' && Object.hasOwn(o, k);
const list = (x) => (Array.isArray(x) ? x : []);

// ---------- words ----------
export function timeText(minutes) {
  const m = Math.max(0, Math.round(minutes)), h = Math.floor(m / 60), r = m % 60;
  if (!m) return 'no time';
  return [h && `${h.toLocaleString('en-US')} ${h === 1 ? 'hour' : 'hours'}`, r && `${r} min`].filter(Boolean).join(' ');
}
// Hours on the way as days of travel, when it is more than one.
export const daysText = (minutes, limit = DAY_MINUTES) => { const d = Math.ceil(minutes / limit); return d > 1 ? `${d} days on the road` : ''; };
// How far they are: "8 of 12 hours".
export const farText = (done, total) => (done > 0 ? `${timeText(done)} of ${timeText(total)}` : `${timeText(total)} to go`);
export const andList = (names) => (names.length < 2 ? names[0] ?? '' : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`);
// The second tap of a player's "Go there" (#2392): who goes, and the time that passes for everyone (`pass`, or null where no route they know says).
export const goAgain = (names, pass) => `Tap again: ${andList(names)} ${names.length === 1 ? 'goes' : 'go'}, and ${pass ? `${pass} pass` : 'any time it takes passes'} for the whole table`;
export const MODE_WORDS = { foot: 'on foot', mount: 'mounted', wagon: 'by wagon', boat: 'by boat', fly: 'flying', custom: '' };
export const PACE_WORDS = { slow: 'Slow', normal: 'Normal', fast: 'Fast' };
// What a pace does to the travellers' checks (Travel Pace): the engine applies it.
// What a player reads where the road has stopped (`roadStopped`, #2361): the same words whatever stopped it.
export const STOPPED_SAYS = 'The journey has stopped. The DM is choosing what happens next.';
export const PACE_NOTES = { slow: 'Better at spotting and tracking.', normal: 'Harder to go unseen.', fast: 'Harder to spot, track or go unseen.' };

// ---------- checks on the way (Decision 6) ----------
// Travel Terrain (SRD 5.2.1): each terrain's Foraging, Navigation and Search DC. The SRD gives no rule for a failure: what comes of a check is the DM's.
export const TERRAIN_DCS = {
  arctic: [20, 10, 10], coastal: [10, 5, 15], desert: [20, 10, 10], forest: [10, 15, 15], grassland: [15, 5, 15], hill: [15, 10, 15],
  mountain: [20, 15, 20], swamp: [10, 15, 20], underdark: [20, 10, 20], urban: [20, 15, 15], waterborne: [15, 10, 15],
};
// The checks the journey card offers: finding the way and foraging are Wisdom (Survival), searching is Wisdom (Perception).
export function travelChecks(terrain) {
  if (!own(TERRAIN_DCS, terrain)) return [];
  const [forage, navigate, search] = TERRAIN_DCS[terrain];
  return [{ key: 'navigate', label: 'Find the way', skill: 'survival', dc: navigate }, { key: 'forage', label: 'Forage', skill: 'survival', dc: forage }, { key: 'search', label: 'Search', skill: 'perception', dc: search }];
}

// ---------- the world file ----------
// Loaded from DM tools or the Packs screen: [] when the table took it, else what is wrong with it in plain sentences. `transport.worldOp` runs the linter.
export async function loadWorldFile(transport, file) {
  try {
    let pack;
    try { pack = JSON.parse(await file.text()); } catch { throw { error: `${file.name} is not a world file: it is not JSON.` }; }
    await transport.worldOp(pack);
    return [];
  } catch (err) {
    const why = err?.problems ?? [];
    return why.length ? ['This world file can\'t be used as it is.', ...why.slice(0, 12)] : [err?.error ?? err?.message ?? 'The world could not be loaded.'];
  }
}
// What the loaded world holds, for the Packs screen: null with none. `world` is the DM's `S.world`.
export function worldHolds(world) {
  const nodes = Object.values(world?.nodes ?? {});
  if (!nodes.length) return null;
  const many = (n, one, more = `${one}s`) => `${n} ${n === 1 ? one : more}`;
  const maps = nodes.filter((n) => n.kind === 'map' || n.kind === 'vessel').length;
  return { name: world.name ?? 'The atlas', version: world.version ?? null, holds: [many(nodes.length, 'place'), many(maps, 'battle map'), many(list(world.routes).length, 'route'), many(list(world.tables).length, 'encounter table')].join(', '),
    places: nodes.map((n) => n.name ?? 'A place') };
}

// ---------- the atlas ----------
const endOf = (e) => (typeof e === 'string' ? { node: e } : e && typeof e.node === 'string' ? { node: e.node, ...(e.pin ? { pin: e.pin } : {}), ...(e.entry ? { entry: e.entry } : {}) } : null);
const pinId = (e) => (typeof e === 'string' ? e : e?.pin);
// The two ways a route is gone, each [start, end]; `back` is null where it is not said (the engine refuses it then).
function endsOf(r, dm) {
  if (typeof r.node === 'string') { const a = { node: r.node, pin: pinId(r.from) }, b = { node: r.node, pin: pinId(r.to) }; return { to: [a, b], back: [b, a] }; }
  const a = endOf(r.from), b = endOf(r.to);
  return { to: a && b ? [a, b] : null, back: dm && r.back !== undefined && b ? [b, endOf(r.back)] : null };
}
export function atlasOf(S, dm) {
  const w = dm ? S?.world : S?.atlas;
  if (!w?.nodes || !Object.keys(w.nodes).length) return null;
  const k = dm ? knownOf(S) : null, nodes = {};
  for (const n of Object.values(w.nodes)) {
    nodes[n.id] = { id: n.id, name: n.name ?? 'A place', kind: n.kind, parent: own(w.nodes, n.parent) ? n.parent : null, image: n.image ?? null, size: n.size ?? null, gone: !!n.gone, stood: n.site ? n.pin ?? null : null, vessel: n.vessel ?? null, scaled: !!(n.miles || n.feet), miles: n.miles, feet: n.feet,
      known: !dm || list(k?.nodes).includes(n.id),
      pins: list(n.pins).filter((p) => Array.isArray(p.at)).map((p) => ({ id: p.id, at: p.at, name: p.name ?? w.nodes[p.to]?.name ?? 'A place', to: own(w.nodes, p.to) ? p.to : null, entry: p.entry ?? null, known: !dm || list(k?.pins?.[n.id]).includes(p.id) })) };
  }
  const routes = list(w.routes).map((r) => ({ id: r.id, name: r.name ?? null, mode: r.mode, miles: r.miles, ends: endsOf(r, dm), known: !dm || list(k?.routes).includes(r.id), raw: r }));
  const groups = [];
  const add = (node, pin, id) => { const g = groups.find((x) => x.node === node && x.pin === pin); if (g) g.ids.push(id); else groups.push({ node, pin, ids: [id] }); };
  if (dm) { for (const [e, where] of partyAt(S)) if (where && where !== ROAD && !e.dead) add(where, S.world.at?.[e.id] ?? null, e.id); }
  else for (const m of list(w.markers)) for (const id of m.ids) add(m.node, m.pin ?? null, id);
  const here = dm ? (own(nodes, S.place) ? S.place : null) : w.here ?? null;
  return { name: w.name ?? 'The atlas', root: own(nodes, w.root) ? w.root : Object.values(nodes).find((n) => !n.parent)?.id ?? null, here, nodes, routes, groups, journey: journeyOf(S, dm, here) };
}
// The journey in minutes for either seat. A player is sent hours, and which way the route is gone (`dir`; an older server sends none, and it is null then).
function journeyOf(S, dm, here) {
  const j = S.journey; if (!j) return null;
  if (dm) return { route: j.route, dir: j.dir, to: j.to, ids: j.travellers, pace: j.pace, done: j.done, total: j.total, today: j.today, limit: j.limit, stopped: j.stopped, aboard: here };
  return { route: j.route, dir: j.dir ?? null, to: null, ids: j.travellers, pace: j.pace, done: j.done * 60, total: j.total * 60, today: null, limit: null, stopped: j.stopped || S.roadStopped ? 'yes' : null, aboard: here };
}

// ---------- a pin that leads to a map the DM has (#2308) ----------
// What the pin's "Leads to" offers beside the places there are, [[value, words]]: a map that is made a place when the pin is saved. A value of these starts with "@", which no place's id can.
export const newPlace = (v) => typeof v === 'string' && v.startsWith('@');
export function mapSources(S, { own = null, stock = [] } = {}) {
  const loose = !S.place && !S.journey && !!S.map && !S.map.holding;      // the map in play is no place of the atlas yet
  return [...(loose ? [['@play', `The map in play: ${S.map.name}`]] : []), ...(own ? [['@own', `Your map: ${own.name}`]] : []), ...stock.map((m) => [`@stock:${m.id}`, `Ready map: ${m.map.name}`]), ['@file', 'A map file...']];
}
// A place's name where the DM has typed none: the map's, cut to what a place may have (places.js TRAVEL_LIMITS.name).
export const placeNameFor = (mapName) => String(mapName ?? '').slice(0, 60).trim();
// The place (`map`, or null: the map in play is the place), and the pin `p` (null: a new one at `spot`) of the navigation map `node` led to it.
export const placeAction = (name, node, map) => ({ type: 'nodeAdd', node: { name, kind: 'map', parent: node }, ...(map ? { map } : { here: true }) });
export const pinToPlace = (node, p, spot, name, to) => ({ type: 'atlasEdit', op: 'pin', node, to, ...(p ? { do: 'change', pin: p.id, ...(name !== p.name ? { name } : {}) } : { do: 'add', at: spot, name }) });

// The DM may send travellers elsewhere only after stopping the journey: the engine then ends it at a `loadMap { node }` (engine/travel.js `loadNode`), and refuses `jump`, `enter`, `leave` and `goTo` still.
export const halted = (at, dm) => dm && at.journey?.stopped === 'dm';
// What a player is told when the party is at no place their atlas has. On the road, the road scene's own title says where to, and only for a place they know (engine/journeys.js `titleOf`): nothing else is read.
export function awayWords(scene, stopped = false) {
  if (stopped) return { head: 'On the road', text: STOPPED_SAYS };
  const road = /^On the road(?: to (.+))?$/.exec(scene?.title ?? '');
  if (!road) return { head: 'The atlas', text: 'The party is somewhere that is not on this map.' };
  return road[1] ? { head: `On the way to ${road[1]}`, text: 'The party is on the road. The DM leads the journey.' }
    : { head: 'On the road', text: 'The party is on the road. Where they are going is not on your map yet.' };
}
// The name of a way's end: the pin's where this reader has the pin (a player is sent only those they were told of), else the place's.
export const endName = (at, end) => at.nodes[end?.node]?.pins.find((p) => p.id === end.pin)?.name ?? at.nodes[end?.node]?.name;
// A way is named by where it goes on the map it is drawn on (#2187): between two spots of one map, by the pin it ends at; one that joins two places, by the place.
export const wayName = (at, route, dir, end) => (route?.ends[dir]?.[0]?.node === end.node ? endName(at, end) : at.nodes[end.node]?.name);
// Where those of `ids` (or everyone of the party there) stand in place `node`: the one pin they all stand at, by its name, else the place's name.
export function spotName(at, node, ids = null) {
  const pins = new Set((at?.groups ?? []).filter((g) => g.node === node && (!ids || g.ids.some((id) => ids.includes(id)))).map((g) => g.pin));
  return at ? endName(at, { node, pin: pins.size === 1 ? [...pins][0] : null }) : undefined;
}
// Who "Go in" names (#2187): null, so the engine takes all it would take, unless one of the "Who goes in" chips (the living at this pin) is off. With one off: every party creature in
// play that stands at this pin or at none, the dead too, less the unticked; a dead companion has no chip and stays with a master who stays.
export function goingIn(entities, worldAt, pin, who) {
  const party = Object.values(entities ?? {}).filter((e) => e.side === 'party'), spot = (e) => worldAt?.[e.id] ?? null;
  const off = new Set(who ? party.filter((e) => !e.dead && spot(e) === pin && !who.has(e.id)).map((e) => e.id) : []);
  if (!off.size) return null;
  return party.filter((e) => [pin, null].includes(spot(e)) && !(e.dead ? off.has(e.bond?.to) : who.has(e.id) === false)).map((e) => e.id);
}
// The DM's `at`: null when the players see where the way `dir` of `route` to `end` goes, else { name, pin: the pin that showing would tell them of, or null }. The engine's own rule (engine/journeys.js): a way
// to a place they know is theirs once on it, and between two spots of one map only when they know the pin it goes to.
export function unseenWay(at, route, dir, end) {
  const n = at.nodes[end?.node]; if (!n) return null;
  const pin = n.pins.find((p) => p.id === end.pin) ?? null;
  if (!(n.known && (!pin || pin.known || route.ends[dir]?.[0]?.node !== end.node))) return { name: wayName(at, route, dir, end), pin: pin && !pin.known ? pin.id : null };
  // Between two spots of one map they are told of the way only with both: the one set out from may be unknown (the party stood at no pin).
  const from = typeof route.raw.node === 'string' ? n.pins.find((p) => p.id === route.ends[dir]?.[0]?.pin) : null;
  return from && !from.known ? { name: from.name, pin: from.id } : null;
}
// The road scene's title is written as they set out (engine/journeys.js `titleOf`), so a pin shown on the way leaves it "On the road" (DEBT T425 (3)). What it says now that the players know
// where the way goes, from what this reader is sent; null to leave it as it is. A player is sent no ends for a way back between two places, so that title stays.
export function roadTitle(title, at) {
  const j = at?.journey, route = title === 'On the road' && j ? at.routes.find((r) => r.id === j.route) : null;
  const [from, end] = route?.ends[j.dir] ?? [];
  if (!end || !at.nodes[end.node] || unseenWay(at, route, j.dir, end)) return null;
  if (from.node === end.node && !at.nodes[end.node].pins.some((p) => p.id === end.pin)) return null;      // two spots of one map: only by a pin they have
  return `On the road to ${wayName(at, route, j.dir, end)}`;
}
// The line under the place's name. "Tap a pin" only where there is a pin to go to (#2361): a player is sent the pins they were told of, and may be sent none. `pins`: the pin each of the party stands at, or null.
export function homeTip(here, pins, { onIt, mayMove, dm }) {
  const led = dm ? '' : 'The DM leads the way.';
  if (here.kind !== 'nav' || !onIt) return led;
  if (!mayMove) return 'The DM leads the way.';
  return here.pins.some((p) => pins.some((x) => x !== p.id)) ? 'Tap a pin to go there.' : led;
}
// From the top down to `id`.
export function pathTo(at, id) {
  const out = [];
  for (let x = id, n = 0; own(at.nodes, x) && n < 16; x = at.nodes[x].parent, n++) out.unshift(at.nodes[x]);
  return out;
}
// The pin of navigation map `mapId` that stands for place `id`: the one that leads to it, or to the nearest place above it. null when none does.
export function pinFor(at, mapId, id) {
  const pins = at.nodes[mapId]?.pins ?? [];
  for (let x = id, n = 0; own(at.nodes, x) && x !== mapId && n < 16; x = at.nodes[x].parent, n++) { const p = pins.find((q) => q.to === x); if (p) return p; }
  return null;
}
export const endPin = (at, mapId, end) => (!end ? null : end.node === mapId ? at.nodes[mapId]?.pins.find((p) => p.id === end.pin) ?? null : pinFor(at, mapId, end.node));
// The navigation map to look at for place `id`: itself, or the nearest above it.
export function mapFor(at, id) {
  for (const n of pathTo(at, id).reverse()) if (n.kind === 'nav') return n.id;
  return at.nodes[at.root]?.kind === 'nav' ? at.root : Object.values(at.nodes).find((n) => n.kind === 'nav')?.id ?? null;
}
// The party's groups as they stand on a map: at a pin of it, below one, or (`pin` null) on it at no pin. Those elsewhere are left out.
export function markersOn(at, mapId) {
  const out = [];
  for (const g of at.groups) {
    if (at.journey && g.node === at.journey.aboard) continue;      // aboard: drawn on the way
    // At a place made for a fight (the DM's alone to know of), they are still shown at the pin they stood at.
    const site = at.nodes[g.node], pin = endPin(at, mapId, g) ?? (site?.stood && site.parent === mapId ? at.nodes[mapId].pins.find((p) => p.id === site.stood) ?? null : null);
    if (!pin && g.node !== mapId) continue;
    const had = out.find((x) => x.pin?.id === pin?.id);
    if (had) { had.ids.push(...g.ids); had.nodes.push(g.node); } else out.push({ pin, ids: [...g.ids], nodes: [g.node] });
  }
  return out;
}
// Where the party stands on the map in play, a clause for each pin: "Ada is at The gate; Brenna and Cole are at The quay". `pinAt` gives a creature's pin id or null.
export function standText(ids, pinAt, pins, name) {
  const by = new Map();
  for (const id of ids) { const p = pins.find((q) => q.id === pinAt(id)) ?? null; by.set(p, [...(by.get(p) ?? []), id]); }
  return [...by].map(([p, who]) => `${andList(who.map(name))} ${who.length === 1 ? 'is' : 'are'} ${p ? `at ${p.name}` : by.size > 1 ? 'at no pin' : 'here'}`).join('; ');
}
// The engine's question about a place left for long (places.js `staleQuestion`), read from its refusal: the days, or null when it refuses for something else or not at all.
export const staleDays = (r) => (r && !r.ok && /\(stale: /.test(r.error ?? '') ? Number(/has been left for (\d+) days/.exec(r.error)?.[1] ?? 0) : null);
// The lines to draw on a map: a route whose two ends stand at two different pins of it.
export function linesOn(at, mapId) {
  return at.routes.flatMap((r) => {
    const [a, b] = (r.ends.to ?? []).map((e) => endPin(at, mapId, e));
    return a && b && a.id !== b.id ? [{ route: r, a, b }] : [];
  });
}
// Where the travellers are on a map: { x, y } between the two pins, `sure` false when the way they go is not known (a player who joined on the way: the view does not say it).
// `cameFrom` is the place the viewer last saw the party at.
export function travellerSpot(at, mapId, cameFrom = null) {
  const j = at.journey, r = j && at.routes.find((x) => x.id === j.route);
  if (!r) return null;
  const line = linesOn(at, mapId).find((l) => l.route.id === r.id);
  if (!line) return null;
  let { a, b } = line, sure = true;
  if (j.dir === 'back') [a, b] = [b, a];
  else if (j.dir === null) {
    const from = cameFrom ? endPin(at, mapId, cameFrom) : null;
    if (from?.id === b.id) [a, b] = [b, a]; else sure = from?.id === a.id;
  }
  const f = sure ? Math.min(1, Math.max(0, j.total ? j.done / j.total : 0)) : 0.5;
  return { x: a.at[0] + (b.at[0] - a.at[0]) * f, y: a.at[1] + (b.at[1] - a.at[1]) * f, sure, from: a, to: b };
}

// ---------- journeys the DM may start ----------
// Every way out of the place in play: { route, dir, end, name }, `name` where it leads.
export function waysOut(at) {
  if (!at.here || at.journey) return [];
  const out = [];
  for (const r of at.routes) for (const dir of ['to', 'back']) {
    const way = r.ends[dir];
    if (!way?.[0] || !way[1] || way[0].node !== at.here || !own(at.nodes, way[1].node) || at.nodes[way[1].node].gone) continue;
    out.push({ route: r, dir, start: way[0], end: way[1], name: wayName(at, r, dir, way[1]) });
  }
  return out;
}
// A route that rolls on an encounter table: it has a table, and its `roll` is not "No checks".
export const rolls = (route) => !!route.raw.encounters?.roll;
// A way between two pins of one map that takes a day of travel or less is no journey but a step from pin to pin (`jump`, Decision 6). A step rolls no table, so a way with one is a journey however short (#2361).
const short = (at, w) => !rolls(w.route) && w.start.node === w.end.node && (wayMinutes(at, w) ?? Infinity) <= DAY_MINUTES;
// Those that lead to (or below) pin `pin` of map `mapId`.
export const waysTo = (at, mapId, pin) => journeysOut(at).filter((w) => endPin(at, mapId, w.end)?.id === pin.id && (w.end.node !== at.here || w.end.pin === pin.id));
// No way is offered to the spot where they all stand.
export function journeysOut(at) {
  const pins = new Set(at.groups.filter((g) => g.node === at.here).map((g) => g.pin)), all = pins.size === 1 ? [...pins][0] : null;
  return waysOut(at).filter((w) => !short(at, w) && !(all && w.end.node === at.here && w.end.pin === all));
}
// The minutes of a way at a pace, or null when the DM must give the hours. `speed` is the slowest flyer's.
export function wayMinutes(at, way, { pace = 'normal', against = false } = {}) {
  const r = way.route.raw, nav = own(at.nodes, r.node) ? at.nodes[r.node] : null, pin = (e) => nav?.pins.find((p) => p.id === pinId(e));
  if (r.minutes || r.hours) return Math.max(1, Math.round(r.minutes ?? r.hours * 60));
  const miles = routeMiles(r, nav, pin(r.from), pin(r.to));
  const mph = journeyMph(r, { pace, vessel: at.nodes[r.aboard]?.vessel ?? null, back: way.dir === 'back', wind: against ? 'against' : null });
  return miles && mph ? milesMinutes(miles, mph) : null;
}
export const paced = (way) => hasPace(way.route.raw);

// The band over the table for a player whose characters are all somewhere else (Decision 5), or '' for anyone else.
export function watchingText(S) {
  const w = S?.watching; if (!w) return '';
  const at = atlasOf(S, false), name = (id) => spotName(at, id) ?? S.atlas?.nodes?.[id]?.name, mine = andList(list(w.at).map(name).filter(Boolean)), here = name(S.atlas?.here);
  const yours = `Your characters are ${mine ? `at ${mine}` : 'somewhere else'}.`;
  if (w.mode === 'off') return `${yours} The table is ${here ? `at ${here}` : 'elsewhere'} for now.`;
  const party = Object.values(S.entities ?? {}).filter((e) => e.side === 'party' && !e.dead).map((e) => e.name);
  return `Watching ${party.length ? andList(party) : 'the others'}${here ? ` at ${here}` : ''}. ${yours} What you watch is not what they know.`;
}

// ---------- the DM's notice (#2404) ----------
// A player's "Go there" moves a hero and the clock: the DM is told who went where and how long passed. `n` names a creature. Null for any other event (a spell's crossing is the spell's own news).
export function wentNotice(ev, n) {
  if (ev?.type !== 'jumped' || ev.by === 'spell' || !ev.name || !list(ev.ids).length) return null;
  return `${andList(ev.ids.map(n))} ${ev.ids.length > 1 ? 'go' : 'goes'} to ${ev.name}.${ev.minutes ? ` ${timeText(ev.minutes)} pass.` : ''}`;
}
// Which `jumped` is the DM's own: the events do not say who sent them. `sent(action)` notes a jump this screen sent, `took()` says whether the one heard now is that, and uses the note up; `refused()` drops it.
export function ownWays(now = Date.now) {
  let at = null;
  return { sent(a) { if (a?.type === 'jump') at = now(); }, refused() { at = null; }, took() { const mine = at !== null && now() - at < 15000; at = null; return mine; } };
}

// ---------- the log ----------
// A line for the events of travel, for whoever is sent them; null for any other. `n` names a creature.
// Not in feedback.js's LINE_KINDS yet (docs/specs/feedback.md has the same table, and was outside #2153's files): a kind not listed there is never kept for a report, which is the safe side.
export function travelWords(ev, n, dm = false) {
  const who = (ids) => andList(list(ids).map(n)), many = list(ev.ids).length > 1;
  switch (ev.type) {
    case 'jumped': return ev.name && list(ev.ids).length ? [`${who(ev.ids)} ${many ? 'go' : 'goes'} to ${ev.name}${ev.minutes ? ` (${timeText(ev.minutes)})` : ''}.`] : null;
    case 'journeyBegan': return [`${who(ev.ids) || 'The party'} ${many || !list(ev.ids).length ? 'set' : 'sets'} out${ev.place ? ` for ${ev.place}` : ''}${ev.pace ? ` at a ${PACE_WORDS[ev.pace]} pace` : ''}.`, 'head'];
    case 'journeyPace': return [`The pace is now ${PACE_WORDS[ev.pace] ?? ev.pace}${ev.why ? `: ${ev.why}` : ''}.`];
    case 'journeyed': return ev.minutes ? [`They travel for ${timeText(ev.minutes)}.${ev.stop === 'day' ? ' The day\'s travel is done.' : ''}`] : null;
    case 'journeyEnded': return ev.how === 'stopped' ? ['They stop on the way.'] : null;       // an arrival has its own line
    case 'placeStale': return dm && ev.name ? [`${ev.name} has been left for days: keep it as it was, or put it back as prepared (the atlas, Places).`, 'private'] : null;
    default: return null;
  }
}
