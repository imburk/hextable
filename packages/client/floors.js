// Floors: what a level's floor looks like, worked out from the map document. Pure: no WebGL, no DOM,
// so Node's test runner can run it. Design: docs/specs/renderer.md, decision 1.
//
// Everything here is in map feet (x east, y south), the same feet walls are traced in. A polygon is a list
// of [x, y] points in increasing angle (clockwise on a y-south page), so the interior is on the left of
// each edge, and every polygon is convex: a hex cut by straight lines stays convex.
//
// The pipeline for one level:
//   1. Every hex a blocking wall passes through is cut by the walls that cross it from side to side.
//   2. A piece that holds its tile's centre is that tile's cell. A piece with no tile of its own (the far
//      side of a wall, or a hex with no tile at all) is given to the floor beside it that it can reach
//      without crossing a wall, or dropped if there is none. That is what makes a diagonal wall a straight
//      floor edge and fills a corridor between two traced walls. Picture only: the rules are unchanged.
//   3. Cells that touch, are at one height, of one terrain and one region, with no wall between, are a patch.
//   4. Every cell edge is looked at across: nothing there (open), a lower floor (drop), a higher one (rise),
//      a wall on the line (wall), or just a different patch at the same height (seam).
//   5. Where the floor ends, the edges are chained into an outline with an inset line for the kerb.
// A wall cuts a piece if it crosses it from side to side (a cap wall across a corridor crosses the strip the two
// side walls leave of a hex). Where walls meet at a point inside a hex (a bend, a corner) each arm's line is
// carried on through the hex too, so the hex falls apart into convex wedges; the wedges the wall does not
// separate are joined again into one patch. A wall that ends in the open inside a hex (a dead end) does not cut.
import { HEX, gridOf, col as cellCol, parse as cellParse } from './shared/grid.js';
import { FT, surfaces, regionAt, under } from './shared/space.js';
import { WALL_KINDS, objectSegment } from './shared/walls.js';

const S3 = Math.sqrt(3);
export const UNIT = S3 / FT;                       // drawing units per foot (the renderer's scale)
export const HEX_RADIUS = FT / S3;                 // centre to corner, feet
export const LIP = 0.25;                           // how wide the kerb along a floor's edge is, feet
const TOL = 0.03;                                  // feet: points closer than this are the same point
const JOIN = 0.25;                                 // feet: a traced wall that stops this short of another still meets it
const MIN_AREA = 0.005;                            // square feet: a smaller piece is a rounding error

const cross2 = (a, b) => a[0] * b[1] - a[1] * b[0];
const sub2 = (a, b) => [a[0] - b[0], a[1] - b[1]];
const dot2 = (a, b) => a[0] * b[0] + a[1] * b[1];
const len2 = (a) => Math.hypot(a[0], a[1]);
const pkey = (p) => `${Math.round(p[0] / TOL)},${Math.round(p[1] / TOL)}`;
export const polyArea = (p) => p.reduce((s, a, i) => s + cross2(a, p[(i + 1) % p.length]), 0) / 2;
const centroid = (p) => [p.reduce((s, a) => s + a[0], 0) / p.length, p.reduce((s, a) => s + a[1], 0) / p.length];

// A cell as a polygon in map feet. Hexes keep floors' own working, not `G.corners`: the interface writes its angles as (π/180)(30 + 60i)
// (as sight.js does), these as π/6 + kπ/3, which differ in the last bit for about one coordinate in ten (up to 1.4e-14 feet). The
// floors are clipped against those corners and against each other's, so a hex map is cut exactly as it was (the pixel run of S9a
// holds). A square's corners are ±2.5 feet from its centre, exact in floating point, so squares take `G.corners` as it is.
export function hexPoly(h, G = HEX) {
  if (G.kind !== 'hex') return G.corners(h);
  const [cx, cy] = G.center(h);
  return [0, 1, 2, 3, 4, 5].map((k) => { const a = Math.PI / 6 + (k * Math.PI) / 3; return [cx + HEX_RADIUS * Math.cos(a), cy + HEX_RADIUS * Math.sin(a)]; });
}
// The cell a point in map feet is in. For hexes not `G.cell`: that is fromWorld(x, y, 5/√3), a different float path from this one
// (x·UNIT, y·UNIT), and the two disagree on about 1 point in 170 near cell edges, where floors asks (cut lines run along hex sides).
// Kept as it was. A square is `G.cell`: round(x / 5), round(y / 5).
export const hexAt = (x, y, G = HEX) => (G.kind === 'hex' ? G.fromWorld(x * UNIT, y * UNIT) : G.cell(x, y));

const tidy = (poly) => {                            // drop repeated points
  const out = [];
  for (const p of poly) if (!out.length || len2(sub2(p, out[out.length - 1])) > 1e-7) out.push(p);
  if (out.length > 1 && len2(sub2(out[0], out[out.length - 1])) <= 1e-7) out.pop();
  return out;
};
// Cut a convex polygon by the line through p along d. Returns [left, right]: left is where cross(d, v - p) > 0.
export function splitPoly(poly, p, d) {
  const u = [d[0] / len2(d), d[1] / len2(d)], L = [], R = [], n = poly.length;
  const s = poly.map((v) => cross2(u, sub2(v, p)));
  for (let i = 0; i < n; i++) {
    const a = poly[i], b = poly[(i + 1) % n], sa = s[i], sb = s[(i + 1) % n];
    if (sa >= -1e-9) L.push(a);
    if (sa <= 1e-9) R.push(a);
    if ((sa > 1e-9 && sb < -1e-9) || (sa < -1e-9 && sb > 1e-9)) { const t = sa / (sa - sb), x = [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]; L.push(x); R.push(x); }
  }
  const ok = (q) => { q = tidy(q); return q.length >= 3 && polyArea(q) > MIN_AREA ? q : null; };
  return [ok(L), ok(R)];
}
// A convex polygon cut down to what lies inside another (both in the same orientation).
export function clipConvex(subject, clip) {
  let out = subject;
  for (let i = 0; i < clip.length && out; i++) {
    const a = clip[i], b = clip[(i + 1) % clip.length];
    out = splitPoly(out, a, sub2(b, a))[0];
  }
  return out;
}

