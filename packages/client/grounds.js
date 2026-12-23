// The grounds round a map (docs/specs/buildings-look.md, Decision 3, stage B6): the land past the map's ground tiles, the cliff or slope down from it on the sides
// the map's `backdrop.drop.open` names (every side when it names none), the sea or lake plane with its waves and the foam at the cliff foot, and the sky.
// Presentation only: no rule reads `backdrop`. This module is pure (no Three.js, no DOM): it turns a map into flat arrays the renderer puts in three meshes
// (render-three.js), and holds their shaders. Drawing units as three-build.js: a hex is √3 units across its flats, a foot is UNIT units, a surface at height z
// is drawn at z * UNIT + 0.6.
import { gridOf, col } from './shared/grid.js';
import { landShape } from './shared/map.js';
import { valueNoise } from './floors.js';

export const UNIT = Math.sqrt(3) / 5;
const LIFT = 0.6;
export const SIDES = ['n', 'ne', 'e', 'se', 's', 'sw', 'w', 'nw'];
export const SPOKES = 144;                         // directions round the map's middle
export const FAR = 230;                            // drawing units: land on a side with no drop runs this far, past the camera's far plane (200) and the fog
export const SEA_N = 64;                           // the sea is a SEA_N by SEA_N grid of vertices
export const SEA_HALF = 340;                       // drawing units from the middle to the sea's edge: past the far plane from an eye at the first view's farthest (FIRST_MAX) beside the headland (#2077)
const CLIFF_ROWS = 10;
const RINGS = [0, 0.8, 2, 4, 7, 11, 17, 26, 40, 60, 90, 140, FAR];
const TAU = Math.PI * 2;

