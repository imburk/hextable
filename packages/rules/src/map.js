// The map document: one self-contained JSON description of a place. A table's game state holds
// its own copy. Design: docs/specs/maps-and-objects.md
import { col, gridOf } from './grid.js';
import { TILES, WATER_DEPTH, depthOk } from './content/terrain.js';
import { CONTENT } from './content/index.js';
import { CREATURE_TYPES, OBJECT_SIZES } from './content/schema.js';
import { WALL_KINDS, barriers, straightRuns } from './walls.js';
import { coverOf } from './sight.js';
import { AMBIENT } from './content/lights.js';

// Format 2 (docs/specs/square-grid.md, Decision 3): the map says which grid it is drawn on, `grid`
// 'hex' or 'square', and how many feet a cell is, `cellFeet` (format 1 called it `hexFeet`). A build
// that reads format 1 refuses a format 2 document rather than reading a square map as hexes.
//
// Format 3 (docs/specs/fly-swim-control.md, stage E1): a water tile has a `depth`, the feet from its surface to the bed, a multiple of 5
// from 5 to 200 (`WATER_DEPTH`). A format 2 map comes up to 3 with 10 feet on every water tile. A build that reads format 2 refuses a format 3
// document, as format 1 builds did a format 2 one.
export const MAP_FORMAT = 3;
export const GRIDS = ['hex', 'square'];
export const MAP_LIMITS = { levels: 40, tiles: 20000, walls: 5000, objects: 2000, regions: 500, entries: 100, areas: 200 };
// What an entry is (docs/specs/travel.md, Decision 3): a named group of starts where a party arrives.
// `near` and `far` are the two ends of a map used for a fight; a `circle` names its permanent circle object.
export const ENTRY_KINDS = ['gate', 'dock', 'circle', 'landing', 'near', 'far', 'other'];
// A permanent circle's sigil (docs/specs/rules-expansion.md, C4): the DM's own words, 1 to 40 letters, on a `circle` entry only.
export const SIGIL_MAX = 40;
export const sigilKey = (s) => String(s).trim().replace(/\s+/g, ' ').toLowerCase();

// What stands round a map, for drawing only (docs/specs/buildings-look.md, Decision 3): no rule reads `backdrop`, and every
// player sent the map is sent it. Each part is optional; a part that is there has both its fields, a height in feet and a choice.
export const BACKDROP_PARTS = {
  land: { height: 'z', choice: 'kind', of: ['grass', 'rock', 'sand'] },
  drop: { height: 'to', choice: 'face', of: ['cliff', 'slope'], list: 'open' },
  water: { height: 'z', choice: 'kind', of: ['sea', 'lake'] },
};
export const BACKDROP_SKIES = ['day', 'clock'];
// Which sides of the map end in the drop (B6): `drop.open`, compass points seen from the middle of the map's ground, north the top of the map (less y).
// Each names the eighth of the turn round it. Left out, the land ends in the drop on every side; given, the land on the other sides runs on past the view.
export const BACKDROP_SIDES = ['n', 'ne', 'e', 'se', 's', 'sw', 'w', 'nw'];
// The land's outline (review of #2068, lead ruling V133): `backdrop.outline` { centre: [x, y], reach: [...], under: [...] }, in feet. Seen from `centre` (the middle of
// the map's ground), spoke i of reach.length (spoke 0 east, turning toward more y) reaches `reach[i]` feet over the map's ground at the land's height, and `under[i]`
// over that and the levels above it. Levels below the ground never shape it (a cellar or tunnel is inside the cliff, not a bulge in it). It is the outside shape of the headland and nothing inside it; the module script works it out from the whole map at authoring
// time (`landOutline`), so the coast a player is drawn does not follow the tiles revealed to him. Without one, the grounds follow the tiles sent (docs/DEBT.md).
export const OUTLINE_SPOKES = 144, OUTLINE_MIN = 8, OUTLINE_MAX = 360;

// The map's ground at the land's height `z` (levels within 2.5 ft of it; the whole map when none is), with its holes (a stair well, a pit: cells with no tile that
// the outside cannot reach): { cells, filled, centre, reach, under } as `backdrop.outline` has them (unrounded), plus the cells as Sets of "q,r" keys. `centre` is the
// middle of the filled ground, so a hole inside it moves nothing. A map with no level at the land's height takes the levels above it, else every level. Pure.
export function landShape(map, z = 0, n = OUTLINE_SPOKES) {
  const G = gridOf(map), cells = new Set();
  for (const l of map.levels) if (Math.abs(l.z - z) <= 2.5) for (const k of Object.keys(l.tiles)) cells.add(k);
  if (!cells.size) for (const l of map.levels) if (l.z > z) for (const k of Object.keys(l.tiles)) cells.add(k);
  if (!cells.size) for (const l of map.levels) for (const k of Object.keys(l.tiles)) cells.add(k);
  const parse = (k) => { const [q, r] = k.split(',').map(Number); return { q, r }; };
  let q0 = Infinity, q1 = -Infinity, r0 = Infinity, r1 = -Infinity;
  for (const k of cells) { const h = parse(k); q0 = Math.min(q0, h.q); q1 = Math.max(q1, h.q); r0 = Math.min(r0, h.r); r1 = Math.max(r1, h.r); }
  const out = new Set(), todo = [{ q: q0 - 1, r: r0 - 1 }], inBox = (h) => h.q >= q0 - 1 && h.q <= q1 + 1 && h.r >= r0 - 1 && h.r <= r1 + 1;
  out.add(col(todo[0]));
  while (todo.length) { const h = todo.pop(); for (const nb of G.neighbors(h)) { const k = col(nb); if (inBox(nb) && !cells.has(k) && !out.has(k)) { out.add(k); todo.push(nb); } } }
  const filled = new Set(cells);
  for (let q = q0; q <= q1; q++) for (let r = r0; r <= r1; r++) { const k = col({ q, r }); if (!out.has(k)) filled.add(k); }
  let cx = 0, cy = 0;
  for (const k of filled) { const c = G.center(parse(k)); cx += c[0]; cy += c[1]; }
  cx /= filled.size || 1; cy /= filled.size || 1;
  const reach = G.cornerReach, TAU = Math.PI * 2;
  const profile = (keys) => {
    const r = new Float64Array(n);
    for (const k of keys) {
      const c = G.center(parse(k)), dx = c[0] - cx, dy = c[1] - cy, d = Math.hypot(dx, dy), a = Math.atan2(dy, dx);
      const half = d > reach ? Math.asin(Math.min(1, reach / d)) : Math.PI, far = d + reach;
      const i0 = Math.floor(((a - half) / TAU) * n), i1 = Math.ceil(((a + half) / TAU) * n);
      for (let i = i0; i <= i1; i++) { const j = ((i % n) + n) % n; if (far > r[j]) r[j] = far; }
    }
    return r;
  };
  const above = new Set(filled);
  for (const l of map.levels) if (l.z > z + 2.5) for (const k of Object.keys(l.tiles)) above.add(k);
  return { cells, filled, centre: [cx, cy], reach: profile(filled), under: profile(above) };
}
// `backdrop.outline` for a map, from the tiles of the ground and the levels above it (the module script's straighten step), to a hundredth of a foot.
export function landOutline(map, z = map.backdrop?.land?.z ?? 0, n = OUTLINE_SPOKES) {
  const s = landShape(map, z, n), r2 = (v) => Math.round(v * 100) / 100 + 0;
  return { centre: s.centre.map(r2), reach: [...s.reach].map(r2), under: [...s.under].map(r2) };
}

export const newMap = (over = {}) => ({
  format: MAP_FORMAT, id: 'map', name: 'Untitled map', grid: 'hex', cellFeet: 5,
  levels: [{ id: 'ground', name: 'Ground', z: 0, tiles: {} }],
  walls: [], objects: [], regions: [], starts: [], ...over,
});

// The holding map (docs/specs/travel.md, Decision 1): what the engine holds as `s.map` while the table is on a
// navigation or scene node. A plain one-level clearing of grass on hexes, with no walls, objects, regions, starts
// or light, so that every rule that reads the map keeps its invariants and finds nothing to do; big enough for
// `n` creatures with room for nine cells each, and never smaller than a disc of radius 12 (469 cells, about 9 KB):
// a held node keeps its holding map while it is held, and the arrivals' spiral (places.js, arrivalSpots) reaches 11
// cells out. Marked `holding: true`: the screens never draw it, a fight cannot start on it (engine/resolve.js), and its
// id and name say nothing of the place.
export const HOLDING_ID = 'holding';
export function holdingMap(n = 1) {
  const count = Math.max(1, Math.min(500, Number.isInteger(n) ? n : 1));
  let radius = 12;
  while (3 * radius * (radius + 1) + 1 < count * 9) radius++;
  const tiles = { '0,0': { t: 'grass' } };                 // first: arrivals are set down from the middle out (places.js, arrivalSpots)
  for (let q = -radius; q <= radius; q++) for (let r = Math.max(-radius, -q - radius); r <= Math.min(radius, -q + radius); r++) tiles[`${q},${r}`] ??= { t: 'grass' };
  return { ...newMap({ id: HOLDING_ID, name: 'Holding map' }), levels: [{ id: 'ground', name: 'Ground', z: 0, tiles }], holding: true };
}