// ---------- walls that stop feet ----------
// The straight lines that cut floors on a level: walls that stop movement, and the frame line of every door
// (shut or open). Lines that meet end to end along one straight line are joined into one, so a wall traced
// in pieces still crosses a hex from side to side.
function cutLines(map, levelId) {
  const segs = [];
  for (const w of map.walls) if (w.level === levelId && WALL_KINDS[w.kind]?.move) segs.push([w.a, w.b]);
  for (const o of map.objects) if (o.level === levelId) { const s = objectSegment(o, gridOf(map)); if (s) segs.push([s[0], s[1]]); }
  let changed = true;
  while (changed && segs.length > 1) {
    changed = false;
    const ends = new Map();
    segs.forEach((s, i) => { for (const e of [0, 1]) { const k = pkey(s[e]); if (!ends.has(k)) ends.set(k, []); ends.get(k).push([i, e]); } });
    for (const list of ends.values()) {
      if (list.length !== 2 || list[0][0] === list[1][0]) continue;
      const [[i, ei], [j, ej]] = list, a = segs[i], b = segs[j], far1 = a[1 - ei], far2 = b[1 - ej], mid = a[ei];
      const d1 = sub2(mid, far1), d2 = sub2(far2, mid);
      if (Math.abs(cross2(d1, d2)) > 1e-3 * len2(d1) * len2(d2) || dot2(d1, d2) <= 0) continue;
      segs[i] = [far1, far2]; segs.splice(j, 1); changed = true; break;
    }
  }
  return segs;
}
// A grid of lines for "is there a wall near this point" and "which walls are near this hex".
class LineIndex {
  constructor(segs, cell = 10) {
    this.segs = segs; this.cell = cell; this.at = new Map();
    segs.forEach((s, i) => {
      const x0 = Math.min(s[0][0], s[1][0]) - 3, x1 = Math.max(s[0][0], s[1][0]) + 3, y0 = Math.min(s[0][1], s[1][1]) - 3, y1 = Math.max(s[0][1], s[1][1]) + 3;
      for (let gx = Math.floor(x0 / cell); gx <= Math.floor(x1 / cell); gx++) for (let gy = Math.floor(y0 / cell); gy <= Math.floor(y1 / cell); gy++) {
        const k = `${gx},${gy}`; if (!this.at.has(k)) this.at.set(k, []); this.at.get(k).push(i);
      }
    });
  }
  near(p) { return this.at.get(`${Math.floor(p[0] / this.cell)},${Math.floor(p[1] / this.cell)}`) ?? []; }
  onLine(p, tol = 0.06) { return this.near(p).some((i) => distToSeg(p, this.segs[i]) <= tol); }
}
function distToSeg(p, [a, b]) {
  const d = sub2(b, a), l = dot2(d, d), t = l ? Math.max(0, Math.min(1, dot2(sub2(p, a), d) / l)) : 0;
  return len2(sub2(p, [a[0] + d[0] * t, a[1] + d[1] * t]));
}
// Where two or more of the lines end at one point (a bend or a corner): for each line there, the line carried
// on through the point. [{ at, d }]. A line that ends on the side of another (a T) is not one: the other cuts first.
function bends(lines) {
  const out = [];
  lines.forEach((s, i) => {
    for (const e of [0, 1]) {
      const at = s[e];
      if (lines.some((t, j) => j !== i && (len2(sub2(t[0], at)) <= JOIN || len2(sub2(t[1], at)) <= JOIN))) out.push({ at, d: sub2(s[1], s[0]) });
    }
  });
  return out;
}
// Put a point into a polygon's edge if it lies on one (and is not already a corner).
function withPoint(poly, p) {
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i], b = poly[(i + 1) % poly.length];
    if (len2(sub2(p, a)) <= TOL || len2(sub2(p, b)) <= TOL) return poly;
    if (distToSeg(p, [a, b]) <= TOL) return [...poly.slice(0, i + 1), p, ...poly.slice(i + 1)];
  }
  return poly;
}
// Does the line a-b cross the convex polygon from side to side: through its inside, with both ends outside or on its edge?
function crossesFully(poly, a, b, slack = TOL) {
  const d = sub2(b, a), l = len2(d); if (!l) return false;
  const parts = splitPoly(poly, a, d); if (!parts[0] || !parts[1]) return false;
  const t = (p) => dot2(sub2(p, a), d) / (l * l), s = poly.map((v) => cross2([d[0] / l, d[1] / l], sub2(v, a)));
  let lo = Infinity, hi = -Infinity;
  const see = (p) => { const x = t(p); lo = Math.min(lo, x); hi = Math.max(hi, x); };
  for (let i = 0; i < poly.length; i++) {
    const p = poly[i], q = poly[(i + 1) % poly.length], sp = s[i], sq = s[(i + 1) % poly.length];
    if (Math.abs(sp) <= 1e-9) see(p);
    if ((sp > 1e-9 && sq < -1e-9) || (sp < -1e-9 && sq > 1e-9)) { const k = sp / (sp - sq); see([p[0] + (q[0] - p[0]) * k, p[1] + (q[1] - p[1]) * k]); }
  }
  const e = slack / l;
  return lo >= -e && hi <= 1 + e;
}

// ---------- floors ----------
// Which levels get this treatment: those with walls or regions. The rest (the valley) stay as they were drawn.
export const roomLevels = (map) => map.levels.filter((l) => map.walls.some((w) => w.level === l.id) || map.regions.some((r) => r.level === l.id)).map((l) => l.id);

// The floors of a map: { levels: [{ id, z, patches, walls, posts }] }, for `levels` (ids; default: roomLevels).
//   patch: { id, level, region, terrain, z, lift, top, lowest, cells, outline }
//     z is level.z + tile.h in feet; `top` adds the tile's drawn lift (a drawing detail), in feet, so two cells
//     with the same `top` are at one drawn height.
//   cell: { hex: the tile it is drawn as ("q,r"), at: the hex it lies in, fill: true if it is picture only (not
//     a hex anyone can stand in), poly }
//   outline edge: { a, b, kind: 'open' | 'drop' | 'rise' | 'wall' | 'seam', hex, lowest, toTop (for drop), ia, ib }
//     ia and ib are a and b moved in by LIP, mitred along the chain; only open and drop edges have them.
//   `caves`: ids of levels drawn as caves (see caveOf): their rock tiles are not floor, so the floor is the open tiles only.
export function buildFloors(map, { levels, caves = [] } = {}) {
  const ids = levels ?? roomLevels(map);
  return { levels: ids.map((id) => map.levels.find((l) => l.id === id)).filter(Boolean).map((l) => floorOfLevel(map, l, caves.includes(l.id))) };
}