// A side's direction in drawing units: north is the top of the map (less y in feet, less z drawn), east is more x.
const SIDE_ANGLE = Object.fromEntries(SIDES.map((s, i) => [s, -Math.PI / 2 + (i * Math.PI) / 4]));
const smooth = (a, b, x) => { const t = Math.max(0, Math.min(1, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
const angDiff = (a, b) => Math.abs(Math.atan2(Math.sin(a - b), Math.cos(a - b)));

// How open each spoke is (1: the land ends in the drop there; 0: it runs on), from the listed sides. A side covers its eighth of the turn, and the change from
// one to the other is eased over about 12 degrees, so the coast bends out rather than stepping.
export function openness(open, n = SPOKES) {
  const sides = open ?? SIDES, out = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const a = (i / n) * TAU;
    let best = Infinity;
    for (const s of sides) best = Math.min(best, angDiff(a, SIDE_ANGLE[s]));
    out[i] = 1 - smooth(Math.PI / 8 - 0.1, Math.PI / 8 + 0.1, best);
  }
  return out;
}

// The cells that make the map's ground at the land's height (`z`, within 2.5 ft), with the holes inside them (a stair well, a pit: cells with no tile that the outside
// cannot reach), as a Set of "q,r" keys, and the middle and the outline by spoke: rIn[i] is how far the ground reaches from the middle along spoke i (drawing units).
// The middle and the outline are the backdrop's own `outline` when it has one (shared/map.js: worked out from the whole map when the module was made, so the coast
// does not move as tiles are revealed); else they come from the tiles this viewer was sent (docs/DEBT.md). The cells are always the tiles sent (a bay is filled by them).
export function footprint(map, z, n = SPOKES) {
  const G = gridOf(map), s = landShape(map, z, n), o = map?.backdrop?.outline, ok = outlineOk(o);
  const spokes = (list) => { const m = list.length, r = new Float64Array(n); for (let i = 0; i < n; i++) { const t = (i * m) / n, j = Math.floor(t), f = t - j; r[i] = (list[j % m] * (1 - f) + list[(j + 1) % m] * f) * UNIT; } return r; };
  const centre = (ok ? o.centre : s.centre).map((v) => v * UNIT);
  return { G, cells: s.cells, filled: s.filled, centre, rIn: spokes(ok ? o.reach : s.reach), rOut: spokes(ok ? o.under : s.under), stored: ok };
}
// Whether a backdrop's outline can be drawn from (lintMap checks it in full; a view is drawn from whatever came).
const outlineOk = (o) => !!o && Array.isArray(o.centre) && o.centre.length === 2 && o.centre.every(Number.isFinite) && ['reach', 'under'].every((k) => Array.isArray(o[k]) && o[k].length >= 8 && o[k].every(Number.isFinite)) && o.reach.length === o.under.length;

const NOISE_SEED = 0x2068;
const fbm = (x, y, seed = NOISE_SEED) => 0.6 * valueNoise(x, y, seed) + 0.3 * valueNoise(x * 2.1 + 7, y * 2.1 + 3, seed ^ 0x51) + 0.1 * valueNoise(x * 4.3 + 1, y * 4.3 + 9, seed ^ 0x9e);

// #2077 (look pass 3, item 2): a narrow bay in the coast (a notch a few spokes wide where the map's ground steps in) was a slot in the cliff, and from a phone's low
// view its far side read as a strip of cliff top floating over the land, its foot and the water hidden by the near side. The land bridges such a bay: each spoke of
// the edge `e` (drawing units, changed in place) is raised toward the lower of the highest edges within BAY_SIDE units of arc on either side, less BAY_KEEP, so a
// bay narrower than about twice BAY_SIDE is closed to a shallow dent, and a wide bay or a straight coast (a dip under BAY_KEEP) is kept as it is.
export const BAY_SIDE = 7, BAY_KEEP = 0.8;
export function bridgeBays(e) {
  const n = e.length, was = Float64Array.from(e);
  for (let i = 0; i < n; i++) {
    const step = (TAU / n) * Math.max(was[i], 1), k = Math.max(1, Math.round(BAY_SIDE / step));
    let L = 0, R = 0;
    for (let j = 1; j <= k; j++) { L = Math.max(L, was[(i - j + n) % n]); R = Math.max(R, was[(i + j) % n]); }
    const dip = Math.min(L, R) - was[i];
    if (dip > BAY_KEEP) e[i] = was[i] + dip - BAY_KEEP;
  }
  return e;
}

// What the backdrop needs drawn, in plain arrays: { land, cliff, fill } as triangle lists (x, y, z, nx, ny, nz, r, g, b per vertex), `sea` as a grid
// (positions and each vertex's distance out from the shore), and numbers the renderer passes to the shaders. Null when the backdrop has nothing to draw.
// `colours` gives the land's kind its colour (the theme's tile colours), so the land past the map meets the map's own grass in the same green.
export function buildGrounds(map, colours = {}) {
  const bd = map?.backdrop;
  if (!bd || typeof bd !== 'object') return null;
  const land = bd.land ?? null, drop = bd.drop ?? null, water = bd.water ?? null, sky = bd.sky ?? null;
  if (!land && !water && !sky) return null;
  const n = SPOKES, z = land?.z ?? 0, fp = footprint(map, z, n), [cx, cz] = fp.centre;
  const yLand = z * UNIT + LIFT - 0.04;
  // The inner edge: the ground's reach, widened by a spoke either side, so the land always starts under the map's own tiles.
  const rIn = new Float64Array(n);
  for (let i = 0; i < n; i++) rIn[i] = Math.max(fp.rIn[(i + n - 1) % n], fp.rIn[i], fp.rIn[(i + 1) % n]) - 0.35;
  const rOut = new Float64Array(n);
  for (let i = 0; i < n; i++) rOut[i] = Math.max(rIn[i] + 0.35, fp.rOut[(i + n - 1) % n], fp.rOut[i], fp.rOut[(i + 1) % n]);
  // The coast. With no drop the land runs on everywhere (to FAR). With one, the map stands on a headland with the drop all round it, a few feet past its outermost tiles
  // (and past what is above the land), and the sides `open` leaves out are the mainland: the half-plane beyond a straight coast across the map, whose line is placed so
  // that the headland is open over the named sides. `ml` is the mainland's line { o, d, t } (a point, the way inland, the way along), or null.
  const sides = drop ? (drop.open ?? SIDES) : [], closed = SIDES.filter((x) => !sides.includes(x));
  let ml = null;
  if (drop && closed.length) {
    let sx = 0, sz = 0;
    for (const x of closed) { sx += Math.cos(SIDE_ANGLE[x]); sz += Math.sin(SIDE_ANGLE[x]); }
    const len = Math.hypot(sx, sz);
    if (len > 0.3) {
      const d = [sx / len, sz / len], da = Math.atan2(d[1], d[0]);
      let half = 0;
      for (const x of closed) half = Math.max(half, angDiff(SIDE_ANGLE[x], da));
      half = Math.min(Math.PI, half + Math.PI / 8);
      let mean = 0; for (let i = 0; i < n; i++) mean += rIn[i]; mean /= n;
      const off = mean * Math.cos(half);
      ml = { o: [cx + d[0] * off, cz + d[1] * off], d, t: [-d[1], d[0]], off };
    }
  }
  const lineR = (i) => { if (!ml) return Infinity; const a = (i / n) * TAU, c = Math.cos(a) * ml.d[0] + Math.sin(a) * ml.d[1]; return c > 0.02 ? ml.off / c : Infinity; };
  const edge = new Float64Array(n), joined = new Uint8Array(n), eo = new Float64Array(n);
  for (let i = 0; i < n; i++) { const a = (i / n) * TAU, wob = 1.1 + 2.2 * fbm(Math.cos(a) * 3 + 11, Math.sin(a) * 3 + 5); eo[i] = drop ? rOut[i] + 0.25 + wob : FAR; }
  if (drop) bridgeBays(bridgeBays(eo));       // twice: a bay bridged leaves no new notch beside it
  for (let i = 0; i < n; i++) {
    const lr = lineR(i);
    joined[i] = lr <= eo[i] ? 1 : 0;
    edge[i] = joined[i] ? Math.max(rIn[i], lr) : eo[i];
  }
  // Whether a point is on the headland's land: within its edge on its spoke. A joined spoke's land runs out to the mainland's line, so the stretch of the line where
  // the headland meets the mainland is inside it (look pass 2 of #2068: the mainland's cliff was drawn there, under the headland's grass, and showed through it
  // as dark stubs wherever the land rolled a little lower than the cliff top).
  const inHeadland = (x, zz, slack = 0) => { const a = Math.atan2(zz - cz, x - cx), f = ((((a / TAU) * n) % n) + n) % n, i = Math.round(f) % n; return Math.hypot(x - cx, zz - cz) <= edge[i] + slack; };
  const yTo = drop ? drop.to * UNIT + LIFT : yLand;
  const height = Math.max(0, yLand - yTo), slope = drop?.face === 'slope';
  const footPush = (f, a) => (slope ? f * height * 1.15 : f * height * 0.14 + 1.4 * (fbm(a * 9, f * 5 + 2) - 0.5) * Math.sin(Math.PI * Math.min(1, f * 1.4)));
  const kind = land?.kind ?? 'grass';
  const base = colours[kind] ?? { grass: [0.43, 0.56, 0.33], rock: [0.47, 0.45, 0.42], sand: [0.78, 0.71, 0.53] }[kind];
  const at = (i, r) => { const a = (i / n) * TAU; return [cx + Math.cos(a) * r, cz + Math.sin(a) * r]; };
  const out = { land: [], cliff: [], fill: [], tris: 0 }, junctions = [];
  const push = (arr, p, nrm, c) => arr.push(p[0], p[1], p[2], nrm[0], nrm[1], nrm[2], c[0], c[1], c[2]);
  const triN = (a, b, c) => { const u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], v = [c[0] - a[0], c[1] - a[1], c[2] - a[2]]; const x = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]]; const l = Math.hypot(...x) || 1; return [x[0] / l, x[1] / l, x[2] / l]; };

  if (land) {
    // The land: rings out from the inner edge to the cliff top (or FAR). Past 12 units it rolls a little, never at the cliff top or by the map.
    const colourAt = (x, y) => { const v = fbm(x / 9, y / 9), d = fbm(x / 2.2 + 40, y / 2.2 + 17); const k = 0.82 + 0.3 * v + 0.08 * (d - 0.5); return [base[0] * k * (kind === 'grass' ? 1.02 - 0.12 * (v - 0.5) : 1), base[1] * k, base[2] * k * (kind === 'grass' ? 0.9 + 0.2 * d : 1)]; };
    const ring = (i, t) => {
      const r = Math.min(rIn[i] + t, edge[i]), [x, zz] = at(i, r), roll = smooth(12, 40, r - rIn[i]) * smooth(0, 8, edge[i] - r);
      return [x, yLand + roll * 2.4 * (fbm(x / 23, zz / 23) - 0.45), zz];
    };
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n;
      for (let k = 0; k < RINGS.length - 1; k++) {
        if (rIn[i] + RINGS[k] >= edge[i] && rIn[j] + RINGS[k] >= edge[j]) break;
        const a = ring(i, RINGS[k]), b = ring(j, RINGS[k]), c = ring(j, RINGS[k + 1]), d = ring(i, RINGS[k + 1]);
        for (const tri of [[a, c, b], [a, d, c]]) { const nn = triN(...tri); const up = nn[1] < 0 ? nn.map((v) => -v) : nn; for (const p of tri) push(out.land, p, up, colourAt(p[0], p[2])); }
      }
    }
    // Where the headland's edge leaves the mainland's line (a spoke that reaches the line beside one that stops short of it), the land between the two spokes'
    // edge points and the line is filled, and the gap's open side (from the short spoke's edge to the line along it) gets its own face below (look pass 2 of #2068:
    // without it the ground had a hole there, through which the faces under it showed as grey wedges).
    if (ml && drop) for (let i = 0; i < n; i++) {
      const j = (i + 1) % n;
      if (joined[i] === joined[j]) continue;
      const a = joined[i] ? i : j, b = joined[i] ? j : i, lr = lineR(b);
      if (!Number.isFinite(lr) || lr - edge[b] < 0.05) continue;
      const pa = at(a, edge[a]), pb = at(b, edge[b]), qb = at(b, lr), y = yLand - 0.01;
      const tri = [[pa[0], y, pa[1]], [pb[0], y, pb[1]], [qb[0], y, qb[1]]];
      for (const p of tri) push(out.land, p, [0, 1, 0], colourAt(p[0], p[2]));
      const t = [qb[0] - pb[0], qb[1] - pb[1]], tl = Math.hypot(...t) || 1;
      let away = [-t[1] / tl, t[0] / tl];
      if (away[0] * (pa[0] - pb[0]) + away[1] * (pa[1] - pb[1]) > 0) away = [-away[0], -away[1]];
      junctions.push({ p: pb, q: qb, away, a: (b / n) * TAU });
    }
    // The mainland: a grid along and away from its coast, a little under the headland's land where they meet.
    if (ml) {
      const S = [0, 2, 4, 6, 9, 12, 16, 21, 27, 35, 45, 58, 75, 100, 135, 180, FAR], along = [...S.slice(1).reverse().map((v) => -v), ...S], inl = [0, 1, 3, 6, 10, 16, 24, 35, 50, 70, 100, 150, FAR];
      const M = (sv, tv) => { const x = ml.o[0] + ml.t[0] * sv + ml.d[0] * tv, zz = ml.o[1] + ml.t[1] * sv + ml.d[1] * tv, roll = smooth(40, 90, tv); return [x, yLand - 0.02 + roll * 2.4 * (fbm(x / 23, zz / 23) - 0.45), zz]; };
      for (let a = 0; a < along.length - 1; a++) for (let k = 0; k < inl.length - 1; k++) {
        const p = M(along[a], inl[k]), q = M(along[a + 1], inl[k]), r = M(along[a + 1], inl[k + 1]), d = M(along[a], inl[k + 1]);
        for (const tri of [[p, r, q], [p, d, r]]) { const nn = triN(...tri); const up = nn[1] < 0 ? nn.map((v) => -v) : nn; for (const v of tri) push(out.land, v, up, colourAt(v[0], v[2])); }
      }
    }
    // The cells inside the outline that the map has no tile in (a bay of the outline, or ground the viewer was not sent): flat hexes of land. Every cell of
    // the grid within the inner edge is looked at (no flood out from the tiles sent, which a narrow place in the outline could stop); the holes inside the tiles
    // (a stair well, a pit) are in `filled` and stay open.
    const G = fp.G;
    if (G.kind === 'hex') {
      let R = 0; for (let i = 0; i < n; i++) R = Math.max(R, rIn[i] + 1.5);
      const corners = [[-1, -1], [1, -1], [-1, 1], [1, 1]].map(([sx, sz]) => G.fromWorld(cx + sx * R, cz + sz * R));
      const q0 = Math.min(...corners.map((h) => h.q)), q1 = Math.max(...corners.map((h) => h.q)), r0 = Math.min(...corners.map((h) => h.r)), r1 = Math.max(...corners.map((h) => h.r)), pad = r1 - r0;
      for (let r = r0; r <= r1; r++) for (let q = q0 - pad; q <= q1 + pad; q++) {
        const h = { q, r }, k = col(h);
        if (fp.filled.has(k)) continue;
        const w = G.toWorld(h), a = Math.atan2(w.z - cz, w.x - cx), i = ((Math.floor((a / TAU) * n) % n) + n) % n, d = Math.hypot(w.x - cx, w.z - cz);
        // Wholly outside the inner edge (the rings cover it), as the farthest of the spokes round it has it: where the edge steps out from one spoke to the next,
        // the rings start on the line between them and a cell inside that line is the fill's.
        let reach = 0; for (let o = -1; o <= 2; o++) reach = Math.max(reach, rIn[(i + o + n) % n]);
        if (d - 1 > reach + 0.2) continue;
        const c = [w.x, yLand + 0.012, w.z], ring6 = Array.from({ length: 6 }, (_, m) => { const t = Math.PI / 6 + (m * Math.PI) / 3; return [w.x + Math.cos(t) * 1.02, yLand + 0.012, w.z + Math.sin(t) * 1.02]; });
        for (let m = 0; m < 6; m++) for (const p of [c, ring6[(m + 1) % 6], ring6[m]]) push(out.fill, p, [0, 1, 0], colourAt(p[0], p[2]));
      }
    }
  }

  if (land && drop && height > 0.05) {
    // The face: rows from the cliff top down to `drop.to`, pushed out by the noise of the rock (a slope leans out at about 40 degrees).
    const rock = slope ? [0.42, 0.44, 0.3] : [0.5, 0.47, 0.43];
    // #2077 (look pass 3, item 2): the foot is pushed out along the coast's own normal at each spoke (the mean of the two stretches' either side), not along the spoke:
    // where the edge steps in from one spoke to the next (a wing of the keep), the face there runs nearly along the spokes, and a push along them stretched its foot
    // out past the land's end as a spike of cliff floating beside the keep.
    const top = Array.from({ length: n }, (_, i) => at(i, edge[i])), segN = top.map((p, i) => {
      const q = top[(i + 1) % n], t = [q[0] - p[0], q[1] - p[1]], l = Math.hypot(...t) || 1, m = [(p[0] + q[0]) / 2 - cx, (p[1] + q[1]) / 2 - cz];
      const o = [t[1] / l, -t[0] / l]; return o[0] * m[0] + o[1] * m[1] >= 0 ? o : [-o[0], -o[1]];
    });
    const away = top.map((p, i) => { const a = segN[(i + n - 1) % n], b = segN[i], v = [a[0] + b[0], a[1] + b[1]], l = Math.hypot(...v); const ang = (i / n) * TAU; return l > 0.2 ? [v[0] / l, v[1] / l] : [Math.cos(ang), Math.sin(ang)]; });
    const P = (i, f) => { const a = (i / n) * TAU, push = footPush(f, a); return [top[i][0] + away[i][0] * push, yLand - f * (height + 0.6), top[i][1] + away[i][1] * push]; };
    const tone = (p, f) => {
      const band = 0.9 + 0.12 * Math.sin(p[1] * 1.7 + 3 * fbm(p[0] / 6, p[2] / 6)), wet = water ? smooth(2.8, 0.2, p[1] - (water.z * UNIT + LIFT)) : 0;
      const moss = slope ? 1 : smooth(0.12, 0, f);
      const c = rock.map((v) => v * band * (0.86 + 0.28 * fbm(p[0] / 3, p[1] / 3 + p[2] / 3)) * (1 - 0.45 * wet));
      return moss > 0 ? c.map((v, k) => v + (base[k] * 0.85 - v) * moss * 0.8) : c;
    };
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n;
      if (joined[i] || joined[j]) continue;
      for (let k = 0; k < CLIFF_ROWS; k++) {
        const f0 = k / CLIFF_ROWS, f1 = (k + 1) / CLIFF_ROWS, a = P(i, f0), b = P(j, f0), c = P(j, f1), d = P(i, f1);
        for (const tri of [[a, b, c], [a, c, d]]) { const nn = triN(...tri); for (const p of tri) push(out.cliff, p, nn, tone(p, (yLand - p[1]) / (height + 0.6))); }
      }
    }
    // The open side of each gap filled where the headland leaves the mainland's line: the same face, from the short spoke's edge to the line.
    for (const J of junctions) {
      const S = 3, Pj = (s, f) => { const push = footPush(f, J.a + s), x = J.p[0] + (J.q[0] - J.p[0]) * s + J.away[0] * push, zz = J.p[1] + (J.q[1] - J.p[1]) * s + J.away[1] * push; return [x, yLand - f * (height + 0.6), zz]; };
      for (let m = 0; m < S; m++) for (let k = 0; k < CLIFF_ROWS; k++) {
        const f0 = k / CLIFF_ROWS, f1 = (k + 1) / CLIFF_ROWS, a = Pj(m / S, f0), b = Pj((m + 1) / S, f0), c = Pj((m + 1) / S, f1), d = Pj(m / S, f1);
        for (const tri of [[a, b, c], [a, c, d]]) { let nn = triN(...tri); if (nn[0] * J.away[0] + nn[2] * J.away[1] < 0) { tri.reverse(); nn = triN(...tri); } for (const p of tri) push(out.cliff, p, nn, tone(p, (yLand - p[1]) / (height + 0.6))); }
      }
    }
    // The mainland's coast: the same face along its line, toward the sea, every 2 units out to the far plane, but not where the headland stands on it.
    if (ml) {
      const Q = (sv, f) => { const push = footPush(f, sv * 0.05 + 3), x = ml.o[0] + ml.t[0] * sv - ml.d[0] * push, zz = ml.o[1] + ml.t[1] * sv - ml.d[1] * push; return [x, yLand - f * (height + 0.6), zz]; };
      for (let sv = -FAR; sv < FAR; sv += 2) {
        const top0 = Q(sv, 0), top1 = Q(sv + 2, 0);
        if (inHeadland(top0[0], top0[2], 0.5) || inHeadland(top1[0], top1[2], 0.5)) continue;
        if (Math.hypot(top0[0] - cx, top0[2] - cz) > FAR) continue;
        for (let k = 0; k < CLIFF_ROWS; k++) {
          const f0 = k / CLIFF_ROWS, f1 = (k + 1) / CLIFF_ROWS, a = Q(sv, f0), b = Q(sv + 2, f0), c = Q(sv + 2, f1), d = Q(sv, f1);
          for (const tri of [[a, c, b], [a, d, c]]) { const nn = triN(...tri); for (const p of tri) push(out.cliff, p, nn, tone(p, (yLand - p[1]) / (height + 0.6))); }
        }
      }
    }
  }

  let sea = null;
  if (water) {
    // The sea's grid: denser by the middle. `shore` is how far each vertex is out past the cliff foot (or the inner edge, with no cliff), in drawing units:
    // the foam is where it is small, and the sea is not drawn where it is below zero by more than a little (under the land and the map).
    const N = SEA_N, pos = new Float32Array(N * N * 3), shore = new Float32Array(N * N), idx = [];
    const yW = water.z * UNIT + LIFT - 0.12;
    const foot = new Float64Array(n);
    const fw = Math.min(1, (yLand - yW) / (height + 0.6 || 1));
    for (let i = 0; i < n; i++) foot[i] = land ? (drop ? (joined[i] ? 0 : edge[i] + footPush(fw, (i / n) * TAU)) : edge[i]) : rIn[i] - 0.4;
    for (let v = 0; v < N; v++) for (let u = 0; u < N; u++) {
      const s = (t) => Math.sign(t) * Math.abs(t) ** 1.7 * SEA_HALF, x = cx + s((u / (N - 1)) * 2 - 1), zz = cz + s((v / (N - 1)) * 2 - 1);
      const a = Math.atan2(zz - cz, zz === cz && x === cx ? 1 : x - cx), f = (((a / TAU) * n) % n + n) % n, i0 = Math.floor(f) % n, i1 = (i0 + 1) % n, t = f - Math.floor(f);
      const o = v * N + u;
      pos[o * 3] = x; pos[o * 3 + 1] = yW; pos[o * 3 + 2] = zz;
      let sh = Math.hypot(x - cx, zz - cz) - (foot[i0] * (1 - t) + foot[i1] * t);
      if (ml && land) { const tv = (x - ml.o[0]) * ml.d[0] + (zz - ml.o[1]) * ml.d[1]; sh = Math.min(foot[i0] && foot[i1] ? sh : Infinity, -tv - footPush(fw, 0)); }
      shore[o] = sh;
    }
    for (let v = 0; v < N - 1; v++) for (let u = 0; u < N - 1; u++) { const a = v * N + u, b = a + 1, c = a + N + 1, d = a + N; idx.push(a, c, b, a, d, c); }
    sea = { pos, shore, index: idx, y: yW, kind: water.kind };
  }
  out.tris = (out.land.length + out.cliff.length + out.fill.length) / 27 + (sea ? sea.index.length / 3 : 0);
  return {
    land: new Float32Array(out.land), cliff: new Float32Array(out.cliff), fill: new Float32Array(out.fill), sea,
    edge, rIn, joined, sky: sky ?? 'day', centre: fp.centre, seaward: ml ? [-ml.d[0], -ml.d[1]] : null, coast: ml ? [ml.o[0], ml.o[1]] : null, allLand: !!land && !drop, landColour: base ?? null, yLand, landZ: land ? z : null, tris: out.tris,
    sig: groundsSig(map),
  };
}