// Brings a map document from an older format up to date. Safe to run on any document, any number of
// times. A document of a newer format than this build reads is left as it is, so that the linter
// refuses it by its format instead of this function stamping it as one it can read.
export function migrateMap(doc) {
  if (!doc || typeof doc !== 'object' || Array.isArray(doc)) return doc;
  if (typeof doc.format === 'number' && doc.format > MAP_FORMAT) return doc;
  if (!doc.levels && doc.tiles) {                       // before format 1: one sheet, heights for looks only
    const tiles = {};
    for (const [k, t] of Object.entries(doc.tiles)) tiles[k] = { t: t.t, ...(typeof t.h === 'number' ? { lift: t.h } : {}) };
    doc = { ...newMap({ id: 'valley', name: 'The valley', format: 2 }), levels: [{ id: 'ground', name: 'Ground', z: 0, tiles }] };
  }
  for (const k of ['walls', 'objects', 'regions', 'starts']) if (!Array.isArray(doc[k])) doc[k] = [];
  // A start's `level` that names no level of the map is dropped, so the start is found by its cell as
  // before levels were named (docs/specs/travel.md, Decision 3): a saved table whose level was removed
  // before `unlevel` took its starts with it still loads.
  if (Array.isArray(doc.levels)) {
    const levels = new Set(doc.levels.map((l) => l?.id));
    for (const st of doc.starts) if (st && typeof st === 'object' && st.level !== undefined && !levels.has(st.level)) delete st.level;
  }
  // Format 1 to 2 (run first, then 2 to 3 below): every format 1 map is on hexes; `hexFeet` becomes `cellFeet` (the linter still
  // insists on 5). The header keeps its order: format, id, name, grid, cellFeet, then the rest.
  // A format 1 document's own `grid` or `cellFeet`, if it had any, meant nothing to the build that
  // played it, so they are not read.
  if (doc.format !== 2 && doc.format !== MAP_FORMAT) {
    const { format, id, name, hexFeet, grid, cellFeet, ...rest } = doc;
    doc = { format: 2, ...(id !== undefined && { id }), ...(name !== undefined && { name }), grid: 'hex', ...(hexFeet !== undefined && { cellFeet: hexFeet }), ...rest };
  }
  // Format 2 to 3: every water tile gets the default depth. Tiles are replaced, not edited, so a map held frozen or shared is not written to.
  if (doc.format === 2) {
    const levels = Array.isArray(doc.levels) ? doc.levels.map((l) => {
      if (!l || typeof l !== 'object' || !l.tiles || typeof l.tiles !== 'object' || Array.isArray(l.tiles)) return l;
      let tiles = l.tiles;
      for (const k of Object.keys(l.tiles)) {
        const t = l.tiles[k];
        if (t && typeof t === 'object' && t.t === 'water' && t.depth === undefined) { if (tiles === l.tiles) tiles = { ...l.tiles }; tiles[k] = { ...t, depth: WATER_DEPTH.default }; }
      }
      return tiles === l.tiles ? l : { ...l, tiles };
    }) : doc.levels;
    doc = { ...doc, format: MAP_FORMAT, ...(levels !== doc.levels ? { levels } : {}) };
  }
  return doc;
}

const COL = /^-?\d+,-?\d+$/;
// An asset id: what the table server (or the browser, in solo play) gave an uploaded file.
export const ASSET_ID = /^[A-Za-z0-9_-]{8,64}$/;
// A picture laid under a level: which asset, how many feet wide and deep it covers, and where its
// top-left corner sits, in the same feet as walls. Returns a sentence if it is not that.
export function imageProblem(img, where) {
  if (!img || typeof img !== 'object' || Array.isArray(img)) return `${where} has a background that is not a record.`;
  if (Object.keys(img).some((k) => !['asset', 'feet', 'origin'].includes(k))) return `${where} has a background with something other than asset, feet and origin.`;
  if (typeof img.asset !== 'string' || !ASSET_ID.test(img.asset)) return `${where} has a background that names no file.`;
  const pair = (p, pos) => Array.isArray(p) && p.length === 2 && p.every((n) => typeof n === 'number' && Number.isFinite(n) && Math.abs(n) <= 100000 && (!pos || n > 0));
  if (!pair(img.feet, true)) return `${where} has a background whose size is not two positive numbers of feet.`;
  if (!pair(img.origin, false)) return `${where} has a background whose corner is not two numbers.`;
}
// The tiles that hold plants (content/terrain.js TILES): the ones Plant Growth can make overgrown, and the only ones that may carry `overgrown: true`.
// Stone, rock and water hold no plants. A tile of `overgrown` ground costs a creature on foot 4 feet of movement for every 1 foot (engine/world.js).
export const VEGETATION = ['grass', 'forest'];
// Plant Growth's sphere is 100 feet across its radius; a tile whose top lies more than that above or below the point it was aimed at is out of it.
export const OVERGROW_REACH = 100;
// What a foot of overgrown ground costs, in feet of movement (SRD Plant Growth: 4 feet for every 1 foot).
export const OVERGROWN_COST = 4;
const num = (v) => typeof v === 'number' && Number.isFinite(v);
const text = (v) => typeof v === 'string' && v.length > 0 && v.length <= 200;

// What is wrong with one tile (docs/specs/fly-swim-control.md, E3): `dry` is the tile as it was before the water changed, itself a tile, and has no `dry` of its own.
function tileProblem(t, k, id, nested) {
  if (!t || typeof t !== 'object' || !Object.hasOwn(TILES, t.t)) return `The tile at ${k} on "${id}" has unknown terrain "${t?.t}".`;
  if ((t.h !== undefined && !num(t.h)) || (t.lift !== undefined && !num(t.lift))) return `The tile at ${k} on "${id}" has a height that is not a number.`;
  if (t.t === 'water' ? !depthOk(t.depth) : t.depth !== undefined) return t.t === 'water' ? `The water at ${k} on "${id}" has a depth of ${JSON.stringify(t.depth)} feet; it must be a multiple of ${WATER_DEPTH.step} from ${WATER_DEPTH.min} to ${WATER_DEPTH.max}.` : `The tile at ${k} on "${id}" has a depth, and only water has one.`;
  if (t.overgrown !== undefined && !(t.overgrown === true && VEGETATION.includes(t.t))) return `The tile at ${k} on "${id}" is marked overgrown; only grass and forest can be, and it is written true.`;
  if (t.dry !== undefined) {
    if (nested) return `The tile at ${k} on "${id}" keeps a dry tile inside a dry tile.`;
    const w = tileProblem(t.dry, k, id, true);
    if (w) return `The dry tile kept at ${k} on "${id}" is wrong: ${w}`;
  }
  return null;
}

// What is wrong with a backdrop's outline (OUTLINE_SPOKES): a centre of two numbers, and `reach` and `under`, lists of one length of feet, `under` never short of `reach`.
function outlineProblems(o, record, said) {
  if (!record(o)) return ["The backdrop's outline is not a record."];
  const bad = [], other = Object.keys(o).find((k) => !['centre', 'reach', 'under'].includes(k)), feet = (v) => num(v) && Math.abs(v) <= 100000;
  if (other !== undefined) bad.push(`The backdrop's outline has ${said(other)}, which is not centre, reach or under.`);
  if (!(Array.isArray(o.centre) && o.centre.length === 2 && o.centre.every(feet))) bad.push(`The backdrop's outline has centre ${said(o.centre)}; it is [x, y] in feet, each within 100,000.`);
  for (const k of ['reach', 'under']) if (!(Array.isArray(o[k]) && o[k].length >= OUTLINE_MIN && o[k].length <= OUTLINE_MAX && o[k].every((v) => feet(v) && v >= 0)))
    bad.push(`The backdrop's outline has ${k} ${said(o[k])}; it is a list of ${OUTLINE_MIN} to ${OUTLINE_MAX} distances in feet, none below 0 or over 100,000.`);
  if (!bad.length && o.reach.length !== o.under.length) bad.push(`The backdrop's outline has ${o.reach.length} reaches and ${o.under.length} unders; they are one to a spoke.`);
  else if (!bad.length && o.under.some((v, i) => v < o.reach[i])) bad.push("The backdrop's outline has an under short of its reach somewhere; under is never short of reach.");
  return bad;
}

// What is wrong with a map's backdrop, as a list of sentences. A value is quoted as JSON and cut short: it came from a file.
function backdropProblems(bd) {
  const record = (v) => v !== null && typeof v === 'object' && !Array.isArray(v), said = (v) => String(JSON.stringify(v)).slice(0, 40);
  if (!record(bd)) return ['The backdrop is not a record.'];
  const bad = [];
  for (const [name, part] of Object.entries(bd)) {
    if (name === 'outline') { bad.push(...outlineProblems(part, record, said)); continue; }
    if (name === 'sky') {
      if (!BACKDROP_SKIES.includes(part)) bad.push(`The backdrop's sky is ${said(part)}; it can be ${BACKDROP_SKIES.join(' or ')}.`);
      continue;
    }
    if (!Object.hasOwn(BACKDROP_PARTS, name)) { bad.push(`The backdrop has ${said(name)}, which is not one of ${[...Object.keys(BACKDROP_PARTS), 'sky', 'outline'].join(', ')}.`); continue; }
    const { height, choice, of, list } = BACKDROP_PARTS[name];
    if (!record(part)) { bad.push(`The backdrop's ${name} is not a record.`); continue; }
    const other = Object.keys(part).find((k) => k !== height && k !== choice && k !== list);
    if (other !== undefined) bad.push(`The backdrop's ${name} has ${said(other)}, which is not ${[height, choice, list].filter(Boolean).join(' or ').replace(/ or (?=.* or )/, ', ')}.`);
    if (list && part[list] !== undefined && !(Array.isArray(part[list]) && part[list].length && part[list].length <= BACKDROP_SIDES.length && part[list].every((x) => BACKDROP_SIDES.includes(x)) && new Set(part[list]).size === part[list].length))
      bad.push(`The backdrop's ${name} has ${list} ${said(part[list])}; it is a list of different sides from ${BACKDROP_SIDES.join(', ')}.`);
    if (!num(part[height]) || Math.abs(part[height]) > 100000) bad.push(`The backdrop's ${name} needs a height "${height}" in feet, within 100,000.`);
    if (!of.includes(part[choice])) bad.push(`The backdrop's ${name} has ${choice} ${said(part[choice])}; it can be ${of.join(', ')}.`);
  }
  return bad;
}

