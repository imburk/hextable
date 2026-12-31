// Space: where things can stand. A map is a stack of levels, each a sheet of hexes at a base
// height in feet. A position is { q, r, z } with z in feet. Design: docs/specs/maps-and-objects.md
import { HEX, gridOf, col, parse } from './grid.js';
import { SIZES } from './content/sizes.js';
import { depthOk } from './content/terrain.js';
import { objects as OBJECTS } from './content/srd52/objects.js';       // the data file alone: `content/index.js` would make an import cycle

export const FT = 5;            // feet per hex
export const STEP_FREE = 2.5;   // a rise or drop up to this is ordinary walking
export const STEP_MAX = 5;      // up to this it is Difficult Terrain; more needs climbing

// Every surface in a hex column, lowest first: [{ level, tile, z }].
export function surfaces(map, h) {
  const k = col(h), out = [];
  for (const level of map.levels) {
    const tile = level.tiles[k];
    if (tile) out.push({ level, tile, z: level.z + (tile.h ?? 0) });
  }
  return out.sort((a, b) => a.z - b.z);
}
// The columns of surfaces of a map, kept for a run of searches that read the map and change nothing (#1894: the searches of one `march`). `cache(map)` is the lookup `(h) => surfaces(map, h)` over what was
// read before, so long as the map is what it was: it is checked each time the lookup is asked for (the levels, their heights, and each tile and its height), and a map that has changed in any of them
// starts the cache over. A change of the map inside the run (a trap that gives way, a tide, a door's own) never shows an older column. Nothing in it is sent or saved.
export function columnCache() {
  let held = null;
  const by = new Map();
  const stamp = (map) => map.levels.map((l) => { const tiles = Object.values(l.tiles); return { l, z: l.z, dict: l.tiles, tiles, hs: tiles.map((x) => x.h ?? 0) }; });
  const same = (map) => {
    if (map.levels.length !== held.length) return false;
    for (let i = 0; i < held.length; i++) {
      const was = held[i], l = map.levels[i];
      if (l !== was.l || l.z !== was.z || l.tiles !== was.dict) return false;
      const now = Object.values(l.tiles);
      if (now.length !== was.tiles.length) return false;
      for (let j = 0; j < now.length; j++) if (now[j] !== was.tiles[j] || (now[j].h ?? 0) !== was.hs[j]) return false;
    }
    return true;
  };
  return (map) => {
    if (!held || !same(map)) { held = stamp(map); by.clear(); }
    return (h) => { const k = h.q * 100003 + h.r; let c = by.get(k); if (!c) by.set(k, c = surfaces(map, h)); return c; };
  };
}
export const hasColumn = (map, h) => map.levels.some((l) => l.tiles[col(h)]);

// The water a position is in (docs/specs/fly-swim-control.md, stage E1): water is a volume from the bed of a water tile up to its
// surface, inclusive, so a position over the tile whose height is between the two is in the water. Returns the tile's surface
// ({ level, tile, z }, `z` its surface) with `bed` (feet, the height of the bed) and `depth`, or null if the position is not in water.
// A water tile with no depth (a hand-built map; maps of format 3 have one on every water tile) is a surface and nothing more, as it was
// before swimming. The nearest surface at or above the position decides: a floor of another level between it and the water is not water.
export function waterAt(map, pos) {
  const w = waterIn(surfaces(map, pos), pos.z ?? 0);
  return w && !((pos.z ?? 0) === w.z && afloat(map, pos, w.level.id)) ? w : null;       // on a floating deck (W11) one is not in the water
}
// The cells of a vehicle's deck (travel.md, Decision 8): the footprint of its definition's `deck` size at the object's own cell.
export const deckCells = (map, o, size) => gridOf(map).footprint(size).map(([dq, dr]) => ({ q: o.at.q + dq, r: o.at.r + dr }));
// The game's own floating vehicles (a homebrew one does not keep a creature out of the water: DEBT).
const FLOATING = new Map(OBJECTS.filter((d) => d.floats).map((d) => [d.id, d.deck]));
const afloat = (map, pos, level) => !!map.objects?.some((o) => o.level === level && FLOATING.has(o.def) && deckCells(map, o, FLOATING.get(o.def)).some((h) => col(h) === col(pos)));
export function waterIn(column, z) {
  for (const sf of column) {
    if (sf.z < z) continue;
    if (sf.tile.t !== 'water' || !depthOk(sf.tile.depth) || z < sf.z - sf.tile.depth) return null;
    return { ...sf, bed: sf.z - sf.tile.depth, depth: sf.tile.depth };
  }
  return null;
}
// Is this creature in the water, and under its surface (the water holds it up; E2 adds its breath)? `submerged` is false at the surface.
export const inWater = (s, e) => !!e?.pos && !!waterAt(s.map, e.pos);
export const submerged = (s, e) => { const w = e?.pos ? waterAt(s.map, e.pos) : null; return !!w && (e.pos.z ?? 0) < w.z; };