// What the grounds are built from: the backdrop and the map's tiles at the land's height and above it (the outline). A change to anything else does not build them again.
export function groundsSig(map) {
  const bd = map?.backdrop;
  if (!bd) return '';
  const z = bd.land?.z ?? 0;
  return `${map.id}|${JSON.stringify(bd)}|${map.levels.map((l) => (l.z >= z - 2.5 ? Object.keys(l.tiles).length + ':' + l.id : '')).join(',')}`;
}

// #2072 (KT52 finding 2): below the land (a cellar, the crypts) the view is inside the rock. `rockAround` gives the level looked at there (the highest level
// at or under `ceiling` and under the land) and the cells round its tiles out to `rings` hexes, each with its ring (1 beside a tile); the renderer draws them
// as a block of matte rock to the cut-wall height (three-build.js buildTerrain), its colour going from ROCK_NEAR beside the rooms to the dark of the rock
// beyond (ROCK_DARK, also the clear and fog colour below the land), so no edge shows. Null with the view at or over the land, or no land in the backdrop.
// Only the tiles sent of that level shape it: what a player was not sent of it is rock.
export const ROCK_RINGS = 12;
export const ROCK_NEAR = [0.2, 0.185, 0.17];
export const ROCK_DARK = [0.035, 0.032, 0.03];
export function rockAround(map, ceiling, rings = ROCK_RINGS) {
  const land = map?.backdrop?.land;
  if (!land || !(ceiling < (land.z ?? 0))) return null;
  let lv = null;
  for (const l of map.levels ?? []) if (l.z <= ceiling && l.z < (land.z ?? 0) && Object.keys(l.tiles).length && (!lv || l.z > lv.z)) lv = l;
  if (!lv) return null;
  const G = gridOf(map), at = new Map();
  let ring = Object.keys(lv.tiles).map((k) => { const [q, r] = k.split(',').map(Number); return { q, r }; });
  for (let i = 1; i <= rings && ring.length; i++) {
    const next = [];
    for (const h of ring) for (const n of G.neighbors(h)) { const k = col(n); if (lv.tiles[k] || at.has(k)) continue; at.set(k, i); next.push(n); }
    ring = next;
  }
  return { level: lv.id, z: lv.z, rings, cells: [...at].sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0)) };
}
// The colour lit below the land: a cell of rock at ring `i` of `rings` (the far ring is ROCK_DARK under the floors' light of an upward face, 0.97, so it meets the clear colour).
export const rockColour = (i, rings = ROCK_RINGS) => { const t = smooth(1, rings, i); return ROCK_NEAR.map((v, j) => v + (ROCK_DARK[j] / 0.97 - v) * t); };

