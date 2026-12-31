// Walls, doors and what they block. A wall is a line segment in map coordinates (feet) on one
// level. The hex grid is derived from them: a step between two neighbouring hexes is blocked
// if a blocking segment crosses the line between their centres. Design: docs/specs/maps-and-objects.md
import { HEX, gridOf, col } from './grid.js';
import { CONTENT } from './content/index.js';
import { HEADROOM, under } from './space.js';

export const WALL_KINDS = {
  wall: { move: true, sight: true },
  window: { move: true, sight: false },
  rail: { move: true, sight: false },      // a low wall or fence
  curtain: { move: false, sight: true },   // also fog and foliage
};

// The centre of a hex in map coordinates: feet, x to the east, y to the south. Kept for the
// callers that do not have a map yet; the map's grid gives its own (`gridOf(map).center`).
export const center = HEX.center;
// The hex edge between `at` and its neighbour in direction `edge` (an index into G.DIRS), as a segment.
export const edgeSegment = HEX.edgeSegment;
export const objectDef = (o) => CONTENT.objects[o.def];
// A map name as players are told it (#2102, 5): a part in brackets is the map maker's note to the DM ("Iron door (the keeper's key opens it)"), not the name, and is left out; a name that is nothing
// but brackets is told by its kind's name. `properName` says whether a name reads as a proper name, kept as written in a line and never lowercased: one with a number or a capital after its first letter
// ("Cell door 2", "Great Hall doors"). "Wooden door", "Barred door at the stair head" read as common nouns: "the barred door at the stair head".
export const plainName = (o, name) => (typeof name === 'string' ? name.replace(/\s*[([][^)\]]*[)\]]/g, '').replace(/\s+/g, ' ').trim() : '') || objectDef(o)?.name || String(name ?? '');
export const properName = (name) => typeof name === 'string' && /[0-9]|.[A-Z]/.test(name);
// "the wooden door", "Cell door 2": a name in the middle of a line, with "the" before a kind's name and an object's own name as it was written.
export const theName = (o, name) => (properName(name) ? name : `the ${String(name).toLowerCase()}`);
// Where an object stands as a line, if it stands on one: a door on a cell's side, or a traced door.
// `G` is the grid of the object's map, hexes if not given.
export const objectSegment = (o, G = HEX) => (o.seg ? [o.seg.a, o.seg.b] : Number.isInteger(o.edge) ? G.edgeSegment(o.at, o.edge) : null);
// The cells an object touches: a thing's own cell, or the cells on either side of a door.
export function objectHexes(o, G = HEX) {
  const seg = objectSegment(o, G);
  if (!seg) return [{ q: o.at.q, r: o.at.r }];
  if (Number.isInteger(o.edge) && !o.seg) return [{ q: o.at.q, r: o.at.r }, { q: o.at.q + G.DIRS[o.edge][0], r: o.at.r + G.DIRS[o.edge][1] }];
  return G.range(o.at, 2).filter((h) => distToSegment(G.center(h), seg) <= G.cornerReach + 0.02);
}
export const objectBlocks = (o, what) => !!objectDef(o)?.states[o.state]?.blocks?.includes(what);