// The surface a position stands on, or null if it is in the air (or off the map). The water holds a creature up: a position in
// the water below its surface stands on the water (the surface's own record, with `z` the surface, above the position).
export function ground(map, pos) {
  return standsOn(surfaces(map, pos), pos.z ?? 0);
}
const standsOn = (column, z) => column.find((sf) => sf.z === z) ?? waterIn(column, z);
// `ground` on the surfaces already read of the position's column.
export const groundIn = (column, pos) => standsOn(column, pos.z ?? 0);

// A floor between two positions (line of effect, #240; a lasting area's reach, #1433, DEBT T191): a surface over the head of the lower one and at or below the higher one, so something standing on a floor
// is above it and something under it is below. Only the lower position's own column is read (the surfaces a creature has over its head), unless the higher simply stands at its own edge: the exemption is for a
// surface at the higher one's height when that one is not on any ground. Every level's tile in the column is a surface, so a column whose only tile is a balcony 20 feet up has a floor between a position under it and one on it.
// Written once: sight.js (`sightline`, cover) and zones.js (`holds`, a Gust of Wind's Line) both read it.
// `counts(sf, h)` (#1440): with it, only the surfaces it says yes to are read (a lasting area's floor as players are sent the ground, `areaCut` below); without it every surface is, as for sight.
const columnOf = (map, h, counts) => (counts ? surfaces(map, h).filter((sf) => counts(sf, h)) : surfaces(map, h));
export function floorBetween(map, a, b, counts) {
  const lo = a.z <= b.z ? a : b, hi = lo === a ? b : a;
  return hi.z > lo.z && flooredIn(map, columnOf(map, lo, counts), lo, hi);
}
// The test itself, on the surfaces read of the lower position's column.
const flooredIn = (map, column, lo, hi) => column.some((sf) => sf.z > lo.z && sf.z <= hi.z && !(col(lo) === col(hi) && sf.z === hi.z && !ground(map, hi)));
// An area's point of origin as the floor test reads it (#1433; one place since #1438): a height that lies below the lowest surface of its column by no more than a step (`STEP_MAX`, 5 feet: ground that rises,
// which a creature walks up) is taken as on that surface, so a cloud centred at the foot of a rise is not under the rise. A column whose lowest surface is higher than that (a balcony 20 feet up, nothing under it)
// keeps a floor over a height below it. zones.js (`holds`, `beside`, `inBody`, `areaCells`, a Gust of Wind's Line) and terrain.js (`inside`) settle an origin before they ask `floorBetween`; a creature's own
// place is never settled (a flyer under a balcony is under it).
export const settled = (map, pos, counts) => settledIn(columnOf(map, pos, counts), pos);
const settledIn = (column, pos) => { const z = pos.z ?? 0, low = column[0]; return { ...pos, z: low && z < low.z && low.z - z <= STEP_MAX ? low.z : z }; };
// Is a floor between a place (a creature's, or a point asked about; read where it is) and an area's point of origin (settled)? The test every reader of "is it in the area" makes (#1433, #1438).
export const cutOff = (map, pos, origin, counts) => !!(pos && origin) && floorBetween(map, { ...pos, z: pos.z ?? 0 }, settled(map, origin, counts), counts);
// `cutOff` on the surfaces already read of the place's column and of the origin's (`areaCut`, which reads each column once): the same test, word for word.
function cutOffIn(map, pos, origin, columnP, columnO) {
  const a = { ...pos, z: pos.z ?? 0 }, b = settledIn(columnO, origin), lo = a.z <= b.z ? a : b, hi = lo === a ? b : a;
  return hi.z > lo.z && flooredIn(map, lo === a ? columnP : columnO, lo, hi);
}

