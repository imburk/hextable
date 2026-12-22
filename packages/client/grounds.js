// The grounds round a map (docs/specs/buildings-look.md, Decision 3, stage B6): the land its floors stand on, the cliff that land ends in,
// the water below and the colour of the sky, all from the map's optional `backdrop`. Pure: plain arrays in a Builder, no Three.js, no DOM.
// No rule reads any of this and nothing here knows a creature: it is drawn the same for everyone who is sent the map.
//
// One idea carries every level. The land is a solid block from its top down to the water. Looking at the ground level, the block is whole
// and its top is the turf. Looking at a level under the ground, the block is cut flat at that level's floor, as a mapmaker cuts a hill to
// show a cellar: what stands round the rooms is cut rock, not a void, and past the edge of it the cliff still falls to the same sea.
import { Builder, UNIT, shade } from './three-build.js';
import { valueNoise } from './floors.js';
import { gridOf } from './shared/grid.js';

export const GROUND_DROP = 0.05;          // drawing units the land lies under a floor at its own height: under every tile, never through one
export const COAST_STEP = 14;             // feet between the points of the drawn coast
export const COAST_ROUGH = 5;             // feet a point of the coast is moved in or out
export const LAND_GRAIN = 64;             // feet: the land's top is cut into triangles no longer than this near the map, so its colour can vary
export const LAND_NEAR = 340;             // feet from the map's middle within which it is cut that fine
export const STRATA = 5;                  // bands a cliff face is cut into
export const SEA_REACH = 2600;            // feet the water runs out from the map's middle
export const HOLE_GROW = 1.5;             // feet a hole over lowered floor is widened, past the walls drawn through the cells at its edge
export const SKIES = { day: [0.62, 0.69, 0.76] };

const sub = (a, b) => [a[0] - b[0], a[1] - b[1]];
const cross = (a, b) => a[0] * b[1] - a[1] * b[0];
export const area2 = (p) => p.reduce((s, a, i) => s + cross(a, p[(i + 1) % p.length]), 0);
const mix = (a, b, k) => [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k, a[2] + (b[2] - a[2]) * k, 1];

// The backdrop of a map as the drawing reads it, or null: a land to draw is what makes one.
export function groundsOf(map) {
  const bd = map?.backdrop;
  if (!bd?.land) return null;
  const coast = Array.isArray(bd.coast) && bd.coast.length >= 3 ? bd.coast : null;
  return { land: bd.land, drop: coast ? bd.drop ?? null : null, water: bd.water ?? null, sky: bd.sky ?? null, coast };
}

export function seedOf(map) { let h = 2166136261; for (const ch of `${map.id}|grounds`) h = Math.imul(h ^ ch.charCodeAt(0), 16777619); return h >>> 0; }

// The coast as it is drawn: the given outline, turned to run one way, cut into steps of COAST_STEP and each point moved in or out by a
// seeded noise, so the same map has the same coast on every screen. Points given by the author stay where they are.
export function roughCoast(coast, seed) {
  const pts = area2(coast) < 0 ? coast.slice().reverse() : coast.slice(), out = [];
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i], b = pts[(i + 1) % pts.length], d = sub(b, a), len = Math.hypot(d[0], d[1]), n = Math.max(1, Math.min(40, Math.round(len / COAST_STEP)));
    out.push([a[0], a[1]]);
    for (let k = 1; k < n; k++) {
      const p = [a[0] + (d[0] * k) / n, a[1] + (d[1] * k) / n], push = (valueNoise(p[0] / 23, p[1] / 23, seed) - 0.5) * 2 * COAST_ROUGH * Math.min(1, Math.min(k, n - k) / 2);
      out.push([p[0] - (d[1] / len) * push, p[1] + (d[0] / len) * push]);
    }
  }
  return out;
}