function floorOfLevel(map, level, cave = false) {
  const G = gridOf(map);
  const tiles = cave ? Object.fromEntries(Object.entries(level.tiles).filter(([, t]) => t.t !== 'rock')) : level.tiles;
  const lines = cutLines(map, level.id), index = new LineIndex(lines);
  // Hexes a cutting line passes close to, with the lines near each.
  const near = new Map();
  lines.forEach((s, i) => {
    const len = len2(sub2(s[1], s[0])), steps = Math.max(1, Math.ceil(len / 1.5));
    for (let k = 0; k <= steps; k++) {
      const x = s[0][0] + ((s[1][0] - s[0][0]) * k) / steps, y = s[0][1] + ((s[1][1] - s[0][1]) * k) / steps, c = hexAt(x, y, G);
      for (const h of [c, ...G.neighbors(c)]) { const key = cellCol(h); if (!near.has(key)) near.set(key, new Set()); near.get(key).add(i); }
    }
  });
  // Bends and corners: the lines there, carried on through the point, also cut the hexes it lies in.
  const carry = bends(lines), carryNear = new Map();
  carry.forEach((c, i) => { const h = hexAt(c.at[0], c.at[1], G); for (const n of [h, ...G.neighbors(h)]) { const key = cellCol(n); if (!carryNear.has(key)) carryNear.set(key, []); carryNear.get(key).push(i); } });
  // 1. Pieces.
  const pieces = [];                                       // { at, poly, owner (tile key or null), own (the piece that holds the tile's centre) }
  const byAt = new Map();
  const add = (p) => { pieces.push(p); if (!byAt.has(p.at)) byAt.set(p.at, []); byAt.get(p.at).push(p); };
  for (const k of new Set([...Object.keys(tiles), ...near.keys(), ...carryNear.keys()])) {
    const h = cellParse(k), tile = tiles[k], mine = near.get(k) ?? [], ext = (carryNear.get(k) ?? []).map((i) => carry[i]);
    // Cut the hex by every wall that crosses a piece from side to side (a piece is what is left after the cuts so far),
    // and by the carried-on lines of bends inside a piece, until nothing more cuts.
    const todo = [hexPoly(h, G)], parts = [];
    while (todo.length) {
      const poly = todo.pop();
      let cut = null;
      for (const i of mine) {
        const [a, b] = lines[i];
        if (!crossesFully(poly, a, b, JOIN)) continue;
        const [l, r] = splitPoly(poly, a, sub2(b, a)); if (l && r) { cut = [l, r]; break; }
      }
      if (!cut) for (const e of ext) {
        if (!(poly.some((v) => len2(sub2(v, e.at)) <= TOL) || inside(poly, e.at) || poly.some((v, j) => distToSeg(e.at, [v, poly[(j + 1) % poly.length]]) <= TOL))) continue;
        const [l, r] = splitPoly(poly, e.at, e.d); if (l && r) { cut = [l, r]; break; }
      }
      if (cut) todo.push(cut[1], cut[0]); else parts.push(poly);
    }
    if (!tile && parts.length < 2) continue;               // no floor, and no wall to fill it up to
    const c = G.center(h);
    let own = null;
    if (tile) { own = parts.find((p) => inside(p, c)) ?? parts.reduce((m, p) => (polyArea(p) > polyArea(m) ? p : m)); }
    for (const part of parts) {
      let poly = part;
      for (const e of ext) poly = withPoint(poly, e.at);   // so a wall that stops half way along a cut line splits its edge there
      add({ at: k, poly, owner: tile && part === own ? k : null });
    }
  }
  // Contacts: where two pieces' edges lie along one another (they are opposite ways round), and whether a wall is on the line.
  const contacts = new Map(pieces.map((p) => [p, []]));
  for (const p of pieces) {
    const around = [p.at, ...G.neighbors(cellParse(p.at)).map(cellCol)];
    const others = around.flatMap((k) => byAt.get(k) ?? []).filter((o) => o !== p);
    for (let i = 0; i < p.poly.length; i++) {
      const a = p.poly[i], b = p.poly[(i + 1) % p.poly.length], d = sub2(b, a), l = len2(d);
      for (const o of others) for (let j = 0; j < o.poly.length; j++) {
        const r = o.poly[j], s = o.poly[(j + 1) % o.poly.length];
        if (dot2(d, sub2(s, r)) >= 0 || distToLine(r, a, d, l) > TOL || distToLine(s, a, d, l) > TOL) continue;
        const t0 = dot2(sub2(s, a), d) / l, t1 = dot2(sub2(r, a), d) / l, lo = Math.max(0, t0), hi = Math.min(l, t1);
        if (hi - lo <= TOL) continue;
        const mid = [a[0] + (d[0] / l) * ((lo + hi) / 2), a[1] + (d[1] / l) * ((lo + hi) / 2)];
        contacts.get(p).push({ edge: i, other: o, lo, hi, len: hi - lo, wall: index.onLine(mid) });
      }
    }
  }
  // 2. A piece with no floor of its own takes the floor it reaches without crossing a wall (the longest shared border first).
  // #2331: only a floor of its own hex or the next. The fill is a hex made up to a wall: handed on from fill to fill, a stair's top step was laid all round the outside of a tower, over the steps below it.
  const byIt = (owner, at) => owner === at || G.neighbors(cellParse(at)).some((n) => cellCol(n) === owner);
  for (let moved = true; moved;) {
    moved = false;
    for (const p of pieces) {
      if (p.owner) continue;
      let best = null;
      for (const c of contacts.get(p)) if (!c.wall && c.other.owner && byIt(c.other.owner, p.at) && (!best || c.len > best.len)) best = c;
      if (best) { p.owner = best.other.owner; moved = true; }
    }
  }
  const live = pieces.filter((p) => p.owner);
  const cells = live.map((p, n) => {
    const tile = tiles[p.owner], z = level.z + (tile.h ?? 0), region = regionAt(map, level.id, cellParse(p.owner))?.id ?? null;
    return { n, hex: p.owner, at: p.at, fill: p.at !== p.owner, poly: p.poly, z, lift: tile.lift, top: z + (tile.lift ?? 0.6) / UNIT, terrain: tile.t, region, piece: p };
  });
  const cellOf = new Map(cells.map((c) => [c.piece, c]));
  const lowestAt = new Map();
  const lowest = (key) => { if (!lowestAt.has(key)) lowestAt.set(key, surfaces(map, cellParse(key))[0]?.level === level); return lowestAt.get(key); };
  // 3 and 4. Across every edge: what is there, and which cells are one patch.
  const parent = cells.map((_, i) => i), find = (i) => { while (parent[i] !== i) { parent[i] = parent[parent[i]]; i = parent[i]; } return i; };
  const edges = new Map(cells.map((c) => [c, []])), rooms = [];
  for (const c of cells) {
    const poly = c.poly, found = contacts.get(c.piece).filter((x) => cellOf.has(x.other));
    for (let i = 0; i < poly.length; i++) {
      const a = poly[i], b = poly[(i + 1) % poly.length], l = len2(sub2(b, a)), u = [(b[0] - a[0]) / l, (b[1] - a[1]) / l];
      const along = found.filter((x) => x.edge === i).sort((x, y) => x.lo - y.lo);
      let at = 0;
      const emit = (lo, hi, other, wall) => {
        if (hi - lo <= TOL) return;
        const p = [a[0] + u[0] * lo, a[1] + u[1] * lo], q = [a[0] + u[0] * hi, a[1] + u[1] * hi], o = other && cellOf.get(other);
        let kind = 'open';
        if (o) {
          if (Math.abs(o.top - c.top) > 1e-6) kind = o.top < c.top ? 'drop' : 'rise';
          else if (wall) kind = 'wall';
          else if (o.terrain !== c.terrain || o.region !== c.region) kind = 'seam';
          else kind = 'inner';
        }
        if (kind === 'inner') { if (cellOf.get(other).n > c.n) parent[find(c.n)] = find(o.n); return; }
        if (o && !wall) rooms.push([c.n, o.n]);       // B4: a step, a seam or a dais is inside one room; only a wall or a door parts two
        edges.get(c).push({ a: p, b: q, kind, hex: c.hex, lowest: lowest(c.hex), ...(kind === 'drop' && { toTop: o.top }) });
      };
      for (const x of along) { emit(at, x.lo, null); emit(x.lo, x.hi, x.other, x.wall); at = Math.max(at, x.hi); }
      emit(at, l, null);
    }
  }
  // 5. Patches, with their outlines.
  // A room (buildings-look.md, Decision 2): patches joined across anything but a wall or a door's line.
  const rpar = new Map(), rfind = (x) => { while (rpar.has(x)) x = rpar.get(x); return x; };
  for (const [x, y] of rooms) { const a = rfind(find(x)), b = rfind(find(y)); if (a !== b) rpar.set(a, b); }
  const roomIds = new Map(), roomName = (n) => { const r = rfind(find(n)); if (!roomIds.has(r)) roomIds.set(r, `${level.id}:r${roomIds.size}`); return roomIds.get(r); };
  const groups = new Map();
  for (const c of cells) { const r = find(c.n); if (!groups.has(r)) groups.set(r, []); groups.get(r).push(c); }
  const patches = [...groups.values()].map((list) => ({ list, first: list.map((c) => c.hex).sort()[0] })).sort((x, y) => (x.first < y.first ? -1 : x.first > y.first ? 1 : 0)).map(({ list }, i) => {
    const c0 = list[0], outline = list.flatMap((c) => edges.get(c));
    inset(outline);
    return { id: `${level.id}:${i}`, room: roomName(c0.n), level: level.id, region: c0.region, terrain: c0.terrain, z: c0.z, lift: c0.lift, top: c0.top, lowest: list.some((c) => c.lowest), cells: list.map(({ hex, at, fill, poly }) => ({ hex, at, fill, poly })), outline };
  });
  const walls = faces(map, level, patches), runs = runsOf(map, level, walls);
  return { id: level.id, z: level.z, patches, walls, runs, posts: posts(map, level, runs.interior) };
}
const inside = (poly, p) => poly.every((a, i) => cross2(sub2(poly[(i + 1) % poly.length], a), sub2(p, a)) >= -1e-9);
const distToLine = (p, a, d, l) => Math.abs(cross2(d, sub2(p, a))) / l;