// The position on the surface in this column nearest a height: the hex's own z if it has one,
// otherwise `hint`. Null if the column is empty. This is how a tap without a height is read.
export function landing(map, hex, hint = 0) {
  const want = hex.z ?? hint;
  let best = null;
  for (const sf of surfaces(map, hex)) if (!best || Math.abs(sf.z - want) < Math.abs(best.z - want)) best = sf;
  return best ? { q: hex.q, r: hex.r, z: best.z } : null;
}

// ---------- rolling along the ground (Flaming Sphere; docs/specs/rules-expansion.md, "Build notes: Flaming Sphere's path (#1373)") ----------
// "You can direct it over barriers up to 5 feet tall and jump it across pits up to 10 feet wide" (SRD 5.2.1, Flaming Sphere).
export const ROLL_CLIMB = 5, ROLL_JUMP = 10;
// What a thing rolling at height `z` finds in the column of `h`: { ground } (the surface it rolls onto: the one within 5 feet up or
// down of `z` nearest it, the lower on a tie, as `landing` reads a tap), { rise } (a surface more than 5 feet above `z`, raised from a
// level whose floor is within 5 feet of it: a step or barrier too tall; its height in feet over `z`), or { gap } (nothing to roll on
// there: 'water' when the surface within reach is water, which is not ground; 'pit' when the column's ground lies more than 5 feet
// below; 'nothing' when the column is empty). A floor of a level higher up (a bridge, a balcony) is overhead, not in the way.
export function rollOnto(map, h, z) {
  const column = surfaces(map, h);
  let near = null;
  for (const sf of column) if (Math.abs(sf.z - z) <= ROLL_CLIMB && (!near || Math.abs(sf.z - z) < Math.abs(near.z - z))) near = sf;
  if (near) return near.tile.t === 'water' ? { gap: 'water' } : { ground: near };
  const wall = column.find((sf) => sf.z > z + ROLL_CLIMB && sf.level.z <= z + ROLL_CLIMB);
  if (wall) return { rise: wall.z - z };
  return { gap: column.some((sf) => sf.z < z) ? 'pit' : 'nothing' };
}

// Every tile of the map with where it is: [{ q, r, z, tile, level }].
export function allTiles(map) {
  const out = [];
  for (const level of map.levels) for (const k in level.tiles) { const h = parse(k), tile = level.tiles[k]; out.push({ q: h.q, r: h.r, z: level.z + (tile.h ?? 0), tile, level }); }
  return out;
}

// The surface under a position: what it stands on, or the nearest one below it if it is in the air.
export function under(map, pos) {
  return underIn(surfaces(map, pos), pos.z ?? 0);
}
// `under` on the surfaces already read of a column (`sentUnder` reads only those players are sent).
function underIn(column, z) {
  const wet = column.length && column.some((sf) => sf.z > z) ? waterIn(column, z) : null;
  if (wet) return wet;                                      // in the water below its surface: the water is what it is in
  let best = null;
  for (const sf of column) if (sf.z <= z) best = sf;
  return best;
}