// What is odd about a map but does not stop it loading (old maps must load): a circle entry whose starts are not all within 5 feet
// of its circle's object, where a creature through a portal would be set down (docs/specs/rules-expansion.md, C4 decision 7), and
// a door with no floor on one side of it on its level (docs/specs/buildings-look.md, Decision 4): it is drawn into the open air.
// Plain sentences, [] when nothing is. Reads the document and changes nothing; the document may be one `lintMap` refuses.
export function mapWarnings(doc) {
  if (!doc || typeof doc !== 'object' || !Array.isArray(doc.objects)) return [];
  let G;
  try { G = gridOf(doc); } catch { return []; }
  return [...circleWarnings(doc, G), ...doorWarnings(doc, G)];
}

function circleWarnings(doc, G) {
  const out = [];
  if (!Array.isArray(doc.entries) || !Array.isArray(doc.starts)) return out;
  const feet = Number.isFinite(doc.cellFeet) ? doc.cellFeet : 5;
  for (const en of doc.entries) {
    if (!en || en.kind !== 'circle') continue;
    const o = doc.objects.find((x) => x && x.id === en.object);
    if (!o?.at) continue;
    const starts = doc.starts.filter((st) => st && st.entry === en.id);
    if (!starts.length || starts.some((st) => !Number.isInteger(st.q) || !Number.isInteger(st.r) || G.dist(st, o.at) * feet > 5)) out.push(`Entry "${en.id}" is a circle, and its starts are not all within 5 feet of its object "${o.id}": a creature through a portal is set down by them.`);
  }
  return out;
}

// The two cells beside a door: across its side (`edge`, which a door with a traced line too keeps), else on each side of the middle
// of its line, 1.5 feet out. An object that is no door, or stands on no line, has none.
function doorSides(o, G) {
  if (Number.isInteger(o.edge)) {
    const d = G.DIRS[o.edge];
    return d && Number.isInteger(o.at?.q) && Number.isInteger(o.at?.r) ? [o.at, { q: o.at.q + d[0], r: o.at.r + d[1] }] : [];
  }
  const a = o.seg?.a, b = o.seg?.b;
  if (!Array.isArray(a) || !Array.isArray(b) || ![a[0], a[1], b[0], b[1]].every(num)) return [];
  const dx = b[0] - a[0], dy = b[1] - a[1], len = Math.hypot(dx, dy);
  if (!len) return [];
  return [1.5, -1.5].map((s) => G.cell((a[0] + b[0]) / 2 - (dy / len) * s, (a[1] + b[1]) / 2 + (dx / len) * s));
}

function doorWarnings(doc, G) {
  const out = [];
  if (!Array.isArray(doc.levels)) return out;
  for (const o of doc.objects) {
    if (!o || !Object.hasOwn(CONTENT.objects, o.def) || CONTENT.objects[o.def].kind !== 'door') continue;
    const tiles = doc.levels.find((l) => l?.id === o.level)?.tiles;
    if (tiles && doorSides(o, G).some((h) => !Object.hasOwn(tiles, col(h)))) out.push(`A door opens onto no floor on its level; wall the far side or give it a floor. (Object "${o.id}".)`);
  }
  return out;
}

// One step of turning a thing on this grid (#2415): a sixth of a turn on hexes, a quarter on squares.
export const turnStep = (G) => 360 / G.EDGES;