// The kerb: for the open and drop edges of one patch, chain them end to start and move each point in by LIP,
// mitred where two edges meet, so the strip along a floor's edge closes at corners.
function inset(outline) {
  const drawn = outline.filter((e) => e.kind === 'open' || e.kind === 'drop');
  const norm = (e) => { const d = sub2(e.b, e.a), l = len2(d); return [-d[1] / l, d[0] / l]; };            // inward: the floor is on the left
  const startsAt = new Map(drawn.map((e) => [pkey(e.a), e])), endsAt = new Map(drawn.map((e) => [pkey(e.b), e]));
  const at = (e, p, other) => {
    const n = norm(e);
    if (!other) return [p[0] + n[0] * LIP, p[1] + n[1] * LIP];
    const m = norm(other), k = 1 + dot2(n, m);
    if (k < 0.3) return [p[0] + n[0] * LIP, p[1] + n[1] * LIP];                  // a sharp turn: do not let the point shoot off
    return [p[0] + ((n[0] + m[0]) / k) * LIP, p[1] + ((n[1] + m[1]) / k) * LIP];
  };
  for (const e of drawn) { e.ia = at(e, e.a, endsAt.get(pkey(e.a))); e.ib = at(e, e.b, startsAt.get(pkey(e.b))); }
}

// The ring of a hex, `k` of the way out, cut up for a cell: { inner, rim }. The floor is `inner` in one colour,
// and `rim` is the strips of the hex's border in the grid's colour (a thin line round every hex). A cell that is
// only a piece of picture (fill) has no rim; with k >= 1 the grid is not drawn at all.
export function cellParts(cell, k, G = HEX) {
  if (cell.fill || k >= 1) return { inner: cell.poly, rim: [] };
  const h = cellParse(cell.at), c = G.center(h), hex = hexPoly(h, G), small = hex.map((p) => [c[0] + (p[0] - c[0]) * k, c[1] + (p[1] - c[1]) * k]);
  const rim = [];
  for (let i = 0; i < hex.length; i++) {
    const n = (i + 1) % hex.length, strip = clipConvex([hex[i], hex[n], small[n], small[i]], cell.poly);
    if (strip) rim.push(strip);
  }
  return { inner: clipConvex(cell.poly, small), rim };
}

// ---------- walls: posts, faces, cut-aways ----------
// A post stands where wall segments meet, so that corners close: where two ends meet, or an end meets the
// side of another wall. { at: [x, y], kind: the tallest kind meeting there, kinds, keys: the `key` of each wall face that meets there }
const TALL = { wall: 3, curtain: 3, window: 2, rail: 1 };
function posts(map, level, interior = new Set()) {
  const ws = map.walls.filter((w) => w.level === level.id && WALL_KINDS[w.kind]);
  const ends = new Map();
  ws.forEach((w, i) => { for (const p of [w.a, w.b]) { const k = pkey(p); if (!ends.has(k)) ends.set(k, { at: p, ids: new Set(), kinds: new Set() }); const e = ends.get(k); e.ids.add(i); e.kinds.add(w.kind); } });
  const out = [];
  for (const e of ends.values()) {
    const ids = new Set(e.ids), kinds = new Set(e.kinds);
    ws.forEach((w, i) => { if (!ids.has(i) && distToSeg(e.at, [w.a, w.b]) <= TOL) { ids.add(i); kinds.add(w.kind); } });       // an end on the side of another
    if (ids.size < 2 || (ids.size === 2 && interior.has(pkey(e.at)))) continue;       // a joint inside one run (a zigzag's) is closed by mitring its faces, with no post
    const list = [...kinds].sort((x, y) => TALL[y] - TALL[x]);
    out.push({ at: e.at, kind: list[0], kinds: list, keys: [...ids].sort((x, y) => x - y).map((i) => `w:${ws[i].id}`) });
  }
  return out.sort((a, b) => a.at[0] - b.at[0] || a.at[1] - b.at[1]);
}
// Every drawn wall segment, and every door's line, as data for the cut-away: where it is, which way it faces, and whether there is floor
// on each side of it. n is the left-hand unit normal of a to b; floor.left and floor.right say if a point just off each side is floor.
function faces(map, level, patches) {
  const G = gridOf(map), cellsAt = new Map();
  for (const p of patches) for (const c of p.cells) { if (!cellsAt.has(c.at)) cellsAt.set(c.at, []); cellsAt.get(c.at).push([c, p]); }
  const roomAt = (pt) => { const h = hexAt(pt[0], pt[1], G); for (const n of [h, ...G.neighbors(h)]) for (const [c, p] of cellsAt.get(cellCol(n)) ?? []) if (inside(c.poly, pt)) return p.room; return null; };
  const one = (key, id, kind, a, b) => {
    const d = sub2(b, a), l = len2(d) || 1, n = [-d[1] / l, d[0] / l], mid = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2], off = 0.75;
    const room = { left: roomAt([mid[0] + n[0] * off, mid[1] + n[1] * off]), right: roomAt([mid[0] - n[0] * off, mid[1] - n[1] * off]) };
    return { key, id, kind, a, b, mid, n, floor: { left: room.left !== null, right: room.right !== null }, room };
  };
  const out = map.walls.filter((w) => w.level === level.id && WALL_KINDS[w.kind]).map((w) => one(`w:${w.id}`, w.id, w.kind, w.a, w.b));
  for (const o of map.objects) if (o.level === level.id) { const s = objectSegment(o, G); if (s) out.push({ ...one(`o:${o.id}`, o.id, 'door', s[0], s[1]), object: true }); }     // a door or a portcullis lies in a wall and is lowered with it
  return out;
}