// ---------- regions ----------
// A region is a named set of hexes on one level (a room, a corridor) that players are sent only
// once it is revealed. Hexes in no region are always sent.
const regionIndex = new WeakMap();
// The regions of a map by `level|q,r`, checked against the map's regions as they are now: each region's id, level and count of hexes, in order (what the text signature held before #1440, compared
// without building a string, since `areaCut` asks in sight's inner loop). A caller that asks about several tiles at once reads it once.
function regionsBy(map) {
  const rs = map.regions;
  let had = regionIndex.get(map), same = !!had && had.sig.length === rs.length;
  for (let i = 0; same && i < rs.length; i++) { const r = rs[i], c = had.sig[i]; same = c[0] === r.id && c[1] === r.level && c[2] === r.hexes.length; }
  if (!same) {
    had = { sig: rs.map((r) => [r.id, r.level, r.hexes.length]), at: new Map() };
    for (const r of rs) for (const k of r.hexes) had.at.set(`${r.level}|${k}`, r);
    regionIndex.set(map, had);
  }
  return had.at;
}
export function regionAt(map, levelId, h) {
  return regionsBy(map).get(`${levelId}|${col(h)}`) ?? null;
}
// May players be sent this hex of this level?
export const shown = (map, levelId, h) => { const r = regionAt(map, levelId, h); return !r || !!r.revealed; };
// The level a side of a door is on (#2102, 1): a door drawn on one level may have one of its sides in a column that level has no tile in, where another level's floor comes up within a step of the
// door's own floor (the head of a stair from a cellar, at -2.5 ft under a ground-floor door). That side is the cell of that level; with no tile on the door's level and none within a step, null.
// `floorZ` is the height of the door's floor (its level's base and the tile it stands on).
export function sideLevel(map, levelId, h, floorZ) {
  const own = map.levels.find((l) => l.id === levelId);
  if (own?.tiles[col(h)]) return levelId;
  const near = surfaces(map, h).filter((sf) => Math.abs(sf.z - floorZ) <= STEP_MAX).sort((a, b) => Math.abs(a.z - floorZ) - Math.abs(b.z - floorZ))[0];
  return near ? near.level.id : null;
}
// Does this position stand within a step of a floor of one of these levels, in its own cell or one beside it (#2102, 2: the head of a stair from the cellar, at -2.5 ft beside the yard)? A creature there is
// at that level's edge, a step from walking onto it: a staged fight on that level takes it as it takes one standing on the level. One on a floor over or under that level is not.
export function nearLevel(map, pos, levels) {
  if (!pos || !levels?.size) return false;
  const G = gridOf(map), z = pos.z ?? 0;
  return [{ q: pos.q, r: pos.r }, ...G.neighbors(pos)].some((h) => map.levels.some((l) => levels.has(l.id) && l.tiles[col(h)] && Math.abs(l.z + (l.tiles[col(h)].h ?? 0) - z) <= STEP_MAX));
}
// Is this position somewhere the players have not seen yet?
export const unseenAt = (map, pos) => { const sf = under(map, pos); return !!sf && !shown(map, sf.level.id, pos); };
// A creature the players are not told about: the DM hid it, it took the Hide action and nobody in
// the party has found it, or it is somewhere they have not seen (`unseenCreature`; `flies` as it takes it).
export const concealed = (map, e, flies) => !!e && e.side !== 'party' && (!!e.hidden || !!e.hiding || unseenCreature(map, e, flies));
// Can this creature hold itself in the air, as its record says (a Fly Speed it has, awake and not Prone unless it hovers)? The engine's `aloft` also counts what a lasting effect gives (the Fly spell,
// Dragon Wings), a hold (Reverse Gravity) and a mount; those are in the state, which this file does not read, and an Incapacitated flyer falls where this still counts it up. So it is only the reading
// where no state is at hand: every caller that holds the state passes `flies` (#1513, DEBT T210): the engine's `aloft`, or vision.js `aloftIn`, its equal for the modules below the engine.
const flier = (e) => !e.dead && e.hp > 0 && (e.speeds?.fly ?? 0) > 0 && (!!e.hover || !e.cond?.prone);
// Is a creature somewhere the players have not seen (#1448, DEBT T207)? A creature on a surface is where `unseenAt` says: one that walks, and is at the height of a loft in a room not revealed, stands on it
// and stays concealed. A creature in the air, or one that can fly (`flier`) at the height of a surface players are not sent (it is in the air there, as it would be with no such surface), is judged by the level
// under it on the tiles players are sent (the regions revealed, as `sentUnder` reads them), so a foe flying over, or level with, a loft in a room not revealed is over the ground players are sent under it, as if
// there were no loft: the loft's existence is not told by the foe's absence. Where no level players are sent lies under it, the level under it on the real map judges it as before (a flyer over a room not
// revealed stays unseen, loft or none). Only regions are read: a revealed region's loft with tiles never made out under `light` is judged at region level (`unknown` holds what the party does not see).
// `unseenAt` is the answer for a position that is asked about, not a creature's (an engine caller's cell, a point named for a spell): it is unchanged.
// `flies` (#1513, DEBT T210): whether the creature can stay up in the air, as the caller reads it from the state (a boolean, or a function of the creature, called only when the answer turns on it, so that
// the common case reads no effects); left out, the record alone is read (`flier`).
export function unseenCreature(map, e, flies) {
  const pos = e.pos, column = surfaces(map, pos), z = pos.z ?? 0, sf = underIn(column, z);
  if (!sf || shown(map, sf.level.id, pos)) return false;
  const up = () => (flies === undefined ? flier(e) : typeof flies === 'function' ? !!flies(e) : !!flies);
  return (!!standsOn(column, z) && !up()) || !underIn(column.filter((o) => shown(map, o.level.id, pos)), z);
}