// #2072: the colours below the land, in skyColours' shape: the clear and fog colour is the dark of the rock, the light is neither the hour's nor warmed (the rooms are
// lit as a map with no backdrop is), and no sky light on an upright face.
export const underColours = () => ({ horizon: ROCK_DARK.slice(), zenith: ROCK_DARK.slice(), sun: [0, 0, 0], warm: 0, grade: [1, 1, 1], fill: [0, 0, 0] });

// The sky's colours for the hour: `lt` is three-build.js lightAt's { light, sky } (as the renderer eases it), or a full day for `sky: 'day'`.
// Returns { horizon, zenith, sun } as [r, g, b]: the horizon is also the fog colour of everything drawn, so the sea fades into the sky.
export function skyColours(lt, mode = 'clock', clock = 720) {
  const day = mode === 'day' || !lt, L = day ? { light: [1, 1, 1], sky: 1 } : lt;
  const k = (c) => c.map((v, i) => v * L.sky * (0.45 + 0.55 * L.light[i]));
  // The low sun of late afternoon and early morning warms the haze at the horizon and the sun's own colour.
  const h = ((((clock % 1440) + 1440) % 1440) / 60), warm = day ? 0 : Math.max(smooth(14.5, 18, h) * (1 - smooth(19.5, 21, h)), smooth(5, 6, h) * (1 - smooth(7.5, 9, h)));
  const mix = (a, b, t) => a.map((v, i) => v + (b[i] - v) * t);
  // `grade` multiplies the hour's light on everything drawn (a low sun warms the stone and the grass, not only the sky); `fill` is the light of the open sky on an
  // upright face (a wall, the cliff), added to the sun's, so the side of a keep away from the sun reads as stone in shade and not as a black slab.
  return {
    horizon: k(mix([0.74, 0.83, 0.9], [0.98, 0.8, 0.62], warm * 0.55)), zenith: k(mix([0.25, 0.47, 0.76], [0.3, 0.42, 0.66], warm * 0.5)),
    sun: mix([1.0 * L.light[0], 0.93 * L.light[1], 0.8 * L.light[2]], [1.15, 0.78, 0.5], warm * 0.7), warm,
    grade: (lt?.light ?? [1, 1, 1]).map((v, i) => v * [1.12, 0.99, 0.84][i] ** warm),
    fill: [0.16, 0.18, 0.22].map((v, i) => v * L.sky * (0.5 + 0.5 * L.light[i])),
  };
}

