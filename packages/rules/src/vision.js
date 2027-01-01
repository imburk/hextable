// Vision: what the party can see now, and what it remembers of places it has seen.
//
//   partyView(state)    -> { rule, creatures, objects, sight, seen }   cached; rebuilt only when it can have changed
//   unknown(state, e)   -> may the players not be told of this creature?
//   remember(state)     -> adds what the party sees now to map.seen (the engine calls it after every action)
//
// The table rule `sight` says how much of this is used: 'rooms' (the default: regions as they are
// revealed, everything in them; this file is not consulted), 'los' (creatures and things only while
// someone in the party has a line of sight to them) or 'light' (as los, through canSee: light,
// senses and conditions count, and places never lit for the party are not sent).
// The party sees as one: the union of what its members see. Pure: no I/O, and the caches are kept
// beside the state, never in it. Design: docs/specs/sight.md, decision 6.
import { boxOf, gridOf, col, parse, squareAround } from './grid.js';
import { FT, concealed, footprint, gap, regionAt, sentUnder, shown, sideLevel } from './space.js';
import { barriers, objectDef, objectHexes, objectSegment } from './walls.js';
import { canSee, coverOf, inView, inViewOf, lightAt, lightSources } from './sight.js';
import { lightNow, ownLight } from './daylight.js';
import { darkAt } from './terrain.js';
import { denied, has, hoversBy, incapacitated, modifiers, sensesOf, speedOf } from './modifiers.js';
import { SIZES } from './content/sizes.js';

export const SIGHT_RULES = ['rooms', 'los', 'light'];
export const sightRule = (s) => s?.settings?.sight ?? 'rooms';
// How far, in hexes, the party's eyes are followed across tiles to find the places in view. Creatures
// and things are judged directly, at any distance.
export const FLOOD_HEXES = 40;

const up = (e) => !e.dead && e.hp > 0;
// A rider sits on its mount (docs/specs/companions.md, Decision 8; stage C6b): its height is the mount's height plus its
// own, so it sees, and is seen, from that high: its position raised by the mount's height (`riding.size`, kept in step
// with the mount). Everything else about it is its own.
export const raised = (e) => (e?.riding && SIZES[e.riding.size] ? { ...e, pos: { ...e.pos, z: (e.pos.z ?? 0) + SIZES[e.riding.size].height } } : e);
const eyesOf = (s) => Object.values(s.entities).filter((e) => e.side === 'party' && up(e) && !e.melded && !e.bond?.thing).map(raised);      // a creature merged with stone (Meld into Stone) sees nothing: the party gets no sight from it; nor from the Mage Hand, which is no creature (`bond.thing`)
const placeOf = (level, h) => { const t = level.tiles[col(h)]; return t ? { q: h.q, r: h.r, z: level.z + (t.h ?? 0) } : null; };

// ---------- places in sight ----------
// Every tile some line of sight from `eye` reaches, found by spreading out from it across tiles
// and testing each with inView (sight.js): a tile is looked past only if it is itself in view, or
// right beside the eye. Keyed `level|q,r` -> { level, q, r, z }. Kept per map and position until a
// wall, door or the map changes. This can miss a tile seen only through a gap no wider than a
// sliver; it never includes one out of sight.
const floods = new WeakMap();
export function tilesInSight(map, eye) {
  const B = barriers(map), G = gridOf(map);
  let had = floods.get(map);
  if (!had || had.sig !== B.sig || had.at.size > 256) floods.set(map, had = { sig: B.sig, at: new Map() });
  const k = `${eye.q},${eye.r},${eye.z}`;
  let out = had.at.get(k);
  if (out) return out;
  out = new Map();
  const tried = new Set(), queue = [];
  const push = (level, q, r) => {
    const key = `${level.id}|${q},${r}`, t = level.tiles[`${q},${r}`];
    if (!t || tried.has(key)) return;
    tried.add(key);
    queue.push({ key, level: level.id, q, r, z: level.z + (t.h ?? 0) });
  };
  const around = (q, r) => { for (const l of map.levels) { push(l, q, r); for (const n of G.neighbors({ q, r })) push(l, n.q, n.r); } };
  around(eye.q, eye.r);
  for (let i = 0; i < queue.length; i++) {
    const n = queue[i], d = G.dist(eye, n);
    if (d > FLOOD_HEXES) continue;
    const seen = inView(map, eye, n);
    if (seen) out.set(n.key, { level: n.level, q: n.q, r: n.r, z: n.z });
    if (seen || d <= 1) around(n.q, n.r);
  }
  had.at.set(k, out);
  return out;
}