// `daylight: true` on a level or a region: outdoors, its light the hour's (daylight.js). It takes the place of a `light`, so the two never stand together.
function outdoors(x, what, bad) {
  if (x.daylight === undefined) return;
  if (x.daylight !== true) bad.push(`${what}: daylight can only be true (outdoors); leave it out otherwise.`);
  else if (x.light !== undefined) bad.push(`${what} has both daylight and a light. A place is either outdoors or lit as it is set.`);
}
// What is wrong with a map document, as a list of sentences. Empty means it can be played.
// Later parts of the spec (walls, objects, regions) add their own checks through `extra`.
export function lintMap(doc, extra = []) {
  const bad = [];
  if (!doc || typeof doc !== 'object' || Array.isArray(doc)) return ['It is not a map document.'];
  if (doc.format !== MAP_FORMAT) bad.push(`Its format is ${doc.format}; this game reads format ${MAP_FORMAT}.`);
  if (!text(doc.id)) bad.push('It has no id.');
  if (!text(doc.name)) bad.push('It has no name.');
  if (!GRIDS.includes(doc.grid)) bad.push(`Its grid is "${doc.grid}"; it can be ${GRIDS.join(' or ')}.`);
  const G = gridOf(doc);
  if (doc.cellFeet !== 5) bad.push(`A ${G.word.one} must be 5 feet.`);
  if (!Array.isArray(doc.levels) || !doc.levels.length) return [...bad, 'It has no levels.'];
  if (doc.levels.length > MAP_LIMITS.levels) bad.push(`It has more than ${MAP_LIMITS.levels} levels.`);
  const ids = new Set();
  let count = 0;
  for (const l of doc.levels) {
    if (!l || typeof l !== 'object') { bad.push('A level is not a record.'); continue; }
    if (!text(l.id) || ids.has(l.id)) bad.push(`Level id "${l.id}" is missing or used twice.`);
    ids.add(l.id);
    if (!num(l.z)) bad.push(`Level "${l.id}" has no height.`);
    if (l.image !== undefined) { const p = imageProblem(l.image, `Level "${l.id}"`); if (p) bad.push(p); }
    if (l.light !== undefined && !AMBIENT.includes(l.light)) bad.push(`Level "${l.id}" has light "${l.light}"; it can be ${AMBIENT.join(', ')}.`);
    outdoors(l, `Level "${l.id}"`, bad);
    if (!l.tiles || typeof l.tiles !== 'object' || Array.isArray(l.tiles)) { bad.push(`Level "${l.id}" has no tiles.`); continue; }
    for (const [k, t] of Object.entries(l.tiles)) {
      count++;
      if (!COL.test(k)) { bad.push(`Level "${l.id}" has a tile at "${k}", which is not a ${G.word.one}.`); break; }
      const why = tileProblem(t, k, l.id, false);
      if (why) { bad.push(why); break; }
    }
  }
  if (count === 0) bad.push('It has no tiles.');
  if (count > MAP_LIMITS.tiles) bad.push(`It has more than ${MAP_LIMITS.tiles} tiles.`);
  for (const k of ['walls', 'objects', 'regions', 'starts']) {
    if (!Array.isArray(doc[k])) bad.push(`"${k}" must be a list.`);
    else if (MAP_LIMITS[k] && doc[k].length > MAP_LIMITS[k]) bad.push(`It has more than ${MAP_LIMITS[k]} ${k}.`);
  }
  if (doc.entries !== undefined && !Array.isArray(doc.entries)) bad.push('"entries" must be a list.');
  else if (doc.entries?.length > MAP_LIMITS.entries) bad.push(`It has more than ${MAP_LIMITS.entries} entries.`);
  if (doc.areas !== undefined && !Array.isArray(doc.areas)) bad.push('"areas" must be a list.');
  else if (doc.areas?.length > MAP_LIMITS.areas) bad.push(`It has more than ${MAP_LIMITS.areas} shop areas.`);
  if (doc.backdrop !== undefined) bad.push(...backdropProblems(doc.backdrop));
  for (const st of Array.isArray(doc.starts) ? doc.starts : []) {
    if (!st || !Number.isInteger(st.q) || !Number.isInteger(st.r)) bad.push(`A start is not a ${G.word.one}.`);
    else if (st.level !== undefined && !ids.has(st.level)) bad.push(`The start at ${st.q},${st.r} is on a level that does not exist: "${st.level}".`);
    else if (!doc.levels.some((l) => (st.level === undefined || l.id === st.level) && l.tiles?.[`${st.q},${st.r}`])) bad.push(`The start at ${st.q},${st.r} has nothing to stand on.`);
  }
  if (bad.length) return bad;
  const point = (p) => Array.isArray(p) && p.length === 2 && p.every(num);
  const used = new Set();
  const fresh = (id, what) => { if (!text(id) || used.has(id)) bad.push(`${what} id "${id}" is missing or used twice.`); used.add(id); };
  for (const w of doc.walls) {
    if (!w || typeof w !== 'object') { bad.push('A wall is not a record.'); continue; }
    fresh(w.id, 'Wall');
    if (!ids.has(w.level)) bad.push(`Wall "${w.id}" is on a level that does not exist.`);
    if (!point(w.a) || !point(w.b)) bad.push(`Wall "${w.id}" needs two points.`);
    if (!Object.hasOwn(WALL_KINDS, w.kind)) bad.push(`Wall "${w.id}" has unknown kind "${w.kind}".`);
    // A wall a spell made (Wall of Stone) may carry the effect it belongs to and its Hit Points and AC.
    if (w.from !== undefined && !text(w.from)) bad.push(`Wall "${w.id}" has a "from" that is not a name.`);
    for (const f of ['hp', 'maxHp', 'ac']) if (w[f] !== undefined && !(Number.isInteger(w[f]) && w[f] >= 1)) bad.push(`Wall "${w.id}" has a ${f} that is not a whole number of 1 or more.`);
    if (Number.isInteger(w.hp) && Number.isInteger(w.maxHp) && w.hp > w.maxHp) bad.push(`Wall "${w.id}" has more Hit Points than its maximum.`);
  }
  for (const o of doc.objects) {
    if (!o || typeof o !== 'object') { bad.push('An object is not a record.'); continue; }
    fresh(o.id, 'Object');
    const def = Object.hasOwn(CONTENT.objects, o.def) ? CONTENT.objects[o.def] : null, level = doc.levels.find((l) => l.id === o.level);
    if (!def) { bad.push(`Object "${o.id}" is of unknown kind "${o.def}".`); continue; }
    if (!level) { bad.push(`Object "${o.id}" is on a level that does not exist.`); continue; }
    if (!o.at || !Number.isInteger(o.at.q) || !Number.isInteger(o.at.r) || !level.tiles[col(o.at)]) bad.push(`Object "${o.id}" is not on a ${G.word.one} of its level.`);
    if (!Object.hasOwn(def.states, o.state)) bad.push(`Object "${o.id}" is in a state its kind does not have: "${o.state}".`);
    if (o.edge !== undefined && !(Number.isInteger(o.edge) && o.edge >= 0 && o.edge < G.EDGES)) bad.push(`Object "${o.id}" has an edge that is not 0 to ${G.EDGES - 1}.`);
    if (o.seg !== undefined && !(o.seg && point(o.seg.a) && point(o.seg.b))) bad.push(`Object "${o.id}" has a line that is not two points.`);
    if (def.kind === 'door' && o.edge === undefined && o.seg === undefined) bad.push(`Door "${o.id}" needs a ${G.word.one} edge or a line to stand on.`);
    if (def.kind !== 'door' && (o.edge !== undefined || o.seg !== undefined)) bad.push(`Object "${o.id}" stands in a ${G.word.one}, not on an edge.`);
    // Which way a thing in a cell faces (#2415): degrees added to its model's own turn, in steps of the grid. Drawing only; left out is 0.
    if (o.turn !== undefined) {
      if (def.kind === 'door') bad.push(`Door "${o.id}" cannot be turned: it stands the way its ${G.word.one} edge or line runs.`);
      else if (!(Number.isInteger(o.turn) && o.turn >= 0 && o.turn < 360 && o.turn % turnStep(G) === 0)) bad.push(`Object "${o.id}" is turned by something that is not a step of ${turnStep(G)} degrees, from 0 to ${360 - turnStep(G)}.`);
    }
    if (o.key !== undefined && !text(o.key)) bad.push(`Object "${o.id}" has a key that is not a name.`);
    if (o.name !== undefined && !text(o.name)) bad.push(`Object "${o.id}" has a name that is not text.`);
    for (const l of o.links ?? []) {
      const other = doc.objects.find((x) => x && x.id === l?.object), odef = other && Object.hasOwn(CONTENT.objects, other.def) ? CONTENT.objects[other.def] : null;
      if (!odef || other.id === o.id) bad.push(`Object "${o.id}" is linked to something that is not on the map.`);
      else if (!Object.hasOwn(def.states, l.when) || !Object.hasOwn(odef.states, l.sets)) bad.push(`Object "${o.id}" has a link naming a state that does not exist.`);
      // #1530: a link's keys are closed. `fires: true` makes the linked object go off (engine/world.js `linkTrigger`) for the creature that set this one off: it must have a trigger with steps that leads to the
      // state the link `sets`, and one that breathes a Cone must be given the hex it faces, since that creature does not stand on it.
      else {
        for (const k of Object.keys(l)) if (!LINK_KEYS.includes(k)) bad.push(`Object "${o.id}" has a link with "${k}", which a link does not have (${LINK_KEYS.join(', ')}).`);
        if (l.fires !== undefined && l.fires !== true) bad.push(`Object "${o.id}" has a link whose \`fires\` is not true (leave it out for a link that only sets a state).`);
        const live = l.fires === true ? firings(odef).filter((x) => x.to === l.sets) : null;
        if (live && !live.length) bad.push(`Object "${o.id}" has a link that fires "${other.id}", whose kind has no trigger with steps that leads to "${l.sets}".`);
        else if (live?.some((x) => x.cone !== undefined) && other.aim === undefined) bad.push(`Object "${o.id}" has a link that fires "${other.id}", which breathes a Cone and has no \`aim\` (the ${G.word.one} it faces).`);
        // #1585: `uses` names the ways of opening this object (its `use` ids) that set the linked one off, and only they do: a pick, never the proper key (`key`), never Knock or a force or the DM's hand. The SRD's needle springs when a creature "opens the lock with any object other than the proper key".
        if (l.uses !== undefined) {
          const ids = Array.isArray(l.uses) && l.uses.length && l.uses.every((x) => typeof x === 'string') ? l.uses : null;
          if (!ids) bad.push(`Object "${o.id}" has a link whose \`uses\` is not a list of the ways it is opened (its use ids).`);
          else if (l.fires !== true) bad.push(`Object "${o.id}" has a link with \`uses\` that does not fire: \`uses\` says which way of opening sets the linked object off.`);
          else for (const id of ids) {
            const u = def.use.find((x) => x.id === id);
            if (!u) bad.push(`Object "${o.id}" has a link naming the use "${id}", which its kind does not have.`);
            else if (u.key === true) bad.push(`Object "${o.id}" has a link naming the use "${id}", which opens with the proper key: only a way of opening with some other object (a tool) sets a trap off.`);
            else if (!u.check?.tool) bad.push(`Object "${o.id}" has a link naming the use "${id}", which uses no tool: only a way of opening with an object (a pick) sets it off, not a force or an ordinary use.`);
            else if ((u.to ?? null) !== l.when) bad.push(`Object "${o.id}" has a link that follows "${l.when}" naming the use "${id}", which leads to "${u.to}".`);
          }
        }
      }
    }
    if (o.links !== undefined && !Array.isArray(o.links)) bad.push(`Object "${o.id}": links must be a list.`);
    if (o.to !== undefined && !(def.connects && o.to && Number.isInteger(o.to.q) && Number.isInteger(o.to.r) && doc.levels.some((l) => l.tiles?.[col(o.to)]))) bad.push(`Object "${o.id}" leads to a place that is not on the map, or is not something that joins places.`);
    if (def.connects && o.to === undefined) bad.push(`Object "${o.id}" joins two places and needs \`to\`.`);
    if (o.fall !== undefined) {
      if (!Number.isInteger(o.fall) || o.fall < 10 || o.fall > PIT_MAX || o.fall % 10) bad.push(`Object "${o.id}" has a fall of ${JSON.stringify(o.fall)} feet; it must be a multiple of 10 from 10 to ${PIT_MAX}.`);
      else if (!falls(def)) bad.push(`Object "${o.id}" has a fall, and its kind does not fall.`);
      else if (o.fall > 10 && o.at && level.tiles[col(o.at)]) {
        const z = level.z + (level.tiles[col(o.at)].h ?? 0);
        if (!doc.levels.some((l) => l !== level && l.tiles?.[col(o.at)] && l.z + (l.tiles[col(o.at)].h ?? 0) <= z - 10 && l.z + (l.tiles[col(o.at)].h ?? 0) >= z - o.fall)) bad.push(`Object "${o.id}" is a pit ${o.fall} feet deep with no floor within ${o.fall} feet below it.`);
      }
    }
    // A glyph a spell inscribed (engine/glyphs.js): the effect it belongs to, how it is set off, for whom, and the cast point.
    if (o.glyph !== undefined) {
      const g = o.glyph, ok = g && typeof g === 'object' && !Array.isArray(g) && o.def === 'glyph' && typeof g.fx === 'string' && ['enter', 'near', 'use'].includes(g.on)
        && (g.on === 'near' ? Number.isInteger(g.feet) && g.feet >= 5 && g.feet <= 30 && g.feet % 5 === 0 : g.feet === undefined)
        && (g.types === undefined || (Array.isArray(g.types) && g.types.length >= 1 && g.types.every((x) => CREATURE_TYPES.includes(x))))
        && (g.who === undefined || g.who === 'foes') && (g.within === undefined || typeof g.within === 'string') && g.from && Number.isInteger(g.from.q) && Number.isInteger(g.from.r);
      if (!ok) bad.push(`Object "${o.id}" has a glyph record that is not well formed.`);
    }
    // Hit Points (engine/resolve.js `damageObjects`): what the engine can take off an object; held (worn or carried), magical and loose are the DM's marks.
    for (const f of ['hp', 'maxHp']) if (o[f] !== undefined && !(Number.isInteger(o[f]) && (f === 'hp' ? o[f] >= 0 : o[f] >= 1))) bad.push(`Object "${o.id}" has a ${f} that is not a whole number${f === 'hp' ? '' : ' of 1 or more'}.`);
    if (Number.isInteger(o.hp) && Number.isInteger(o.maxHp) && o.hp > o.maxHp) bad.push(`Object "${o.id}" has more Hit Points than its maximum.`);
    // An outline a spell gave (engine/resolve.js `outlineObjects`, Faerie Fire): the colour, the feet of Dim Light, and the lasting effects that hold it.
    if (o.outlined !== undefined) {
      const g = o.outlined;
      if (!(g && typeof g === 'object' && !Array.isArray(g) && (g.colour === undefined || text(g.colour)) && Number.isInteger(g.dim) && g.dim >= 5 && Array.isArray(g.fx) && g.fx.length >= 1 && g.fx.every(text))) bad.push(`Object "${o.id}" has an outline record that is not well formed.`);
    }
    // #1523: `aim` is the hex a thing that breathes a Cone (a trigger with `cone`) faces, on its level; `fired` is how many times a trap that resets only so many times has gone off (engine/movement.js `goOff`).
    if (o.aim !== undefined && !(o.aim && Number.isInteger(o.aim.q) && Number.isInteger(o.aim.r) && level.tiles[col(o.aim)])) bad.push(`Object "${o.id}" has an aim that is not a ${G.word.one} of its level.`);
    if (o.aim !== undefined && !(def.triggers ?? []).some((x) => x.cone !== undefined)) bad.push(`Object "${o.id}" has an aim, and its kind has no Cone to aim.`);
    if (o.fired !== undefined && !(Number.isInteger(o.fired) && o.fired >= 0)) bad.push(`Object "${o.id}" has a count of times gone off that is not a whole number.`);
    for (const f of ['loose', 'held', 'magical']) if (o[f] !== undefined && typeof o[f] !== 'boolean') bad.push(`Object "${o.id}" has a ${f} that is not true or false.`);
    if (o.size !== undefined && !OBJECT_SIZES.includes(o.size)) bad.push(`Object "${o.id}" has a size that is not one of ${OBJECT_SIZES.join(', ')}.`);
    if (o.dc !== undefined && !(o.dc && typeof o.dc === 'object' && Object.values(o.dc).every((n) => Number.isInteger(n) && n > 0 && n <= 40))) bad.push(`Object "${o.id}" has DCs that are not whole numbers.`);
  }
  // Entries (docs/specs/travel.md, Decision 3): unique ids, each with a start, every start's entry known,
  // and a circle's object on the map.
  const entryIds = new Set();
  for (const en of doc.entries ?? []) {
    if (!en || typeof en !== 'object' || Array.isArray(en)) { bad.push('An entry is not a record.'); continue; }
    if (!text(en.id)) { bad.push(text(en.name) ? `The entry "${en.name}" has no id.` : 'An entry has no id.'); continue; }
    if (entryIds.has(en.id)) bad.push(`Entry id "${en.id}" is used twice.`);
    entryIds.add(en.id);
    if (!text(en.name)) bad.push(`Entry "${en.id}" has no name.`);
    if (!ENTRY_KINDS.includes(en.kind)) bad.push(`Entry "${en.id}" has kind "${en.kind}"; it can be ${ENTRY_KINDS.join(', ')}.`);
    if (en.kind === 'circle' && !doc.objects.some((o) => o && o.id === en.object)) bad.push(`Entry "${en.id}" is a circle and names no object of the map as its circle.`);
    if (en.kind !== 'circle' && en.object !== undefined) bad.push(`Entry "${en.id}" names an object, and only a circle does.`);
    if (en.sigil !== undefined) {
      if (en.kind !== 'circle') bad.push(`Entry "${en.id}" has a sigil, and only a circle does.`);
      else if (!(typeof en.sigil === 'string' && en.sigil.trim().length > 0 && [...en.sigil].length <= SIGIL_MAX)) bad.push(`Entry "${en.id}" has a sigil that is not 1 to ${SIGIL_MAX} letters.`);
    }
    if (!doc.starts.some((st) => st.entry === en.id)) bad.push(`Entry "${en.id}" has no start.`);
  }
  for (const st of doc.starts) if (st.entry !== undefined && !entryIds.has(st.entry)) bad.push(`The start at ${st.q},${st.r} belongs to an entry that does not exist: "${st.entry}".`);
  const taken = new Set();
  for (const r of doc.regions) {
    if (!r || typeof r !== 'object') { bad.push('A region is not a record.'); continue; }
    fresh(r.id, 'Region');
    if (!text(r.name)) bad.push(`Region "${r.id}" has no name.`);
    const level = doc.levels.find((l) => l.id === r.level);
    if (!level) { bad.push(`Region "${r.id}" is on a level that does not exist.`); continue; }
    if (!Array.isArray(r.hexes) || !r.hexes.length) { bad.push(`Region "${r.id}" has no ${G.word.many}.`); continue; }
    for (const k of r.hexes) {
      if (typeof k !== 'string' || !COL.test(k) || !level.tiles[k]) { bad.push(`Region "${r.id}" includes "${k}", which is not a ${G.word.one} of its level.`); break; }
      if (taken.has(`${r.level}|${k}`)) { bad.push(`${G.word.one[0].toUpperCase()}${G.word.one.slice(1)} ${k} is in two regions.`); break; }
      taken.add(`${r.level}|${k}`);
    }
    if (r.revealed !== undefined && typeof r.revealed !== 'boolean') bad.push(`Region "${r.id}": revealed must be true or false.`);
    if (r.light !== undefined && !AMBIENT.includes(r.light)) bad.push(`Region "${r.id}" has light "${r.light}"; it can be ${AMBIENT.join(', ')}.`);
    outdoors(r, `Region "${r.id}"`, bad);
  }
  // Shop areas (docs/specs/shops.md, Decision 4): a named set of cells on one level that a store points at
  // by id. Unlike a region an area reveals nothing and may overlap a region, several regions or another area.
  const areaIds = new Set();
  for (const a of doc.areas ?? []) {
    if (!a || typeof a !== 'object' || Array.isArray(a)) { bad.push('A shop area is not a record.'); continue; }
    if (!text(a.id)) { bad.push(text(a.name) ? `The shop area "${a.name}" has no id.` : 'A shop area has no id.'); continue; }
    if (areaIds.has(a.id)) bad.push(`Shop area id "${a.id}" is used twice.`);
    areaIds.add(a.id);
    if (!text(a.name)) bad.push(`Shop area "${a.id}" has no name.`);
    const level = doc.levels.find((l) => l.id === a.level);
    if (!level) { bad.push(text(a.level) ? `Shop area "${a.id}" is on a level that does not exist: "${a.level}".` : `Shop area "${a.id}" names no level.`); continue; }
    if (!Array.isArray(a.hexes) || !a.hexes.length) { bad.push(`Shop area "${a.id}" has no ${G.word.many}.`); continue; }
    if (a.hexes.length > MAP_LIMITS.tiles) { bad.push(`Shop area "${a.id}" has more than ${MAP_LIMITS.tiles} ${G.word.many}.`); continue; }
    const mine = new Set();
    for (const k of a.hexes) {
      if (typeof k !== 'string' || !COL.test(k) || !Object.hasOwn(level.tiles, k)) { bad.push(typeof k === 'string' && k.length <= 40 ? `Shop area "${a.id}" includes "${k}", which is not a ${G.word.one} of its level.` : `Shop area "${a.id}" includes something that is not a ${G.word.one} of its level.`); break; }
      if (mine.has(k)) { bad.push(`Shop area "${a.id}" names ${k} twice.`); break; }
      mine.add(k);
    }
  }
  // What the party has seen (docs/specs/sight.md, decision 6): tiles per level, and things as last seen.
  if (doc.seen !== undefined) {
    const sn = doc.seen, okTiles = sn && typeof sn === 'object' && !Array.isArray(sn) && (sn.tiles === undefined || (sn.tiles && typeof sn.tiles === 'object' && Object.entries(sn.tiles).every(([l, cols]) => ids.has(l) && Array.isArray(cols) && cols.length <= MAP_LIMITS.tiles && cols.every((k) => typeof k === 'string' && COL.test(k)))));
    const okObjects = okTiles && (sn.objects === undefined || (sn.objects && typeof sn.objects === 'object' && Object.values(sn.objects).every((v) => typeof v === 'string')));
    const okAt = okTiles && (sn.at === undefined || (sn.at && typeof sn.at === 'object' && !Array.isArray(sn.at) && Object.values(sn.at).every((v) => v && Number.isInteger(v.q) && Number.isInteger(v.r) && (v.turn === undefined || (Number.isInteger(v.turn) && v.turn >= 0 && v.turn < 360)))));
    if (!okTiles || !okObjects || !okAt) bad.push('What the party has seen is not a record of tiles by level and of things by state and place.');
  }
  for (const check of extra) bad.push(...check(doc));
  return bad;
}

