// Sight: line of sight and cover, worked out on hexes from the centre and the corners, and light.
// Design: docs/specs/sight.md, decisions 1 to 3.
import { lightNow, ownLight } from './daylight.js';
import { gridOf, col, clipToCell } from './grid.js';
import { FT, WALL_HEIGHT, allSent, apart, areaCut, cutOff, floorBetween, footprint, gap, landing, regionAt, rise, shapeOf, surfaces, under } from './space.js';
import { barriers, objectBlocks, objectDef, objectSegment } from './walls.js';
import { denied, has, immuneTo, modifiers, sensesOf } from './modifiers.js';
import { darkAt, gasWalls, obscuredAt, terrainsOf } from './terrain.js';
import { SIZES } from './content/sizes.js';

const CORNER = 0.9;                                        // of the way out: a little inside the true corner, so a wall on the hex's own edge is not "in front of" it
const EYE = FT / 2;                                        // lines run from mid-body to mid-body
const CORNERS = { hex: 6, square: 4 };                     // corners of one cell, by grid

// Where two segments cross, as how far along pq (0 to 1), or null. Touching counts.
function crossAt(p, q, a, b) {
  const rx = q[0] - p[0], ry = q[1] - p[1], sx = b[0] - a[0], sy = b[1] - a[1], den = rx * sy - ry * sx;
  if (Math.abs(den) < 1e-12) return null;                  // parallel: a line along a wall is not through it
  const t = ((a[0] - p[0]) * sy - (a[1] - p[1]) * sx) / den, u = ((a[0] - p[0]) * ry - (a[1] - p[1]) * rx) / den;
  return t >= -1e-9 && t <= 1 + 1e-9 && u >= -1e-9 && u <= 1 + 1e-9 ? t : null;
}
// Is the straight line from point p at height zp to point q at height zq stopped by anything in
// the lists named? A wall stops it if the line is below the wall's top where they meet.
// `deep` (a line of sight between two levels, #2056): a wall of a level at or below the ground (`GROUND`) stands on the rock under it, so it stops the line under its foot too, down to the floor of the
// level next below (`footOf`). A wall of a level above the ground has air under it (an upper room on posts over a yard): it stops a line only at its own height, as before.
const GROUND = 0;                                          // a level at this height or lower is cut in rock where it has no tile; one above it stands in the air
function stopped(map, B, p, zp, q, zq, lists, deep = false) {
  for (const l of map.levels) {
    const foot = deep && l.z <= GROUND ? footOf(map, l) : l.z;
    if (Math.max(zp, zq) + EYE < foot || Math.min(zp, zq) + EYE >= l.z + WALL_HEIGHT) continue;
    for (const what of lists) for (const [a, b] of B.segments(l.id, what)) {
      const t = crossAt(p, q, a, b);
      if (t === null) continue;
      const z = zp + EYE + t * (zq - zp);
      if (z >= foot && z < l.z + WALL_HEIGHT) return true;
    }
  }
  return false;
}
// How far down the rock under a level's walls goes: to the floor of the level next below it, or without end under the lowest. (Not to the top of that level's walls only: the eye is at the middle of its
// hex over its own floor, and a line steeply down from it to the hex beside it is under such a foot before it is past the wall.)
function footOf(map, l) {
  let foot = -Infinity;
  for (const m of map.levels) if (m.z < l.z && m.z > foot) foot = m.z;
  return foot;
}
// ---------- floors on the way between two levels (#2047) ----------
// A line of sight between two levels is stopped by a floor it passes through, in any column along it (`floorBetween` reads only the column of the lower end). A floor is a level's tile at its height,
// `level.z + tile.h` (a water tile's is its bed: the surface is no floor to look through). The floor the eye stands on, or is over, is not between: in the eye's own column the surfaces at or below
// its height are left out (a creature at the rim of a hole looks down it); one above it (a loft over it) is counted if the line reaches it. The far end's column is read whole for a place (a line that comes up under
// a floor to a tile has crossed it; `inView` asks both ways round, so the tile is seen from the eye that can see it), but not for a creature (`stands`): the floor under a creature is not between it and an eye. A hole (no tile in a column), a pit, a stair, the
// edge of a level let the line through as the map says. Asked only of two positions that are on different levels (`under`), so one level's sight, hills and dips of its tiles included, is as it was.
const SAMPLE = FT / 2;                                     // how far apart the line is looked at for the columns it crosses: a hex is 5 feet across
const floorOf = (sf) => (sf.tile.t === 'water' && Number.isFinite(sf.tile.depth) ? sf.z - sf.tile.depth : sf.z);
const crossLevels = (map, a, b) => map.levels.length > 1 && under(map, a)?.level !== under(map, b)?.level;
// ---------- the rock of a level (#2056) ----------
// The height of a level at or below the ground (`GROUND`, height 0) is solid wherever the level has no tile: the rock its rooms are cut in, the ground beside a cellar. A level above the ground stands in the
// air: where it has no tile nothing is there (a gallery round a hall, a balcony, a wall walk), as before. A line between two levels that crosses such a height in such a column is stopped, unless
// the map says the column is open there:
//   - open to the sky: the column has a floor under that height and none over it (a hole in a yard over a cellar, the edge of a loft or a roof, the foot of a cliff);
//   - a stair: the floor next under that height in the column is a step, a tile raised from its own level (`h` above 0), as the steps of a stair up to this level are;
//   - a way the map names: an object in the column that joins two places (`to`: a ladder, a well's) or that drops (`fall`: a pit), or the place one leads to.
// A column with no tile at all is no opening (nothing is there to see into: it is the rock, or what lies beyond the map), nor is one with a floor over that height and no stair or way in it (a room of a
// lower level with no tile of this level over it, under a floor higher up: its ceiling is rock).
// And a wall of such a level stands on rock (`stopped`, `deep`): a line between two levels that passes under the foot of one is stopped by it, down to the floor of the level next below. That is what tells
// the edge of a cellar (walled: rock beyond it) from the rim of a hole or the edge of a roof (not walled: air), where the tiles alone are the same.
const ways = new WeakMap();
function waysOf(map) {
  const sig = barriers(map).sig;
  let had = ways.get(map);
  if (had?.sig === sig && had.n === (map.objects?.length ?? 0)) return had.at;
  const at = new Set();
  for (const o of map.objects ?? []) if (o.at && (o.to || Number.isInteger(o.fall))) { at.add(col(o.at)); if (o.to) at.add(col(o.to)); }
  ways.set(map, had = { sig, n: map.objects?.length ?? 0, at });
  return at;
}
function opening(map, sfs, z, k) {
  let last = null, roofed = false;
  for (const sf of sfs) { if (sf.z > z) { roofed = true; break; } last = sf; }       // lowest first: `last` is the floor next under that height
  if (!last) return roofed ? waysOf(map).has(k) : false;
  return !roofed || (last.tile.h ?? 0) > 0 || waysOf(map).has(k);
}
// Does a floor lie across the straight line from point p (at height za, the eye) to point q (at zb)? `a` is the eye's position. The eye's own floor is not crossed where the line leaves the eye's column,
// but the line that went down through it there (the eye is at the middle of its hex, over its own floor) is under the ground of the columns it then runs through: a floor of such a column (at or below the
// eye, no lower than where the line left the eye's column) is across it. So a line down to a cellar under the yard is stopped by the yard, and one down a hole beside the eye, whose column holds no such floor, is not.
function floorOnLine(map, G, p, za, q, zb, a, b, stands) {
  const len = Math.hypot(q[0] - p[0], q[1] - p[1]), n = Math.max(1, Math.ceil(len / SAMPLE)), ka = col(a);
  let under = -Infinity;                                   // the lowest height the line reaches in the eye's own column
  // The line is looked at every half hex and the samples that fall in one column are one run. The stretch of the line a run stands for is where the line enters and leaves its hex; where it only grazes a corner
  // (no stretch to speak of) it is the step either side of the samples, so that no gap is left where a floor at the height of the line would stop it.
  let run = null;
  const settle = () => {
    if (!run) return false;
    const { h, k, i0, i1 } = run, clip = clipToCell(G, p, q, h) ?? (k === ka ? null : [Math.max(0, (i0 - 1) / n), Math.min(1, (i1 + 1) / n)]);
    if (!clip) return false;
    const z0 = za + EYE + clip[0] * (zb - za), z1 = za + EYE + clip[1] * (zb - za), lo = Math.min(z0, z1), hi = Math.max(z0, z1);
    if (k === ka) under = lo;
    const sfs = surfaces(map, h);
    for (const sf of sfs) {
      const f = floorOf(sf);
      if (k === ka && sf.z <= a.z) continue;
      // The floor a creature stands on is not between it and an eye at its own hex or the next (`stands`: a creature on a roof is seen from the ground at the roof's foot); further out, a line that is under that floor, or
      // reaches it, is under the ground it stands on, as the line to a creature in a room under the yard is under the yard.
      if (stands && sf.z === b.z) { if (G.dist(h, b) > 1 && f >= lo) return true; continue; }
      if (f >= lo && f <= hi) return true;
      if (k !== ka && f > hi && sf.z <= a.z && f >= under) return true;
    }
    // The rock of a level (#2056): where the line crosses a level's own height in a column that level has no tile in, or runs under that height having gone down through it in the eye's column, it is in
    // the rock beside that level's rooms, unless the map says the column is open there (`opening`).
    for (const l of map.levels) {
      if (l.z > GROUND || l.tiles[k]) continue;             // above the ground a level with no tile in a column is air there: a gallery looks down into its hall under a roof
      if ((lo < l.z && l.z <= hi) || (k !== ka && hi < l.z && l.z <= a.z && l.z >= under)) { if (!opening(map, sfs, l.z, k)) return true; }
    }
    return false;
  };
  for (let i = 0; i <= n; i++) {
    const h = G.cell(p[0] + (q[0] - p[0]) * i / n, p[1] + (q[1] - p[1]) * i / n), k = col(h);
    if (run?.k === k) { run.i1 = i; continue; }
    if (settle()) return true;
    run = { h, k, i0: i, i1: i };
  }
  return settle();
}
const memo = new WeakMap();
const MEMO_MAX = 200000;                                   // lines kept per map before the table is started afresh
// What can be made out of hex `b` from the centre of hex `a`: { centre, corners } where corners
// counts how many of b's six are reached past everything that stops both movement and sight, and
// `low` says whether a rail or low wall lies on the way to the centre.
// With `what` = 'sight' the lines are stopped by whatever blocks sight alone (a curtain too, a
// window or a rail not): that is seeing, where 'both' is reaching.
// `floors` false reads no floor between the two, only what stands on the way (a spell's light through a level players are not sent: `shine`); 'column' reads only the floor in the column of the lower end, as before #2047 (a light source's own line, `litPast`).
export function sightline(map, a, b, what = 'both', floors = true, stands = false) {
  const B = barriers(map), G = gridOf(map);
  let had = memo.get(map);
  if (!had || had.sig !== B.sig || had.at.size > MEMO_MAX) memo.set(map, had = { sig: B.sig, at: new Map() });
  const k = `${floors === true ? what : floors === 'column' ? `=${what}` : `~${what}`}|${a.q},${a.r},${a.z}|${b.q},${b.r},${b.z}`;
  let v = had.at.get(k);
  if (v) return v;
  if (floors && floorBetween(map, a, b)) v = { centre: false, corners: 0, low: false };
  else if (a.q === b.q && a.r === b.r) v = { centre: true, corners: CORNERS[G.kind], low: false };
  else {
    const p = G.center(a), c = G.center(b);
    let corners = 0;
    const between = floors === true && what === 'sight' && crossLevels(map, a, b);       // two levels: a floor on the way stops the line (above)
    // A corner counts if it is reached and is on the target's own side of any wall that cuts through its hex.
    for (const k2 of G.corners(b, CORNER)) {
      if (!stopped(map, B, p, a.z, k2, b.z, [what], between) && !stopped(map, B, c, b.z, k2, b.z, [what]) && !(between && floorOnLine(map, G, p, a.z, k2, b.z, a, b, stands))) corners++;
    }
    v = { centre: !stopped(map, B, p, a.z, c, b.z, [what], between) && !(between && floorOnLine(map, G, p, a.z, c, b.z, a, b, stands)), corners, low: what === 'both' && stopped(map, B, p, a.z, c, b.z, ['low']) };
  }
  had.at.set(k, v);
  return v;
}
// Is there a line from one position to the other past everything solid? Either way round will do.
export function inSight(map, a, b) {
  const ab = sightline(map, a, b);
  if (ab.centre || ab.corners > 0) return true;
  const ba = sightline(map, b, a);
  return ba.centre || ba.corners > 0;
}