// Can this creature make out a place (not a creature): by line of sight and, under the light rule,
// light and senses. Blindsight in range needs no light and no line past a curtain, only no total cover.
export function seesPlace(s, v, pos, rule, sources) {
  if (rule !== 'light') return inViewOf(s.map, v, pos);
  const d = gap(s, v.pos, pos) * FT, sn = sensesOf(s, v);
  if ((sn.blindsight ?? 0) >= d && coverOf(s, v, { pos }) !== 'total') return true;
  if (has(v, 'blinded') || !inViewOf(s.map, v, pos)) return false;
  if ((sn.truesight ?? 0) >= d) return true;
  if (s.effects?.length && darkAt(s, pos)) return false;       // magical Darkness: Darkvision does not see through it (terrain.js)
  if ((sn.darkvision ?? 0) >= d) return true;
  return lightAt(s, pos, sources) !== 'dark';
}

// ---------- the party's view ----------
// Everything partyView depends on, as text: if this is the same, so is the answer.
function signature(s, rule) {
  counts.signatures++;
  // A place lit by the hour (daylight.js) counts by the hour's light, so the view is worked out again when that changes and not each minute; a map with none has the text it always had.
  const hour = lightNow(s);
  const m = s.map, parts = [rule, barriers(m).sig, m.levels.map((l) => `${l.id}:${l.z}:${ownLight(l, hour) ?? ''}:${Object.keys(l.tiles).length}`).join(),
    m.regions.map((r) => `${r.id}:${r.level}:${r.revealed ? 1 : 0}:${ownLight(r, hour) ?? ''}:${r.hexes.length}`).join(), s.settings?.vertical ?? '',
    (s.effects ?? []).filter((fx) => fx.terrain?.obscured || fx.terrain?.light || fx.terrain?.bright || fx.terrain?.dark).map((fx) => `${fx.id}@${fx.terrain.origin ? `${fx.terrain.origin.q},${fx.terrain.origin.r},${fx.terrain.origin.z}` : ''}`).join(),
    (s.effects ?? []).filter((fx) => fx.zone?.area?.wind === true).map((fx) => `${fx.id}#${fx.zone.hexes?.length ?? 0}`).join()];        // a spell's fog or lit sphere (terrain.js), and where it is now (a cloud that drifts, #1101); a wind wall that keeps a gas cloud at bay (#1364)
  for (const e of Object.values(s.entities)) {
    const cond = Object.keys(e.cond ?? {}).filter((k) => e.cond[k]).sort().join('+');
    parts.push(`${e.id}:${e.side}:${e.pos.q},${e.pos.r},${e.pos.z}:${e.size ?? ''}${e.riding ? `^${e.riding.size}` : ''}:${e.dead ? 1 : 0}${e.hp > 0 ? 1 : 0}${e.hidden ? 1 : 0}${e.hiding ? 1 : 0}${e.melded ? 1 : 0}:${cond}:${JSON.stringify(sensesOf(s, e))}:${e.light ? `${e.light.bright}/${e.light.dim}` : ''}${denied(s, e) ? ':no-invisible' : ''}${e.side === 'party' && !e.dead && modifiers(s, e, 'invisible').immune === true ? ':sees-invisible' : ''}`);       // a spell, a trait, an aura or a form that shows it the Invisible (sight.js)
  }
  for (const fx of s.effects ?? []) if (fx.glow && fx.zone?.origin) parts.push(`${fx.id}*${fx.glow.bright}/${fx.glow.dim}@${fx.zone.origin.q},${fx.zone.origin.r},${fx.zone.origin.z}`);       // a zone that sheds light (Flaming Sphere, sight.js `lightSources`), and where it is now
  for (const fx of s.effects ?? []) if (fx.lamps) parts.push(`${fx.id}*${fx.lamps.dim}@${fx.lamps.list.map((p) => `${p.q},${p.r},${p.z}`).join(';')}`);       // hung lights (Dancing Lights), and where each is now
  for (const o of m.objects) if (o.outlined) parts.push(`${o.id}~${o.outlined.dim}`);       // an outlined object sheds Dim Light (sight.js `lightSources`)
  return parts.join('|');
}
const ROOMS = Object.freeze({ rule: 'rooms', n: 0 });
let serial = 0;                 // each new answer gets a number, so that what is built from it can tell it is new
const views = new WeakMap();
// How many times a signature was worked out: for the test that pins what one view costs (view-cost.test.js). Counts only; nothing reads it.
export const counts = { signatures: 0 };
// While a view is built (view.js: `playerView`, `viewOwn`, `viewEvents`) the state is not changed, so the party's view of it is
// worked out once, the first time it is asked for, and every `classify` and `unknown` of that build is given it. Held only for the
// call, and put back in `finally`, so nothing outlives it (#1391).
let pinned = null;
export function withPartyView(s, build) {
  if (pinned?.s === s) return build();
  const before = pinned;
  pinned = { s, pv: null };
  try { return build(); } finally { pinned = before; }
}
// { rule, creatures: Set of ids the party can see, objects: Set of ids of things in view now,
//   sight: Map of the tiles in someone's line of sight, seen: Map of the tiles someone can make out }
// For 'rooms', just { rule }.
export function partyView(s) {
  if (pinned?.s === s) return (pinned.pv ??= partyViewOf(s));
  return partyViewOf(s);
}
function partyViewOf(s) {
  const rule = sightRule(s);
  if (rule === 'rooms') return ROOMS;
  const sig = signature(s, rule), had = views.get(s);
  if (had && had.sig === sig && had.map === s.map) return had.pv;
  const map = s.map, G = gridOf(map), eyes = eyesOf(s), sources = rule === 'light' ? lightSources(s, { party: true }) : null;
  const creatures = new Set();
  for (const c of Object.values(s.entities)) {
    if (c.side === 'party' || c.melded || concealedIn(s, c)) continue;      // merged with stone: seen by nobody
    const at = raised(c);
    if (eyes.some((v) => (rule === 'los' ? inViewOf(map, v, at) : canSee(s, v, at, { sources }) !== 'no'))) creatures.add(c.id);
  }
  const sight = new Map(), seen = new Map();
  for (const v of eyes) {
    for (const [k, t] of tilesInSight(map, v.pos)) {
      sight.set(k, t);
      if (!seen.has(k) && (rule === 'los' || seesPlace(s, v, t, rule, sources))) seen.set(k, t);
    }
  }
  // Blindsight perceives places beside it that no line of sight reaches (past a curtain, in a cloud).
  if (rule === 'light') for (const v of eyes) {
    const b = sensesOf(s, v).blindsight ?? 0;
    if (!b) continue;
    for (const h of G.range(v.pos, Math.floor(b / FT))) for (const l of map.levels) {
      const p = placeOf(l, h), k = `${l.id}|${col(h)}`;
      if (p && !seen.has(k) && seesPlace(s, v, p, rule, sources)) seen.set(k, { level: l.id, ...p });
    }
  }
  // A thing is in view when a tile it touches is made out (a door: a tile on either side; a side over a stairwell is the stair head's cell, `levelOfSide`).
  const objects = new Set();
  for (const o of map.objects) if (objectHexes(o, G).some((h) => { const id = levelOfSide(map, o, h); return !!id && seen.has(`${id}|${col(h)}`) && shown(map, id, h); })) objects.add(o.id);
  const pv = { rule, n: ++serial, creatures, objects, sight, seen };
  views.set(s, { sig, map, pv });
  return pv;
}