const orient = (p, q, r) => (q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0]);
const within = (p, q, r) => Math.min(p[0], q[0]) - 1e-9 <= r[0] && r[0] <= Math.max(p[0], q[0]) + 1e-9 && Math.min(p[1], q[1]) - 1e-9 <= r[1] && r[1] <= Math.max(p[1], q[1]) + 1e-9;
// Do segments pq and ab meet? Touching counts: a wall that ends on the line still blocks it.
export function crosses(p, q, a, b) {
  const EPS = 1e-9, o1 = orient(p, q, a), o2 = orient(p, q, b), o3 = orient(a, b, p), o4 = orient(a, b, q);
  if (((o1 > EPS && o2 < -EPS) || (o1 < -EPS && o2 > EPS)) && ((o3 > EPS && o4 < -EPS) || (o3 < -EPS && o4 > EPS))) return true;
  return (Math.abs(o1) <= EPS && within(p, q, a)) || (Math.abs(o2) <= EPS && within(p, q, b)) || (Math.abs(o3) <= EPS && within(a, b, p)) || (Math.abs(o4) <= EPS && within(a, b, q));
}
// ---------- the words of a refusal for what is between (#2355) ----------
// The shut door on the straight line between two creatures on one floor, the nearest to the first: { what: 'a closed wooden door', opens } or null. `stateOf` gives a door's state as the asker knows it, or
// undefined for one it does not know of. A door in a hidden state (a secret door nobody has found) is never one, so it reads as the wall it passes for. Only the line and the doors are asked, never the
// walls: a wall the asker has not seen changes nothing in the words.
export function shutDoorBetween(map, from, to, stateOf = (o) => o.state) {
  if (!map || !from?.pos || !to?.pos) return null;
  const level = under(map, from.pos)?.level?.id;
  if (under(map, to.pos)?.level?.id !== level) return null;
  const G = gridOf(map), p = G.center(from.pos), q = G.center(to.pos);
  let best = null;
  for (const o of map.objects ?? []) {
    const def = objectDef(o), seg = def?.kind === 'door' && o.level === level ? objectSegment(o, G) : null;
    if (!seg || !crosses(p, q, seg[0], seg[1])) continue;
    const state = stateOf(o), st = def.states[state];
    if (!st || st.hidden || !st.blocks?.includes('move') || !st.blocks.includes('sight')) continue;
    const d = distToSegment(p, seg);
    if (best && d >= best.d) continue;
    const kind = def.name.toLowerCase();
    best = { d, what: `a ${kind.includes(state) ? '' : `${state} `}${kind}`, opens: !!def.use?.some((u) => u.from.includes(state) && !u.check && !u.key && !def.states[u.to]?.blocks?.length) };
  }
  return best && { what: best.what, opens: best.opens };
}
// The refusal for something solid between two creatures, named `a` and `b`.
export function barredWords(map, from, to, a, b, stateOf) {
  const door = shutDoorBetween(map, from, to, stateOf);
  return door ? `There is ${door.what} between ${a} and ${b}.${door.opens ? ' It can be opened.' : ''}` : `There is a wall between ${a} and ${b}.`;
}
// Is a refusal one for something solid between? 'door' for a shut door `barredWords` named, 'wall' for a wall, else null. The one test the page asks (what a tap arms, the walk offered, the words of V).
export function solidBetween(why) {
  const s = String(why ?? '');
  return /\bThere is an? (?!wall\b)[^.]*? between /i.test(s) ? 'door' : /\bwall\b/i.test(s) ? 'wall' : null;
}

// Shortest distance in feet from a point to a segment.
export function distToSegment(p, [a, b]) {
  const dx = b[0] - a[0], dy = b[1] - a[1], len = dx * dx + dy * dy;
  const t = len ? Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / len)) : 0;
  return Math.hypot(p[0] - (a[0] + t * dx), p[1] - (a[1] + t * dy));
}

// `hitWall` (docs/specs/rules-expansion.md, C2 "Build notes (hitWall)"): the segment of a list that passes nearest a point, within `within` feet
// (2.5 unless said): { seg, d }, or null if none does. A tie keeps the earlier one in the list. Pure: it knows nothing of who may know of a wall.
export const HIT_ON = 2.5;
export function nearestSegment(segs, P, within = HIT_ON) {
  let best = null;
  for (const x of segs) {
    const d = distToSegment(P, [x.a, x.b]);
    if (d <= within + 1e-9 && (!best || d < best.d - 1e-9)) best = { seg: x, d };
  }
  return best;
}