// Can anything at one position see the other, past whatever blocks sight? Either way round will do.
// `standA`, `standB`: that end is a creature (it stands on a floor of its own, or is over one), so the floor under it is not between it and an eye (`floorOnLine`): a creature on a roof is seen from the ground at the roof's foot.
export function inView(map, a, b, standA = false, standB = false) {
  const ab = sightline(map, a, b, 'sight', true, standB);
  if (ab.centre || ab.corners > 0) return true;
  const ba = sightline(map, b, a, 'sight', true, standA);
  return ba.centre || ba.corners > 0;
}
// Between two creatures (or a creature and a position): does any part of one see any part of the other?
export function inViewOf(map, a, b) {
  const G = gridOf(map), pa = a.pos ? footprint(a, a.pos, G) : [a], pb = b.pos ? footprint(b, b.pos, G) : [b];
  return pa.some((x) => pb.some((y) => inView(map, x, y, !!a.pos, !!b.pos)));
}

export const COVER = { none: 0, half: 2, threeQuarters: 5 };
// How cover is judged on a square map: the table rule `squareCover` (docs/specs/square-grid.md,
// Decision 7). 'obstacle' (the default, the owner's rule) judges what stands in the way and where;
// 'corners' counts the target's four corners in view, as hexes count six. Hex maps ignore it. The
// words a DM reads are `SETTING_TEXT.squareCover` in engine/dm.js.
export const SQUARE_COVERS = ['obstacle', 'corners'];
export const squareCover = (s) => (SQUARE_COVERS.includes(s.settings?.squareCover) ? s.settings.squareCover : 'obstacle');
// The cover a target has from an attacker, or from a point an effect starts at: 'none', 'half',
// 'threeQuarters' or 'total'. For big creatures the most exposed pairing of their hexes counts.
// `from` is a creature or a position; `others` are creatures that might stand in the way.
// Every creature handed in `others` is counted: this file cannot ask who the party knows of (vision.js imports it), so the engine's rolls (an attack's Armor Class, a Dexterity save) ask through
// engine/rolls.js `knownCover`, which leaves out the creatures the party does not know of and tells the DM (#1462, DEBT T226).
// A rider sits on its mount (docs/specs/companions.md, Decision 8): it sees, and is seen and aimed at, from the mount's
// height above its own floor (`riding.size`, kept in step with the mount), as vision.js `raised` has it for what the
// party is sent (stage C6b; this is DEBT W16, stage C7). Only the record in the state is lifted: a copy (vision.js
// passes riders raised already; a caller trying a creature at another place passes a copy) is taken as it is, so
// nobody is lifted twice. Distances (reach, range, the reach of a sense) are measured from the creature as it stands.
const lift = (s, e) => (e?.riding && e.pos && SIZES[e.riding.size] && s?.entities?.[e.id] === e ? { ...e, pos: { ...e.pos, z: (e.pos.z ?? 0) + SIZES[e.riding.size].height } } : e);
export function coverOf(s, from, target, others = []) {
  // A rider in the way is measured at its raised height too, as the attacker and the target are (DEBT W27).
  const f0 = from, t0 = target;
  from = lift(s, from); target = lift(s, target);
  others = others.filter((c) => c !== f0 && c !== t0).map((c) => lift(s, c));
  const map = s.map, rules = s.settings ?? {}, G = gridOf(map);
  if (G.kind === 'square' && squareCover(s) === 'obstacle') return obstacleCover(s, from, target, others);
  const n = CORNERS[G.kind];
  const origins = from.pos ? footprint(from, from.pos, G) : [from], parts = footprint(target, target.pos, G);
  let best = { corners: -1 };
  for (const o of origins) for (const t of parts) {
    const a = sightline(map, o, t), b = a.corners === n ? a : sightline(map, t, o);
    const v = { corners: Math.max(a.corners, b.corners), centre: a.centre || b.centre, low: a.low, o, t };
    if (v.corners > best.corners) best = v;
  }
  if (best.corners === 0 && !best.centre) return 'total';
  if (rules.cover === 'off') return 'none';
  // Hexes: 5 or 6 corners none, 3 or 4 Half, 1 or 2 Three-Quarters. Squares under 'corners': 4
  // none, 2 or 3 Half, 1 (or none with the centre in view) Three-Quarters.
  if (best.corners <= (n === 6 ? 2 : 1)) return 'threeQuarters';
  if (best.corners <= (n === 6 ? 4 : 3) || best.low) return 'half';
  // A creature standing on the line between them gives half cover.
  if (rules.creatureCover !== 'off' && G.dist(best.o, best.t) > 1) {
    const p = G.center(best.o), q = G.center(best.t), len = Math.hypot(q[0] - p[0], q[1] - p[1]);
    for (const c of others) {
      if (c === from || c === target || c.dead || c.melded || (c.id && (c.id === from.id || c.id === target.id)) || Math.abs(c.pos.z - Math.min(best.o.z, best.t.z)) >= FT * 2) continue;
      for (const f of shapeOf(c, G).length === 1 ? [c.pos] : footprint(c, c.pos, G)) {
        const m = G.center(f), t = ((m[0] - p[0]) * (q[0] - p[0]) + (m[1] - p[1]) * (q[1] - p[1])) / (len * len);
        if (t > 0.05 && t < 0.95 && Math.hypot(m[0] - (p[0] + t * (q[0] - p[0])), m[1] - (p[1] + t * (q[1] - p[1]))) < 1.5) return 'half';
      }
    }
  }
  return 'none';
}