// May the players not be told of this creature? The DM hid it, it is hiding, it is somewhere not
// revealed, or (under the los and light rules) nobody in the party can see it.
// The name players are told for a creature: one not of the party in a form (Wild Shape) is the Beast (view.js).
export const seenName = (e) => (e.form && e.side !== 'party' ? e.form.name ?? e.name : e.name);

export const unknown = (s, e) => !!e && e.side !== 'party' && (!!e.melded || concealedIn(s, e) || (sightRule(s) !== 'rooms' && !partyView(s).creatures.has(e.id)));

// ---------- a creature in the air, as the state says (#1513, DEBT T210) ----------
// Can this creature stay up in the air? The engine's `aloft` (engine/world.js), read here because world.js imports this file and this file may not import it back: held up by a lasting effect
// (Reverse Gravity's `held` part, not ended, where the spell put it); or up, with a Fly Speed that is not 0 (its own or one a lasting effect gives: the Fly spell, Dragon Wings) and hovering or neither
// Prone nor Incapacitated; or riding a mount, in its space, that stays up. `packages/rules/test/flyer-by-state.test.js` holds the two to one answer.
const heldUp = (s, e) => (s.effects ?? []).some((fx) => fx.parts.some((p) => p.held && p.target === e.id && !p.ended && p.held.q === e.pos.q && p.held.r === e.pos.r && p.held.z === (e.pos.z ?? 0)));
const mounted = (s, r) => {
  const id = r?.riding?.on, m = typeof id === 'string' && Object.hasOwn(s?.entities ?? {}, id) ? s.entities[id] : null;
  return m && m.rider === r.id ? m : null;
};
export function aloftIn(s, e) {
  if (!e) return false;
  if (heldUp(s, e)) return true;
  if (!e.dead && e.hp > 0 && speedOf(s, e, 'fly') > 0 && (!!e.hover || hoversBy(s, e) || !(e.cond?.prone || incapacitated(e)))) return true;
  const m = mounted(s, e);
  return !!m && m.pos.z === e.pos.z && m.pos.q === e.pos.q && m.pos.r === e.pos.r && !m.riding && aloftIn(s, m);
}
// space.js `concealed` with the creature's flight read from the state (`aloftIn`), not its record alone: what every reader that holds the state asks.
export const concealedIn = (s, e) => concealed(s.map, e, (c) => aloftIn(s, c));