// What stands in the way on this map, worked out once and kept until a wall or an object changes.
// Kept beside the map, never in it: the game state stays plain data.
const cache = new WeakMap();
// Each def object an object on a map is read from gets a number, the first time it is seen; no def is 0. The signature
// holds it, so an answer worked out with one def (an SRD def, a homebrew overlay's, or none outside the overlay) is
// never given back where the id names another def or none (DEBT P31). A homebrew def is frozen and a new version of a
// pack is new objects, so a changed def is a new number. The numbers are only compared, never shown or stored.
const defMarks = new WeakMap();
let defCount = 0;
const defMark = (def) => { if (!def || typeof def !== 'object') return 0; let n = defMarks.get(def); if (!n) defMarks.set(def, n = ++defCount); return n; };
function signature(map) {
  let n = 0;
  for (const w of map.walls) n += w.a[0] + 2 * w.a[1] + 3 * w.b[0] + 5 * w.b[1] + w.kind.length;
  return `${map.walls.length}:${n}|${map.objects.map((o) => `${o.id}:${o.def}#${defMark(objectDef(o))}:${o.state}:${o.level}:${o.at.q},${o.at.r}:${o.edge ?? ''}`).join(';')}`;
}
export function barriers(map) {
  const sig = signature(map), had = cache.get(map);
  if (had?.sig === sig) return had;
  const G = gridOf(map);
  const levels = new Map(map.levels.map((l) => [l.id, { move: [], sight: [], both: [], tall: [], low: [], solid: new Set(), memo: new Map() }]));
  for (const w of map.walls) {
    const l = levels.get(w.level), k = WALL_KINDS[w.kind];
    if (!l || !k) continue;
    if (k.move) l.move.push([w.a, w.b]);
    if (k.move && w.kind !== 'rail') l.tall.push([w.a, w.b]);
    if (w.kind === 'rail') l.low.push([w.a, w.b]);        // a rail stops walkers; anything 5 ft up passes over it
    if (k.sight) l.sight.push([w.a, w.b]);
    if (k.move && k.sight) l.both.push([w.a, w.b]);
  }
  for (const o of map.objects) {
    const l = levels.get(o.level), seg = objectSegment(o, G);
    if (!l) continue;
    for (const what of ['move', 'sight']) {
      if (!objectBlocks(o, what)) continue;
      if (seg) l[what].push(seg); else if (what === 'move') l.solid.add(col(o.at));     // a thing that fills its hex
    }
    if (seg && objectBlocks(o, 'move') && objectBlocks(o, 'sight')) l.both.push(seg);
    if (seg && objectBlocks(o, 'move')) l.tall.push(seg);
  }
  const hit = (levelId, a, b, what) => {
    const l = levels.get(levelId);
    if (!l || !l[what].length) return false;
    const k = `${what}|${a[0]},${a[1]}|${b[0]},${b[1]}`;
    let v = l.memo.get(k);
    if (v === undefined) { v = l[what].some(([p, q]) => crosses(a, b, p, q)); l.memo.set(k, v); }
    return v;
  };
  const out = {
    sig,
    // Is the straight line between two hex centres blocked on this level? `what` is 'move', 'sight',
    // or 'both' for something that stops everything, like a wall or a shut door.
    blocked: (levelId, from, to, what = 'move') => hit(levelId, G.center(from), G.center(to), what),
    // Is this hex filled by something solid on this level?
    // The segments of one kind on a level, for callers that need to know where a line meets them.
    segments: (levelId, what) => levels.get(levelId)?.[what] ?? [],
    solid: (levelId, h) => !!levels.get(levelId)?.solid.has(col(h)),
  };
  cache.set(map, out);
  return out;
}

// ---------- climbing (#2204; docs/specs/maps-and-objects.md, "Build notes: nobody climbs through rock or a floor") ----------
// A floor that has been opened: an open trapdoor, or the open lid of a pit whose ground the engine did not sink (a pit over a room below). A dug pit's tile is its bottom, a floor like any other.
const openHole = (map, levelId, h, down) => map.objects.some((o) => o.state === 'open' && !o.sunk && o.level === levelId && col(o.at) === col(h)
  && (o.def === 'trapdoor' || (!down && !!objectDef(o)?.triggers?.some((t) => t.effects?.some((x) => x.fall !== undefined)))));      // a pit is climbed out of, never down into (going in is falling)
