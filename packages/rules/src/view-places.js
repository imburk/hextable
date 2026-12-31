// The places of a world as a player is told of them: the atlas, the party kept in places that are not in play, and a player who
// watches one. Part of view.js; it imports only view-seen.js among the view modules.
import { hasWorld, knownOf, PLAYER_ID, partyAt, playerEntry, playerNode, playerPin, playerRoute, sigilsOf, sigilText } from './known.js';
import { controllerOf, homebrewBlock } from './engine.js';
import { partyFields } from './view-fields.js';
import { unknown } from './vision.js';
import { acShown, controlledBy, isDM, scrub, seenRecord } from './view-seen.js';

export { atlasField, nodeIn, partyParked, placesView };
// ---------- the places of a world (docs/specs/travel.md, Decisions 4, 5 and 12; build row W4) ----------
// What players are sent of an atlas, by allow list. With no world none of this adds a key: the view is the view it always was.
// Whether `id` is a creature of the party that is kept in a place that is not in play (so not in `state.entities`).
const partyParked = (state, id) => Object.values(state.parked ?? {}).some((rec) => Object.hasOwn(rec?.entities ?? {}, id) && rec.entities[id]?.side === 'party');

const nodeIn = (state, id) => (Object.hasOwn(state.world?.nodes ?? {}, id) ? state.world.nodes[id] : null);

// The way being travelled is theirs once they are told where it ends (the DM showing them the pin on the way), though the engine records it only on arrival (`routeKnown`). It goes
// last, so its id is the one it keeps: nothing else is learnt of routes while a journey is under way. Its ends are filtered as any route's, and a pin it ends at must be one they know.
function routeList(state, k) {
  const j = state.journey, to = j?.to;
  if (!j || k.routes.includes(j.route) || !playerNode(state, to?.node) || (to.pin && !playerPin(state, to.node, to.pin))) return k.routes;
  return [...k.routes, j.route];
}
const routeId = (state, k, rid) => playerRoute(state, rid) ?? `${PLAYER_ID.route}${k.routes.length + 1}`;

// The shared part, `atlas`, the same for every player: the places they know, by the ids they were given, the routes they know, where
// the table is (`here`: the place in play) and the markers, a group of the party for each place and pin it is at. Nothing of a
// place they do not know, and nothing of a parked place but who of the party is there.
export function atlasView(state) {
  const k = knownOf(state);
  if (!k || !k.nodes.length) return null;
  const nodes = {};
  for (const id of k.nodes) {
    const n = nodeIn(state, id);
    if (!n) continue;
    const o = { id: playerNode(state, id), name: typeof n.name === 'string' ? n.name : 'A place', kind: n.kind, ...(n.scale !== undefined ? { scale: n.scale } : {}) };
    const up = typeof n.parent === 'string' ? playerNode(state, n.parent) : null;
    if (up) o.parent = up;
    if (n.kind === 'nav') {
      if (typeof n.image === 'string') o.image = n.image;                    // the picture's file, which the server lets them fetch with the node
      if (Array.isArray(n.size)) o.size = [...n.size];                      // the pixels its pins are counted in, which need not be the picture's own (#2153)
      o.pins = (k.pins[id] ?? []).flatMap((pid) => {
        const p = (Array.isArray(n.pins) ? n.pins : []).find((x) => x?.id === pid);
        if (!p) return [];
        const to = typeof p.to === 'string' ? playerNode(state, p.to) : null;
        const entry = to && typeof p.entry === 'string' ? playerEntry(state, p.to, p.entry) : null;
        return [{ id: playerPin(state, id, pid), ...(typeof p.name === 'string' ? { name: p.name } : {}), ...(Array.isArray(p.at) ? { at: [...p.at] } : {}), ...(to ? { to } : {}), ...(entry ? { entry } : {}) }];
      });
    } else if (n.kind === 'map' || n.kind === 'vessel') {
      o.entries = (k.entries[id] ?? []).flatMap((eid) => {
        const en = (Array.isArray(n.entries) ? n.entries : []).find((x) => x?.id === eid);
        return en ? [{ id: playerEntry(state, id, eid), name: en.name, kind: en.kind }] : [];
      });
    }
    nodes[o.id] = o;
  }
  const end = (e) => {
    const node = typeof e === 'string' ? e : e?.node, pn = typeof node === 'string' ? playerNode(state, node) : null;
    if (!pn) return null;
    const pin = typeof e?.pin === 'string' ? playerPin(state, node, e.pin) : null, entry = typeof e?.entry === 'string' ? playerEntry(state, node, e.entry) : null;
    return { node: pn, ...(pin ? { pin } : {}), ...(entry ? { entry } : {}) };
  };
  const routes = [];
  for (const rid of routeList(state, k)) {
    const r = (state.world.routes ?? []).find((x) => x?.id === rid);
    if (!r) continue;
    let ends;
    if (typeof r.node === 'string') {      // between two pins of one place
      const n = playerNode(state, r.node), a = playerPin(state, r.node, r.from), b = playerPin(state, r.node, r.to);
      ends = n && a && b ? { node: n, from: { pin: a }, to: { pin: b } } : null;
    } else {
      const a = end(r.from), b = end(r.to);
      ends = a && b ? { from: a, to: b } : null;
    }
    if (!ends) continue;
    routes.push({ id: routeId(state, k, rid), ...(typeof r.name === 'string' ? { name: r.name } : {}), ...ends, mode: r.mode, ...['miles', 'hours', 'minutes'].filter((f) => r[f] !== undefined).reduce((a, f) => ({ ...a, [f]: r[f] }), {}) });
  }
  const groups = new Map();
  for (const [e, where] of partyAt(state)) {
    if (where === null) continue;
    const pin = typeof state.world.at?.[e.id] === 'string' && nodeIn(state, where)?.kind === 'nav' ? state.world.at[e.id] : null;
    const key = `${where}\n${pin ?? ''}`;
    if (!groups.has(key)) groups.set(key, { where, pin, ids: [] });
    groups.get(key).ids.push(e.id);
  }
  const markers = [];
  for (const g of groups.values()) {
    const node = playerNode(state, g.where), pin = g.pin ? playerPin(state, g.where, g.pin) : null;
    if (node) markers.push({ node, ...(pin ? { pin } : {}), ids: g.ids });
  }
  const here = typeof state.place === 'string' ? playerNode(state, state.place) : null;
  // The permanent circles the party's creatures know the sigil of (docs/specs/rules-expansion.md, C4, answer 4): the party shares what it
  // knows, so every party player is sent the list of every party creature, in the ids they were given and only for places and circles
  // they know. A creature that is not of the party's has none sent, and a circle of a place the party does not know is not named.
  const sigils = {};
  for (const [e] of partyAt(state)) {
    const list = sigilsOf(state, e.id).flatMap((g) => {
      const node = playerNode(state, g.node), entry = playerEntry(state, g.node, g.entry);
      return node && entry ? [{ node, entry, sigil: sigilText(state, g) }] : [];
    });
    if (list.length) sigils[e.id] = list;
  }
  return { name: state.world.name, here, nodes, routes, markers, ...(Object.keys(sigils).length ? { sigils } : {}) };
}