// ---------- memory ----------
// map.seen = { tiles: { [level]: ["q,r", ...] }, objects: { [id]: state }, at: { [id]: { q, r, turn? } } }: the tiles the party has
// made out, and each thing as it was, and where, when last seen (#1291: a loose object pushed out of view is sent where it was last
// seen, never where it went; one without a place here, from a record made by hand, is taken to be where it is). It only grows, except
// when the DM clears it (the `forget` map edit) or the party sees the place it remembers empty. Kept in the game state so that it survives a reload and is the same for all.
const sets = new WeakMap();
export function memoryOf(map) {
  const m = map.seen;
  if (!m) return { tiles: new Map(), objects: {}, at: {} };
  let had = sets.get(m);
  const n = Object.values(m.tiles ?? {}).reduce((a, l) => a + l.length, 0);
  if (!had || had.n !== n) sets.set(m, had = { n, tiles: new Map(Object.entries(m.tiles ?? {}).map(([l, cols]) => [l, new Set(cols)])) });
  return { tiles: had.tiles, objects: m.objects ?? {}, at: m.at ?? {} };
}
// A thing as the party knows it, for a check a player is refused by: as it is in view or under `rooms`, else as last seen (a refusal for where it really is would tell where it went).
export const knownAs = (s, o) => (sightRule(s) === 'rooms' || partyView(s).objects.has(o.id) ? o : rememberedAs(s.map, o));
// The thing as players are sent it while the party cannot see it: where it was last seen (`o.at` if no place was kept).
export const rememberedAs = (map, o) => {
  const a = map.seen?.at?.[o.id];
  if (!a) return o;
  const { turn: seen, ...at } = a, { turn: _since, ...thing } = o;       // the way it faced then, never a turn made since (#2415); `at` stays q and r
  return { ...thing, at, ...(seen && { turn: seen }) };
};
// May players be sent this tile? Its region (if any) is revealed and, under the light rule, the party has made it out.
export function tileSent(s, levelId, h, rule = sightRule(s)) {
  if (!shown(s.map, levelId, h)) return false;
  return rule !== 'light' || !!memoryOf(s.map).tiles.get(levelId)?.has(col(h));
}