// May a creature climb between two places in neighbouring columns, a rise too high to step? It is the one place that says so: every way the engine lays out (`moveOptions`) asks it. A climb goes up the column of the lower
// place, then across; a climb down is the same way back. `lowAt`, `highAt`: the two cells. `low`, `high`: the surfaces at them ({ level, tile, z }; a tile is undefined where a creature stands on none). `column`: the surfaces of the lower cell.
//  - no floor over the lower place, up to the head of a creature at the top, unless it has been opened;
//  - no wall at the top (a wall below is what is climbed);
//  - from a level below ground onto a ground or roof level, the map does not say whether what lies between is air or rock: rock, unless the lower tile is a stair or ramp (raised above its level's floor), the upper one is
//    sunk below its own (a stair down, a pit, a ditch dug), or an open trapdoor or pit is over the lower cell or at the upper one. Within one level, and between levels at or above ground, a face is climbed.
export function climbable(map, B, lowAt, low, highAt, high, column, down = false) {
  const opened = (sf) => sf.z > low.z && openHole(map, sf.level.id, lowAt, down);
  if (column.some((sf) => sf.z > low.z && sf.z < high.z + HEADROOM && !opened(sf))) return false;
  if (B.blocked(high.level.id, lowAt, highAt)) return false;
  if (!(low.level.z < 0 && high.level.z >= 0)) return true;
  return (low.tile?.h ?? 0) > 0 || (high.tile?.h ?? 0) < 0 || column.some(opened) || openHole(map, high.level.id, highAt, down);
}

// ---------- what players are sent of a wall (moved from view.js) ----------
// A cell's corner, in feet from its centre, and a hair more: `G.cornerReach` of the map's grid
// (5/√3 on hexes; docs/specs/square-grid.md, E7). On squares the stretch is the part inside the
// square itself and a hair round it (half a side and 0.02 ft each way), not a circle through its
// corners, which would reach a foot into the square beyond (review of #262, L2).
export const reachOf = (G) => G.cornerReach + 0.02;
export const SQUARE_CLIP = 2.5 + 0.02;
// The stretches of a wall that lie within `reach` of any of these cell centres, or, with
// `box` set, within `box` feet of one along each axis (a square).
// On hexes a straight wall half way between two strips of cells (walls.js `straightRuns`: along a hex axis, 3/4 of a corner's reach from the centres on either side) is
// sent whole along each sent cell beside it: the stretch its two sides on that line cover, half a cell's width (2.5 ft) each way of the centre's foot on the line, which
// a corner's reach (1.94 ft each way there) leaves short, so the pieces stood apart at every corner (#2072, DEBT T419 a). The next cell's stretch starts where this one
// ends, so no more of the wall is sent beside a cell that is not.
// A stretch must be over STRIP_LEAST long: a straightened wall's ends are rounded to 4 decimals, so a wall that starts where a stretch ends can lie a hair inside it, and
// the speck would tell where that wall starts and which way it runs. The ends sent of such a wall that lie within STRIP_SNAP of a point of the lattice the stretches end
// on (x in steps of 0.625 ft, y of a quarter of a row) are sent as that point, so the last digits say nothing of how long the wall they were cut from is.
const STRIP_LEAST = 0.01, STRIP_SNAP = 1e-3;
const STRIP_OFF = HEX.cornerReach * 0.75, STRIP_HALF = HEX.cornerReach * Math.sqrt(3) / 2, HEX_AXES = [[1, 0], [0.5, Math.sqrt(3) / 2], [-0.5, Math.sqrt(3) / 2]];
export function clipWall(w, centres, reach = reachOf(HEX), box = 0) {
  const REACH = reach;
  const [ax, ay] = w.a, dx = w.b[0] - ax, dy = w.b[1] - ay, len2 = dx * dx + dy * dy, spans = [];
  const len = Math.sqrt(len2), ux = dx / len, uy = dy / len;
  const strip = !box && len > 0 && HEX_AXES.some(([x, y]) => Math.abs(ux * y - uy * x) < 1e-4);
  for (const [cx, cy] of centres) {
    if (strip && Math.abs(Math.abs(ux * (cy - ay) - uy * (cx - ax)) - STRIP_OFF) < 0.01) {
      const u = ux * (cx - ax) + uy * (cy - ay), t0 = Math.max(0, (u - STRIP_HALF) / len), t1 = Math.min(1, (u + STRIP_HALF) / len);
      if ((t1 - t0) * len > STRIP_LEAST) spans.push([t0, t1]);     // a wall that only meets the stretch's end lies beside the next cell
    }
    if (box) {                                                     // the segment's part inside the box round this centre
      let t0 = 0, t1 = 1;
      for (const [d, v, c] of [[dx, ax, cx], [dy, ay, cy]]) {
        if (Math.abs(d) < 1e-12) { if (Math.abs(v - c) > box) { t0 = 1; t1 = 0; } continue; }
        let u0 = (c - box - v) / d, u1 = (c + box - v) / d;
        if (u0 > u1) [u0, u1] = [u1, u0];
        t0 = Math.max(t0, u0); t1 = Math.min(t1, u1);
      }
      if (t0 <= t1) spans.push([t0, t1]);
      continue;
    }
    const fx = ax - cx, fy = ay - cy;
    if (!len2) { if (fx * fx + fy * fy <= REACH * REACH) spans.push([0, 1]); continue; }
    const b = 2 * (fx * dx + fy * dy), disc = b * b - 4 * len2 * (fx * fx + fy * fy - REACH * REACH);
    if (disc < 0) continue;
    const root = Math.sqrt(disc), t0 = Math.max(0, (-b - root) / (2 * len2)), t1 = Math.min(1, (-b + root) / (2 * len2));
    if (t0 <= t1) spans.push([t0, t1]);
  }
  spans.sort((p, q) => p[0] - q[0]);
  const merged = [];
  for (const sp of spans) { const last = merged.at(-1); if (last && sp[0] <= last[1] + 1e-9) last[1] = Math.max(last[1], sp[1]); else merged.push([...sp]); }
  const whole = merged.length === 1 && merged[0][0] === 0 && merged[0][1] === 1;
  const end = (t) => {
    const p = [ax + dx * t, ay + dy * t];
    if (!strip) return p;
    const x = Math.round(p[0] / 0.625) * 0.625 + 0, y = Math.round(p[1] / (STRIP_OFF / 2)) * (STRIP_OFF / 2) + 0;
    return Math.hypot(p[0] - x, p[1] - y) < STRIP_SNAP ? [x, y] : p;
  };
  return merged.map(([t0, t1], i) => ({ id: whole ? w.id : `${w.id}~${i}`, level: w.level, kind: w.kind, a: end(t0), b: end(t1) }));
}

