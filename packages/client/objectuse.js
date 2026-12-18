// Using a map object from a distance (issue #1918). Pure: plain data in, plain data out; it decides no rule. The engine's `use` and its reach (`nearObject`) are the only judges: this module asks them,
// on a copy of the table with the hero somewhere else, and says what to offer. It reads only `S.map.objects` and the entities of the viewer's own state, so it tells nothing a player was not sent.
//   objectUses(S, e, id)         what the hero may do to an object wherever it stands: [{ verb, label, time, why, here }]; `here`: within reach where it stands now
//   reachPlan(S, e, id, o)       'here' (within reach), 'walk' (the cheapest cell the walk reaches from which the engine's reach holds) or 'none' (and why)
//   objectsTapped(S, e, tap)     the objects a tap on the map meant, if the hero could use them (a thing on its own cell, a door near the finger)
//   farUseRows(S, e)             the Use list's rows for what is in sight and out of reach
//   afterWalk(w, v)              once the walk was sent: 'wait', 'go' (send the use) or 'drop'
import { col as cellCol, key as cellKey, gridOf } from './shared/grid.js';
import { usesFor, nearObject, objectName, objectShown, inFight, up } from './shared/engine.js';
import { objectDef, objectHexes, objectSegment } from './shared/walls.js';
import { chooseWalk } from './walkup.js';
import { objectsWhere } from './objectaim.js';

export const SIGHT_FT = 60;       // how far the Use list looks for objects out of reach
export const DOOR_PX = 40;        // a finger this near a door's drawn place (page pixels) is a tap on the door

// An object a hero may be offered: a placed thing with something to do to it. A heap of items (it has its own Pick up), a ladder or a way down (a tap on one is a step onto it) and a thing whose state hides it are not.
export const usable = (S, o) => { const d = o && objectDef(o); return !!d && d.kind !== 'pile' && !d.connects && !!d.use?.length && objectShown(S.map, o); };
const objectOf = (S, id) => S.map.objects?.find((x) => x.id === id) ?? null;

// Where the hero would stand on the object's own cell (its floor): the engine's reach holds there for any object, so the answers that do not depend on where the hero is (whose turn, an action left, a key) are read there.
export function standOf(S, o) {
  const l = S.map.levels.find((x) => x.id === o.level);
  return l ? { q: o.at.q, r: o.at.r, z: l.z + (l.tiles[cellCol(o.at)]?.h ?? 0) } : null;
}
// A copy of the table with the hero somewhere else (the entity is copied, the rest shared), and the copy's hero.
const hereCopy = (S, e, pos) => { const he = { ...e, pos }, W = { ...S, entities: { ...S.entities, [e.id]: he } }; return { W, he }; };

// What the hero may do to one object, wherever it stands now: the engine's own list (`usesFor`) with the hero on the object's cell, and for each use whether it is in reach from where the hero is.
export function objectUses(S, e, id) {
  const o = objectOf(S, id), at = o && e?.pos && up(e) ? standOf(S, o) : null;
  if (!at || !usable(S, o)) return [];
  const { W, he } = hereCopy(S, e, at), now = new Set(usesFor(S, e).filter((u) => u.object === id).map((u) => u.verb));
  return usesFor(W, he).filter((u) => u.object === id).map((u) => ({ verb: u.verb, label: u.label, time: u.time, why: u.why, here: now.has(u.verb), name: u.name }));
}

// How the hero comes within reach of an object: `options` is the engine's `moveOptions` for the hero (a Map or a list of [key, { cost, canStop, h }]; in a fight only what this turn's movement reaches), `provokes(h)` names who
// may strike as the hero goes. { kind: 'here' } | { kind: 'walk', hex, key, cost, provokers } | { kind: 'none', fight, words }.
export function reachPlan(S, e, id, options, provokes = () => []) {
  const o = objectOf(S, id);
  if (!o || !e?.pos) return { kind: 'none', fight: false, words: 'There is nothing to reach.' };
  if (nearObject(S, e, o)) return { kind: 'here' };
  const { W, he } = hereCopy(S, e, e.pos);
  const near = (h) => { he.pos = h; return nearObject(W, he, o); };
  const got = chooseWalk({ options, near, probe: () => '', provokes });
  if (got.ok) return { kind: 'walk', hex: got.hex, key: got.key, cost: got.cost, provokers: got.provokers };
  const fight = !!S.encounter && inFight(S, e.id), name = objectName(o);
  return { kind: 'none', fight, words: fight ? `The ${name.toLowerCase()} is too far to reach this turn.` : `There is no way to the ${name.toLowerCase()}.` };
}