// ---------- editing ----------
// One change to a map document. Returns a sentence if the change makes no sense, otherwise
// nothing. The caller lints the whole document afterwards, so an edit can never leave a map
// that cannot be played.
const nextId = (list, prefix) => {
  let n = 0;
  for (const x of list) { const m = new RegExp(`^${prefix}(\\d+)$`).exec(x.id ?? ''); if (m) n = Math.max(n, +m[1]); }
  return `${prefix}${n + 1}`;
};
// What a link of a placed object may say (#1530): the object it works, the state of this one that works it, the state it puts that one in, and `fires` (it sets that one off, for the creature that set this one off).
// `uses` (#1585) is for a link that fires from a lock: the uses of this object (a pick) that set it off, and no other way of reaching the state.
const LINK_KEYS = ['object', 'when', 'sets', 'fires', 'uses'];
// What can go off when a link that fires sets an object off (#1585): its triggers that have steps, and its uses that ask nothing of the creature (no check, key or cost) and have steps and a state to go to, which a link works
// for the creature that set the lock off, as one object's steps for both (the Poisoned Needle's `open-lock`). Each is read as a trigger: the states it goes off from, the state it leads to, the steps.
export const firings = (def) => [...(def.triggers ?? []).filter((x) => x.effects), ...(def.use ?? []).filter((u) => u.effects && u.to && u.check === undefined && u.key === undefined && u.cost === undefined).map((u) => ({ on: 'link', from: u.from, to: u.to, effects: u.effects }))];
// A pit's depth on a placement (`fall`): a multiple of 10, up to the 200 feet at which falling damage stops growing (20d6).
export const PIT_MAX = 200;
const falls = (def) => { let yes = false; const walk = (v) => { if (Array.isArray(v)) v.forEach(walk); else if (v && typeof v === 'object') { if (Number.isInteger(v.fall)) yes = true; Object.values(v).forEach(walk); } }; walk(def.triggers); walk(def.use); return yes; };
const put = (list, item) => { const i = list.findIndex((x) => x.id === item.id); if (i < 0) list.push(item); else list[i] = item; };
const drop = (list, id, what) => { const i = list.findIndex((x) => x.id === id); if (i < 0) return `There is no ${what} "${id}".`; list.splice(i, 1); };
export const MAP_NAME_MAX = 60;
export const EDITS = {
  // The map's own name (DEBT P8): one line, cleaned as other names are. It is what a game, a saved file and a module call the place.
  name(map, { name }) {
    const clean = typeof name === 'string' ? name.replace(/[\u0000-\u001f\u007f\u2028\u2029]/g, ' ').replace(/\s+/g, ' ').trim() : '';
    if (!clean) return 'A map needs a name.';
    if (clean.length > MAP_NAME_MAX) return `A map's name is at most ${MAP_NAME_MAX} characters.`;
    map.name = clean;
  },
  tile(map, { level, at, tile }) {
    const l = map.levels.find((x) => x.id === level);
    if (!l || !at) return `A tile needs a level and a ${gridOf(map).word.one}.`;
    // Water painted without a depth (the editor has no field for it yet, DEBT) is as deep as the migration makes old water: 10 feet.
    // A tile that stops being water drops its depth (a client that sends the old tile with a new type must not leave one on stone: the linter refuses it).
    if (tile) {
      const next = structuredClone(tile);
      delete next.dry;                                  // the DM's paint is the new dry ground: a `dry` sent with it would bring the old one back (tides.js)
      if (next.t === 'water' && next.depth === undefined) next.depth = WATER_DEPTH.default;
      else if (next.t !== 'water') delete next.depth;
      if (!VEGETATION.includes(next.t)) delete next.overgrown;          // a client that sends the old tile with a new type must not leave overgrowth on stone
      l.tiles[col(at)] = next;
    }
    else {
      delete l.tiles[col(at)];
      for (const r of map.regions) if (r.level === level) r.hexes = r.hexes.filter((k) => k !== col(at));
      map.regions = map.regions.filter((r) => r.hexes.length);
      // A shop area gives the cell up too; one left with none goes (a store pointing at it then has no place here).
      if (map.areas) {
        for (const a of map.areas) if (a?.level === level && Array.isArray(a.hexes)) a.hexes = a.hexes.filter((k) => k !== col(at));
        map.areas = map.areas.filter((a) => !Array.isArray(a?.hexes) || a.hexes.length);
        if (!map.areas.length) delete map.areas;
      }
    }
  },
  level(map, { level }) {
    if (!level || typeof level !== 'object') return 'A level needs a record.';
    const had = map.levels.find((x) => x.id === level.id);
    // `image: null` takes a level's background away; leaving `image` out keeps what it had.
    const image = level.image === null ? undefined : level.image !== undefined ? structuredClone(level.image) : had?.image;
    // Light likewise: `light: null` goes back to the default (bright); leaving it out keeps what it had. `daylight: true` (outdoors, lit by the hour) takes the place of a light,
    // and naming a light, null too, takes the place of it: the last one set counts. Both named at once stay both, and the linter refuses the edit.
    const daylight = level.daylight === null ? undefined : level.daylight !== undefined ? level.daylight : level.light !== undefined ? undefined : had?.daylight;
    const light = level.light === null ? undefined : level.light !== undefined ? level.light : level.daylight ? undefined : had?.light;
    if (had) {
      Object.assign(had, { name: level.name ?? had.name, z: level.z ?? had.z });
      if (image === undefined) delete had.image; else had.image = image;
      if (light === undefined) delete had.light; else had.light = light;
      if (daylight === undefined) delete had.daylight; else had.daylight = daylight;
    } else map.levels.push({ id: level.id, name: level.name ?? level.id, z: level.z, tiles: structuredClone(level.tiles ?? {}), ...(image !== undefined && { image }), ...(light !== undefined && { light }), ...(daylight !== undefined && { daylight }) });
  },
  unlevel(map, { id }) {
    if (map.levels.length < 2) return 'A map needs one level or more.';
    map.walls = map.walls.filter((w) => w.level !== id);
    map.objects = map.objects.filter((o) => o.level !== id);
    map.regions = map.regions.filter((r) => r.level !== id);
    if (map.areas) { map.areas = map.areas.filter((a) => a?.level !== id); if (!map.areas.length) delete map.areas; }
    map.starts = map.starts.filter((st) => st.level !== id);    // a start placed on that level goes with it
    return drop(map.levels, id, 'level');
  },
  wall(map, { wall }) {
    if (!wall || typeof wall !== 'object') return 'A wall needs a record.';
    const rec = { kind: 'wall', ...structuredClone(wall), id: wall.id ?? nextId(map.walls, 'w') };
    // A DM-drawn wall never claims a lasting effect; a panel a spell made, posted again in the same place (a Hit Points edit), keeps the claim so that the effect can still take it down.
    const had = map.walls.find((w) => w.id === rec.id), same = had?.from !== undefined && had.level === rec.level && JSON.stringify(had.a) === JSON.stringify(rec.a) && JSON.stringify(had.b) === JSON.stringify(rec.b);
    if (same) rec.from = had.from; else delete rec.from;
    put(map.walls, rec);
  },
  unwall: (map, { id }) => drop(map.walls, id, 'wall'),
  object(map, { object }) {
    if (!object || typeof object !== 'object') return 'An object needs a record.';
    const def = Object.hasOwn(CONTENT.objects, object.def) ? CONTENT.objects[object.def] : null;
    const rec = { ...structuredClone(object), id: object.id ?? nextId(map.objects, 'o'), state: object.state ?? def?.initial };
    // A DM-drawn object never claims a spell's effect; a glyph a spell inscribed, posted again in the same place (a state edit), keeps its record so that the effect can still take it away.
    const had = map.objects.find((x) => x.id === rec.id);
    if (!(had?.glyph !== undefined && had.level === rec.level && had.at?.q === rec.at?.q && had.at?.r === rec.at?.r)) delete rec.glyph; else rec.glyph = structuredClone(had.glyph);
    put(map.objects, rec);
  },
  unobject: (map, { id }) => drop(map.objects, id, 'object'),
  // A region claims its hexes: any other region on that level gives them up.
  region(map, { region }) {
    if (!region || typeof region !== 'object' || !Array.isArray(region.hexes)) return `A region needs a record with ${gridOf(map).word.many}.`;
    const id = region.id ?? nextId(map.regions, 'r'), mine = new Set(region.hexes);
    for (const r of map.regions) if (r.id !== id && r.level === region.level) r.hexes = r.hexes.filter((k) => !mine.has(k));
    map.regions = map.regions.filter((r) => r.id === id || r.hexes.length);
    put(map.regions, { ...structuredClone(region), id, name: region.name ?? id });
  },
  unregion: (map, { id }) => drop(map.regions, id, 'region'),
  starts(map, { starts }) { map.starts = structuredClone(starts ?? []); },
  // The map's entries, whole (docs/specs/travel.md, Decision 3); none, or an empty list, takes them away.
  // Starts name their entry through the `starts` change; the linter checks the two agree.
  entries(map, { entries }) {
    if (entries === undefined || entries === null || (Array.isArray(entries) && !entries.length)) delete map.entries;
    else map.entries = structuredClone(entries);
  },
  // The map's shop areas, whole (docs/specs/shops.md, Decision 4); none, or an empty list, takes them away.
  // The linter checks every one; a store names an area by id, so an id the DM keeps keeps the store's place.
  areas(map, { areas }) {
    if (areas === undefined || areas === null || (Array.isArray(areas) && !areas.length)) delete map.areas;
    else map.areas = structuredClone(areas);
  },
  // The DM clears what the party remembers of the place, on one level or all of it.
  forget(map, { level }) {
    if (!map.seen) return;
    if (level === undefined) { delete map.seen; return; }
    if (!map.levels.some((l) => l.id === level)) return `There is no level "${level}".`;
    delete map.seen.tiles?.[level];
    for (const o of map.objects) if (o.level === level) { delete map.seen.objects?.[o.id]; delete map.seen.at?.[o.id]; }
  },
};