// ---------- a lasting area's floor, as players are sent the ground (#1440, DEBT T200) ----------
// May players be sent this tile: its region is revealed and, under the `light` sight rule, the party has made it out (`map.seen.tiles`)? It is vision.js `tileSent`, written here for the readers below
// vision.js (terrain.js, which vision.js imports, and so cannot ask it); `packages/rules/test/area-floors-sent.test.js` holds the two to one answer.
const madeOut = new WeakMap();
export const sentTile = (s, levelId, h) => sentIn(s, s.map.regions?.length ? regionsBy(s.map) : null, levelId, col(h));
// `by`: the map's regions by tile (`regionsBy`), or null when it has none; `k`: the tile's column key.
function sentIn(s, by, levelId, k) {
  if (by) { const r = by.get(`${levelId}|${k}`); if (r && !r.revealed) return false; }
  if ((s.settings?.sight ?? 'rooms') !== 'light') return true;
  const cols = s.map.seen?.tiles?.[levelId];
  if (!cols) return false;
  let had = madeOut.get(cols);
  if (!had || had.n !== cols.length) madeOut.set(cols, had = { n: cols.length, keys: new Set(cols) });
  return had.keys.has(k);
}
// Are players sent every tile of the map (no region waits to be revealed, and the sight rule is not `light`)? Then the ground they are sent is the map, and nothing below is asked.
export const allSent = (s) => (s.settings?.sight ?? 'rooms') !== 'light' && !s.map.regions?.some((r) => !r.revealed);
// Is a floor between a place and a lasting area's point of origin, as the game judges it (every reader of "is it in the area": zones.js `holds`, `beside`, `inBody`; terrain.js `inside`)?
// The rule is `cutOff` (SRD 5.2.1, "Areas of Effect": an area stops at total cover). The floors it reads are the tiles players are sent, and the tile the place itself stands on: a level they are not sent (a
// loft in a room not revealed; under `light`, ground the party has never made out) is no floor to a creature or a place they are sent, so that what they are told (who saves, what is dark, silent or
// difficult) is the same whether such a level is there or not. The DM alone is told where the real map says otherwise (zones.js `fire`, `unsentFloors`). Two cases keep the real map, where nothing a player
// is sent can turn on it:
//  - a place that stands on a tile of a region not revealed (a creature in a room the players have not seen, or that room's own floor), unless it is a party creature's (`who`);
//  - an area that is not the party's (`ours` false) whose point of origin stands on a tile players are not sent: it was laid where they have not seen, by a creature that is not theirs, and it stops at
//    the floors of that place as the rules say (a foe's Darkness in a loft not revealed does not darken the hall under it).
// `who` is the creature at the place, if one is asked about.
export function areaCut(s, pos, origin, ours = false, who = null) {
  const map = s.map;
  if (!pos || !origin) return false;
  if (allSent(s)) return cutOff(map, pos, origin);
  const k = col(pos), ko = col(origin), columnP = surfaces(map, pos), columnO = ko === k ? columnP : surfaces(map, origin);      // each column read once
  // No surface of either column lies over the lower of the two heights: nothing can be a floor between them, whatever is sent (settling only raises the origin). Most places asked about: flat ground.
  const low = Math.min(pos.z ?? 0, origin.z ?? 0);
  if (!columnP.some((sf) => sf.z > low) && (ko === k || !columnO.some((sf) => sf.z > low))) return false;
  const by = map.regions?.length ? regionsBy(map) : null;                                                                       // the regions read once
  if (!ours) { const at = standsOn(columnO, origin.z ?? 0); if (at && !sentIn(s, by, at.level.id, ko)) return cutOffIn(map, pos, origin, columnP, columnO); }
  const on = standsOn(columnP, pos.z ?? 0), own = on ? on.level.id : null;
  if (on && who?.side !== 'party') { const r = by?.get(`${own}|${k}`); if (r && !r.revealed) return cutOffIn(map, pos, origin, columnP, columnO); }
  const sentP = columnP.filter((sf) => sf.level.id === own || sentIn(s, by, sf.level.id, k));
  return cutOffIn(map, pos, origin, sentP, ko === k ? sentP : columnO.filter((sf) => sentIn(s, by, sf.level.id, ko)));
}
// The surface under a lasting area's point of origin as players are sent the ground (#1441, DEBT T202): `under` on the tiles players are sent, so a level they are not sent (a loft in a room not
// revealed; under `light`, a tile never made out) is not the level the area is drawn on, and the level under it that they are sent is. Undefined where no tile sent lies under the point. As `areaCut`
// reads the floors, an area that is not the party's (`ours` false) whose point stands on a tile players are not sent keeps the real map: it stops at that tile's floor, and is drawn on its level.
// view-zones.js `zoneLevel` reads it for the cells of a zone players are sent.
export function sentUnder(s, pos, ours = false) {
  const map = s.map;
  if (allSent(s)) return under(map, pos);
  const column = surfaces(map, pos), z = pos.z ?? 0, k = col(pos), by = map.regions?.length ? regionsBy(map) : null;
  if (!ours) { const at = standsOn(column, z); if (at && !sentIn(s, by, at.level.id, k)) return underIn(column, z); }
  return underIn(column.filter((sf) => sentIn(s, by, sf.level.id, k)), z);
}
// The same test between two points of two areas (a Gust of Wind's band and a cloud's centre: zones.js `bandReaches`), both settled: on the tiles players are sent when either area is the party's, else on the real map.
export const sentCounts = (s) => { const by = s.map.regions?.length ? regionsBy(s.map) : null; return (sf, h) => sentIn(s, by, sf.level.id, col(h)); };