// ---------- cover by what is in the way (square maps, squareCover 'obstacle') ----------
// The owner's definitions (issue #240, 14 November): Half Cover is anything that does not fully
// cover the target; Three-Quarters is something that fully covers it but has a hole in it, or is
// askew of the direction of attack; Total is a wall, or something bigger than the target, directly
// between the target and the attack. Read by lines: "directly between" is the line from the
// attacker to the middle of the target's space, and what can be seen of it is the lines to the
// corners of its space (a little inside, as for sight). Each line finds one of:
//   'clear' : nothing that stops movement on it;
//   'holed' : stopped only by something that can be seen or shot through: a wall kind that blocks
//             movement and not sight (a window, a rail), or a thing in a state that blocks movement
//             and not sight (a lowered portcullis);
//   'filled': stopped only by a thing that fills its square (a chest, a crate, a statue). The map
//             says nothing of how tall or wide such a thing is, so it is never taken to cover a
//             target fully: it gives at most Half Cover (review of #262, M1). A pillar that does
//             fill its square is drawn as walls round it, and is solid;
//   'solid' : stopped by something that blocks movement and sight (a wall, a shut door) or a floor.
// A curtain blocks sight and not movement: it is no cover (an attack through it is at a target it
// cannot see, which the engine already handles).
const RANK = { none: 0, half: 1, threeQuarters: 2, total: 3 };
const DEGREES = ['none', 'half', 'threeQuarters', 'total'];
const INSET = 0.9 * (FT / 2);                               // centre to a corner along each axis, a little inside, as G.corners(h, 0.9)
// The squares a thing on this map fills (no segment, blocks movement), as boxes per level.
const fills = new WeakMap();
function filled(map, B, G) {
  let had = fills.get(map);
  if (had?.sig === B.sig) return had.boxes;
  const boxes = new Map();
  for (const o of map.objects) {
    if (objectSegment(o, G) || !objectBlocks(o, 'move')) continue;
    const [x, y] = G.center(o.at);
    (boxes.get(o.level) ?? boxes.set(o.level, []).get(o.level)).push([x - INSET, y - INSET, x + INSET, y + INSET]);
  }
  fills.set(map, had = { sig: B.sig, boxes });
  return boxes;
}
// Does the segment pq pass through the box [x0, y0, x1, y1]? (Liang-Barsky; touching counts.)
function throughBox(p, q, [x0, y0, x1, y1]) {
  let t0 = 0, t1 = 1;
  const dx = q[0] - p[0], dy = q[1] - p[1];
  for (const [d, lo, hi, v] of [[dx, x0, x1, p[0]], [dy, y0, y1, p[1]]]) {
    if (Math.abs(d) < 1e-12) { if (v < lo || v > hi) return false; continue; }
    let a = (lo - v) / d, b = (hi - v) / d;
    if (a > b) [a, b] = [b, a];
    t0 = Math.max(t0, a); t1 = Math.min(t1, b);
    if (t0 > t1) return false;
  }
  return true;
}
// What the line from point p at height zp to point q at height zq finds: 'clear', 'holed' or 'solid'.
const lines = new WeakMap();
function lineFinds(map, B, G, p, zp, q, zq) {
  let had = lines.get(map);
  if (!had || had.sig !== B.sig || had.at.size > MEMO_MAX) lines.set(map, had = { sig: B.sig, at: new Map() });
  const k = `${p[0]},${p[1]},${zp}|${q[0]},${q[1]},${zq}`;
  let v = had.at.get(k);
  if (v) return v;
  if (stopped(map, B, p, zp, q, zq, ['both'])) v = 'solid';
  else if (stopped(map, B, p, zp, q, zq, ['move'])) v = 'holed';
  else {
    v = 'clear';
    const boxes = filled(map, B, G);
    for (const l of map.levels) {
      if (Math.max(zp, zq) + EYE < l.z || Math.min(zp, zq) + EYE >= l.z + WALL_HEIGHT) continue;
      if ((boxes.get(l.id) ?? []).some((b) => throughBox(p, q, b))) { v = 'filled'; break; }
    }
  }
  had.at.set(k, v);
  return v;
}
// The middle and the corners of a space (a creature's squares, or one square), in feet, and its height.
function spaceOf(G, body) {
  const xs = body.map((h) => G.center(h)[0]), ys = body.map((h) => G.center(h)[1]);
  const x0 = Math.min(...xs) - INSET, x1 = Math.max(...xs) + INSET, y0 = Math.min(...ys) - INSET, y1 = Math.max(...ys) + INSET;
  return { mid: [(x0 + x1) / 2, (y0 + y1) / 2], corners: [[x1, y1], [x0, y1], [x0, y0], [x1, y0]], z: body[0].z ?? 0, at: body[0] };
}
// The degree of cover the owner's table gives from what the centre line and the corner lines find
// ('clear', 'holed' or 'solid').
function tableDegree(centre, corners) {
  if (centre === 'solid') return corners.every((v) => v === 'solid') ? 'total' : 'threeQuarters';   // round it, askew
  if (centre === 'holed') return corners.some((v) => v === 'clear') ? 'half' : 'threeQuarters';     // through it
  return corners.every((v) => v === 'clear') ? 'none' : 'half';
}
// The degree of cover a space has from one point (the centre of one of the attacker's squares), by
// the walls and things in the way: the table of the owner's rule (#240).
function fromPoint(map, B, G, o, sp) {
  if (floorBetween(map, o, sp.at)) return { degree: 'total' };
  const p = G.center(o), zp = o.z ?? 0, centre = lineFinds(map, B, G, p, zp, sp.mid, sp.z);
  // A corner is seen if the line reaches it and it is on the target's own side of anything solid.
  const corners = sp.corners.map((k) => {
    const v = lineFinds(map, B, G, p, zp, k, sp.z);
    return v !== 'solid' && lineFinds(map, B, G, sp.mid, sp.z, k, sp.z) === 'solid' ? 'solid' : v;
  });
  // A thing that fills its square adds at most Half: the table read with it as clear, or with it
  // as a hole but no more than Half, whichever is more.
  const as = (v, f) => (v === 'filled' ? f : v);
  const without = tableDegree(as(centre, 'clear'), corners.map((v) => as(v, 'clear')));
  const withIt = RANK[tableDegree(as(centre, 'holed'), corners.map((v) => as(v, 'holed')))] > 0 ? 'half' : 'none';
  const degree = RANK[withIt] > RANK[without] ? withIt : without;
  return { degree, p, q: sp.mid, z: Math.min(zp, sp.z) };
}
// Is a creature standing on the line from p to q (its squares, a little inside, crossed by it)?
function creatureOn(s, G, from, target, others, line) {
  for (const c of others) {
    if (c === from || c === target || c.dead || (c.id && (c.id === from.id || c.id === target.id)) || Math.abs(c.pos.z - line.z) >= FT * 2) continue;
    // A creature standing where the line starts (on an effect's point of origin, or a Tiny one
    // sharing the attacker's square) or where it ends (a Tiny one sharing the target's) covers nobody.
    const boxes = footprint(c, c.pos, G).map((f) => { const [x, y] = G.center(f); return [x - INSET, y - INSET, x + INSET, y + INSET]; });
    if (boxes.some((b) => throughBox(line.p, line.p, b) || throughBox(line.q, line.q, b))) continue;
    if (boxes.some((b) => throughBox(line.p, line.q, b))) return true;
  }
  return false;
}
// The least cover `target` has from any of the attacker's squares (an attacker uses its best
// point: each square of its space, from the centre), or from a point an effect starts at.
function wallCover(s, from, target) {
  const map = s.map, B = barriers(map), G = gridOf(map);
  const origins = from.pos ? footprint(from, from.pos, G) : [from], sp = spaceOf(G, target.pos ? footprint(target, target.pos, G) : [target]);
  return origins.map((o) => fromPoint(map, B, G, o, sp));
}
function obstacleCover(s, from, target, others) {
  const rules = s.settings ?? {}, G = gridOf(s.map), seen = wallCover(s, from, target);
  let best = Math.min(...seen.map((v) => RANK[v.degree]));
  // Total Cover is the same both ways: if any square of the target has a line to the attacker's
  // middle or a corner of its space, part of each is in view of the other, and it is Three-Quarters.
  // An effect's point of origin is taken as one square for the way back (review of #262, L3), so
  // Total agrees with whether the area reaches the target (`clear`, either way round).
  if (best === RANK.total && target.pos && Math.min(...wallCover(s, target, from.pos ? from : { pos: from }).map((v) => RANK[v.degree])) < RANK.total) best = RANK.threeQuarters;
  if (best === RANK.total) return 'total';
  if (rules.cover === 'off') return 'none';
  // Another creature on the line gives Half Cover; the most protective degree applies, so it only
  // matters where the walls give none.
  if (best === RANK.none && rules.creatureCover !== 'off' && others.length) {
    const open = seen.filter((v) => v.degree === 'none');
    if (open.every((v) => creatureOn(s, G, from, target, others, v))) best = RANK.half;
  }
  return DEGREES[best];
}