// The distance in feet from the hero to the object: the nearest of its cells (objectaim.js measures it the same way for a spell).
export const feetTo = (S, e, id) => objectsWhere(S, e, 1e6, (o) => o.id === id)[0]?.feet ?? null;

// ---------- the tap ----------
// The usable objects a tap may mean, nearest first, each `{ id, name, how }`: 'cell' (a thing whose own cell was tapped) or 'door' (a thing on an edge, the finger near where it is drawn; `at` is the
// finger's page point and `screen(h)` the page point of a hex). A door's flanking hexes are ordinary floor to walk to: only a finger on the door itself is a tap on the door.
// A hero standing on a thing's cell, or over a door's edge, is under the finger of a tap on either: the caller offers the object beside the hero (#1918, 3).
export function objectsTapped(S, e, { hex, at = null, screen = () => null }) {
  if (!hex || !e?.pos) return [];
  const G = gridOf(S.map), out = [];
  for (const o of S.map.objects ?? []) {
    if (!usable(S, o) || (o.level && e.pos.level && o.level !== e.pos.level)) continue;
    if (!objectUses(S, e, o.id).length) continue;
    const seg = objectSegment(o, G), cells = objectHexes(o, G).map(cellKey);
    if (!seg) { if (o.at.q === hex.q && o.at.r === hex.r) out.push({ id: o.id, name: objectName(o), how: 'cell', d: 0 }); continue; }
    if (!at || !cells.includes(cellKey({ q: hex.q, r: hex.r }))) continue;
    const pts = objectHexes(o, G).map((h) => screen({ q: h.q, r: h.r, z: standOf(S, o)?.z })).filter(Boolean);
    if (!pts.length) continue;
    const mid = { x: pts.reduce((a, p) => a + p.x, 0) / pts.length, y: pts.reduce((a, p) => a + p.y, 0) / pts.length }, d = Math.hypot(mid.x - at[0], mid.y - at[1]);
    if (d <= DOOR_PX) out.push({ id: o.id, name: objectName(o), how: 'door', d });
  }
  out.sort((a, b) => a.d - b.d || (a.id < b.id ? -1 : 1));
  return out;
}

// ---------- the Use list ----------
// A row for each use of each object in sight (a clear line, within SIGHT_FT) that is out of reach: greyed, with how far, and a tap walks and uses (kind 'walkuse'). A use the engine would refuse whoever the hero walked to
// (not its turn, no key) carries that reason as `why`, as the rows in reach do. Objects in reach are the ordinary rows.
export function farUseRows(S, e) {
  if (!e?.pos || !up(e)) return [];
  const near = new Set(usesFor(S, e).map((u) => u.object));
  const seen = objectsWhere(S, e, SIGHT_FT, (o) => usable(S, o) && !near.has(o.id));
  const fight = !!S.encounter && inFight(S, e.id), rows = [];
  for (const s of seen) for (const u of objectUses(S, e, s.id)) {
    rows.push({ id: `usefar:${s.id}:${u.verb}`, kind: 'walkuse', far: true, label: u.label, sub: `${s.name}, ${Math.round(s.feet)} ft: walk and ${u.label.toLowerCase()}${fight ? (u.time === 'free' ? ' · free once a turn' : ' · Action') : ''}`,
      why: u.why, walk: { object: s.id, verb: u.verb }, chip: '', std: false });
  }
  return rows;
}

// ---------- after the walk ----------
// The walk was sent for a use. `w`: { actor, object, verb, from, hex, at, turn }; `v`: { now, hero (the creature, or null), turn, pending (a question waits), can (the use is offered from where it stands) }.
// 'wait': the update was not the walk's own, or a question is on the way. 'go': the hero stands on the hex asked for, or has stopped elsewhere where the use is in reach. 'drop': the turn changed, the hero is gone,
// the time is up, or it stopped short with the object out of reach.
export function afterWalk(w, v) {
  if (!v.hero?.pos || v.turn !== w.turn || v.now - w.at > (v.ttl ?? 30000)) return 'drop';
  const same = (a, b) => a.q === b.q && a.r === b.r && (a.z ?? 0) === (b.z ?? 0), at = v.hero.pos;
  if (same(at, w.from)) return 'wait';
  if (same(at, w.hex)) return v.can ? 'go' : 'drop';
  if (v.pending) return 'wait';
  return v.can ? 'go' : 'drop';
}