// Plant Growth (docs/specs/rules-expansion.md, "Build notes: Plant Growth (#923)"): the map with `overgrown: true` on every vegetation tile in `hexes` (the cells of the spell's sphere) whose top lies
// within `OVERGROW_REACH` feet of `origin.z`, on any level, except the cells named in `except` ("q,r" keys). Returns { map, cells } with `map` a new document (the old one is not written to) and `cells`
// the number of tiles that changed; a tile already overgrown, and a cell that holds no plants, are left as they are. A water tile is not vegetation, so a flooded cell is left alone.
export function overgrow(map, { hexes, origin, except = [] }) {
  const keys = [...new Set(hexes.map((h) => col(h)))], spared = new Set(except), z0 = origin?.z ?? 0;
  let cells = 0;
  const levels = map.levels.map((l) => {
    let tiles = l.tiles;
    for (const k of keys) {
      const t = l.tiles[k];
      if (!t || spared.has(k) || t.overgrown === true || !VEGETATION.includes(t.t) || Math.abs(l.z + (t.h ?? 0) - z0) > OVERGROW_REACH) continue;
      if (tiles === l.tiles) tiles = { ...l.tiles };
      tiles[k] = { ...t, overgrown: true };
      cells++;
    }
    return tiles === l.tiles ? l : { ...l, tiles };
  });
  return { map: cells ? { ...map, levels } : map, cells };
}