// ---------- light ----------
// Each place is bright, dim or dark: the best of its ambient light and of every source whose light
// reaches it. A source reaches a place it has a line of sight to (inView), within its radius: Bright
// Light to `bright` feet, then Dim Light for `dim` feet more. Design: docs/specs/sight.md, decision 3.
export const LIGHT = ['dark', 'dim', 'bright'];
const LEVEL = { dark: 0, dim: 1, bright: 2 };
// The light a place has with nothing lit in it: its region's, else its level's, else bright. A region or a level that says
// `daylight` instead of a light is outdoors and has `hour`, the hour's light (daylight.js `lightNow`; docs/specs/travel.md, Decision 14).
export function ambientAt(map, pos, hour = 'bright') {
  const sf = under(map, pos);
  if (!sf) return 'bright';
  return ownLight(regionAt(map, sf.level.id, pos), hour) ?? ownLight(sf.level, hour) ?? 'bright';
}
// Everything giving light: things on the map in a state that is lit, and creatures carrying a light.
// `party: true` builds what the party's view is lit by: the light of a creature the DM keeps hidden from the players (`hidden`, not of the party)
// is left out, so a hidden foe's torch or Produce Flame lights nothing they are sent (review of #830); so is a lit sphere (Daylight) of such a creature. The engine's own judgements keep every light.
export function lightSources(s, { party = false } = {}) {
  const out = [];
  for (const o of s.map.objects) {
    const l = objectDef(o)?.states[o.state]?.light; let level = l && s.map.levels.find((x) => x.id === o.level);
    if (level) out.push({ pos: { q: o.at.q, r: o.at.r, z: level.z + (level.tiles[col(o.at)]?.h ?? 0) }, bright: l.bright, dim: l.dim, object: o.id });
    // An object a spell outlined (Faerie Fire, engine/resolve.js `outlineObjects`) sheds Dim Light that far; a lit state's own light, if brighter, stands.
    else if (o.outlined?.dim > 0 && !objectDef(o)?.states[o.state]?.hidden && (level = s.map.levels.find((x) => x.id === o.level))) out.push({ pos: { q: o.at.q, r: o.at.r, z: level.z + (level.tiles[col(o.at)]?.h ?? 0) }, bright: 0, dim: o.outlined.dim, object: o.id });
  }
  for (const e of Object.values(s.entities)) if (e.light && (e.light.bright > 0 || e.light.dim > 0) && !(party && e.hidden && e.side !== 'party')) out.push({ pos: e.pos, bright: e.light.bright, dim: e.light.dim, id: e.id });
  // A lasting spell's lit sphere (Daylight: terrain.js, `terrain.light`): Bright Light throughout the sphere, Dim Light that far beyond, held at the point it was laid out round.
  // Unlike a zone, a terrain effect is not sent to players when its caster is hidden from them (view.js `viewEffects` sends an effect that is not theirs only for its `zone`, and Daylight has none), so for the party's view the sphere of a hidden caster is left out as well:
  // lighting its cells would tell them it is there (#1273). The engine's own judgements keep it.
  // `ours`: the sphere is the party's (its caster is of the party), so the floors between its point and a place are read as players are sent the ground (`shine`, #1441).
  for (const fx of terrainsOf(s)) if ((fx.terrain.light || fx.terrain.bright) && !(party && s.entities[fx.source]?.hidden && s.entities[fx.source].side !== 'party')) out.push({ pos: fx.terrain.origin, bright: fx.terrain.area.size, dim: fx.terrain.light ?? 0, fx: fx.id, ...(s.entities[fx.source]?.side === 'party' ? { ours: true } : {}) });
  // A lasting zone that sheds light (Flaming Sphere, `zone.light`, kept on the effect as `glow`): from where it lies now. The zone itself is sent to players whenever they see its cells (view.js `zoneRecord`), so its light is physical like any other:
  // it lights the same cells whoever cast it, a creature the DM keeps hidden included. Nothing here names the caster.
  for (const fx of s.effects ?? []) if (fx.glow && fx.zone?.origin) out.push({ pos: fx.zone.origin, bright: fx.glow.bright, dim: fx.glow.dim, fx: fx.id });
  // Lights a spell hangs in the air (Dancing Lights: engine/lamps.js): Dim Light round each. They are things in the world, sent to whoever sees their place (view-zones.js), so they light the same cells whoever cast them.
  for (const fx of s.effects ?? []) for (const p of fx.lamps?.list ?? []) out.push({ pos: p, bright: 0, dim: fx.lamps.dim, fx: fx.id });
  return out;
}
// What one source gives a place: 0, 1 (dim) or 2 (bright). Kept per source and position, and thrown
// away when a wall, door or the map changes; a source that moves is simply a new source.
const shone = new WeakMap();
function shine(s, src, pos) {
  const d = gap(s, src.pos, pos) * FT;
  if (d > src.bright + src.dim) return 0;
  const B = barriers(s.map);
  let had = shone.get(s.map);
  if (!had || had.sig !== B.sig || had.per.size > 4000) shone.set(s.map, had = { sig: B.sig, per: new Map() });
  const sk = `${src.pos.q},${src.pos.r},${src.pos.z}|${src.bright}|${src.dim}`, pk = `${pos.q},${pos.r},${pos.z}`;
  let per = had.per.get(sk);
  if (!per) had.per.set(sk, per = new Map());
  let v = per.get(pk);
  if (v === undefined) per.set(pk, v = !litPast(s.map, src.pos, pos) ? 0 : src.bright > 0 && d <= src.bright ? 2 : 1);
  // A lit sphere of the party's (Daylight) is an area laid at a point its player chose: a level players are not sent is no floor to it, as it is none to the party's other areas (#1441, DEBT T202;
  // space.js `areaCut`, "Build note: a level not sent is no floor to what players are sent"). Where the real map has a floor between the point and the place that the ground players are sent lacks, the
  // place is lit as far as nothing else stands in the way: so a sphere on a loft in a room not revealed lights the ground under it, as a sphere in the air there would. Not kept with `v`: what players are
  // sent changes without the walls changing. Asked only where the real map lights nothing, so a map whose every tile is sent, and every other light, are as they were.
  if (v === 0 && src.ours && !allSent(s) && cutOff(s.map, pos, src.pos) && !areaCut(s, pos, src.pos, true) && pastFloors(s.map, src.pos, pos)) return src.bright > 0 && d <= src.bright ? 2 : 1;
  return v;
}
// A source's line to a place: `inView` with the floor of the lower end's column only, as it was before sight read the floors between two levels (#2047): what a light reaches is not what the party is told of. Nothing is sent
// of a place, or of a creature in it, that no one in the party has a line of sight to (`inView`, from the eye), however it is lit.
const litPast = (map, a, b) => { const ab = sightline(map, a, b, 'sight', 'column'); if (ab.centre || ab.corners > 0) return true; const ba = sightline(map, b, a, 'sight', 'column'); return ba.centre || ba.corners > 0; };
// Can anything at one position see the other past whatever blocks sight on the way, any floor between them aside? `inView` without the floor (`shine`).
const pastFloors = (map, a, b) => { const ab = sightline(map, a, b, 'sight', false); if (ab.centre || ab.corners > 0) return true; const ba = sightline(map, b, a, 'sight', false); return ba.centre || ba.corners > 0; };
// How light it is at a position: 'bright', 'dim' or 'dark'. `sources` may be passed in when many
// places are asked about at once.
export function lightAt(s, pos, sources = lightSources(s)) {
  if (s.effects?.length && darkAt(s, pos)) return 'dark';       // magical Darkness (terrain.js): nonmagical light cannot illuminate it
  let best = LEVEL[ambientAt(s.map, pos, lightNow(s))];
  for (const src of sources) { if (best === 2) break; best = Math.max(best, shine(s, src, pos)); }
  return LIGHT[best];
}