// Where the sun stands at an hour (`clock`, minutes) under `sky: 'clock'`: the way toward it in drawing units (x east, y up, z south), east in the morning, south
// at noon, west in the evening, its height following the day (about 57 degrees at noon, 30 at four in the afternoon), never lower than about 17 degrees, so a wall
// that faces it is lit and no shadow runs off the map. Null under `sky: 'day'` (the renderer keeps its own fixed sun).
export function sunAt(clock, mode = 'clock') {
  if (mode === 'day') return null;
  const h = (((clock % 1440) + 1440) % 1440) / 60, H = ((h - 12) / 12) * Math.PI;
  const el = Math.max(0.3, Math.sin((Math.PI * (h - 6)) / 12) * 1.0);
  const x = -Math.sin(H), z = Math.cos(H), l = Math.hypot(x, z) || 1;
  return [(x / l) * Math.cos(el), Math.sin(el), (z / l) * Math.cos(el)];
}

// The turn of the first view of a backdrop with a mainland (look pass 2 of #2068; render-three.js, as its camera's yaw: the eye is at the middle plus
// [sin, cos] of it): from behind the party at `at` as seen from the middle of the headland, so it looks over the party at the keep and out to sea; leaning a
// little to the mainland's side, so the view runs along the headland and not across a bay; and turned FIRST_TURN toward the sun (`sun`, sunAt's way), so a low
// sun's warm haze leans into the picture (no more, so a phone's narrow view keeps the keep in it). A party at the middle is looked at from the mainland's side.
// #2077 (look pass 3, item 3): on a narrow screen (`narrow`, a phone held upright: about a fifth of a turn across) the lean and the turn put the keep at the edge of the
// picture, so there the view looks straight from the party at the middle of the headland.
export const FIRST_TURN = 0.15;
export function firstYaw(data, at, sun, narrow = false) {
  const sw = data.seaward ?? [0, -1], v = [at[0] - data.centre[0], at[1] - data.centre[1]], vl = Math.hypot(...v);
  const out = vl > 2 ? [v[0] / vl, v[1] / vl] : [-sw[0], -sw[1]], lean = narrow ? 0 : 0.3, dir = [out[0] - sw[0] * lean, out[1] - sw[1] * lean], y0 = Math.atan2(dir[0], dir[1]);
  if (narrow) return y0;
  const looks = (y) => -Math.sin(y) * (sun?.[0] ?? 0) - Math.cos(y) * (sun?.[2] ?? 0);       // the view's way along the ground toward the sun
  return looks(y0 + FIRST_TURN) >= looks(y0 - FIRST_TURN) ? y0 + FIRST_TURN : y0 - FIRST_TURN;
}