// ---------- straight walls (docs/specs/buildings-look.md, Decision 1, stage B1) ----------
// Hexes only. A wall traced along hex sides between two strips of cells (rows, or either of the other two axes) is a zigzag; the straight line half way between
// the two strips crosses exactly the same lines between neighbouring centres, each at the middle of the side that blocked it, and a corner's projection onto it
// is at least 1.25 ft from the next of those lines. So a run of such sides is one straight segment, and barriers() answers every neighbour pair as before.
// Lines from a cell's corner (sight.js: cover, and seeing) are not centre to centre, and may answer differently beside a straightened wall.
const SIDE_X = 2.5, SIDE_Y = 2.5 / Math.sqrt(3);                  // hex corners lie on a lattice of these steps, in feet
const HALF = 1.25;                                                // half of what one side covers along its axis
const MIN_SIDES = 4;                                              // a wall square across a row turns too often to have four sides on one axis: it stays as it is
const SNAP = 1.2;                                                 // how far a run's end may slide to meet another run: short of the 1.25 ft where the next line between centres is
const AXES = [[0.5, Math.sqrt(3) / 2], [1, 0], [-0.5, Math.sqrt(3) / 2]];      // the direction of a strip of constant q, r and -q-r
const dot = (p, q) => p[0] * q[0] + p[1] * q[1];
const tidy = (v) => Math.round(v * 1e4) / 1e4 + 0;
// The lattice corner at a point, or null.
function cornerAt([x, y]) {
  const X = Math.round(x / SIDE_X), Y = Math.round(y / SIDE_Y);
  return Math.hypot(x - X * SIDE_X, y - Y * SIDE_Y) <= 0.05 && Y % 3 !== 0 && (X + Y) % 2 === 0 ? [X, Y] : null;
}
// The segment from a to b, if it is exactly one hex side.
function hexSide(a, b) {
  const p = cornerAt(a), q = cornerAt(b);
  if (!p || !q) return null;
  const dx = Math.abs(p[0] - q[0]), dy = Math.abs(p[1] - q[1]);
  if (!((dx === 1 && dy === 1) || (dx === 0 && dy === 2))) return null;
  const ends = [p, q].sort((m, n) => m[0] - n[0] || m[1] - n[1]);
  return { key: ends.join('|'), corners: ends.map(([X, Y]) => [X * SIDE_X, Y * SIDE_Y]) };
}