// ---------- seeing ----------
// Can `viewer` see `target`? { see, why } where see is 'yes', 'dim' (seen, but Lightly Obscured)
// or 'no', and `why` says what stops or dims it: 'blinded' (the viewer), 'out of sight' (something
// in the way), 'invisible' or 'hidden' (the target), 'dark' or 'dim', or 'obscured' (a spell's fog,
// terrain.js). Senses by the SRD's Rules Glossary:
// - Blindsight: within range, sees anything not behind Total Cover, even Blinded, in Darkness, or Invisible.
// - Truesight: within range, sees in Darkness and sees the Invisible.
// - Darkvision: within range, Dim Light is as Bright and Darkness as Dim.
// - Tremorsense is not sight, so it plays no part here.
// A creature that took the Hide action (S6) has the Invisible condition against its enemies until
// one finds it; `ignoreHiding` asks what the viewer could see if it were not hiding.
// Design: docs/specs/sight.md, decisions 4 and 5.
export const hiddenFrom = (target, viewer) => !!target.hiding && target.side !== viewer.side;
export function sees(s, viewer, target, { sources, ignoreHiding = false } = {}) {
  if (viewer === target || (viewer.id && viewer.id === target.id)) return { see: 'yes' };
  // Merged with stone (Meld into Stone): it sees nothing outside, and nothing of it is visible or otherwise detectable by nonmagical senses (Truesight is the DM's).
  if (viewer.melded || target.melded) return { see: 'no', why: 'merged with stone' };
  const senses = sensesOf(s, viewer), d = apart(s, viewer, target) * FT;
  if ((senses.blindsight ?? 0) > 0 && senses.blindsight >= d && coverOf(s, viewer, target) !== 'total') return { see: 'yes' };
  viewer = lift(s, viewer); target = lift(s, target);
  if (has(viewer, 'blinded')) return { see: 'no', why: 'blinded' };
  if (!inViewOf(s.map, viewer, target)) return { see: 'no', why: 'out of sight' };
  // Truesight in range, or a spell that shows the Invisible (See Invisibility: `{ on: 'invisible', op: 'immune' }`, whatever the distance): the Invisible condition, and hiding, hide nothing.
  const truesight = (senses.truesight ?? 0) > 0 && senses.truesight >= d;
  const piercing = truesight || ((has(target, 'invisible') || hiddenFrom(target, viewer)) && modifiers(s, viewer, 'invisible').immune === true);
  // A creature that cannot benefit from Invisible (Faerie Fire, Starry Wisp, Shining Smite: modifiers.js `denied`, or immune to the condition) is seen as if it were not Invisible, and its hiding (the Invisible condition against its enemies) hides nothing.
  const nothing = denied(s, target);
  if (!piercing && has(target, 'invisible') && !nothing && !immuneTo(s, target, 'invisible')) return { see: 'no', why: 'invisible' };
  if (!piercing && !ignoreHiding && !nothing && hiddenFrom(target, viewer)) return { see: 'no', why: 'hidden' };
  // SRD: a creature trying to see something in a Heavily Obscured space has the Blinded condition;
  // in a Lightly Obscured one it sees as in Dim Light. The least obscured part of a big creature
  // counts. Truesight does not see through fog; Blindsight (above) does.
  let fog = 2;
  if (terrainsOf(s).length) { const walls = gasWalls(s); fog = Math.max(...(target.pos ? footprint(target, target.pos, gridOf(s.map)) : [target]).map((p) => ({ heavy: 0, light: 1 })[obscuredAt(s, p, (senses.truesight ?? 0) > 0 && senses.truesight >= d, walls)] ?? 2)); }      // a gas cloud obscures nothing in a space of a wind wall (terrain.js, #1364): the walls are read once for the look;
  if (fog === 0) return { see: 'no', why: 'obscured' };
  if (truesight) return fog === 1 ? { see: 'dim', why: 'obscured' } : { see: 'yes' };
  const src = sources ?? lightSources(s);
  let best = Math.max(...(target.pos ? footprint(target, target.pos, gridOf(s.map)) : [target]).map((p) => LEVEL[lightAt(s, p, src)]));
  if ((senses.darkvision ?? 0) > 0 && senses.darkvision >= d) best = Math.min(2, best + 1);
  if (fog < best) return { see: 'dim', why: 'obscured' };
  return best === 2 ? { see: 'yes' } : best === 1 ? { see: 'dim', why: 'dim' } : { see: 'no', why: 'dark' };
}
export const canSee = (s, viewer, target, opts) => sees(s, viewer, target, opts).see;