// ---------- shop areas ----------
// Is a creature inside a shop area (docs/specs/shops.md, Decision 4)? It is when any cell of its footprint, by
// its size on the map's grid, is a cell of the area, and the creature stands on the area's level: the surface under
// its anchor cell is on that level (a flyer counts by the surface under it), and so is the surface under that cell,
// so a Large pawn on a loft whose edge overhangs the floor below does not drop a floor into the shop there. A Large
// pawn half in the doorway is in. `area` is the area's record or its id on this map; no map, an id the map does not
// have, or a creature off the map is not inside.
export function inArea(map, area, e) {
  if (!map) return false;
  const a = typeof area === 'string' ? (map.areas ?? []).find((x) => x?.id === area) : area;
  if (!a || !Array.isArray(a.hexes) || !e?.pos) return false;
  const level = under(map, e.pos)?.level.id;
  if (level === undefined || level !== a.level) return false;
  const cells = new Set(a.hexes);
  return footprint(e, e.pos, gridOf(map)).some((c) => cells.has(col(c)) && under(map, c)?.level.id === level);
}

// ---------- distance ----------
// How many hexes of height a difference in feet counts as: under 5 ft is none.
export const rise = (dz) => Math.floor((Math.abs(dz) + 2.49) / FT);
// How far apart two cells are, in cells, when reach or range is measured (a 5-foot reach is 1).
// On hexes it is the grid's own count. On squares it is the table rule `squareRange`: 'real' (the
// default) measures centre to centre for real and rounds down to a whole cell, so the 8 squares
// around a creature are within 5 feet but three squares diagonally are 20 feet, not 15; 'srd'
// counts squares as the SRD does, a diagonal like a side (SRD 5.2.1 1826-1829). Worked out in whole
// numbers, so it is the same on every machine.
export const SQUARE_RANGES = ['real', 'srd'];
function realCells(a, b) {
  const dq = a.q - b.q, dr = a.r - b.r, d2 = dq * dq + dr * dr;
  let n = Math.floor(Math.sqrt(d2));
  while (n * n > d2) n--;
  while ((n + 1) * (n + 1) <= d2) n++;
  return n;
}
export const measure = (s, G) => (G.kind === 'square' && (s?.settings?.squareRange ?? 'real') === 'real' ? realCells : G.dist);
// Distance between two positions in cells, counting height. How the two combine is a table rule
// (settings.vertical): 'max' counts a diagonal as one, 'sum' adds them, 'true' measures the straight line.
export function gap(s, a, b) {
  const h = measure(s, gridOf(s?.map))(a, b), v = rise((a.z ?? 0) - (b.z ?? 0)), rule = s?.settings?.vertical ?? 'max';
  return rule === 'sum' ? h + v : rule === 'true' ? Math.round(Math.hypot(h, v)) : Math.max(h, v);
}
// How high a wall stands above the floor of its level, and how tall a creature is, in feet.
export const WALL_HEIGHT = 10, HEADROOM = 5;