// The walls with every zigzag of MIN_SIDES or more hex sides along one hex axis made straight. Returns { walls, objects, merged }: the new wall list (a straight
// segment keeps the id of its first wall; short pieces keep it joined to what it met), the objects, where a door standing on a
// run keeps its `edge` and gains a straight `seg`, and the ids of the walls that went into runs. Nothing given is changed; what is not in a run is returned as it
// was: a wall that is not one hex side, one with anything but id, level, a, b and kind (a spell's panel, one with Hit Points), and a side under two kinds or a door.
// `reserved`: ids a new short piece must not take besides those of the walls and objects given (the rest of the map's walls, on other levels: an id is the map's).
export function straightRuns(walls, objects = [], { reserved = [] } = {}) {
  const sides = new Map(), lines = new Map();
  const add = (level, a, b, field, item) => {
    const s = hexSide(a, b);
    if (!s) return;
    const id = `${level}|${s.key}`;
    let side = sides.get(id);
    if (!side) {
      sides.set(id, side = { level, corners: s.corners, walls: [], doors: [] });
      const [p, q] = s.corners, mid = [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2];
      const k = SIDE_X / Math.hypot(q[0] - p[0], q[1] - p[1]), n = [-(q[1] - p[1]) * k, (q[0] - p[0]) * k];
      const cube = (h) => [h.q, h.r, -h.q - h.r];
      const one = cube(HEX.cell(mid[0] + n[0], mid[1] + n[1])), two = cube(HEX.cell(mid[0] - n[0], mid[1] - n[1]));
      AXES.forEach((dir, axis) => {
        if (one[axis] === two[axis]) return;                      // a side lies on two of the three zigzags through it
        const key = `${level}|${axis}|${Math.min(one[axis], two[axis])}`, normal = [-dir[1], dir[0]];
        if (!lines.has(key)) lines.set(key, { dir, normal, off: dot(normal, mid), at: new Map() });
        lines.get(key).at.set(Math.round(dot(dir, mid) / HALF), side);      // neighbours on a zigzag are 2 apart
      });
    }
    side[field].push(item);
  };
  for (const w of walls) if (Object.hasOwn(WALL_KINDS, w.kind) && Object.keys(w).every((f) => ['id', 'level', 'a', 'b', 'kind'].includes(f))) add(w.level, w.a, w.b, 'walls', w);
  for (const o of objects) if (Number.isInteger(o.edge) && !o.seg) add(o.level, ...HEX.edgeSegment(o.at, o.edge), 'doors', o);

  // The longest run first, so that a side two zigzags share at a corner goes with the longer.
  const free = (s) => !s.run && (s.doors.length ? !s.walls.length : s.walls.length > 0 && s.walls.every((w) => w.kind === s.walls[0].kind));
  const ordered = [...lines].sort(([a], [b]) => (a < b ? -1 : 1)).map(([, l]) => ({ ...l, ts: [...l.at.keys()].sort((a, b) => a - b) }));
  const runs = [];
  for (;;) {
    let best = null;
    for (const line of ordered) {
      let ts = [];
      for (const t of line.ts) {
        if (!free(line.at.get(t))) { ts = []; continue; }
        if (ts.length && t - ts.at(-1) !== 2) ts = [];
        ts.push(t);
        if (ts.length >= MIN_SIDES && ts.length > (best?.ts.length ?? 0)) best = { line, ts: [...ts] };
      }
    }
    if (!best) break;
    const { line, ts } = best;
    const run = { ...line, sides: ts.map((t) => line.at.get(t)), from: ts[0] * HALF - HALF };
    run.ends = [run.from, run.from + 2 * HALF * ts.length];
    for (const s of run.sides) s.run = run;
    runs.push(run);
  }
  const point = (run, u) => [tidy(run.dir[0] * u + run.normal[0] * run.off), tidy(run.dir[1] * u + run.normal[1] * run.off)];
  const onto = (run, p) => point(run, dot(run.dir, p));

  // Where runs meet each other or anything else: slide the ends together, or else add short pieces near the corner, which cross no line between centres.
  const corners = new Map();
  for (const run of runs) {
    const n = run.sides.length;
    for (let i = 0; i <= n; i++) {
      const u = run.from + 2 * HALF * i, on = run.sides.slice(Math.max(0, i - 1), i + 1);
      const c = on[0].corners.find((p) => Math.abs(dot(run.dir, p) - u) < 0.01);
      const key = `${on[0].level}|${cornerAt(c)}`;
      if (!corners.has(key)) corners.set(key, { level: on[0].level, c, at: [] });
      corners.get(key).at.push({ run, u, end: i === 0 ? 0 : i === n ? 1 : null, side: on[0] });
    }
  }
  const taken = new Set([...sides.values()].filter((s) => s.run).flatMap((s) => [...s.walls, ...s.doors]));
  const others = [
    ...walls.filter((w) => !taken.has(w)).map((w) => ({ level: w.level, kind: w.kind, seg: [w.a, w.b] })),
    ...objects.filter((o) => !taken.has(o) && objectSegment(o)).map((o) => ({ level: o.level, seg: objectSegment(o) })),
  ];
  const joins = new Map();
  const join = (level, a, b, kind = 'wall') => joins.set(`${level}|${a}|${b}`, { level, a, b, kind });
  for (const { level, c, at } of corners.values()) {
    const touching = others.filter((o) => o.level === level && distToSegment(c, o.seg) <= 0.05);
    const to = at.map((x) => point(x.run, x.u));
    if (!touching.length && to.every((p) => Math.hypot(p[0] - to[0][0], p[1] - to[0][1]) < 0.01)) continue;      // one run, or runs on one line
    if (!touching.length && at.length === 2 && at.some((x) => x.end !== null)) {
      const [a, b] = at.map((x) => x.run), det = a.normal[0] * b.normal[1] - a.normal[1] * b.normal[0];
      if (Math.abs(det) > 1e-6) {
        const X = [(a.off * b.normal[1] - b.off * a.normal[1]) / det, (a.normal[0] * b.off - b.normal[0] * a.off) / det];
        const ends = at.filter((x) => x.end !== null);
        if (ends.every((x) => !x.side.doors.length && Math.abs(dot(x.run.dir, X) - x.u) < SNAP)) {
          for (const x of ends) x.run.ends[x.end] = dot(x.run.dir, X);
          continue;
        }
      }
    }
    // Two runs and nothing else: one piece from line to line. Both its ends are within 0.73 ft of the corner, and no line between centres comes within 1.4 ft of one.
    if (!touching.length && at.length === 2) join(level, to[0], to[1], at[0].side.walls[0]?.kind);
    else for (const [i, x] of at.entries()) join(level, [tidy(c[0]), tidy(c[1])], to[i], touching.find((o) => o.kind)?.kind ?? x.side.walls[0]?.kind);
  }

  const pieces = new Map(), doors = new Map();
  for (const run of runs) {
    const n = run.sides.length, u = (i) => (i === 0 ? run.ends[0] : i === n ? run.ends[1] : run.from + 2 * HALF * i);
    for (let i = 0, j; i < n; i = j) {
      const side = run.sides[i], kind = side.walls[0]?.kind;
      j = i + 1;
      if (!kind) {
        for (const d of side.doors) {
          const [a, b] = HEX.edgeSegment(d.at, d.edge).map((p) => onto(run, p));
          doors.set(d, { ...d, seg: { a, b } });
        }
        continue;
      }
      while (j < n && run.sides[j].walls[0]?.kind === kind) j++;
      const first = side.walls[0];
      pieces.set(first, { id: first.id, level: first.level, a: point(run, u(i)), b: point(run, u(j)), kind });
    }
  }
  const used = new Set([...[...walls, ...objects].map((x) => x.id), ...reserved]);
  let next = 0;
  const freshId = () => { do next++; while (used.has(`j${next}`)); return `j${next}`; };
  return {
    walls: [...walls.flatMap((w) => (pieces.has(w) ? [pieces.get(w)] : taken.has(w) ? [] : [w])), ...[...joins.values()].map((s) => ({ id: freshId(), ...s }))],
    objects: objects.map((o) => doors.get(o) ?? o),
    merged: walls.filter((w) => taken.has(w)).map((w) => w.id),
  };
}