// #2077 (look pass 3, item 3): how far back the first view stands (render-three.js, its camera's `dist`), so the headland in front of the party (the keep on it) is
// across the picture: for each spoke of the outline ahead of the party `at` (the view turned `yaw`, pitched `pitch`, the lens `half` rad high on a screen `aspect`
// wide to its height), far enough back that the spoke's end is within FIRST_FILL of the picture's half-width at its depth. Never nearer than `min` (the table's
// farthest zoom, which a wide screen keeps) nor farther than FIRST_MAX (the fog starts past the keep; the far plane is 200).
export const FIRST_MAX = 80, FIRST_FILL = 1;
export function firstDist(data, at, { yaw, pitch, aspect, half = 0.375, min = 48 }) {
  const f = [-Math.sin(yaw), -Math.cos(yaw)], side = [f[1], -f[0]], tanH = Math.tan(half) * aspect * FIRST_FILL, n = data.rIn.length;
  let need = 0;
  for (let i = 0; i < n; i++) {
    const a = (i / n) * TAU, p = [data.centre[0] + Math.cos(a) * data.rIn[i] - at[0], data.centre[1] + Math.sin(a) * data.rIn[i] - at[1]];
    const ahead = p[0] * f[0] + p[1] * f[1];
    if (ahead <= 0) continue;
    need = Math.max(need, (Math.abs(p[0] * side[0] + p[1] * side[1]) / tanH - ahead) / Math.cos(pitch));
  }
  return Math.max(min, Math.min(FIRST_MAX, need));
}

// Whether the scenery moves (the sea's waves, the foam, the cloud shadows): the Setup choice `mode` ('auto', 'on', 'off'), the governor's step (`level`: its last
// step, `half`, stops it under 'auto'), and the page's reduced-motion wish (stops it under 'auto'). Pure.
export const SCENERY_MODES = ['auto', 'on', 'off'];
export function sceneryMoves(mode, level, reduced = false) {
  if (mode === 'on') return true;
  if (mode === 'off') return false;
  return !level?.half && !reduced;
}
// The clock of the moving scenery for one frame (review of #2068): null while it does not move; else `time`, the seconds since `t0`, set on every frame (a frame
// drawn for anything else shows the waves where they are now, so continuous redraws do not freeze them), and `redraw`, whether the scenery alone asks for a frame:
// at most every `idle` seconds since the last one drawn.
export function sceneryClock({ moving, now, drawnAt, t0, idle }) {
  return moving ? { time: now - t0, redraw: now - drawnAt >= idle } : null;
}
// The stored choice or the address's `?scenery=` for one visit (which wins).
export function sceneryMode(search = '', pref) {
  let addr = null;
  try { addr = new URLSearchParams(search).get('scenery'); } catch { /* no address */ }
  if (SCENERY_MODES.includes(addr)) return addr;
  return SCENERY_MODES.includes(pref) ? pref : 'auto';
}