// A trench (Earthquake's fissures; docs/specs/rules-expansion.md, "Build notes: #1403, Earthquake's fissures"). Lowered ground is what a tile's own height already says: `h`, feet above its
// level's base, any number (below the base it is negative), and everything that reads the ground reads the tile's top (`space.js` `surfaces`). So a trench is no new thing in a map: it is the
// tiles of its cells with `h` less by its depth, and it stays, is undone and is edited as any tile is. `depths` is { "q,r": feet } and the ground cut is the tile of each cell whose top lies
// above `lo` and at or below `hi` (the ground an area on the ground holds). Two kinds of cell are left as they are and named in `left`, for the DM: water, and ground the water has changed
// (a tile that is water or keeps a `dry` tile: tides.js would put the old ground back), `why: 'water'`; and ground with the floor of another level within the trench's depth under it
// (`why: 'floor'`: the trench would come out through a ceiling), if players are sent that floor (`sent`, #1404): a floor they are not sent does not stop the cut, and goes down with the ground above it (a `cut` entry with `under: true`), so that the ground they are sent is cut the same whether or not an unexplored floor lies under it. A named cell that has ground but none of it within the height (a hillside, a hollow: nothing of it was cut or left for another
// reason) is named too, `why: 'height'`, with the level of its highest tile, so that nothing in a fissure's path is passed over silently. Returns { map, cut, left }: `map` a new document (the old one is not written to; the same one when nothing was cut), `cut`
// the tiles lowered as [{ level, key, from, to }] (tops in feet, before and after) and `left` as [{ level, key, why }]. Pure.
export function trench(map, { depths, lo, hi, sent }) {
  const cut = [], left = [], keys = Object.keys(depths);
  // `sent(levelId, key)` says whether players are sent that tile (view.js `tileSent`); left out, every tile is one they are sent. A floor of another level under the ground that the party is NOT sent leaves
  // the ground cut anyway, and the floor goes down with it (below), so that the ground a player is sent is cut or left whether or not an unexplored floor lies under it: left whole over that floor it would say a floor is there (#1404).
  const known = (o, k) => !sent || sent(o.id, k);
  const lowered = new Map(), under = [];      // `level|key` of every tile that goes down; and the floors that go down for the ground above them
  const floorsUnder = (l, k, top, depth) => map.levels.filter((o) => { const u = o !== l && o.tiles[k]; if (!u) return false; const z = o.z + (u.h ?? 0); return z < top && z >= top - depth; });
  for (const l of map.levels) {
    for (const k of keys) {
      const t = l.tiles[k], depth = depths[k];
      if (!t || !(depth > 0)) continue;
      const top = l.z + (t.h ?? 0);
      if (!(top > lo && top <= hi)) continue;
      if (t.t === 'water' || t.dry !== undefined) { left.push({ level: l.id, key: k, why: 'water' }); continue; }
      const floors = floorsUnder(l, k, top, depth);
      if (floors.some((o) => known(o, k))) { left.push({ level: l.id, key: k, why: 'floor' }); continue; }
      lowered.set(`${l.id}|${k}`, depth);
      cut.push({ level: l.id, key: k, from: top, to: top - depth });
      for (const o of floors) under.push({ o, k, depth });
    }
  }
  // The floors of levels nobody has explored that lay within the trench: they go down by the trench's depth, so that what falls into it falls the same distance whether or not they are there.
  for (const { o, k, depth } of under) {
    if (lowered.has(`${o.id}|${k}`)) continue;
    const at = left.findIndex((x) => x.level === o.id && x.key === k);
    if (at >= 0) left.splice(at, 1);
    const top = o.z + (o.tiles[k].h ?? 0);
    lowered.set(`${o.id}|${k}`, depth);
    const c = { level: o.id, key: k, from: top, to: top - depth, under: true };
    cut.push(c);
  }
  const levels = map.levels.map((l) => {
    let tiles = l.tiles;
    for (const k of keys) {
      const depth = lowered.get(`${l.id}|${k}`);
      if (depth === undefined) continue;
      if (tiles === l.tiles) tiles = { ...l.tiles };
      tiles[k] = { ...l.tiles[k], h: (l.tiles[k].h ?? 0) - depth };
    }
    return tiles === l.tiles ? l : { ...l, tiles };
  });
  const touched = new Set([...cut, ...left].map((x) => x.key));
  for (const k of keys) {
    if (!(depths[k] > 0) || touched.has(k)) continue;
    const has = map.levels.filter((l) => l.tiles[k]).sort((a, b) => (b.z + (b.tiles[k].h ?? 0)) - (a.z + (a.tiles[k].h ?? 0)))[0];
    if (has) left.push({ level: has.id, key: k, why: 'height' });
  }
  return { map: cut.length ? { ...map, levels } : map, cut, left };
}

// ---------- deltas: a map as the table left it, relative to the map as prepared ----------
// docs/specs/adventure-module.md, Decision 11 ("Deltas"). A module's map is prep; the table's map is progress. When the party
// leaves a map that came from a module, what play and the DM changed in it is kept as a delta: `diffMap(prepared, played)`
// gives `{ ops }`, and `applyMapDelta(prepared, delta)` gives the played map back, exactly (the same JSON, keys in the same
// order), for every map: `applyMapDelta(m, diffMap(m, p))` equals `p`. The ops are whole-element and whole-field changes,
// found by walking the two documents together:
//   { op: 'set', path, value }   put this value at the path (a field added or changed, a list that is not keyed by id)
//   { op: 'del', path }          take the field at the path away
//   { op: 'put', path, value }   add this element to the list of elements with ids at the path (a wall, an object, a region...)
//   { op: 'drop', path, id }     take the element with this id out of that list
//   { op: 'order', path, keys | ids }   the object's keys, or the list's ids, in this order
// A path is a list of steps: a string is a field of an object, `{ id }` the element with that id of a list. Lists whose
// elements all have distinct string ids (levels, walls, objects, regions, entries, areas) are followed element by element,
// so an op names the element it changes (`['regions', { id: 'cellar' }, 'revealed']`): what an edition update rebases on.
// Every other list (starts, a region's cells, what the party saw of a level) is replaced whole when it changes. A field
// whose value is `undefined` is taken as absent, as JSON takes it. Pure; neither map is changed.
const plainRec = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const keyedList = (a) => Array.isArray(a) && a.every((x) => plainRec(x) && typeof x.id === 'string') && new Set(a.map((x) => x.id)).size === a.length;
const fieldsOf = (o) => Object.keys(o).filter((k) => o[k] !== undefined);
const sameJson = (a, b) => a === b || JSON.stringify(a) === JSON.stringify(b);
const copyOf = (v) => (v !== null && typeof v === 'object' ? structuredClone(v) : v);

export function diffMap(prepared, played) {
  const ops = [];
  walkDiff(prepared, played, [], ops);
  return { ops };
}
function walkDiff(a, b, path, ops) {
  if (sameJson(a, b)) return;
  if (plainRec(a) && plainRec(b)) {
    const ka = fieldsOf(a), kb = fieldsOf(b), inA = new Set(ka), inB = new Set(kb);
    for (const k of kb) { if (!inA.has(k)) ops.push({ op: 'set', path: [...path, k], value: copyOf(b[k]) }); else walkDiff(a[k], b[k], [...path, k], ops); }
    for (const k of ka) if (!inB.has(k)) ops.push({ op: 'del', path: [...path, k] });
    const after = [...ka.filter((k) => inB.has(k)), ...kb.filter((k) => !inA.has(k))];
    if (after.some((k, i) => k !== kb[i])) ops.push({ op: 'order', path, keys: kb });
    return;
  }
  if (keyedList(a) && keyedList(b) && (a.length || b.length)) {
    const ia = new Map(a.map((x) => [x.id, x])), ib = new Map(b.map((x) => [x.id, x]));
    for (const x of b) { if (!ia.has(x.id)) ops.push({ op: 'put', path, value: copyOf(x) }); else walkDiff(ia.get(x.id), x, [...path, { id: x.id }], ops); }
    for (const x of a) if (!ib.has(x.id)) ops.push({ op: 'drop', path, id: x.id });
    const after = [...a.filter((x) => ib.has(x.id)).map((x) => x.id), ...b.filter((x) => !ia.has(x.id)).map((x) => x.id)];
    if (after.some((id, i) => id !== b[i].id)) ops.push({ op: 'order', path, ids: b.map((x) => x.id) });
    return;
  }
  ops.push({ op: 'set', path, value: copyOf(b) });
}