// ---------- the zones players are sent (#1653, DEBT T322 (1)) ----------
// Which lasting areas a player is sent, and which of their cells: the predicate of view-zones.js `zoneRecord`, kept here so that the engine (engine/world.js, Detect Magic's
// `magicNear`) asks the same one: an area counts as known to a party caster exactly when players are sent it. view-zones.js imports view-seen.js and view-map.js, which import
// engine.js, so the engine could not import it; this file imports neither. The rules (view-zones.js says why each holds):
//  - only the cells of it that are sent of the map, on the zone's own level (`seenOn`);
//  - one whose spell says it looks natural (`CAMOUFLAGED`: Spike Growth) only where its caster is of the party; a Magic Circle (`ward`) only where its caster is one they know of;
//  - an Emanation as the cells it covers now, and not at all while the creature it surrounds is dead or one they do not know of.
// The spells that say their zone is camouflaged. Spike Growth is the only one in the SRD that says so ("camouflaged to look natural").
const CAMOUFLAGED = new Set(['spike-growth']);
// Is this id one the players do not know of (view-seen.js `classify` is 'hidden': no such creature, or `unknown`)?
const hiddenId = (s, id) => { const e = Object.hasOwn(s.entities, id) ? s.entities[id] : undefined; return !e || unknown(s, e); };
// The cells an Emanation round `c` covers now, as zones.js `holds` counts them: on hexes every cell within the size of the creature's place, on
// squares the table's `areaFill` round its footprint.
function emanationCells(s, c, size) {
  const G = gridOf(s.map), n = size / FT;
  return (G.kind === 'square' ? squareAround(boxOf(footprint(c, c.pos, G)), n, s.settings?.areaFill ?? 'round') : G.range(c.pos, n)).map(col);
}
// The zone at a position the state holds (a zone's origin, or the place of the creature it follows).
const zoneAt = (s, pos) => (pos ? (s.effects ?? []).find((x) => x.zone && (x.zone.origin === pos || (!!x.zone.follows && s.entities[x.zone.follows]?.pos === pos))) : undefined);
// The level a zone is on (#1306): a fixed zone's origin has a height, the surface under it names the level it is on; a follower is where its creature is. Undefined where none can be read (no origin or
// height, or no tile players are sent under it): then its cells are judged by column. The surface is read on the tiles players are sent (#1441, DEBT T202; space.js `sentUnder`); a zone that is not the
// party's whose point stands on a tile not sent keeps that tile's level. `fx` is the zone's effect, found by the position where a caller names only that (view-events.js).
export function zoneLevel(s, pos, fx = zoneAt(s, pos)) {
  if (!pos || pos.z === undefined) return undefined;
  return sentUnder(s, pos, !!fx && s.entities[fx.source]?.side === 'party')?.level.id;
}
// Is this cell sent on this level (#1302)? Under `rooms` a tile of a revealed region on that level, else a cell in view now on it (and sent). Without a level: any level's cell in the column.
// (view-map.js `shownMap` builds what it sends from the same `tileSent` and the party's view: its `doc.levels`, `cols`, `nowAt` and `nowCols` answer this alike.)
const sentAt = (s, rule, pv, l, h) => !!l.tiles[col(h)] && (rule === 'rooms' || pv.seen.has(`${l.id}|${col(h)}`)) && tileSent(s, l.id, h, rule);
export function seenOn(s, level, h, pv = undefined) {
  const rule = sightRule(s);
  pv ??= rule === 'rooms' ? null : partyView(s);
  if (level === undefined) return s.map.levels.some((l) => sentAt(s, rule, pv, l, h));
  const l = s.map.levels.find((x) => x.id === level);
  return !!l && sentAt(s, rule, pv, l, h);
}
// The cells of a lasting area that players are sent, or null where they are sent none of it: { cells, origin, level, hexes }, `cells` all of its cells (columns, "q,r"), `hexes` those sent,
// `origin` its point (an Emanation's creature's place) and `level` the level they are judged on. view-zones.js builds the record from it; engine/world.js reads whether it is null.
export function zoneSent(s, fx) {
  const z = fx?.zone;
  if (!z || !z.area) return null;
  if (CAMOUFLAGED.has(fx.spell) && s.entities[fx.source]?.side !== 'party') return null;
  if (z.ward && hiddenId(s, fx.source)) return null;
  return areaSent(s, fx, z);
}
// The cells of one area (a zone's, or a terrain's: both are `{ area, hexes, origin, follows? }`) that players are sent, by the rule above: the cells of a fixed area, or those an Emanation covers now round the creature it follows (none while that
// creature is dead or one the party does not know of), cut to the cells sent of the map on the area's level.
function areaSent(s, fx, a) {
  let cells, origin;
  if (a.follows) {
    const c = s.entities[a.follows];
    if (!c || c.dead || hiddenId(s, a.follows)) return null;
    cells = emanationCells(s, c, a.area.size);
    origin = { q: c.pos.q, r: c.pos.r, z: c.pos.z ?? 0 };
  } else { cells = a.hexes ?? []; origin = a.origin; }
  const level = zoneLevel(s, origin, fx), pv = sightRule(s) === 'rooms' ? null : partyView(s);
  const hexes = cells.filter((k) => seenOn(s, level, parse(k), pv));
  return hexes.length ? { cells, origin, level, hexes } : null;
}
// What of a lasting spell's ground and air (`fx.terrain`, terrain.js) players are sent (#1946), by the rule a zone is sent by: the cells of it that are sent of the map (`areaSent`), never `follows`, and not at all where an Emanation's creature is one the party does
// not know of. Only what anyone looking would see is drawn: fog or Darkness (`obscured`, `dark`, `gas`) and ground that is difficult (grease, brambles). A Sphere of Silence is not seen, so it is sent only where its caster is of the party, who know it is there (as
// Spike Growth, above); a lit sphere (Daylight), a Globe, a shell and the like have nothing to see, and the rest of how the ground works is not told (view-fields.js, TERRAIN_FIELDS). The same shape as `zoneSent`'s, or null.
export const terrainDrawn = (s, fx) => {
  const t = fx?.terrain;
  return !!t && !!(t.obscured || t.dark || t.gas || t.difficult || (t.silence && s.entities[fx.source]?.side === 'party'));
};
// Another's ground is drawn only where its zone is (a Cloudkill's cloud, a Wall of Thorns): the twins of twin-worlds.test.js (Wall of Thorns, dispel at a place) pin that a spell's ground with no zone is told to players whoever laid it only when it is theirs, since
// it would otherwise say a hidden caster laid it (and tell a seen caster's from a hidden one's). So a party caster's ground is sent; a foe's rides with its zone and not alone (DEBT: a foe's Fog Cloud or Darkness is not drawn).
export function terrainSent(s, fx) {
  const t = fx?.terrain;
  if (!t || !t.area || !terrainDrawn(s, fx)) return null;
  if (s.entities[fx.source]?.side !== 'party' && !zoneSent(s, fx)) return null;
  return areaSent(s, fx, t);
}
export function remember(s) {
  const rule = sightRule(s);
  if (rule === 'rooms') return;
  const pv = partyView(s), map = s.map;
  map.seen ??= { tiles: {}, objects: {} };
  map.seen.tiles ??= {}; map.seen.objects ??= {}; map.seen.at ??= {};
  const mem = memoryOf(map);
  for (const t of pv.seen.values()) {
    if (!shown(map, t.level, t)) continue;
    if (mem.tiles.get(t.level)?.has(col(t))) continue;
    (map.seen.tiles[t.level] ??= []).push(col(t));
    if (!mem.tiles.has(t.level)) mem.tiles.set(t.level, new Set());
    mem.tiles.get(t.level).add(col(t));
  }
  const kept = sets.get(map.seen);
  if (kept) kept.n = Object.values(map.seen.tiles).reduce((a, l) => a + l.length, 0);       // the sets were added to in step
  for (const o of map.objects) {
    const keep = () => { map.seen.objects[o.id] = o.state; map.seen.at[o.id] = { q: o.at.q, r: o.at.r, ...(o.turn && { turn: o.turn }) }; };
    if (pv.objects.has(o.id)) { keep(); continue; }
    if (map.seen.objects[o.id] !== undefined) {
      // Out of view. Where the party last saw it is in view now and it is not there: they see that it is gone from there, so they are no longer sent it
      // there (it is sent again, where it is, once they see it).
      if (objectHexes(rememberedAs(map, o), gridOf(map)).some((h) => pv.seen.has(`${o.level}|${col(h)}`) && shown(map, o.level, h))) { delete map.seen.objects[o.id]; delete map.seen.at[o.id]; }
      continue;
    }
    // A door is part of the room it stands in: once a tile beside it is sent, it is known as it stands then.
    if (objectSegment(o, gridOf(map)) && objectHexes(o, gridOf(map)).some((h) => map.levels.find((l) => l.id === o.level)?.tiles[col(h)] && tileSent(s, o.level, h, rule))) keep();
  }
}
// The regions any of these party members has a line of sight into, and the ones they stand in.
export function regionsInSight(s, who) {
  const found = new Set(), map = s.map;
  for (const e of who) {
    if (e.side !== 'party' || e.dead) continue;
    for (const t of tilesInSight(map, raised(e).pos).values()) { const r = regionAt(map, t.level, t); if (r && !r.revealed) found.add(r); }
  }
  return found;
}