// ---------- runs (buildings-look.md, Decisions 1 and 2: B3, B4) ----------
// A run is a wall as a person sees it: a chain of wall faces (and the doors in them) joined end to end, cut where it turns a corner. A wall
// straightened by `straightRuns` (walls.js) is one face; a wall traced along hex sides is a zigzag of faces at 60 degrees to each other, and
// is one run by its overall direction: the chain stays one run while every joint of it lies within RUN_BEND of the line from its first
// point to its last (a zigzag along a hex axis strays 1.44 ft, one square across a row 2.5 ft; a corner with arms a hex long strays more).
// Rails stand low and are no run. { runs: [run], interior: Set of point keys where two faces of one run meet (no post stands there) }.
//   run: { id, level, keys (the faces' keys), pts (the chain's points), a, b (its ends), mid, n (left normal of a to b), len,
//          floor: { left, right }, rooms: { left: [room ids], right: [...] }, outer: floor on one side and none on the other, sky: nothing over it }
//   Each face of a run gains `run` (the run's id), `next` (the key of the face of the run met at each end, or null) and `join`: [at a, at b], the tangent of half the turn to the next face of the run at that
//   end, or null where the run ends (the drawing lengthens a face by its half-width times that, so a zigzag closes with no post at its joints).
export const RUN_BEND = 2.6;
function runsOf(map, level, faces) {
  const G = gridOf(map), skyAt = (pt) => { const h = hexAt(pt[0], pt[1], G); return !map.levels.some((lv) => lv.z > level.z + ROOF_CLEAR && [h, ...G.neighbors(h)].some((c) => lv.tiles[cellCol(c)])); };
  for (const f of faces) if (f.kind === 'rail') {       // a rail is no run, but a parapet: floor on one side, open air beyond and above
    f.outer = f.floor.left !== f.floor.right;
    f.sky = skyAt([f.mid[0] + f.n[0] * (f.floor.left ? -2 : 2), f.mid[1] + f.n[1] * (f.floor.left ? -2 : 2)]);
  }
  const segs = faces.filter((f) => f.kind !== 'rail'), nodes = new Map();
  segs.forEach((f, i) => { for (const e of [0, 1]) { const p = e ? f.b : f.a, k = pkey(p); if (!nodes.has(k)) nodes.set(k, { p, at: [] }); nodes.get(k).at.push([i, e]); } });
  const used = new Set(), chains = [];
  const walk = (i, e) => {                                   // from end e of face i, on through every point two faces share
    const list = [i], pts = [e ? segs[i].b : segs[i].a, e ? segs[i].a : segs[i].b];
    used.add(i);
    for (;;) {
      const nd = nodes.get(pkey(pts.at(-1)));
      if (nd.at.length !== 2) break;
      const nx = nd.at.find(([j]) => j !== list.at(-1));
      if (!nx || used.has(nx[0])) break;
      used.add(nx[0]); list.push(nx[0]); pts.push(nx[1] ? segs[nx[0]].a : segs[nx[0]].b);
    }
    return { list, pts };
  };
  for (const nd of [...nodes.values()].sort((x, y) => x.p[0] - y.p[0] || x.p[1] - y.p[1])) if (nd.at.length !== 2) for (const [i, e] of nd.at) if (!used.has(i)) chains.push(walk(i, e));
  segs.forEach((_, i) => {                                   // what is left is closed loops: start one at the point farthest from its middle, a corner
    if (used.has(i)) return;
    const loop = walk(i, 0), c = centroid(loop.pts.slice(0, -1));
    let far = 0; loop.pts.slice(0, -1).forEach((p, k) => { if (len2(sub2(p, c)) > len2(sub2(loop.pts[far], c)) + 1e-9) far = k; });
    const n = loop.list.length, list = [...loop.list.slice(far), ...loop.list.slice(0, far)], pts = [...loop.pts.slice(far, n), ...loop.pts.slice(0, far + 1)];
    chains.push({ list, pts });
  });
  const runs = [], interior = new Set();
  const stray = (pts, i, j) => { let k = -1, d = RUN_BEND; for (let m = i + 1; m < j; m++) { const x = distToSeg(pts[m], [pts[i], pts[j]]); if (x > d) { d = x; k = m; } } return k; };
  for (const { list, pts } of chains) {
    const cuts = [0, pts.length - 1], split = (i, j) => { const k = stray(pts, i, j); if (k > 0) { cuts.push(k); split(i, k); split(k, j); } };
    split(0, pts.length - 1);
    cuts.sort((x, y) => x - y);
    for (let r = 0; r + 1 < cuts.length; r++) {
      const i = cuts[r], j = cuts[r + 1], members = list.slice(i, j).map((m) => segs[m]), own = pts.slice(i, j + 1);
      const a = own[0], b = own.at(-1), d = sub2(b, a), l = len2(d) || 1, n = [-d[1] / l, d[0] / l];
      const run = { id: `${level.id}:${runs.length}`, level: level.id, keys: members.map((f) => f.key), pts: own, a, b, mid: [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2], n, len: l, floor: { left: false, right: false }, rooms: { left: [], right: [] } };
      const mitred = (m) => members[m - 1].kind === members[m].kind && members[m].kind !== 'door' && members[m].kind !== 'window';       // a joint closed by mitring: two faces of one kind, not a door or a window (they have ends of their own)
      members.forEach((f, m) => {
        const same = dot2(f.n, n) >= 0, L = same ? 'left' : 'right', R = same ? 'right' : 'left';
        if (f.room[L] !== null) { run.floor.left = true; if (!run.rooms.left.includes(f.room[L])) run.rooms.left.push(f.room[L]); }
        if (f.room[R] !== null) { run.floor.right = true; if (!run.rooms.right.includes(f.room[R])) run.rooms.right.push(f.room[R]); }
        f.run = run.id;
        // The turn to the next face of the run at each end of this one.
        const u = sub2(own[m + 1], own[m]), turn = (v) => Math.tan(Math.acos(Math.max(-1, Math.min(1, dot2(u, v) / ((len2(u) * len2(v)) || 1)))) / 2);
        const at = (p) => {
          if (m > 0 && len2(sub2(own[m], p)) <= TOL) return mitred(m) ? turn(sub2(own[m], own[m - 1])) : null;
          if (m < members.length - 1 && len2(sub2(own[m + 1], p)) <= TOL) return mitred(m + 1) ? turn(sub2(own[m + 2], own[m + 1])) : null;
          return null;
        };
        f.join = [at(f.a), at(f.b)];
        const by = (p) => (m > 0 && len2(sub2(own[m], p)) <= TOL ? members[m - 1].key : m < members.length - 1 && len2(sub2(own[m + 1], p)) <= TOL ? members[m + 1].key : null);
        f.next = [by(f.a), by(f.b)];       // the face of the run met at each end (the drawing closes an end whose neighbour is drawn otherwise)
      });
      for (let m = 1; m < own.length - 1; m++) if (mitred(m)) interior.add(pkey(own[m]));
      run.outer = run.floor.left !== run.floor.right;
      run.sky = skyAt([run.mid[0] + n[0] * (run.floor.left ? -2 : 2), run.mid[1] + n[1] * (run.floor.left ? -2 : 2)]);
      runs.push(run);
    }
  }
  return Object.assign(runs, { interior });
}
// Which wall faces to lower, seen from a camera that is `toCam` away from what it follows (a unit vector on the
// ground, map feet). A wall is cut away when it stands between the camera and a room: the camera is on one side
// and there is floor on the other. A wall seen nearly edge on (the side walls of a room, or one facet of a wall
// traced along hex edges) is cut if there is floor beside it at all, so it does not stand up in the middle of a
// low run. Returns a Set of indexes into `faces`.
// A wall with floor on both sides (a partition) counts as such a wall whichever side the camera is on.
export function cutaway(faces, toCam, edgeOn = 0.2) {
  const out = new Set();
  faces.forEach((f, i) => {
    const s = dot2(f.n, toCam);
    if (Math.abs(s) < edgeOn) { if (f.floor.left || f.floor.right) out.add(i); return; }
    const far = s > 0 ? f.floor.right : f.floor.left;
    if (far) out.add(i);
  });
  return out;
}