// ---------- triangles of a polygon with holes ----------
const inTri = (p, a, b, c) => { const d1 = cross(sub(b, a), sub(p, a)), d2 = cross(sub(c, b), sub(p, b)), d3 = cross(sub(a, c), sub(p, c)); return d1 >= -1e-9 && d2 >= -1e-9 && d3 >= -1e-9; };
const segHit = (p, q, a, b) => { const d1 = cross(sub(q, p), sub(a, p)), d2 = cross(sub(q, p), sub(b, p)), d3 = cross(sub(b, a), sub(p, a)), d4 = cross(sub(b, a), sub(q, a)); return d1 * d2 < -1e-9 && d3 * d4 < -1e-9; };
// A hole is joined to the outline by a cut to the nearest point of it that the cut can reach without crossing anything: the outline then
// runs in, round the hole and out again, and is one simple polygon.
function bridge(outer, hole, others) {
  const edges = [];
  for (const ring of [outer, hole, ...others]) for (let i = 0; i < ring.length; i++) edges.push([ring[i], ring[(i + 1) % ring.length]]);
  let best = null;
  for (let i = 0; i < outer.length; i++) for (let j = 0; j < hole.length; j++) {
    const d = Math.hypot(outer[i][0] - hole[j][0], outer[i][1] - hole[j][1]);
    if (best && d >= best.d) continue;
    if (edges.some(([a, b]) => segHit(outer[i], hole[j], a, b))) continue;
    best = { i, j, d };
  }
  if (!best) return outer;
  const h = [...hole.slice(best.j), ...hole.slice(0, best.j)];
  return [...outer.slice(0, best.i + 1), ...h, h[0], outer[best.i], ...outer.slice(best.i + 1)];
}
// The triangles of a polygon ([[x, y]...], either way round) with holes cut out of it, as [[a, b, c]...] of points, each turned the
// polygon's own way made anticlockwise. Ear clipping: enough for a coast of a few hundred points, built once per map.
export function triangulate(outline, holes = []) {
  let poly = area2(outline) < 0 ? outline.slice().reverse() : outline.slice();
  const hs = holes.map((h) => (area2(h) > 0 ? h.slice().reverse() : h.slice())).sort((a, b) => Math.max(...b.map((p) => p[0])) - Math.max(...a.map((p) => p[0])));
  hs.forEach((h, k) => { poly = bridge(poly, h, hs.slice(k + 1)); });
  const idx = poly.map((_, i) => i), tris = [];
  let guard = poly.length * poly.length + 8;
  while (idx.length > 3 && guard-- > 0) {
    let cut = false;
    for (let k = 0; k < idx.length; k++) {
      const ia = idx[(k + idx.length - 1) % idx.length], ib = idx[k], ic = idx[(k + 1) % idx.length], a = poly[ia], b = poly[ib], c = poly[ic];
      if (cross(sub(b, a), sub(c, a)) <= 1e-9) continue;                       // a reflex corner, or three points in a line
      let clear = true;
      for (const j of idx) { if (j === ia || j === ib || j === ic) continue; const p = poly[j]; if ((p[0] === a[0] && p[1] === a[1]) || (p[0] === b[0] && p[1] === b[1]) || (p[0] === c[0] && p[1] === c[1])) continue; if (inTri(p, a, b, c)) { clear = false; break; } }
      if (!clear) continue;
      tris.push([a, b, c]); idx.splice(k, 1); cut = true; break;
    }
    if (!cut) {                                              // no ear (points in a line, or a cut that doubles back): drop the flattest corner and go on
      let flat = 0, least = Infinity;
      for (let k = 0; k < idx.length; k++) { const a = poly[idx[(k + idx.length - 1) % idx.length]], b = poly[idx[k]], c = poly[idx[(k + 1) % idx.length]], v = Math.abs(cross(sub(b, a), sub(c, a))); if (v < least) { least = v; flat = k; } }
      idx.splice(flat, 1);
    }
  }
  if (idx.length === 3) tris.push([poly[idx[0]], poly[idx[1]], poly[idx[2]]]);
  return tris;
}
// Triangles cut in two across their longest side until none near `mid` is longer than `grain`: the land's colour is given at corners.
export function refine(tris, mid, grain = LAND_GRAIN, near = LAND_NEAR, cap = 6000) {
  const out = [], todo = tris.slice();
  while (todo.length) {
    const t = todo.pop(), L = [0, 1, 2].map((i) => Math.hypot(t[i][0] - t[(i + 1) % 3][0], t[i][1] - t[(i + 1) % 3][1])), k = L.indexOf(Math.max(...L));
    const c = [(t[0][0] + t[1][0] + t[2][0]) / 3, (t[0][1] + t[1][1] + t[2][1]) / 3], far = Math.hypot(c[0] - mid[0], c[1] - mid[1]);
    if (L[k] <= grain * (far > near ? 6 : 1) || out.length + todo.length > cap) { out.push(t); continue; }
    const a = t[k], b = t[(k + 1) % 3], o = t[(k + 2) % 3], m = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
    todo.push([a, m, o], [m, b, o]);
  }
  return out;
}