// ---------- the name a thing was given (#1749, playtest E1) ----------
// A map's maker names a door for the room behind it as often as not ("Vault door", "Great hall doors"), and a door is sent as soon as a cell on either side of it is
// (view-map.js): from the yard the players were sent the names of every room that opens off it. So the name an object was given is told to players only once every cell
// it touches is one they are shown (in no region, or in a revealed one; a cell with no tile on its level is none): until then it is told by the name of its kind
// ("Wooden door"), as a door nobody named is. Only a thing that stands on a line (a door on a cell's side, a traced door) is judged: a thing in one cell is sent only
// when that cell is (or, pushed out of sight, where it was last seen), so its name is always its own. Read by view-map.js (the map), view-events.js (the lines about
// it) and the engine (a refusal a player is given, engine/world.js `toldName`), so all three say one thing. Regions only, under every sight rule: a revealed region's
// name is already sent.
export const nameSent = (map, o) => !objectSegment(o, gridOf(map)) || objectHexes(o, gridOf(map)).every((h) => !map.levels.find((l) => l.id === o.level)?.tiles[col(h)] || shown(map, o.level, h));
// The name players are told an object by: its own once `nameSent`, else its kind's.
export const sentName = (map, o) => (o.name !== undefined && nameSent(map, o) ? o.name : objectDef(o).name);