// The cut-away by run (buildings-look.md, Decision 2, B4). Whether one run is cut for a camera turned by `yaw` (toCam = [sin yaw, cos yaw]):
//   look.room set (the room the selected creature stands in): a run of that room is cut when the room is on its far side from the camera (its
//     outward normal points to the camera; a run with the room on both sides always); any other run is cut when it crosses the band from the
//     room to the camera: a strip `width` feet either side of the line from the room's middle (`centre`) toward the camera, `reach` feet long,
//     on the room's own level (`level`; a storey below is under its floor, one above is lifted away by the ceiling), or the narrower band
//     (HERO_BAND) from the creature itself (`pos`), which a big room's middle may be far from. A run of the room facing away from the camera
//     with another room beyond it is cut too when it crosses the creature's band (it stands between the camera and the creature).
//   no room: the rule as it was, a run at a time: a run with floor on its far side is cut; seen within EDGE_ON of edge on, one with floor beside it.
// Each of these is cut over one span of the turn, so a run changes at most twice in a whole turn of the camera.
const EDGE_ON = 0.2;
export const HERO_BAND = 4;                         // feet either side of the line from the selected creature to the camera
// Does the run cross the band `w` feet either side of the line from `c` toward the camera, `reach` feet long?
function inBand(run, toCam, c, w, reach) {
  const steps = Math.max(1, Math.ceil(run.len / 1.5));
  for (let k = 0; k <= steps; k++) {
    const p = [run.a[0] + ((run.b[0] - run.a[0]) * k) / steps - c[0], run.a[1] + ((run.b[1] - run.a[1]) * k) / steps - c[1]], d = len2(p);
    if (d > reach) continue;
    if (d <= w ? dot2(p, toCam) > 0 : dot2(p, toCam) / d > Math.sqrt(1 - (w / d) ** 2)) return true;
  }
  return false;
}
export function runCut(run, yaw, look = null) {
  const toCam = [Math.sin(yaw), Math.cos(yaw)];
  if (!look?.room) {
    const s = dot2(run.n, toCam);
    if (Math.abs(s) < EDGE_ON) return run.floor.left || run.floor.right;
    return s > 0 ? run.floor.right : run.floor.left;
  }
  const L = run.rooms.left.includes(look.room), R = run.rooms.right.includes(look.room), reach = look.reach ?? 60;
  const hero = () => !!look.pos && inBand(run, toCam, look.pos, HERO_BAND, reach);
  if (L && R) return true;
  if (L || R) {
    if (dot2(run.n, toCam) * (L ? -1 : 1) > 0) return true;
    return (L ? run.rooms.right : run.rooms.left).length > 0 && hero();       // facing away, but another room beyond it lies between the camera and the creature (a hut on open ground, a chamber in a ring)
  }
  if (look.level && run.level !== look.level) return false;       // another storey: under the room's floor, or lifted away above it
  return inBand(run, toCam, look.centre, look.width ?? 10, reach) || hero();
}
// The runs cut for a camera turned by `yaw`, with hysteresis: a run is cut as soon as the rule says so, and a run cut in `prev` (a Map of run id ->
// cut, from the last call for the same room; null for none) stands again only when the rule says so all through HYSTERESIS either side of `yaw`,
// so it stands only once the camera has turned that far past where it would flip. `opened(run)` (#2032) says whether a run may be cut at all. Returns
// { cut: Set of run ids, keys: Set of the faces' keys in them, state: the Map to pass as `prev` next time }.
// The rule is read at the camera's yaw rounded to CUT_STEP, so the runs that flip in one turn flip together at a few angles and the walls are
// rebuilt a few times a turn, not at every run's own angle; the window is widened by half a step, so a run still changes only once the camera
// is HYSTERESIS past its angle (and at most HYSTERESIS + CUT_STEP past it).
export const HYSTERESIS = (10 * Math.PI) / 180, CUT_STEP = (10 * Math.PI) / 180;
export function cutRuns(runs, yawIn, look = null, prev = null, opened = null) {
  const cut = new Set(), keys = new Set(), state = new Map(), yaw = Math.round(yawIn / CUT_STEP) * CUT_STEP;
  for (const run of runs) {
    if (opened && !opened(run)) continue;
    // Cut at once when the rule says so; once cut, it stands up again only when the rule says so all through the window either side, so even a
    // run cut over a narrow span of the turn is cut, and none flickers.
    const h = HYSTERESIS + CUT_STEP / 2, on = runCut(run, yaw, look) || (prev?.get(run.id) === true && (runCut(run, yaw - h, look) || runCut(run, yaw + h, look)));
    state.set(run.id, on);
    if (on) { cut.add(run.id); for (const k of run.keys) keys.add(k); }
  }
  return { cut, keys, state };
}
// The room a creature at `pos` stands in, from the floors (buildFloors' levels), as `look` for runCut: { room, level, centre, width }, or null.
// centre is the middle of the room's floor; width how far its floor reaches from there (at most 25 ft).
export function roomLook(map, floorLevels, pos) {
  const sf = pos && under(map, pos), fl = sf && floorLevels.find((l) => l.id === sf.level.id);
  if (!fl) return null;
  const key = cellCol(pos), patch = fl.patches.find((p) => p.cells.some((c) => !c.fill && c.hex === key));
  if (!patch) return null;
  const pts = fl.patches.filter((p) => p.room === patch.room).flatMap((p) => p.cells.flatMap((c) => c.poly)), c = centroid(pts);
  return { room: patch.room, level: fl.id, centre: c, width: Math.min(25, Math.max(5, ...pts.map((p) => len2(sub2(p, c))))), pos: gridOf(map).center(pos) };
}

// ---------- buildings: what is closed and what is open (#2032) ----------
// A building is the run of columns that have a roof over some floor of them: a surface more than ROOF_CLEAR above another surface of the same
// column (an upper storey, a roof, the ground over a cellar), joined to the next such column across a hex side. A creature is inside one when
// the floor it stands on has a surface over it. Presentation only: it reads the map as the viewer was sent it and changes nothing.
export const ROOF_CLEAR = 5;                       // feet: a surface this much above another is a roof over it, not a step
// Is the surface under `pos` roofed over: is there a surface in its column more than ROOF_CLEAR above it?
export function covered(map, pos) {
  const sf = pos && under(map, pos);
  return !!sf && surfaces(map, pos).some((s) => s.z - sf.z > ROOF_CLEAR);
}
// The buildings of a map: { count, at(col) -> number | null, near(point in map feet) -> number | null }. A column on no roof is on no building;
// a point is near one if its hex or a hex beside it is (a wall stands on the line between a room and the open air).
export function buildings(map) {
  const G = gridOf(map), cols = new Map(), roofed = new Set();
  for (const l of map.levels) for (const k in l.tiles) cols.set(k, [...(cols.get(k) ?? []), l.z + (l.tiles[k].h ?? 0)]);
  for (const [k, zs] of cols) if (zs.length > 1 && Math.max(...zs) - Math.min(...zs) > ROOF_CLEAR) roofed.add(k);
  const of = new Map();
  let count = 0;
  for (const k of [...roofed].sort()) {
    if (of.has(k)) continue;
    const id = count++, todo = [k];
    of.set(k, id);
    while (todo.length) for (const n of G.neighbors(cellParse(todo.pop()))) { const nk = cellCol(n); if (roofed.has(nk) && !of.has(nk)) { of.set(nk, id); todo.push(nk); } }
  }
  const at = (k) => of.get(k) ?? null;
  const near = (pt) => { const h = hexAt(pt[0], pt[1], G); for (const n of [h, ...G.neighbors(h)]) { const b = at(cellCol(n)); if (b !== null) return b; } return null; };
  return { count, at, near };
}
// How high, in feet, a wall of a closed building stands at a point of its line on `levelId` (#2032): up to the floor above it, so a storey is walled to its ceiling and the keep has no
// gap between its floors. null where it is not a closed building's (an open one, no building, nothing above), and the wall keeps its own height.
export function riseOf(map, bl, open, levelId, pt, minFeet = 10) {
  const b = bl.near(pt), lv = map.levels.find((l) => l.id === levelId);
  if (b === null || open.has(b) || !lv) return null;
  const G = gridOf(map), h = hexAt(pt[0], pt[1], G);
  let best = Infinity;
  for (const n of [h, ...G.neighbors(h)]) { const t = lv.tiles[cellCol(n)]; if (!t) continue; for (const sf of surfaces(map, n)) { const gap = sf.z - (lv.z + (t.h ?? 0)); if (gap > ROOF_CLEAR) best = Math.min(best, gap); } }
  return best === Infinity ? null : Math.max(best, minFeet);
}
// The building a creature at `pos` is inside, or null: its floor is under a roof, and the column is one of a building's.
export function insideOf(map, bl, pos) {
  return covered(map, pos) ? bl.at(cellCol(pos)) : null;
}
// Marks every wall face of the floors with the building it belongs to (`building`, a number or null), so the cut-away can leave a closed one alone.
export function markBuildings(floorData, bl) {
  for (const fl of floorData) {
    for (const f of fl.walls) f.building = bl.near(f.mid);
    for (const r of fl.runs ?? []) { const n = new Map(); for (const f of fl.walls) if (f.run === r.id && f.building !== null) n.set(f.building, (n.get(f.building) ?? 0) + 1); r.building = n.size ? [...n].sort((x, y) => y[1] - x[1] || x[0] - y[0])[0][0] : null; }
  }
}