const atlasField = (state) => {
  if (!hasWorld(state)) return {};
  const a = atlasView(state);
  return { ...(a ? { atlas: a, ...journeyField(state, a) } : {}), ...(waits(state) ? { roadStopped: true } : {}) };
};

// `roadStopped` (#2361): the road has stopped and the DM is choosing what happens. Sent whether or not they know the route, and the same for every stop: the day's end, the DM's word, and whatever a check found (foes, someone
// to meet, a check the DM rolls). Never why. Off the road for a fight it is not sent (they are at the place of it). Aboard, a fight the DM calls takes it away only once they see something of it: a fight begins, or a foe
// that was not there before is theirs to know (`unshown`, engine/journeys.js). `journey.stopped` says the same on the road, so that the two together tell nothing more.
const haltOf = (j) => (j.halt !== undefined ? j.halt : ['day', 'dm'].includes(j.stopped) ? j.stopped : null);
function waits(state) {
  const j = state.journey;
  if (!j || j.wayside) return false;
  if (haltOf(j) !== null || j.found || j.stopped === 'check') return true;
  return !!j.unshown && !state.encounter && !Object.values(state.entities).some((e) => e.side === 'foe' && !j.unshown.includes(e.id) && !unknown(state, e));
}

// The journey under way (Decision 12; engine/journeys.js): only on a route the atlas they are sent has (`atlas`: one they know, between ends they know), by the id they were given, and only who of the party is on it, how, which way (`dir`: from the route's `from` end or its `to` end; the route is sent only between places they know, so both are theirs) and how far, in hours. Never where the next check
// falls, the encounter table, why they stopped (`stopped` is `waits` above; off the road it is the day's end or the DM's word alone, `halt`), nor (the route being unknown) that there is a route at all: then the road scene and the clock are all that is told.
const inHours = (m) => Math.round((m / 60) * 100) / 100;
function journeyField(state, atlas) {
  const j = state.journey, route = j ? routeId(state, knownOf(state), j.route) : null;
  if (!route || !atlas.routes.some((r) => r.id === route)) return {};
  const mode = (state.world.routes ?? []).find((x) => x?.id === j.route)?.mode;
  return { journey: { route, ...(mode !== undefined ? { mode } : {}), dir: j.dir === 'back' ? 'back' : 'to', pace: j.pace, travellers: j.travellers.filter((id) => Object.hasOwn(state.entities, id) && state.entities[id].side === 'party'), done: inHours(j.done), total: inHours(j.total), stopped: j.wayside ? haltOf(j) !== null : waits(state) } };
}