// ---------- shaders ----------
// How much of the far sea is the horizon's haze at the far plane (SEA_FS), where the sky's own sea goes on from it to the horizon (SKY_FS).
export const SEA_HAZE = 0.4;
// #2077: how much of the far land is haze at the far plane (LAND_FS), where the sky's land goes on from it to the horizon (FAR_GLSL): a mainland recedes into the haze, not into a wall of it.
export const LAND_HAZE = 0.72;
// The land and the cliff: a colour per vertex, the sun as the map's own shader has it (`uLight`, the hour's `uGrade`), slow cloud shadows drifting over the land,
// and fog to the horizon colour, full by the far plane.
const NOISE_GLSL = `
float hash2(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
float vnoise(vec2 p) { vec2 i = floor(p), f = fract(p); vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash2(i), hash2(i + vec2(1.0, 0.0)), u.x), mix(hash2(i + vec2(0.0, 1.0)), hash2(i + vec2(1.0, 1.0)), u.x), u.y); }
float clouds(vec2 xz, float t) { vec2 p = xz / 34.0 + vec2(t * 0.012, t * 0.007); return smoothstep(0.5, 0.78, 0.65 * vnoise(p) + 0.35 * vnoise(p * 2.3 + 5.1)); }`;
// #2077: the horizon's haze for a view along d, warmed toward a low sun: the land's fog, the sky's horizon and the far sea's haze alike.
const HAZE_GLSL = `
uniform vec3 uHorizon, uSun, uLight, uEye;
vec3 hazeOf(vec3 d) {
  vec2 dh = normalize(d.xz + vec2(1e-5, 0.0)), sh = normalize(uLight.xz + vec2(1e-5, 0.0));
  float low = 1.0 - smoothstep(0.2, 0.95, uLight.y), toSun = max(dot(dh, sh), 0.0);
  return mix(uHorizon, uHorizon * vec3(1.1, 0.9, 0.72) + uSun * vec3(0.18, 0.1, 0.03), low * (0.12 + 0.88 * pow(toSun, 1.5)));
}`;
export const LAND_VS = `
attribute vec3 aCol;
uniform vec3 uLight, uGrade, uFill; uniform vec2 uFog;
varying vec3 vCol; varying float vFog; varying vec2 vXZ; varying vec3 vW;
void main() {
  vec4 w = modelMatrix * vec4(position, 1.0);
  vec3 n = normalize(normal);
  float l = 0.56 + 0.5 * max(dot(n, uLight), 0.0);
  vCol = aCol * (l * uGrade + uFill * (1.0 - abs(n.y))); vXZ = w.xz; vW = w.xyz;
  gl_Position = projectionMatrix * viewMatrix * w;
  vFog = smoothstep(uFog.x, uFog.x + uFog.y, gl_Position.w);
}`;
export const LAND_FS = `
uniform float uTime, uCloud;
const float LAND_HAZE = ${LAND_HAZE.toFixed(2)};
varying vec3 vCol; varying float vFog; varying vec2 vXZ; varying vec3 vW;${NOISE_GLSL}${HAZE_GLSL}
void main() {
  vec3 col = vCol * (1.0 - uCloud * 0.2 * clouds(vXZ, uTime));
  gl_FragColor = vec4(mix(col, hazeOf(vW - uEye), vFog * LAND_HAZE), 1.0);       // #2077: into the haze the sky has beyond it (warmer toward a low sun), keeping some green to the far plane, where the sky's land (FAR_GLSL) goes on from it
}`;
// #2077 (look pass 3, item 1): what lies past the far plane, shared by the sky (SKY_FS) and the far part of the sea mesh (SEA_FS), so the two meet without a seam.
// `hazeOf` is the horizon's haze for a view along `d` (warmed toward a low sun); `farSea` is what a view along `d` sees on the water plane `t` away: the open sea from its
// colour at the far plane into the haze, with the low sun's glint; over the mainland (`uCoast`: a point of its coast line and 1, else 0; the way inland is -uSeaward)
// the haze (judged where the view meets the land's height, `uLandY`), so the mainland's land, fogged into the haze by the far plane, ends in the same haze and not against a band of sea (look pass 3, item 2: it read as a
// floating strip). The mesh's sea takes farSea's colour by FAR_SEA (drawing units from the eye), within the mesh and the far plane alike.
export const FAR_SEA = [150, 182];
export const FAR_GLSL = `${HAZE_GLSL}
const float SEA_HAZE = ${SEA_HAZE.toFixed(2)}, LAND_HAZE = ${LAND_HAZE.toFixed(2)};
uniform vec3 uZenith, uDeep, uGrade, uLandCol; uniform float uSea, uLandY; uniform vec2 uSeaward; uniform vec3 uCoast;
float seaSide(vec3 d) {
  if (uCoast.z > 1.5) return 0.0;       // land all round (no drop): the land runs on past the far plane on every side
  if (uCoast.z < 0.5) return dot(uSeaward, uSeaward) > 0.0 ? smoothstep(-0.3, 0.15, dot(normalize(d.xz + vec2(1e-5, 0.0)), uSeaward)) : 1.0;
  vec2 p = uEye.xz + d.xz * max(uEye.y - uLandY, 0.0) / max(-d.y, 1e-4);       // where the view meets the land's height: over the mainland, it is the mainland's (past the far plane)
  return smoothstep(-2.0, 2.0, dot(p - uCoast.xy, uSeaward));
}
vec3 farSea(vec3 d, float t) {
  vec3 haze = hazeOf(d);
  float far = clamp(log(max(t, 200.0) / 200.0) / log(16.0), 0.0, 1.0);
  vec3 sea = mix((uDeep * 1.4 + vec3(0.03, 0.1, 0.16)) * uGrade, mix(haze, uZenith, 0.5), 0.35);
  sea += uSun * pow(max(dot(vec3(d.x, abs(d.y), d.z), uLight), 0.0), 40.0) * 0.45 * (1.0 - far);
  float side = seaSide(d), tl = max(uEye.y - uLandY, 0.0) / max(-d.y, 1e-4), farL = clamp(log(max(tl, 200.0) / 200.0) / log(16.0), 0.0, 1.0);
  vec3 land = uCoast.z > 0.5 ? mix(mix(uLandCol * uGrade * (0.56 + 0.5 * max(uLight.y, 0.0)), haze, LAND_HAZE), haze, farL * farL * farL) : haze;       // the land past the far plane, from its own colour there into the haze
  return mix(land, mix(mix(sea, haze, SEA_HAZE), haze, far * far * far), uSea * side);
}`;
// The weight of farSea in the mesh's sea at `dist` drawing units from the eye (the GLSL's smoothstep over FAR_SEA): 0 near, 1 from FAR_SEA[1] on, before the far plane (200).
export const farSeaWeight = (dist) => smooth(FAR_SEA[0], FAR_SEA[1], dist);
// The GLSL's seaSide with a coast, for a view from `eye` along `d` (both [x, y, z]): 1 where it meets the land's height (`landY`) on the sea's side of the mainland's
// line (`coast` a point of it [x, z], `seaward` the way out to sea), 0 over the mainland, eased over 4 units.
export function seaSideAt(eye, d, coast, seaward, landY) {
  const t = Math.max(eye[1] - landY, 0) / Math.max(-d[1], 1e-4), p = [eye[0] + d[0] * t, eye[2] + d[2] * t];
  return smooth(-2, 2, (p[0] - coast[0]) * seaward[0] + (p[1] - coast[1]) * seaward[1]);
}
// The sea: a few long, low waves moved in the vertex shader; the surface's slope worked out per pixel from the same waves (and two short ripples), so the sun
// glints and the sky shows in it at a low angle; foam where the shore distance is small; fog to the horizon colour. `uTime` stands still when the scenery does not move.
const WAVES = `
const vec4 W0 = vec4(0.83, 0.55, 0.115, 0.55), W1 = vec4(-0.45, 0.89, 0.17, 0.42), W2 = vec4(0.2, -0.98, 0.29, 0.35);
float wave(vec4 w, vec2 p, float t) { return sin(dot(w.xy, p) * w.z + t * w.w); }
vec2 waveD(vec4 w, vec2 p, float t) { return w.xy * w.z * cos(dot(w.xy, p) * w.z + t * w.w); }`;
export const SEA_VS = `
attribute float aShore;
uniform float uTime, uAmp; uniform vec2 uFog;
varying float vFog, vShore; varying vec3 vW;${WAVES}
void main() {
  vec4 w = modelMatrix * vec4(position, 1.0);
  float calm = smoothstep(-1.0, 6.0, aShore);
  w.y += uAmp * calm * (0.5 * wave(W0, w.xz, uTime) + 0.3 * wave(W1, w.xz, uTime) + 0.2 * wave(W2, w.xz, uTime));
  vW = w.xyz; vShore = aShore;
  gl_Position = projectionMatrix * viewMatrix * w;
  vFog = smoothstep(uFog.x, uFog.x + uFog.y, gl_Position.w);
}`;
export const SEA_FS = `
uniform float uTime, uAmp, uCloud, uFoam; uniform vec3 uShallow;
varying float vFog, vShore; varying vec3 vW;${WAVES}${NOISE_GLSL}${FAR_GLSL}
void main() {
  if (vShore < -1.2) discard;
  vec2 p = vW.xz; float t = uTime;
  vec2 g = uAmp * (0.5 * waveD(W0, p, t) + 0.3 * waveD(W1, p, t) + 0.2 * waveD(W2, p, t));
  g += 0.05 * (vec2(cos(p.x * 1.9 + t * 1.3), sin(p.y * 2.3 - t * 1.1)) + vec2(sin(p.y * 3.1 + t * 1.7), cos(p.x * 2.7 + t * 1.5)));
  vec3 n = normalize(vec3(-g.x, 1.0, -g.y)), v = normalize(uEye - vW);
  float fres = 0.04 + 0.96 * pow(1.0 - max(dot(n, v), 0.0), 5.0);
  vec3 r = reflect(-v, n);
  vec3 skyC = mix(uHorizon, uZenith, clamp(0.35 + r.y * 2.5, 0.0, 1.0));
  float depth = smoothstep(0.0, 14.0, vShore);
  vec3 body = mix(uShallow, uDeep, depth) * uGrade * (0.75 + 0.35 * max(dot(n, uLight), 0.0));
  vec3 col = mix(body, skyC, min(0.6, fres));
  col += uSun * pow(max(dot(r, uLight), 0.0), 220.0) * 1.6;
  col *= 1.0 - uCloud * 0.18 * clouds(p, t);
  float crest = smoothstep(0.55, 1.0, 0.5 * wave(W0, p, t) + 0.3 * wave(W1, p, t) + 0.2 * wave(W2, p, t));
  col += uGrade * 0.08 * crest * (1.0 - depth * 0.5);
  float surf = vnoise(p * 1.3 + vec2(t * 0.35, -t * 0.2)), swash = 0.5 + 0.5 * sin(t * 0.9 - vShore * 1.6 + surf * 3.0);
  float foam = uFoam * (smoothstep(2.4, 0.0, vShore + 0.9 * swash) * (0.55 + 0.45 * surf) + 0.35 * smoothstep(5.0, 1.0, vShore) * step(0.78, vnoise(p * 4.0 + t * 0.3)));
  col = mix(col, vec3(0.93, 0.96, 0.97) * uGrade, clamp(foam, 0.0, 0.92));
  col = mix(col, uHorizon, vFog * SEA_HAZE);       // the open sea keeps some of its blue toward the far plane
  vec3 ray = vW - uEye; float dist = length(ray);
  gl_FragColor = vec4(mix(col, farSea(ray / max(dist, 1e-4), dist), smoothstep(${FAR_SEA[0].toFixed(1)}, ${FAR_SEA[1].toFixed(1)}, dist)), 1.0);       // #2077: the sky's own sea by the far plane and the mesh's edge, so neither shows a seam
}`;
// The sky: one triangle over the screen at the far plane, drawn after everything solid, so only the pixels nothing covers are worked out. Above the horizon a
// gradient from the haze at the horizon (warm toward a low sun, across a wide arc of it) up to the zenith, a glow round the sun and drifting cloud. Below the
// horizon (past the far plane, which a view over a high cliff sees a wide band of) the open sea runs on to the horizon on the sea's side of the map (`uSeaward`;
// every side with no mainland), from the sea's own colour at the far plane (SEA_HAZE) into the haze, with the low sun's glint on it; on the mainland's side
// and with no water, the haze. A few sums for each pixel of sky and nothing for the rest: no pass and no geometry (look pass 2 of #2068).
export const SKY_VS = `
varying vec2 vNdc;
void main() { vNdc = position.xy; gl_Position = vec4(position.xy, 1.0, 1.0); }`;
export const SKY_FS = `
uniform mat4 uInvVP; uniform float uTime, uCloud, uSeaY;
varying vec2 vNdc;${NOISE_GLSL}${FAR_GLSL}
void main() {
  vec4 a = uInvVP * vec4(vNdc, -1.0, 1.0), b = uInvVP * vec4(vNdc, 1.0, 1.0);
  vec3 d = normalize(b.xyz / b.w - a.xyz / a.w);
  float e = d.y;
  vec3 col;
  if (e >= 0.0) {
    vec3 haze = hazeOf(d);
    col = mix(haze, uZenith, 1.0 - exp(-e * 12.0));
    float s = max(dot(d, uLight), 0.0);
    col += uSun * (pow(s, 400.0) * 0.9 + pow(s, 12.0) * 0.18);
    if (e > 0.01) {
      vec2 p = d.xz / (e + 0.08) * 3.0 + vec2(uTime * 0.004, uTime * 0.0025);
      float c = smoothstep(0.45, 0.85, 0.6 * vnoise(p) + 0.4 * vnoise(p * 2.7 + 3.3)) * smoothstep(0.01, 0.2, e);
      col = mix(col, mix(haze, vec3(1.0), 0.55) * (0.75 + 0.25 * uSun), c * 0.7 * uCloud);
    }
  } else col = farSea(d, (uEye.y - uSeaY) / max(-e, 1e-4));
  gl_FragColor = vec4(col, 1.0);
}`;
// The lens of a view over a backdrop (look pass 2 of #2068): the cameras never look flatter than 0.45 rad under the horizontal (dice.js MIN_PITCH) and the lens is
// 0.75 rad tall, so the horizon would always be just over the top of the picture. A shallow view slides the picture down (the renderer's inset, the other way)
// until the horizon stands LENS_HORIZON of the way up from the middle to the top, at most LENS_MAX: the sky is in view and the creature looked at stands in the
// foreground, below the middle. Easing out between 0.6 and 0.95 rad, so a view looking down on the map is as it always was. In the units of the projection's
// shift (render-three.js #camera): negative slides the picture down.
export const LENS_HORIZON = 0.72, LENS_MAX = 0.5;
export function lensShift(pitch, half = 0.375) {
  const over = Math.tan(pitch) / Math.tan(half) - LENS_HORIZON;
  return -Math.min(LENS_MAX, Math.max(0, over)) * (1 - smooth(0.6, 0.95, pitch)) || 0;
}