// ---------- caves ----------
// A level that is mostly rock with open hexes carved out, and has no walls of its own (the rock is the wall), is drawn
// as a cave when the theme asks for it. The open tiles are floor, patches like any other. Where open floor meets rock
// (or nothing) its edge is a chain of points, and each point is pushed out into the rock by a seeded noise that depends
// only on where the point is, so every client draws the same cave and two hexes that share a point agree on it. The
// push is always away from the floor, never into it, and is at most CAVE_PUSH feet: so the picture never shows rock
// where a creature may stand, and the hex grid is untouched. The rock is drawn as a mass at one height, with a face
// where it meets the floor.
export const CAVE_PUSH = 1.6;                      // feet: the most an edge point is pushed into the rock
export const CAVE_WALL = 4;                        // feet: how high the rock stands above the highest open floor
const CAVE_SPLIT = 3;                              // pieces each hex side is cut into, so the edge can wobble along it
const CAVE_MITRE = 1.35;                           // the most a corner may be pushed, as a multiple of the push

// Is this level a cave: 30% rock or more, some open tiles, and no walls.
export function isCave(map, levelId) {
  const l = map.levels.find((x) => x.id === levelId);
  if (!l || map.walls.some((w) => w.level === levelId)) return false;
  const all = Object.values(l.tiles), rock = all.filter((t) => t.t === 'rock').length;
  return all.length > 0 && rock < all.length && rock >= all.length * 0.3;
}
export const caveLevels = (map) => map.levels.filter((l) => isCave(map, l.id)).map((l) => l.id);

// The seed of a level: from the map's id and the level's, so a map is the same cave on every screen.
export function caveSeed(map, levelId) {
  let h = 2166136261;
  for (const ch of `${map.id}|${levelId}`) h = Math.imul(h ^ ch.charCodeAt(0), 16777619);
  return h >>> 0;
}
const lattice = (ix, iy, seed) => { let h = Math.imul(ix, 374761393) ^ Math.imul(iy, 668265263) ^ Math.imul(seed | 0, 2147483629); h = Math.imul(h ^ (h >>> 13), 1274126177); return ((h ^ (h >>> 16)) >>> 0) / 4294967296; };
// Smooth value noise in [0, 1) at a point.
export function valueNoise(x, y, seed) {
  const ix = Math.floor(x), iy = Math.floor(y), fx = x - ix, fy = y - iy, u = fx * fx * (3 - 2 * fx), v = fy * fy * (3 - 2 * fy);
  const a = lattice(ix, iy, seed), b = lattice(ix + 1, iy, seed), c = lattice(ix, iy + 1, seed), d = lattice(ix + 1, iy + 1, seed);
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
}
// How far the edge is pushed out at a point, in feet: between a little and CAVE_PUSH, in bumps about 2.5 feet across with finer ones on them.
export const cavePush = (p, seed) => CAVE_PUSH * (0.15 + 0.85 * (0.65 * valueNoise(p[0] / 2.6, p[1] / 2.6, seed) + 0.35 * valueNoise(p[0] / 1.1 + 17, p[1] / 1.1 + 31, seed ^ 0x5bd1e995)));

// The cave of a level, from its floors (buildFloors(map, { caves: [id] }), the same level's entry):
//   { id, seed, chains, rock }
//   chain: a closed or open run of the floor's edge against rock: [{ p: where the hex edge is, q: where the picture's edge is (p pushed
//     out), hex: the open tile it belongs to, z: the drawn height of the floor there, feet }], `closed` if it runs round.
//   rock: [{ hex, ring: [[x, y]...] }] the outline of each rock tile with the pushed points in it, in increasing angle, and
//     `top` (feet), `bare`: the sides that face nothing at all (no tile), where the mass needs a face down to the ground; `steps`: the
//     sides beside lower rock, { at, to }, where it needs a face down to that height. `at` is the index in `ring` where the side starts, CAVE_SPLIT points a side.
//   chain points carry `top`, the height of the rock beside them, feet.
export function caveOf(map, fl) {
  const G = gridOf(map);
  const level = map.levels.find((l) => l.id === fl.id), seed = caveSeed(map, level.id);
  let high = 0;
  const open = [];                                         // the open edges of every patch, as pieces of one hex side each
  const floorTop = new Map();                              // open tile -> the height of its floor, feet
  for (const pa of fl.patches) { high = Math.max(high, pa.top); for (const c of pa.cells) floorTop.set(c.hex, pa.top); for (const e of pa.outline) if (e.kind === 'open') open.push({ a: e.a, b: e.b, hex: e.hex, z: pa.top, across: cellCol(G.neighbors(cellParse(e.hex))[sideOf(cellParse(e.hex), e.a, e.b, G)]) }); }
  // How high each rock tile stands: CAVE_WALL above the nearest open floor (the higher one if two are as near), so rock
  // over a ledge is higher than rock over the cave floor. Walked out from the open tiles one step at a time.
  const rockTop = new Map();
  for (let ring = [...floorTop.entries()]; ring.length;) {
    const next = new Map();
    for (const [k, top] of ring) for (const nb of G.neighbors(cellParse(k))) {
      const nk = cellCol(nb);
      if (level.tiles[nk]?.t !== 'rock' || rockTop.has(nk)) continue;
      next.set(nk, Math.max(next.get(nk) ?? -Infinity, top));
    }
    for (const [k, top] of next) rockTop.set(k, top);
    ring = [...next.entries()];
  }
  for (const k of Object.keys(level.tiles)) if (level.tiles[k].t === 'rock' && !rockTop.has(k)) rockTop.set(k, high);      // rock with no open floor in reach
  // Cut every edge into CAVE_SPLIT pieces and chain them end to start (the floor is on the left of each).
  const pieces = [];
  for (const e of open) {
    for (let i = 0; i < CAVE_SPLIT; i++) {
      const t0 = i / CAVE_SPLIT, t1 = (i + 1) / CAVE_SPLIT, lerp = (t) => [e.a[0] + (e.b[0] - e.a[0]) * t, e.a[1] + (e.b[1] - e.a[1]) * t];
      pieces.push({ a: lerp(t0), b: lerp(t1), hex: e.hex, z: e.z, top: (rockTop.get(e.across) ?? e.z) + CAVE_WALL });
    }
  }
  const startsAt = new Map(); pieces.forEach((e, i) => { const k = pkey(e.a); if (!startsAt.has(k)) startsAt.set(k, []); startsAt.get(k).push(i); });
  const used = new Set(), chains = [], endsHere = new Set(pieces.map((e) => pkey(e.b)));
  const run = (first) => {
    const list = [];
    let i = first;
    while (i !== undefined && !used.has(i)) { used.add(i); list.push(pieces[i]); i = (startsAt.get(pkey(pieces[i].b)) ?? []).find((j) => !used.has(j)); }
    return list;
  };
  const starts = pieces.map((e, i) => i).filter((i) => !endsHere.has(pkey(pieces[i].a)));       // a run that has no piece before it
  for (const i of starts) if (!used.has(i)) chains.push({ list: run(i), closed: false });
  pieces.forEach((_, i) => { if (!used.has(i)) chains.push({ list: run(i), closed: true }); });
  const out = [];
  const pushed = new Map();                                // pkey(p) -> q, for every point of every chain
  for (const { list, closed } of chains) {
    const pts = list.map((e) => e.a).concat(closed ? [] : [list[list.length - 1].b]), n = pts.length;
    const outward = (a, b) => { const d = sub2(b, a), l = len2(d) || 1; return [d[1] / l, -d[0] / l]; };       // the floor is on the left, so out is on the right
    const chain = [];
    for (let i = 0; i < n; i++) {
      const prev = i > 0 || closed ? pts[(i + n - 1) % n] : null, next = i < n - 1 || closed ? pts[(i + 1) % n] : null, p = pts[i];
      const n1 = prev ? outward(prev, p) : outward(p, next), n2 = next ? outward(p, next) : n1;
      let v = [n1[0] + n2[0], n1[1] + n2[1]];
      const k = 1 + dot2(n1, n2); v = k > 1e-6 ? [v[0] / k, v[1] / k] : n1;                       // the mitre: far enough out along both sides
      const l = len2(v); if (l > CAVE_MITRE) v = [(v[0] / l) * CAVE_MITRE, (v[1] / l) * CAVE_MITRE];
      const d = cavePush(p, seed), q = [p[0] + v[0] * d, p[1] + v[1] * d], src = list[Math.min(i, list.length - 1)];
      pushed.set(pkey(p), q);
      chain.push({ p, q, hex: src.hex, z: src.z, top: src.top });
    }
    out.push({ closed, points: chain });
  }
  // The rock: every rock tile's outline, with its pushed points. A side that meets nothing is marked.
  const rock = [];
  for (const k of Object.keys(level.tiles)) {
    if (level.tiles[k].t !== 'rock') continue;
    const h = cellParse(k), hex = hexPoly(h, G), ring = [], bare = [], steps = [], top = rockTop.get(k) + CAVE_WALL;
    for (let i = 0; i < hex.length; i++) {
      const a = hex[i], b = hex[(i + 1) % hex.length], across = G.neighbors(h)[sideOf(h, a, b, G)], ak = cellCol(across);
      if (!level.tiles[ak]) bare.push(ring.length);
      else if (level.tiles[ak].t === 'rock' && rockTop.get(ak) < rockTop.get(k) - 1e-6) steps.push({ at: ring.length, to: rockTop.get(ak) + CAVE_WALL });
      for (let j = 0; j < CAVE_SPLIT; j++) { const p = [a[0] + ((b[0] - a[0]) * j) / CAVE_SPLIT, a[1] + ((b[1] - a[1]) * j) / CAVE_SPLIT]; ring.push(pushed.get(pkey(p)) ?? p); }
    }
    rock.push({ hex: k, ring, bare, steps, top });
  }
  return { id: level.id, seed, chains: out, rock };
}
// Which neighbour (an index into G.neighbors) lies across the side a-b of a cell.
function sideOf(h, a, b, G) {
  const c = G.center(h), m = [(a[0] + b[0]) / 2 - c[0], (a[1] + b[1]) / 2 - c[1]];
  let best = 0, bd = -Infinity;
  G.neighbors(h).slice(0, G.EDGES).forEach((n, i) => { const cn = G.center(n), d = dot2([cn[0] - c[0], cn[1] - c[1]], m); if (d > bd) { bd = d; best = i; } });      // across a side: not the diagonal squares, which tie with a side's middle
  return best;
}