// The outlines of a set of cells, feet: each a closed chain of cell sides with the cells on its left. A set in one piece with no gap in
// it has one.
export function outlinesOf(keys, G) {
  const has = new Set(keys), next = new Map(), k2 = (p) => `${Math.round(p[0] * 100)},${Math.round(p[1] * 100)}`;
  for (const key of has) {
    const [q, r] = key.split(',').map(Number), h = { q, r }, c = G.center(h);
    G.neighbors(h).forEach((n, i) => {
      if (has.has(`${n.q},${n.r}`)) return;
      let [a, b] = G.edgeSegment(h, i);
      if (cross(sub(b, a), sub(c, a)) < 0) [a, b] = [b, a];                     // the cell on the left of a to b
      next.set(k2(a), { a, b });
    });
  }
  const loops = [];
  while (next.size) {
    const [start] = next.keys(), loop = [];
    for (let k = start, e; (e = next.get(k)); k = k2(e.b)) { next.delete(k); loop.push(e.a); }
    if (loop.length >= 3) loops.push(loop);
  }
  return loops;
}
// A closed chain widened by `d` feet (its inside on the left): each corner moved out along the two sides that meet there.
export function grow(loop, d) {
  const n = loop.length, sign = area2(loop) > 0 ? 1 : -1;
  return loop.map((p, i) => {
    const a = loop[(i + n - 1) % n], b = loop[(i + 1) % n], e1 = sub(p, a), e2 = sub(b, p), l1 = Math.hypot(e1[0], e1[1]) || 1, l2 = Math.hypot(e2[0], e2[1]) || 1;
    const n1 = [(e1[1] / l1) * sign, (-e1[0] / l1) * sign], n2 = [(e2[1] / l2) * sign, (-e2[0] / l2) * sign], m = [n1[0] + n2[0], n1[1] + n2[1]], ml = Math.hypot(m[0], m[1]) || 1, k = Math.min(2, 1 / Math.max(0.3, (m[0] * n1[0] + m[1] * n1[1]) / ml));
    return [p[0] + (m[0] / ml) * d * k, p[1] + (m[1] / ml) * d * k];
  });
}

// Where the land is cut for what is in view (`ceiling`, feet, as the renderer has it): at its own top while the ground is in view; under
// the ground, at the floor of the highest level the ceiling leaves in view. `holes` are the cells of that level whose floor lies lower
// than the cut (a stair going down, a sunk ledge): the land must not lie over them.
export function groundCut(map, ceiling = Infinity) {
  const g = groundsOf(map); if (!g) return null;
  const G = gridOf(map), top = g.land.z;
  const lowered = (l, at) => Object.entries(l.tiles).filter(([, t]) => l.z + (t.h ?? 0) < at - 0.01 && t.t !== 'water').map(([k]) => k);
  if (!(ceiling < top)) { const l = map.levels.find((x) => x.z === top); return { top, under: false, level: l?.id ?? null, holes: l ? outlinesOf(lowered(l, top), G) : [] }; }
  const below = map.levels.filter((l) => l.z <= ceiling && l.z < top && Object.keys(l.tiles).length).sort((a, b) => b.z - a.z)[0];
  if (!below) return { top, under: false, level: null, holes: [] };
  return { top: below.z, under: true, level: below.id, holes: outlinesOf(lowered(below, below.z), G) };
}
export const groundsSig = (map, ceiling) => { const c = groundCut(map, ceiling); return c ? `${JSON.stringify(map.backdrop)}|${c.top}|${c.level}|${c.holes.length}:${c.holes.reduce((s, h) => s + h.length, 0)}` : ''; };

const inside = (p, poly) => { let c = false; for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) { const a = poly[i], b = poly[j]; if ((a[1] > p[1]) !== (b[1] > p[1]) && p[0] < ((b[0] - a[0]) * (p[1] - a[1])) / (b[1] - a[1]) + a[0]) c = !c; } return c; };
const distToRing = (p, ring) => { let best = Infinity; for (let i = 0; i < ring.length; i++) { const a = ring[i], b = ring[(i + 1) % ring.length], d = sub(b, a), l2 = d[0] * d[0] + d[1] * d[1] || 1, t = Math.max(0, Math.min(1, ((p[0] - a[0]) * d[0] + (p[1] - a[1]) * d[1]) / l2)); best = Math.min(best, Math.hypot(p[0] - a[0] - d[0] * t, p[1] - a[1] - d[1] * t)); } return best; };