// A place on the map as something to look at: the shape `engine/world.js` `objectActor` lends a thing on the map, with no id and no side (#1571: `seesArea`).
const placeActor = (pos) => ({ id: null, object: true, name: 'a place', side: 'object', pos, hp: 1, maxHp: 1, dead: false, cond: {}, features: {}, attacks: [], gear: [], abil: { str: 10, dex: 10, con: 10, int: 10, wis: 10, cha: 10 }, prof: 0, resist: [], vuln: [], immune: [] });
// The heights an area occupies in one column (#1651, DEBT T319 (1)): `{ lo, hi, has }`, the lowest and highest floor a space of the area may stand on there, and whether a floor at height `z` is a space of it (the tests of
// engine/world.js `layout`, so what the cast caught and what the pattern is seen at agree), or null when the column holds none of it. `area` is `{ shape, size, height?, placed?, origin: { q, r, z } }`: the spell's own shape and size (at the
// slot cast) and where it was laid out from. A cube is its size up from its origin, a cylinder from half a cell below it to its height, a placed Line (a wall) its height; a sphere, an emanation or a cone is every space within `size` of the
// origin by the table's own count (`gap`, so the column's distance counts: the far column of a sphere reaches less high than its middle on a table that adds the two), on squares by height alone. A shape with no height here (a Line from
// its caster slopes) has no extent: undefined, and the area is looked at as before.
function reachAt(s, area, h) {
  const { shape, size, origin } = area, z0 = origin.z ?? 0;
  if (shape === 'cube') return { lo: z0, hi: z0 + size - FT, has: (z) => z < z0 + size && z + FT > z0 };
  if (shape === 'cylinder') { const top = z0 + (area.height ?? size); return { lo: z0, hi: top, has: (z) => z > z0 - FT / 2 && z <= top }; }
  if (shape === 'line' && area.placed) { const top = z0 + (area.height ?? FT); return { lo: z0, hi: top - FT, has: (z) => z < top && z + FT > z0 }; }
  if (shape === 'sphere' || shape === 'emanation' || shape === 'cone') {
    const n = size / FT, flat = gridOf(s.map).kind === 'square';
    let v = -1;
    for (let i = 0; i <= n; i++) { if (flat || gap(s, origin, { q: h.q, r: h.r, z: z0 + i * FT }) <= n) v = i; else break; }
    return v < 0 ? null : { lo: z0 - v * FT, hi: z0 + v * FT, has: (z) => rise(z - z0) <= v };
  }
  return undefined;
}
// Can `viewer` see at least one space of an area (#1571, Hypnotic Pattern: "each creature in the area who can see the pattern")? `area`: `{ hexes, z }`, the columns the cast laid out and the height it stands on; with the spell's `shape`,
// `size` and `origin` (effects.js `castArea`) its own height is known too (#1651, T319 (1)).
// A column is looked at on its ground (the surface nearest `z`) and at the viewer's own height, its own column apart. With the area's extent, a column is looked at only at heights inside it: the ground if it lies in the area, and the viewer's
// height held to the area's lowest and highest floor there (a viewer above a 10-foot cube looks at its top space, one on the ground beside it at its own), so a space the area does not reach is never what makes it seen; a column the area
// holds none of is not looked at. Without an extent (a cast with no area data, a Line from its caster) it is as #1571 left it: the ground, and the viewer's own height. What a viewer sees of a space is `canSee` of it: Blinded sees none, a wall
// that blocks the whole area, Darkness (or no light a viewer can use), or a fog it cannot see through leaves it seeing none. The viewer's own space is the first asked. The caster is not asked: an Invisible or hidden one exempts nobody. false for an area with no columns.
export function seesArea(s, viewer, area) {
  if (!viewer.pos || !area?.hexes?.length) return false;
  const sources = lightSources(s), G = gridOf(s.map), here = viewer.pos, spots = [], shaped = area.shape !== undefined && !!area.origin && Number.isFinite(area.size);
  // The viewer's own column is looked at only if it is all there is of the area: it looks at the area round it, and a booth of walls in the middle of the cube sees none of it.
  const columns = area.hexes.filter((h) => h.q !== here.q || h.r !== here.r);
  for (const h of (columns.length ? columns : area.hexes).sort((a, b) => G.dist(a, here) - G.dist(b, here))) {
    const ground = landing(s.map, h, area.z)?.z ?? null, reach = shaped ? reachAt(s, area, h) : undefined;
    if (reach === null) continue;
    if (ground !== null && (!reach || reach.has(ground))) spots.push({ q: h.q, r: h.r, z: ground });
    const at = reach ? Math.min(reach.hi, Math.max(reach.lo, here.z)) : here.z;
    if (at !== ground) spots.push({ q: h.q, r: h.r, z: at });
  }
  for (const pos of spots) if (sees(s, viewer, placeActor(pos), { sources }).see !== 'no') return true;
  return false;
}