// The level a cell an object touches counts on (#2102, 1): its own level where that has a tile there; for a door (a thing on a cell's side), in a column its own level has no tile in, the level whose
// floor there is within a step of the door's (space.js `sideLevel`: the head of a stair from the cellar, under a ground-floor door), and only where that cell is in a region the party has been shown, so
// a cell of another level that no room holds never shows a door, nor the room past it. null: the cell does not count.
export function levelOfSide(map, o, h) {
  const own = map.levels.find((l) => l.id === o.level);
  if (own?.tiles[col(h)]) return o.level;
  if (!own || !objectSegment(o, gridOf(map))) return null;
  const id = sideLevel(map, o.level, h, own.z + (own.tiles[col(o.at)]?.h ?? 0));
  return id && id !== o.level && regionAt(map, id, h)?.revealed ? id : null;
}

// May players name this thing (to use it)? Under los and light: only if they are sent it, as it is
// in view or as remembered, and not in a hidden state.
export function objectKnown(s, o) {
  const pv = partyView(s), st = pv.objects.has(o.id) ? o.state : memoryOf(s.map).objects[o.id];
  return st !== undefined && !objectDef(o)?.states[st]?.hidden && objectHexes(pv.objects.has(o.id) ? o : rememberedAs(s.map, o), gridOf(s.map)).some((h) => { const id = levelOfSide(s.map, o, h); return !!id && tileSent(s, id, h); });
}