// Where this player's characters are: in the place in play, and in which parked places (the real ids). A creature is theirs by
// `controllerOf`, as the homebrew rules read it, in the place it is kept in.
function whereMine(state, viewer) {
  const uid = viewer?.userId, out = { inPlay: false, parked: new Set() };
  if (typeof uid !== 'string' || uid === '') return out;
  const here = typeof state.place === 'string' ? state.place : null;
  for (const e of Object.values(state.entities ?? {})) if (e.side === 'party' && controllerOf(state, e) === uid) out.inPlay = true;
  for (const [id, rec] of Object.entries(state.parked ?? {})) {
    if (id === here) continue;
    for (const e of Object.values(rec?.entities ?? {})) if (e.side === 'party' && controllerOf({ entities: rec.entities }, e) === uid) out.parked.add(id);
  }
  return out;
}

// A player whose characters are all in places that are not in play: they watch the one that is.
const watcher = (state, viewer) => {
  if (isDM(viewer) || !hasWorld(state)) return null;
  const w = whereMine(state, viewer);
  return !w.inPlay && w.parked.size > 0 ? w : null;
};

export const offWatcher = (state, viewer) => state?.settings?.watching === 'off' && !!watcher(state, viewer);

// A creature of the party kept in a parked place, as every player is sent it: its whole record (the party is open to the party), with
// every mention of a creature that is not of the party scrubbed, as a record in the place in play is (`playerView`). One that carries a
// homebrew block that is not the viewer's is sent as a foe they can see is.
function awayRecord(rec, e, viewer) {
  const pseudo = { entities: rec.entities }, party = new Set(Object.values(rec.entities).filter((x) => x.side === 'party').map((x) => x.id));
  const others = new Set(Object.keys(rec.entities).filter((id) => !party.has(id)));
  if (homebrewBlock(e) && !controlledBy(pseudo, e, viewer?.userId)) return seenRecord(e, null);
  const out = partyFields(e);
  Object.assign(out, acShown({ entities: rec.entities, effects: rec.effects ?? [] }, e));
  if (out.follow && !party.has(out.follow)) delete out.follow;
  const slots = out.formation?.slots;
  if (slots) for (const k of Object.keys(slots)) if (!party.has(k)) delete slots[k];
  if (out.riding && !(typeof out.riding.on === 'string' && party.has(out.riding.on))) delete out.riding;
  if (out.rider !== undefined && !(typeof out.rider === 'string' && party.has(out.rider))) delete out.rider;
  const holds = out.cond?.grappled?.holds;
  if (Array.isArray(holds) && holds.length) {
    for (const h of holds) if (!party.has(h.by)) { delete h.escape; delete h.escapeDis; delete h.with; delete h.range; }
    out.heldBy = holds.map((h) => (party.has(h.by) ? h.by : 'someone'));
  }
  if (out.pocket && typeof out.pocket === 'object') {
    for (const [k, c] of Object.entries(out.pocket)) if (homebrewBlock(c) && !controlledBy(pseudo, c, viewer?.userId)) delete out.pocket[k];
  }
  return scrub(out, others);
}

// The parts of a player's view that are theirs by where their characters are: `away`, the party members kept in places that are not in play
// (read-only sheets, to every player), and, for one whose characters are all in such places, `watching` ({ mode, at }: the places they are
// at, as the ids they were given), and under the table rule `watching: 'off'` the band alone, with no map, no creatures and no fight.
// With no world, `out` itself.
function placesView(out, state, viewer) {
  if (isDM(viewer) || !hasWorld(state)) return out;
  const away = {};
  for (const [id, rec] of Object.entries(state.parked ?? {})) {
    if (id === state.place) continue;
    const node = playerNode(state, id);
    for (const e of Object.values(rec?.entities ?? {})) if (e.side === 'party' && node) away[e.id] = { node, record: awayRecord(rec, e, viewer) };
  }
  const w = watcher(state, viewer);
  const extra = { ...(Object.keys(away).length ? { away } : {}), ...(w ? { watching: { mode: state.settings?.watching === 'off' ? 'off' : 'live', at: [...w.parked].map((id) => playerNode(state, id)).filter(Boolean) } } : {}) };
  if (!Object.keys(extra).length) return out;
  if (w && state.settings?.watching === 'off') {
    const m = out.map ?? {};
    return { version: out.version, clock: out.clock, settings: out.settings, map: { format: m.format, id: '', name: '', grid: m.grid, cellFeet: m.cellFeet, levels: [], walls: [], objects: [], regions: [], starts: [] },
      entities: {}, encounter: null, conclusion: null, effects: [], scene: null, ...(out.atlas ? { atlas: out.atlas } : {}), ...extra };
  }
  return { ...out, ...extra };
}