// The grounds as three Builders: `land` (its top and its cliff), `sea` (the water), `swell` (pale streaks on the water, drawn blended and
// moved a little by the renderer), with `sky` (the colour behind everything, before the hour dims it) and `cut` (groundCut).
export function buildGrounds({ map, theme: th, ceiling = Infinity }) {
  const g = groundsOf(map), land = new Builder(), sea = new Builder(), swell = new Builder();
  if (!g) return { land, sea, swell, sky: null, cut: null };
  const G = gridOf(map), seed = seedOf(map), cut = groundCut(map, ceiling), F = UNIT;
  const cells = map.levels.flatMap((l) => Object.keys(l.tiles).map((k) => G.center({ q: +k.split(',')[0], r: +k.split(',')[1] })));
  const xs = cells.map((c) => c[0]), ys = cells.map((c) => c[1]);
  const box = cells.length ? [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)] : [0, 0, 0, 0], mid = [(box[0] + box[2]) / 2, (box[1] + box[3]) / 2];
  const far = Math.max(SEA_REACH, (box[2] - box[0]) * 2, (box[3] - box[1]) * 2);
  const coast = g.coast ? roughCoast(g.coast, seed) : [[mid[0] - far, mid[1] - far], [mid[0] + far, mid[1] - far], [mid[0] + far, mid[1] + far], [mid[0] - far, mid[1] + far]];
  const turf = th.tiles[g.land.kind === 'sand' ? 'stone' : g.land.kind] ?? th.tiles.grass, rock = th.tiles.rock ?? [0.47, 0.45, 0.42];
  const sand = mix(th.tiles.stone ?? rock, [0.86, 0.78, 0.58], 0.6);
  const topCol = cut.under ? shade(rock, 0.42) : g.land.kind === 'sand' ? sand : turf;
  const yTop = cut.top * F + 0.6 - GROUND_DROP;
  // The colour of the land's top at a point: the map's own ground colour close to its cells (so the turf of the map and the land round it
  // are one green), drifting in broad patches further out, and worn to bare rock along a cliff's edge.
  const pad = [box[0] - 30, box[1] - 30, box[2] + 30, box[3] + 30];
  const topAt = (p) => {
    const x = p[0] / F, y = p[2] / F, out = Math.max(pad[0] - x, x - pad[2], pad[1] - y, y - pad[3], 0), k = Math.min(1, out / 80);
    const n = valueNoise(x / 90, y / 90, seed ^ 0x9e37) * 0.6 + valueNoise(x / 31, y / 31, seed ^ 0x51ed) * 0.4;
    let c = shade(topCol, 1 + (n - 0.5) * 0.34 * k);
    if (g.drop && !cut.under) { const e = distToRing([x, y], coast); if (e < 26) c = mix(shade(rock, 0.92), c, Math.max(0, e / 26) ** 1.5); }
    return c;
  };
  const holes = cut.holes.filter((h) => h.every((p) => inside(p, coast))).map((h) => grow(h, HOLE_GROW));
  for (const t of refine(triangulate(coast, holes), mid)) land.tri(...[t[0], t[2], t[1]].map((p) => [p[0] * F, yTop, p[1] * F]), topAt);
  // The cliff: from the edge of the land down to the water (and a little under it), in bands that lean out as they fall, each point of
  // each band moved by its own noise, so the face is broken rock and never a ruled wall.
  const foot = g.drop ? g.drop.to : cut.top, seaZ = g.water ? g.water.z : foot;
  if (g.drop && foot < cut.top) {
    const n = coast.length, height = cut.top - foot;
    const ringAt = (k) => coast.map((p, i) => {
      const a = coast[(i + n - 1) % n], b = coast[(i + 1) % n], d = sub(b, a), l = Math.hypot(d[0], d[1]) || 1, o = [d[1] / l, -d[0] / l];       // outward: the coast runs anticlockwise
      const t = k / STRATA, lean = height * 0.16 * t ** 1.4 + (k ? (valueNoise(p[0] / 17 + k * 9.1, p[1] / 17 - k * 5.3, seed ^ (k * 977)) - 0.35) * 9 : 0);
      return [p[0] + o[0] * lean, cut.top - height * t, p[1] + o[1] * lean];
    });
    let prev = ringAt(0);
    for (let k = 1; k <= STRATA; k++) {
      const cur = ringAt(k), wet = cur[0][1] <= seaZ + 6;
      for (let i = 0; i < n; i++) {
        const j = (i + 1) % n, f = 0.62 + 0.5 * valueNoise(coast[i][0] / 11 + k * 3.7, coast[i][1] / 11, seed ^ 0x77) - (k / STRATA) * 0.12, col = shade(mix(rock, [0.3, 0.33, 0.36], wet ? 0.45 : 0.1 * k / STRATA), f * (cut.under ? 0.7 : 1));
        const a = [prev[i][0] * F, prev[i][1] * F + 0.6 - GROUND_DROP, prev[i][2] * F], b = [prev[j][0] * F, prev[j][1] * F + 0.6 - GROUND_DROP, prev[j][2] * F], c = [cur[j][0] * F, cur[j][1] * F + 0.6 - GROUND_DROP, cur[j][2] * F], d = [cur[i][0] * F, cur[i][1] * F + 0.6 - GROUND_DROP, cur[i][2] * F];
        land.tri(a, b, c, col); land.tri(a, c, d, shade(col, 0.93));
      }
      prev = cur;
    }
  }
  // The water: one sheet in broad patches of colour, paler in the shallows under the cliff, and a few pale streaks of swell near the land.
  if (g.water) {
    const base = th.tiles.water ?? [0.25, 0.44, 0.55], deep = g.water.kind === 'lake' ? shade(base, 0.9) : mix(shade(base, 0.62), [0.16, 0.24, 0.3], 0.35), y = g.water.z * F + 0.6 - GROUND_DROP * 2, N = 36;
    const seaAt = (p) => {
      const x = p[0] / F, z = p[2] / F, n = valueNoise(x / 140, z / 140, seed ^ 0xabc) * 0.6 + valueNoise(x / 37, z / 37, seed ^ 0xdef) * 0.4;
      const shore = g.coast ? Math.max(0, 1 - distToRing([x, z], coast) / 70) : 0;
      return mix(shade(deep, 0.86 + n * 0.3), shade(base, 1.25), shore * 0.55);
    };
    // Finer near the map, where it is looked at; the far water is a few big pieces the fog takes.
    const span = (lo, hi, n2) => Array.from({ length: n2 + 1 }, (_, i) => lo + ((hi - lo) * i) / n2);
    const near = 520, gx = [...span(mid[0] - far, mid[0] - near, 3), ...span(mid[0] - near, mid[0] + near, N).slice(1), ...span(mid[0] + near, mid[0] + far, 3).slice(1)], gy = [...span(mid[1] - far, mid[1] - near, 3), ...span(mid[1] - near, mid[1] + near, N).slice(1), ...span(mid[1] + near, mid[1] + far, 3).slice(1)];
    for (let i = 0; i + 1 < gx.length; i++) for (let j = 0; j + 1 < gy.length; j++) {
      const a = [gx[i] * F, y, gy[j] * F], b = [gx[i + 1] * F, y, gy[j] * F], c = [gx[i + 1] * F, y, gy[j + 1] * F], d = [gx[i] * F, y, gy[j + 1] * F];
      sea.tri(a, d, c, seaAt); sea.tri(a, c, b, seaAt);
    }
    if (g.coast) {
      const ys2 = y + 0.02, pale = [0.86, 0.92, 0.95];
      for (let i = 0, made = 0; i < 900 && made < 70; i++) {
        const x = mid[0] + (valueNoise(i * 1.37, 4.2, seed ^ 0x1) - 0.5) * 2 * 620, z = mid[1] + (valueNoise(7.7, i * 1.91, seed ^ 0x2) - 0.5) * 2 * 620, e = distToRing([x, z], coast);
        if (inside([x, z], coast) || e > 260 || e < 6) continue;
        const len = 14 + 30 * valueNoise(i * 0.7, 1.1, seed ^ 0x3), wide = 1.2 + 1.6 * valueNoise(2.2, i * 0.9, seed ^ 0x4), ang = 0.35 + (valueNoise(i * 0.31, 9.9, seed ^ 0x5) - 0.5) * 0.5;
        const ux = Math.cos(ang), uz = Math.sin(ang), a0 = Math.min(0.34, 0.1 + 0.3 * (1 - e / 260));
        const P = (s, t) => [(x + ux * s - uz * t) * F, ys2, (z + uz * s + ux * t) * F], mid0 = [...pale, a0], end = [...pale, 0];
        const v = (p, k) => swell.d.push(p[0], p[1], p[2], 0, 1, 0, k[0], k[1], k[2], k[3]);
        for (const [s0, s1, k0, k1] of [[-len, 0, end, mid0], [0, len, mid0, end]]) { v(P(s0, -wide), k0); v(P(s0, wide), k0); v(P(s1, wide), k1); v(P(s0, -wide), k0); v(P(s1, wide), k1); v(P(s1, -wide), k1); }
        made++;
      }
    }
  }
  const sky = g.sky ? shade(SKIES.day, cut.under ? 0.5 : 1).slice(0, 3) : null;
  return { land, sea, swell, sky, cut };
}
// How far the swell has moved at a time (seconds), drawing units along x and z, and how strong it is drawn (0 to 1): a slow breath in and out.
export const swellAt = (t) => ({ dx: Math.sin(t * 0.21) * 2.2 * UNIT * 5, dz: Math.cos(t * 0.17) * 1.3 * UNIT * 5, a: 0.55 + 0.45 * Math.sin(t * 0.33) });