// What is wrong with a delta's shape, or null: every op one of the five, every path a list of steps. (Whether each op finds
// its target is for `applyMapDelta`, which says which op did not.) The ops of a delta at most `MAP_DELTA_OPS`.
export const MAP_DELTA_OPS = 100000;
const stepOk = (k) => (typeof k === 'string' && k.length <= 200) || (plainRec(k) && Object.keys(k).length === 1 && typeof k.id === 'string' && k.id.length <= 200);
export function mapDeltaShape(delta) {
  const ops = Array.isArray(delta) ? delta : plainRec(delta) ? delta.ops : null;
  if (!Array.isArray(ops)) return 'A map delta is a list of changes.';
  if (ops.length > MAP_DELTA_OPS) return `A map delta has at most ${MAP_DELTA_OPS} changes.`;
  for (let i = 0; i < ops.length; i++) {
    const o = ops[i], bad = `Change ${i + 1} of the map delta is not one a delta holds.`;
    if (!plainRec(o) || !Array.isArray(o.path) || o.path.length > 32 || !o.path.every(stepOk)) return bad;
    const keys = Object.keys(o).sort().join();
    if (o.op === 'set' ? keys !== 'op,path,value' : o.op === 'del' ? keys !== 'op,path' : o.op === 'put' ? keys !== 'op,path,value' || !plainRec(o.value) || typeof o.value.id !== 'string'
      : o.op === 'drop' ? keys !== 'id,op,path' || typeof o.id !== 'string'
        : o.op === 'order' ? !((keys === 'keys,op,path' && Array.isArray(o.keys) && o.keys.every((k) => typeof k === 'string')) || (keys === 'ids,op,path' && Array.isArray(o.ids) && o.ids.every((k) => typeof k === 'string'))) : true) return bad;
    if (o.op === 'del' && o.path.length === 0) return bad;
  }
  return null;
}

// The prepared map with the delta's changes made, as a new document (the prepared one is not touched). Throws an Error whose
// message is a sentence if the delta's shape is wrong or an op does not find what it changes (an element the map lacks): a
// delta is applied whole or not at all.
export function applyMapDelta(prepared, delta) {
  const shape = mapDeltaShape(delta);
  if (shape) throw new Error(shape);
  const ops = Array.isArray(delta) ? delta : delta.ops;
  const root = { doc: structuredClone(prepared) };
  const where = (path) => path.map((k) => (typeof k === 'string' ? k : `#${k.id}`)).join('/') || 'the map';
  const step = (o, k) => {
    if (typeof k === 'string') return plainRec(o) && Object.hasOwn(o, k) ? o[k] : undefined;
    return Array.isArray(o) ? o.find((x) => plainRec(x) && x.id === k.id) : undefined;
  };
  const reach = (path, n) => { let o = root.doc; for (let i = 0; i < n; i++) { o = step(o, path[i]); if (o === undefined) return undefined; } return o; };
  const define = (o, k, v) => Object.defineProperty(o, k, { value: v, enumerable: true, writable: true, configurable: true });
  ops.forEach((o, i) => {
    const miss = () => { throw new Error(`Change ${i + 1} of the map delta names ${where(o.path)}, which this map does not have.`); };
    if (o.op === 'set' && o.path.length === 0) { root.doc = copyOf(o.value); return; }
    if (o.op === 'set' || o.op === 'del') {
      const parent = reach(o.path, o.path.length - 1), k = o.path.at(-1);
      if (parent === undefined) miss();
      if (typeof k === 'string') {
        if (!plainRec(parent)) miss();
        if (o.op === 'del') { if (!Object.hasOwn(parent, k)) miss(); delete parent[k]; } else define(parent, k, copyOf(o.value));
      } else {
        const at = Array.isArray(parent) ? parent.findIndex((x) => plainRec(x) && x.id === k.id) : -1;
        if (at < 0) miss();
        if (o.op === 'del') parent.splice(at, 1); else parent[at] = copyOf(o.value);
      }
      return;
    }
    const target = reach(o.path, o.path.length);
    if (o.op === 'put' || o.op === 'drop') {
      if (!Array.isArray(target)) miss();
      const at = target.findIndex((x) => plainRec(x) && x.id === (o.op === 'put' ? o.value.id : o.id));
      if (o.op === 'put') { if (at >= 0) throw new Error(`Change ${i + 1} of the map delta adds "${o.value.id}" to ${where(o.path)}, which has it already.`); target.push(copyOf(o.value)); }
      else { if (at < 0) miss(); target.splice(at, 1); }
      return;
    }
    // order
    if (o.keys && plainRec(target)) {
      const now = Object.keys(target);
      if (now.length !== o.keys.length || new Set(o.keys).size !== o.keys.length || !o.keys.every((k) => Object.hasOwn(target, k))) miss();
      const was = Object.fromEntries(now.map((k) => [k, target[k]]));
      for (const k of now) delete target[k];
      for (const k of o.keys) define(target, k, was[k]);
    } else if (o.ids && Array.isArray(target)) {
      if (target.length !== o.ids.length || new Set(o.ids).size !== o.ids.length) miss();
      const by = new Map(target.map((x) => [plainRec(x) ? x.id : undefined, x]));
      if (!o.ids.every((id) => by.has(id))) miss();
      target.splice(0, target.length, ...o.ids.map((id) => by.get(id)));
    } else miss();
  });
  return root.doc;
}


// B2 (docs/specs/buildings-look.md, Decision 1): the map tool "Straighten walls" (the editor's button, `adventure.mjs straighten`). The map with every zigzag run of
// hex sides along a hex axis made one straight wall (walls.js `straightRuns`), on one level (`level`) or every level, and what it changed:
//   { map, level, before, after, merged, same, pairs, changed }: the walls on those levels before and after, the ids that went into runs, whether `barriers`
//   answers every step between neighbouring cells with a tile the same (move and sight, both ways: it must, and the tool refuses the result otherwise), and of
//   the pairs of tiled cells within COVER_REACH of each other with one of them by a changed wall, how many `coverOf` answers differently (it may: sight.js
//   reads lines to a cell's corners, which can graze a zigzag's corner and miss the straight line, or the other way).
// Hex maps only; a square map is returned as it is. Pure: the document given is not changed.
export const COVER_REACH = 3;
export function straightenMap(doc, { level = null } = {}) {
  const G = gridOf(doc), levels = doc.levels.filter((l) => level === null || l.id === level).map((l) => l.id), on = new Set(levels);
  const mine = (x) => on.has(x.level);
  const none = { map: doc, level, before: doc.walls.filter(mine).length, after: doc.walls.filter(mine).length, merged: [], same: true, pairs: 0, changed: 0 };
  if (G.kind !== 'hex' || !levels.length) return none;
  const r = straightRuns(doc.walls.filter(mine), doc.objects.filter(mine), { reserved: [...doc.walls, ...doc.objects].map((x) => x.id) });
  if (!r.merged.length) return none;
  const firstAt = doc.walls.findIndex(mine), walls = doc.walls.filter((w) => !mine(w));
  walls.splice(firstAt < 0 ? walls.length : doc.walls.slice(0, firstAt).filter((w) => !mine(w)).length, 0, ...r.walls);
  const byId = new Map(r.objects.map((o) => [o.id, o]));
  const map = { ...doc, walls, objects: doc.objects.map((o) => byId.get(o.id) ?? o) };
  const was = barriers(doc), now = barriers(map);
  let same = true;
  const near = new Map(levels.map((l) => [l, new Set()]));
  const key = (w) => `${w.level}|${w.kind}|${w.a}|${w.b}`, keep = new Set(map.walls.filter(mine).map(key));
  const old = new Set(doc.walls.filter(mine).map(key));
  for (const w of [...doc.walls.filter(mine).filter((x) => !keep.has(key(x))), ...map.walls.filter(mine).filter((x) => !old.has(key(x)))]) {
    const n = Math.max(1, Math.ceil(Math.hypot(w.b[0] - w.a[0], w.b[1] - w.a[1]) / 2.5));
    for (let i = 0; i <= n; i++) { const c = G.cell(w.a[0] + ((w.b[0] - w.a[0]) * i) / n, w.a[1] + ((w.b[1] - w.a[1]) * i) / n); for (const h of [c, ...G.neighbors(c)]) near.get(w.level).add(col(h)); }
  }
  const sOld = { map: doc, settings: {}, entities: {} }, sNew = { map, settings: {}, entities: {} };
  let pairs = 0, changed = 0;
  for (const l of doc.levels.filter((x) => on.has(x.id))) {
    for (const k of Object.keys(l.tiles)) {
      const [q, r0] = k.split(',').map(Number), h = { q, r: r0 };
      for (const n of G.neighbors(h)) for (const what of ['move', 'sight']) if (was.blocked(l.id, h, n, what) !== now.blocked(l.id, h, n, what)) same = false;
    }
    const seen = new Set();
    for (const k of near.get(l.id)) {
      if (!l.tiles[k]) continue;
      const [q, r0] = k.split(',').map(Number), a = { q, r: r0, z: l.z + (l.tiles[k].h ?? 0) };
      for (const b0 of G.range(a, COVER_REACH)) {
        const kb = col(b0), pk = k < kb ? `${k}|${kb}` : `${kb}|${k}`;
        if (kb === k || !l.tiles[kb] || seen.has(pk)) continue;
        seen.add(pk);
        const b = { pos: { q: b0.q, r: b0.r, z: l.z + (l.tiles[kb].h ?? 0) }, size: 'medium' };
        pairs++;
        if (coverOf(sOld, a, b) !== coverOf(sNew, a, b)) changed++;
      }
    }
  }
  return { map, level, before: doc.walls.filter(mine).length, after: map.walls.filter(mine).length, merged: r.merged, same, pairs, changed };
}