// ---------- size ----------
// A creature fills a footprint of hexes, anchored on the hex of its position, and stands so high.
// The shape is the grid's (`G.footprint`). Every caller in packages/rules/src and the client
// passes the map's grid, `gridOf(map)`, and a test (square-moving.test.js) reads the source and
// fails on a call that leaves it out, so no rules code measures a square map in hexes (task S6).
// The hex default stays for the hex tests that call these directly.
export const sizeOf = (e) => SIZES[e?.size] ?? SIZES.medium;
// A rider (`riding`, docs/specs/companions.md, Decision 8; stage C6a) stands in its mount's space: its position is the
// mount's anchor and its footprint is the mount's shape, kept on the ride as `riding.size` (the engine keeps it in
// step with the mount after every action: engine/resolve.js, settleRiders). So reach, range, areas and the overlap
// check all measure a rider by the whole mount, on hexes and on squares alike, and two creatures share a space only
// through riding. Its own size (`sizeOf`) is unchanged: what it can grapple, how tall it is.
export const shapeOf = (e, G = HEX) => G.footprint(e?.riding && SIZES[e.riding.size] ? e.riding.size : e?.size);
// The cells a creature fills when it stands at `pos` (its own position if none is given).
export const footprint = (e, pos = e.pos, G = HEX) => shapeOf(e, G).map(([dq, dr]) => ({ q: pos.q + dq, r: pos.r + dr, z: pos.z ?? 0 }));
// Are these two a riding pair, a rider and the mount it rides (each naming the other)? They share one space (stage
// C6a), so neither is ever in the other's way: not when the pair moves, is pushed, grows or shrinks (stage C6b, DEBT
// W13). Everyone else still sees both as occupying it.
export const paired = (a, b) => !!a && !!b && a !== b && ((a.riding?.on === b.id && b.rider === a.id) || (b.riding?.on === a.id && a.rider === b.id));
// Would two creatures be in each other's space, one at `pa` and the other at `pb`? Never the two of a riding pair while
// they stand on one anchor, as riding has them; anywhere else they are two creatures like any (fix round 1 of #363, M1:
// the DM's `place` of one half onto another cell of the other is refused as occupied, as before C6b).
export function overlapAt(a, pa, b, pb, G = HEX) {
  if (paired(a, b) && pa.q === pb.q && pa.r === pb.r && (pa.z ?? 0) === (pb.z ?? 0)) return false;
  const za = pa.z ?? 0, zb = pb.z ?? 0;
  if (za >= zb + sizeOf(b).height || zb >= za + sizeOf(a).height) return false;
  const sa = shapeOf(a, G), sb = shapeOf(b, G);
  if (sa.length === 1 && sb.length === 1) return pa.q === pb.q && pa.r === pb.r;
  return sa.some(([aq, ar]) => sb.some(([bq, br]) => pa.q + aq === pb.q + bq && pa.r + ar === pb.r + br));
}
// Distance in cells between two creatures, one at `pa` and the other at `pb`: between the nearest
// parts of them, across (as reach and range are measured, `measure`) and up, combined by the table
// rule for height. The grid is the map's unless given.
export function apartAt(s, a, pa, b, pb, G = gridOf(s?.map)) {
  const sa = shapeOf(a, G), sb = shapeOf(b, G);
  const dist = measure(s, G);
  let h = Infinity;
  if (sa.length === 1 && sb.length === 1) h = dist(pa, pb);
  else for (const [aq, ar] of sa) for (const [bq, br] of sb) h = Math.min(h, dist({ q: pa.q + aq, r: pa.r + ar }, { q: pb.q + bq, r: pb.r + br }));
  const za = pa.z ?? 0, zb = pb.z ?? 0;
  // The lower creature reaches up by its own height: only what lies above its head counts.
  const v = rise(zb >= za ? Math.max(0, zb - (za + sizeOf(a).height - FT)) : Math.max(0, za - (zb + sizeOf(b).height - FT)));
  const rule = s?.settings?.vertical ?? 'max';
  return rule === 'sum' ? h + v : rule === 'true' ? Math.round(Math.hypot(h, v)) : Math.max(h, v);
}
export const apart = (s, a, b) => apartAt(s, a, a.pos, b, b.pos, gridOf(s?.map));