// ---------- the level a creature stands on, in words (#1792) ----------
// A creature on another level than the one in view is named with it: { id, z, words } for the level under a position ("Cellars (-30 ft)": the level's own name,
// with its height added when the name does not already carry one), or null over no floor (in the air above nothing). The renderer tags a label with it and the app says it when a creature is picked.
export function levelOfPos(map, pos) {
  const sf = pos ? under(map, pos) : null, lv = sf?.level;
  if (!lv) return null;
  const name = String(lv.name ?? lv.id), z = lv.z ?? 0;
  return { id: lv.id, z, words: /\bft\b/.test(name) ? name : `${name} (${z > 0 ? '+' : ''}${z} ft)` };
}

// #2273: the height the drawing is cut at for a creature (app.js, `R.setCeiling`): CUT_ABOVE ft over its feet. A level is drawn whole or not at all (its z at or below the cut), and a stair, ladder or slope
// is tiles of one level that stand far under that level's own height: a creature halfway down was cut away with the floor it stood on. `ownCut` raises the cut to the level of the floor under it.
// `cutFor` also raises it for a step beside the creature (a floor within STEP of its height) that belongs to a level above the cut, so the way on is drawn and can be tapped, unless a floor of those levels
// would then stand over a floor within two cells of it (a ground floor over the cellar he is in).
export const CUT_ABOVE = 9;
const STEP = 5;
export function ownCut(map, pos) {
  const sf = map && pos && under(map, pos), top = Math.max((pos?.z ?? 0) + CUT_ABOVE, sf?.level.z ?? -Infinity);
  if (!sf) return top;
  // #2331: never over a floor that is above its head in its own column: high on a stair, 9 ft over its feet is past the floor the stair comes out on, and that was laid over it.
  const over = surfaces(map, pos).filter((s) => s.level.z > sf.level.z && s.level.z <= top && s.z > (pos.z ?? 0)).map((s) => s.level.z);
  return over.length ? Math.max(sf.level.z, Math.min(...over) - 1) : top;
}
// #2331: the steps of a level the cut lifts away that are on the way up from the creature, drawn and tapped on their own ("levelId:q,r" each): floors joined to its own by steps of at most STEP, a few
// cells out. A stair tile (it has a height of its own) or the floor right beside it, and only where no floor that is drawn lies under it, so no floor is laid over a room. The rest of that level stays away.
const STAIR_REACH = 5;
export function stepsFor(map, pos, top) {
  if (!map || !pos || !Number.isFinite(top)) return [];
  const G = gridOf(map), found = new Set(), seen = new Set();
  let front = [{ q: pos.q, r: pos.r, z: pos.z ?? 0 }];
  for (let d = 1; d <= STAIR_REACH && front.length; d++) {
    const next = [];
    for (const c of front) for (const n of G.neighbors(c)) {
      const col = surfaces(map, n);
      for (const s of col) {
        const k = `${s.level.id}:${cellCol(n)}`;
        if (Math.abs(s.z - c.z) > STEP || seen.has(k)) continue;
        seen.add(k);
        const lifted = s.level.z > top, stair = !!s.tile.h;
        if (lifted && (stair || d === 1) && !col.some((lo) => lo.level.z <= top && lo.z <= s.z - STEP)) found.add(k);
        if (!lifted || found.has(k) && stair) next.push({ q: n.q, r: n.r, z: s.z });
      }
    }
    front = next;
  }
  return [...found].sort();
}
export function cutFor(map, pos) {
  let top = ownCut(map, pos);
  if (!map || !pos) return top;
  const G = gridOf(map), z = pos.z ?? 0, ring = G.neighbors(pos);
  const above = [...new Set(ring.flatMap((n) => surfaces(map, n).filter((s) => Math.abs(s.z - z) <= STEP && s.level.z > top).map((s) => s.level.z)))].sort((a, b) => a - b);
  if (!above.length) return top;
  const near = [pos, ...ring, ...ring.flatMap((n) => G.neighbors(n))].map((c) => surfaces(map, c));
  for (const c of above) {
    const roofs = near.some((col) => col.some((lo) => lo.level.z <= top && lo.z <= z + STEP && col.some((hi) => hi.level.z > top && hi.level.z <= c && hi.z - lo.z > STEP)));
    if (roofs) break;
    top = c;
  }
  return top;
}

// #1820: what a tap may speak of is what is on the level it was made on. The game as the tap's words are read from it: its map's objects cut to those of the level under the tapped hex (else under the creature's own feet).
// A cellar door 30 ft below is no answer to a tap on the grass above it. An object with no level, or a map of one level, is left in; the game itself is returned as it was where nothing is cut.
export function onLevelShown(S, e, hex) {
  const lv = (hex && levelOfPos(S?.map, hex)?.id) || (e?.pos && levelOfPos(S?.map, e.pos)?.id) || null;
  if (!lv || !S?.map?.objects || (S.map.levels?.length ?? 0) < 2) return S;
  return { ...S, map: { ...S.map, objects: S.map.objects.filter((o) => !o.level || o.level === lv) } };
}
