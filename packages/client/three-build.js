// What the Three.js renderer draws, as plain arrays (docs/specs/renderer.md, R11). Pure: no Three.js, no DOM, so it can be tested in Node.
// A Builder collects triangles as 10 floats a vertex (position, normal, colour with alpha), which render-three.js turns into one
// BufferGeometry per kind. The geometry comes from floors.js. This is the only place the table's picture is built (the hand-written
// renderer that once had its own copy was removed by R14 step 2, #355).
import { HEX, gridOf, col as cellCol, key as cellKey, parse as cellParse } from './shared/grid.js';
import { allTiles, deckCells, footprint, ground, landing, regionAt, shown, surfaces, under } from './shared/space.js';
import { objectBlocks, objectDef, objectSegment } from './shared/walls.js';
import { ambientAt, inView } from './shared/sight.js';
import { buildFloors, caveLevels, caveOf, cellParts, cutaway, cutRuns, hexAt, insideOf, ownCut, CUT_ABOVE } from './floors.js';

export const UNIT = Math.sqrt(3) / 5;                       // drawing units per foot: a hex is 5 ft across
export const surfY = (z, tile) => z * UNIT + (tile?.lift ?? 0.6);
const FT = UNIT, FULL = 10 * FT, WINDOW_TOP = 7 * FT, DOOR_TALL = 7 * FT, SLAB = 0.35;
export const GIRTH = { tiny: 0.55, small: 0.8, medium: 1, large: 1.7, huge: 2.5, gargantuan: 3.2 };
// On squares a Large creature fills 2 by 2 squares, Huge 3 by 3, Gargantuan 4 by 4 (SRD),, so its base is drawn wider to fill them.
const GIRTH_SQUARE = { ...GIRTH, large: 2, huge: 3, gargantuan: 4 };
export const girth = (e, G = HEX) => (G.kind === 'square' ? GIRTH_SQUARE : GIRTH)[e?.size] ?? 1;

const ZONE_TINT = { acid: [0.55, 0.85, 0.2], cold: [0.45, 0.78, 0.95], fire: [0.98, 0.45, 0.12], force: [0.75, 0.55, 0.95], lightning: [0.4, 0.55, 1], necrotic: [0.45, 0.3, 0.55],
  poison: [0.45, 0.75, 0.3], psychic: [0.9, 0.45, 0.8], radiant: [1, 0.9, 0.5], thunder: [0.65, 0.7, 0.85], bludgeoning: [0.7, 0.6, 0.5], piercing: [0.7, 0.6, 0.5], slashing: [0.7, 0.6, 0.5], neutral: [0.7, 0.75, 0.85] };
// A player's zone carries `look`, the kind of damage it deals (the view sends no steps); the DM's and a solo table's carries its steps.
const zoneType = (z) => {
  if (z.look && z.look !== 'neutral' && ZONE_TINT[z.look]) return z.look;
  const walk = (v) => {
    if (Array.isArray(v)) { for (const x of v) { const t = walk(x); if (t) return t; } return null; }
    if (v && typeof v === 'object') { if ('damage' in v && ZONE_TINT[v.type] && v.type !== 'neutral') return v.type; for (const x of Object.values(v)) { const t = walk(x); if (t) return t; } }
    return null;
  };
  return walk(z.steps);
};

// ---- Helpers the renderer, the tracker and the app share (moved here when the hand-written renderer was removed, R14 step 2, #355) ----
// The hexes a zone covers now, as [{ q, r }] with the height it lies at: laid out ones as they were, an Emanation around whoever it follows.
export function zoneHexes(state, fx) {
  const z = fx.zone; if (!z) return null;
  if (z.follows) {
    const c = state.entities[z.follows]; if (!c || c.dead) return null;
    return { at: c.pos.z ?? 0, hexes: gridOf(state.map).range(c.pos, z.area.size / 5) };
  }
  return { at: z.origin?.z ?? 0, hexes: (z.hexes ?? []).map((k) => cellParse(k)) };
}
// The edge of a fight (docs/specs/renderer.md, arena-edge notes): the lighting change (everything outside the arena dimmed) is always drawn,
// and the arena's cells take the same rim and grid as any other floor; the glowing light wall only when the device's `hextable.arenaEdge` is 'edge' (themes.js carries it
// as `arenaEdge`). A refused move flashes the edge cells nearest the hex it aimed at, whichever look is chosen.
export const edgeLook = (th) => th?.arenaEdge === 'edge';
// The cells ([col, ...]) on the border of the arena (a side faces outside it) nearest `hex`: the nearest ring and the one after it, at most eight.
export function arenaFlashCells(map, enc, hex, ceiling = Infinity) {
  if (!enc?.arena || !hex) return [];
  const G = gridOf(map), seen = new Map();
  for (const h of allTiles(map)) {
    const k = cellCol(h);
    if (h.z > ceiling || !enc.arena[k] || seen.has(k) || G.neighbors(h).every((n) => enc.arena[cellCol(n)])) continue;
    seen.set(k, G.dist(h, hex));
  }
  const best = Math.min(...seen.values());
  return [...seen].filter(([, d]) => d <= best + 1).sort((a, b) => a[1] - b[1]).slice(0, 8).map(([k]) => k);
}
// Light through the day: the colour that multiplies the scene and how much of the sky colour is left, from the same table as the rules' hours (daylight.js).
export { gradeAt as lightAt } from './shared/daylight.js';
// How full to draw a health bar. Players are not sent a monster's numbers, only a
// word for how it looks, so a record without maxHp is drawn from that word. Bloodied is half, drawn
// with a notch by barFor so it does not read as a number (docs/specs/one-token-menu.md, Decision 7a).
export function hpFraction(e) {
  if (e.maxHp > 0) return Math.max(0, Math.min(1, e.hp / e.maxHp));
  return { healthy: 1, bloodied: 0.5, down: 0, dead: 0 }[e.health] ?? (e.hp > 0 ? 1 : 0);
}

// What the bar over a creature shows: { show, frac, notch }. Pure, so it is tested alone.
//   pref       this device's `hextable.bars`: 'always' (the default), 'fight' (only while a fight runs), 'never'.
//   dm         the viewer is the DM: every bar is exact.
//   foeHealth  the table's rule `settings.foeHealth`: 'rough' (the default) or 'hidden'. It binds players only.
//   fight      a fight is running.
// The party's bars are exact. A foe's bar, for a player under 'rough', is read from the word the view sends (`health`):
// full, half with a notch (bloodied), or empty (down, dead). Under 'hidden' a player sees no bar over a foe.
export function barFor(e, { dm = false, pref = 'always', foeHealth = 'rough', fight = false } = {}) {
  const none = { show: false, frac: 0, notch: false };
  if (pref === 'never' || (pref === 'fight' && !fight)) return none;
  if (dm || e.side === 'party') return { show: true, frac: hpFraction(e), notch: false };
  if (foeHealth === 'hidden') return none;
  const word = e.health ?? (e.dead ? 'dead' : e.maxHp > 0 ? (e.hp <= 0 ? 'down' : e.hp <= e.maxHp / 2 ? 'bloodied' : 'healthy') : e.hp > 0 ? 'healthy' : 'down');
  const frac = { healthy: 1, bloodied: 0.5, down: 0, dead: 0 }[word] ?? 1;
  return { show: true, frac, notch: word === 'bloodied' };
}

const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const norm = (a) => { const l = Math.hypot(...a) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };
export const shade = (c, f) => [c[0] * f, c[1] * f, c[2] * f, 1];
export const hexToRgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
const centroidOf = (p) => [p.reduce((a, v) => a + v[0], 0) / p.length, p.reduce((a, v) => a + v[1], 0) / p.length];
export const jitter = (q, r) => { const h = Math.sin(q * 127.1 + r * 311.7) * 43758.5453; return h - Math.floor(h); };

// The model matrix of a thing at x, y, z turned by yaw and tipped by tilt (column-major, as Three's Matrix4.fromArray wants).
export function model(x, y, z, yaw, tilt, sc = 1) {
  const c = Math.cos(yaw), s = Math.sin(yaw), ct = Math.cos(tilt), st = Math.sin(tilt);
  return [c * sc, 0, -s * sc, 0, s * st * sc, ct * sc, c * st * sc, 0, s * ct * sc, -st * sc, c * ct * sc, 0, x, y, z, 1];
}
// The same for a figure that does not fall as a pawn does (#2111, figures.js `fallOf`): tipped over on its side by `roll` of the tilt and sunk toward the floor by
// `sink` (a share of its height at a full fall). `k` is its girth: a body on its side is raised by about half its
// thickness and drawn back by its height, so it lies on the floor and over its own space.
export function lay({ roll = 0, sink = 0 }, x, y, z, yaw, tilt, k = 1) {
  const t = tilt * roll, c = Math.cos(yaw), s = Math.sin(yaw), ct = Math.cos(t), st = Math.sin(t), h = 1 - sink * Math.min(1, tilt / 1.45);
  return [c * ct, st, -s * ct, 0, -c * st * h, ct * h, s * st * h, 0, s, 0, c, 0, x + 0.42 * k * st * c, y + 0.24 * k * st, z - 0.42 * k * st * s, 1];
}

// #2416: a Medium or smaller creature that lies down stays inside its own space, as far as its shape allows: a body tipped about its feet lay across the next cell and hid whose it was.
export const liesInSpace = (size) => !['large', 'huge', 'gargantuan'].includes(size);
// The points of a piece's shape [x, y, z, ...], each once, from a builder's vertices (`d`, ten numbers a vertex).
export function pointsOf(d) {
  const seen = new Set(), out = [];
  for (let i = 0; i < d.length; i += 10) { const k = `${Math.round(d[i] * 50)},${Math.round(d[i + 1] * 50)},${Math.round(d[i + 2] * 50)}`; if (!seen.has(k)) { seen.add(k); out.push(d[i], d[i + 1], d[i + 2]); } }
  return out;
}
const LIE_ANGLES = 24, LIE_BIAS = 0.28, LIE_TILT = 1.45;
// The shape `pts` on the floor as the matrix `m` turns it: x, z pairs, without where it stands.
const floorOf = (m, pts) => { const out = []; for (let i = 0; i < pts.length; i += 3) out.push(m[0] * pts[i] + m[4] * pts[i + 1] + m[8] * pts[i + 2], m[2] * pts[i] + m[6] * pts[i + 1] + m[10] * pts[i + 2]); return out; };
const spanOf = (flat, a) => { const c = Math.cos(a), s = Math.sin(a); let lo = Infinity, hi = -Infinity; for (let i = 0; i < flat.length; i += 2) { const v = flat[i] * c + flat[i + 1] * s; if (v < lo) lo = v; if (v > hi) hi = v; } return [lo, hi]; };
// How a body that lies as the matrix `m` draws `pts` is put in its cell: `axis`, its longest line across the floor; `turn`, to the nearest corner, the longest way across, for one longer than
// the cell is across its flats; `scale`, below 1 for one longer than that too. It is read from the lying pose, never from a fall on its way: picked again at each step, the corner jumped.
export function lieOf(m, pts, G = HEX) {
  const flat = floorOf(m, pts);
  let len = -1, axis = 0;
  for (let k = 0; k < LIE_ANGLES; k++) { const a = (k * Math.PI) / LIE_ANGLES, [lo, hi] = spanOf(flat, a); if (hi - lo > len + 1e-6) { len = hi - lo; axis = a; } }
  const corners = shapeOf(G), R = Math.max(...corners.map(([a, b]) => Math.hypot(a, b)));
  const across = 2 * Math.min(...corners.map((a, i) => { const b = corners[(i + 1) % corners.length]; return Math.hypot(a[0] + b[0], a[1] + b[1]) / 2; }));
  const wrap = (a) => a - Math.PI * Math.round(a / Math.PI);       // a line has no front: angles half a turn apart are one
  const toCorner = corners.map(([a, b]) => wrap(Math.atan2(b, a) - axis)).reduce((best, d) => (Math.abs(d - LIE_BIAS) < Math.abs(best - LIE_BIAS) ? d : best));       // a tie goes one way
  return { axis, turn: toCorner * Math.max(0, Math.min(1, (len - across + 0.2) / 0.2)), scale: Math.min(1, (2 * R) / len) };
}
// The matrix `m` (column-major, as `model` and `lay` give) moved so that the shape `pts` it draws lies in the cell whose middle is (x, z): its line `lie.axis` is centred there, and it is
// turned and shrunk as `lie` says (`lieOf` of the pose it lies in). `w`, 0 to 1, is how far it has gone down: nothing else changes the turn through a fall or a getting up.
// The height of `m` is not changed.
export function laidIn(m, pts, x, z, w, G = HEX, lie = lieOf(m, pts, G)) {
  if (!(w > 0) || !pts.length) return m;
  const { axis } = lie, flat = floorOf(m, pts);
  const u = spanOf(flat, axis), v = spanOf(flat, axis + Math.PI / 2), mu = (u[0] + u[1]) / 2, mv = (v[0] + v[1]) / 2;
  const cx = m[12] - x + Math.cos(axis) * mu - Math.sin(axis) * mv, cz = m[14] - z + Math.sin(axis) * mu + Math.cos(axis) * mv;
  const turn = lie.turn * w, k = 1 - (1 - lie.scale) * w, c = Math.cos(turn) * k, s = Math.sin(turn) * k, out = m.slice();
  for (const j of [0, 4, 8]) { out[j] = c * m[j] - s * m[j + 2]; out[j + 1] = m[j + 1] * k; out[j + 2] = s * m[j] + c * m[j + 2]; }
  const tx = m[12] - x - cx * w, tz = m[14] - z - cz * w;
  out[12] = x + c * tx - s * tz; out[14] = z + s * tx + c * tz;
  return out;
}
// A pawn or a figure (`fall`, its own way down, figures.js `fallOf`) at `at` ([x, y, z, yaw, tilt]), `k` its girth, kept in its space (`pts`, its shape; none: left as it falls).
// How it is turned hangs only on which way it faces, so the piece, its see-through copy, its ghost and a tap on it agree.
export function downed(fall, at, k, pts, G = HEX) {
  const pose = (x, y, z, yaw, tilt) => (fall && tilt ? lay(fall, x, y, z, yaw, tilt, k) : model(x, y, z, yaw, tilt));
  const tilt = at[4], m = pose(...at);
  return tilt && pts ? laidIn(m, pts, at[0], at[2], Math.min(1, tilt / 0.9), G, lieOf(pose(0, 0, 0, at[3], LIE_TILT), pts, G)) : m;
}

// A fingerprint of what the sight rules say the party sees now, so the ground is rebuilt when it changes.
export function sightSig(sight) {
  if (!sight) return '';
  const t = JSON.stringify(sight);
  let n = t.length;
  for (let i = 0; i < t.length; i++) n = (Math.imul(n, 31) + t.charCodeAt(i)) | 0;
  return String(n);
}
// Water drawn by depth (#850): a tile's `depth` (feet, surface to bed) puts it in one of three steps, and the step tints the theme's
// water colour: shallow (5-10 ft) lighter, middling (15-30 ft) as the theme has it, deep (35 ft and more) darker. Pure.
export const WATER_STEPS = [{ upTo: 10, name: 'shallow', mix: 0.22, dim: 1 }, { upTo: 30, name: 'middling', mix: 0, dim: 1 }, { upTo: Infinity, name: 'deep', mix: 0, dim: 0.66 }];
export const waterStep = (depth) => {
  const d = Number.isFinite(depth) ? depth : 10;           // water with no depth is the 10 ft the engine gives it
  return WATER_STEPS.findIndex((s) => d <= s.upTo);
};
// The colour (r, g, b in 0..1) for a tile of this theme colour: water by its depth, anything else untouched.
export const tintWater = (tile, base) => {
  if (!tile || tile.t !== 'water') return base;
  const s = WATER_STEPS[waterStep(tile.depth)];
  return base.map((v) => (v + (1 - v) * s.mix) * s.dim);
};
// Overgrown ground (Plant Growth, #931): a grass or forest tile with `overgrown: true` is tinted darker and denser, a theme's own `overgrow` colour (r, g, b) if it
// has one, and carries a tangle of blades drawn on its top face (`tangle`). Pure.
export const OVERGROW = { colour: [0.1, 0.3, 0.1], mix: 0.5, dim: 0.78, blades: 11 };
export const tintOvergrown = (tile, base, th = null) => {
  if (!tile || tile.overgrown !== true) return base;
  const g = th?.overgrow ?? OVERGROW.colour;
  return base.map((v, i) => (v + (g[i] - v) * OVERGROW.mix) * OVERGROW.dim);
};
// The colour of a tile as the theme has it: its water by depth, its plants by overgrowth.
export const tileColour = (tile, base, th = null) => tintOvergrown(tile, tintWater(tile, base), th);
export function tileSig(map) {
  let n = 0;
  for (const l of map.levels) for (const k in l.tiles) { const t = l.tiles[k]; n = (Math.imul(n, 31) + (t.t.charCodeAt(0) * 7 + t.t.length) * 131 + Math.round(((t.h ?? 0) + (t.lift ?? 0)) * 4) + (t.t === 'water' ? (t.depth ?? 10) * 3 : 0) + (t.overgrown === true ? 977 : 0) + 17) | 0; }
  return n;
}

// An outline (Faerie Fire, #1285): the colour a player is sent with an object (`outlined.colour`), as r, g, b in 0..1. The spell's three colours may also come by name; anything else is the engine's blue.
const OUTLINE_NAMES = { blue: '#4a78ff', green: '#3fd16a', violet: '#9a5cf0' };
export const outlineRgb = (colour) => {
  const h = OUTLINE_NAMES[String(colour).toLowerCase()] ?? colour;
  return typeof h === 'string' && /^#[0-9a-f]{6}$/i.test(h) ? hexToRgb(h) : hexToRgb(OUTLINE_NAMES.blue);
};
// A container: a chest, or any thing built like it (it has a closed and an open state, and stays in its hex when open).
export function isChest(o) {
  const d = objectDef(o), st = d?.states;
  return !!st && d.kind === 'thing' && !!st.closed && !!st.open && !!st.open.blocks?.includes('move');
}
// #1729: a container that is open or broken open shows a small heap of gold (one with no model; #2416). Presentation only: it is not what is inside, and nothing is sent for it.
export const showsGold = (o) => isChest(o) && (o.state === 'open' || o.state === 'broken');
export const GOLD = [0.98, 0.72, 0.1];
// A low mound of gold with a few coins about it, its middle at (x, z) on the floor at y, `k` times its usual size.
function goldAt(b, x, z, y, k = 1) {
  const at = (profile) => profile.map(([r, h]) => [r * k, h * k]);
  b.lathe(x, z, y, at([[0.36, 0], [0.33, 0.07], [0.2, 0.17], [0, 0.22]]), 8, 0.3, (i) => shade(GOLD, [0.75, 1, 1.15][i] ?? 1));
  for (const [dx, dz] of [[-0.3, 0.2], [0.3, -0.16], [0.2, 0.29]]) b.lathe(x + dx * k, z + dz * k, y, at([[0.1, 0], [0.1, 0.035], [0, 0.04]]), 6, 0, () => shade(GOLD, 1.2));
}
// #2416: a box in drawing units from (x0, y0, z0) to (x1, y1, z1), its top and four sides (the floor hides its bottom).
// `turn` (degrees) turns it about the upright line through `mid` [x, z], as `thingMatrix` turns a model (#2415).
function box(b, [x0, y0, z0], [x1, y1, z1], col, a = 1, turn = 0, mid = [0, 0]) {
  const c = (f) => [col[0] * f, col[1] * f, col[2] * f, a], t = (turn * Math.PI) / 180, cos = Math.cos(t), sin = Math.sin(t);
  const at = ([x, y, z]) => (turn ? [mid[0] + (x - mid[0]) * cos + (z - mid[1]) * sin, y, mid[1] - (x - mid[0]) * sin + (z - mid[1]) * cos] : [x, y, z]);
  b.quad(at([x0, y1, z0]), at([x0, y1, z1]), at([x1, y1, z1]), at([x1, y1, z0]), c(1.12));
  b.quad(at([x0, y0, z1]), at([x1, y0, z1]), at([x1, y1, z1]), at([x0, y1, z1]), c(1));
  b.quad(at([x1, y0, z0]), at([x0, y0, z0]), at([x0, y1, z0]), at([x1, y1, z0]), c(0.9));
  b.quad(at([x1, y0, z1]), at([x1, y0, z0]), at([x1, y1, z0]), at([x1, y1, z1]), c(0.8));
  b.quad(at([x0, y0, z0]), at([x0, y0, z1]), at([x0, y1, z1]), at([x0, y1, z0]), c(0.8));
}
// A chest with no model: a wooden box with a lid and two bands, its lock toward +Z. Open, the lid stands up at the back and the heap lies in it. In the theme's door wood and wall grey
// (a trap's bands are red, as its marker was); `a` is see-through for one the party has not found. About 3 ft by 2, a Small object.
export const CHEST = { w: 0.46, d: 0.29, h: 0.36, lid: 0.17 };
function chestAt(b, x, z, y, th, { open = false, trap = false, a = 1, turn = 0 } = {}) {
  const wood = th.door ?? [0.5, 0.33, 0.17], band = trap ? [0.75, 0.2, 0.18] : (th.wall ?? [0.44, 0.42, 0.4]).map((v) => v * 0.6), { w, d, h, lid } = CHEST;
  box(b, [x - w, y, z - d], [x + w, y + h, z + d], wood, a, turn, [x, z]);
  for (const s of [-1, 1]) box(b, [x + s * w * 0.6 - 0.05, y, z - d - 0.012], [x + s * w * 0.6 + 0.05, y + h + 0.012, z + d + 0.012], band, a, turn, [x, z]);
  if (open) {
    box(b, [x - w + 0.05, y + h, z - d + 0.05], [x + w - 0.05, y + h + 0.016, z + d - 0.05], [0.1, 0.07, 0.05], a, turn, [x, z]);       // the dark inside
    box(b, [x - w, y + h, z - d - lid], [x + w, y + h + d * 1.7, z - d], wood.map((v) => v * 0.85), a, turn, [x, z]);
    for (const s of [-1, 1]) box(b, [x + s * w * 0.6 - 0.05, y + h, z - d - lid - 0.012], [x + s * w * 0.6 + 0.05, y + h + d * 1.7 + 0.012, z - d + 0.012], band, a, turn, [x, z]);
    return goldAt(b, x + 0.02 * Math.sin((turn * Math.PI) / 180), z + 0.02 * Math.cos((turn * Math.PI) / 180), y + h + 0.016, 0.72);
  }
  box(b, [x - w, y + h + 0.02, z - d], [x + w, y + h + lid * 0.65, z + d], wood.map((v) => v * 1.1), a, turn, [x, z]);
  box(b, [x - w, y + h + lid * 0.65, z - d * 0.7], [x + w, y + h + lid, z + d * 0.7], wood.map((v) => v * 1.18), a, turn, [x, z]);
  for (const s of [-1, 1]) box(b, [x + s * w * 0.6 - 0.05, y + h + 0.02, z - d * 0.72], [x + s * w * 0.6 + 0.05, y + h + lid + 0.012, z + d * 0.72], band, a, turn, [x, z]);
  box(b, [x - 0.07, y + h - 0.1, z + d], [x + 0.07, y + h + 0.06, z + d + 0.04], [0.8, 0.68, 0.3], a, turn, [x, z]);       // the lock
}
// Things lying on the ground with no model: a tied sack and a small bundle beside the middle of the cell (PILE_AT from it), so they show beside whoever stands there.
export const PILE_AT = [0.66, 0.38];       // toward a corner of the hex, where there is most room outside a creature's base
function pileAt(b, x, z, y, th) {
  const wood = th.door ?? [0.5, 0.33, 0.17], cloth = [0.72, 0.62, 0.44].map((v, i) => (v * 2 + wood[i]) / 3), tie = wood.map((v) => v * 0.55), px = x + PILE_AT[0], pz = z + PILE_AT[1];
  box(b, [px - 0.1, y, pz - 0.4], [px + 0.14, y + 0.15, pz - 0.18], wood);       // the bundle behind the sack, a strap across it
  box(b, [px - 0.02, y, pz - 0.412], [px + 0.06, y + 0.162, pz - 0.168], tie);
  b.lathe(px, pz, y, [[0.13, 0], [0.2, 0.1], [0.17, 0.24], [0.06, 0.34]], 8, 0.2, (i) => shade(cloth, [0.8, 1, 1.12][i] ?? 1));
  b.lathe(px, pz, y, [[0.06, 0.34], [0.07, 0.36], [0.055, 0.38]], 8, 0.2, () => shade(tie, 1));
  b.lathe(px, pz, y, [[0.055, 0.38], [0.11, 0.46], [0, 0.44]], 8, 0.2, () => shade(cloth, 1.08));
}
// #2453: a standing barrel or crate with no model is a squat wooden box with dark edges, in the theme's door wood: no ring and no post, so a row of them never reads as a row of levers. About 3 ft high.
export const CRATE = { w: 0.42, h: 0.62 };
function crateAt(b, x, z, y, th, { a = 1, turn = 0 } = {}) {
  const wood = th.door ?? [0.5, 0.33, 0.17], band = wood.map((v) => v * 0.5), { w, h } = CRATE;
  box(b, [x - w, y, z - w], [x + w, y + h, z + w], wood, a, turn, [x, z]);
  for (const [y0, y1] of [[0, 0.09], [h - 0.09, h + 0.012]]) box(b, [x - w - 0.012, y + y0, z - w - 0.012], [x + w + 0.012, y + y1, z + w + 0.012], band, a, turn, [x, z]);
  box(b, [x - w + 0.08, y + h + 0.012, z - w + 0.08], [x + w - 0.08, y + h + 0.02, z + w - 0.08], wood.map((v) => v * 1.1), a, turn, [x, z]);       // the lid inside its rim
}

// What the walls pass draws of outlines, as text: the walls are rebuilt when it changes.
export const outlineSig = (map) => map.objects.filter((o) => o.outlined || o.turn).map((o) => `${o.id}:${o.outlined?.colour ?? ''}${o.turn ? `:${o.turn}` : ''}`).join();       // and of a turned thing (#2415)

// A cell's outline in drawing units, as offsets from its centre, from the grid's own corners (`G.corners`): a unit cell has radius 1 on
// hexes. The same outline serves every cell of a map, so it is worked out once per grid.
const SHAPES = new WeakMap();
const shapeOf = (G) => { let o = SHAPES.get(G); if (!o) SHAPES.set(G, (o = G.corners({ q: 0, r: 0 }).map(([x, y]) => [x * UNIT, y * UNIT]))); return o; };
// The unit vector from a cell's centre through the middle of its side `i` (side i runs from corner i to corner i + 1).
const sideAt = (shape, i) => { const a = shape[i], b = shape[(i + 1) % shape.length], x = a[0] + b[0], z = a[1] + b[1], n = Math.hypot(x, z); return [x / n, z / n]; };
// A thing in the air for an attack with a release time (#2245): an arrow, a bolt, a needle, a sling stone or a bullet, and 'thrown' for a thrown weapon no model
// draws. It lies along +y with its middle at the origin, as a held item's model does, and is small and pale enough to be followed from above.
const SHOTS = { arrow: [0.95, 0.045, [0.72, 0.55, 0.3]], bolt: [0.65, 0.055, [0.6, 0.45, 0.28]], needle: [0.4, 0.028, [0.85, 0.85, 0.8]], thrown: [1.1, 0.045, [0.55, 0.45, 0.3]], stone: [0.14, 0.07, [0.6, 0.6, 0.62]], bullet: [0.11, 0.055, [0.3, 0.3, 0.34]] };
export function makeShot(kind) {
  const [len, r, col] = SHOTS[kind] ?? SHOTS.arrow, b = new Builder(), h = len / 2, c = [...col, 1];
  const ring = (y, w) => [[w, y, 0], [0, y, w], [-w, y, 0], [0, y, -w]];
  const spindle = (y0, ym, y1, w, colour) => { const m = ring(ym, w); for (let i = 0; i < 4; i++) { const n = m[(i + 1) % 4]; b.tri([0, y1, 0], n, m[i], colour); b.tri([0, y0, 0], m[i], n, colour); } };
  spindle(-h, 0, h, r, c);
  if (kind === 'arrow' || kind === 'bolt') { spindle(h * 0.7, h * 0.8, h * 1.12, r * 2.4, [0.82, 0.84, 0.88, 1]); spindle(-h, -h * 0.85, -h * 0.55, r * 3, [0.92, 0.9, 0.85, 1]); }       // the head and the fletching
  return b;
}
export class Builder {
  constructor(G = HEX) { this.d = []; this.shape = shapeOf(G); this.marks = []; }
  get count() { return this.d.length / 10; }
  // #2023: what the triangles drawn from here on are, for the pointer to name (three-build.js): `tag` is { k: 'wall' | 'object', id }, or null for a part that is nothing of its own. A mark stands until the next.
  mark(tag) { const at = this.count, last = this.marks[this.marks.length - 1]; if (last?.at === at) last.tag = tag; else this.marks.push({ at, tag }); }
  // `col` is one colour, or a function of the vertex ([x, y, z]) that gives the colour there (S8a: the ground's shade differs from corner to corner).
  tri(a, b, c, col) {
    const n = norm(cross(sub(b, a), sub(c, a)));
    for (const p of [a, b, c]) { const k = typeof col === 'function' ? col(p) : col; this.d.push(p[0], p[1], p[2], n[0], n[1], n[2], k[0], k[1], k[2], k[3] ?? 1); }
  }
  quad(a, b, c, d, col) { this.tri(a, b, c, col); this.tri(a, c, d, col); }
  ring(cx, cz, r, y, sides, rot) {
    const out = [];
    for (let i = 0; i < sides; i++) { const a = rot + (i * 2 * Math.PI) / sides; out.push([cx + r * Math.cos(a), y, cz + r * Math.sin(a)]); }
    return out;
  }
  lathe(cx, cz, y0, profile, sides, rot, colAt) {
    let prev = this.ring(cx, cz, profile[0][0], y0 + profile[0][1], sides, rot);
    for (let p = 1; p < profile.length; p++) {
      const cur = this.ring(cx, cz, profile[p][0], y0 + profile[p][1], sides, rot), col = colAt(p - 1);
      for (let i = 0; i < sides; i++) {
        const j = (i + 1) % sides;
        if (profile[p][0] === 0) this.tri(prev[j], prev[i], cur[i], col);
        else if (profile[p - 1][0] === 0) this.tri(prev[i], cur[j], cur[i], col);
        else this.quad(prev[j], prev[i], cur[i], cur[j], col);
      }
      prev = cur;
    }
  }
  blob(cx, cz, y, r, a, { sides = 12, hard = false } = {}) {
    const rot = sides === 4 ? Math.PI / 4 : 0, o = this.ring(cx, cz, r, y, sides, rot), n = this.ring(cx, cz, r * 0.5, y, sides, rot), dark = [0, 0, 0, a], edge = [0, 0, 0, hard ? a : 0];
    const v = (p, col) => this.d.push(p[0], p[1], p[2], 0, 1, 0, col[0], col[1], col[2], col[3]);
    for (let k = 0; k < sides; k++) {
      const j = (k + 1) % sides;
      v(n[j], dark); v(n[k], dark); v([cx, y, cz], dark);
      v(o[j], edge); v(o[k], edge); v(n[k], dark); v(o[j], edge); v(n[k], dark); v(n[j], dark);
    }
  }
  // The outline of a cell at radius r (1 is the cell's own edge), height y.
  cellRing(cx, cz, r, y) { return this.shape.map(([dx, dz]) => [cx + r * dx, y, cz + r * dz]); }
  flatHex(cx, cz, y, r0, r1, col) {
    const o = this.cellRing(cx, cz, r1, y), i = r0 ? this.cellRing(cx, cz, r0, y) : null, n = o.length;
    for (let k = 0; k < n; k++) {
      const j = (k + 1) % n;
      if (i) this.quad(o[j], o[k], i[k], i[j], col); else this.tri(o[j], o[k], [cx, y, cz], col);
    }
  }
  // B3 (buildings-look.md): an upright wall piece along a line in map feet, drawn from outside only (each face once, turned outward, no
  // bottom): half the triangles of a slab. `ext` lengthens it past each end by that many feet (a mitred joint); `ends` [a, b] say which
  // ends are drawn (a joint inside a run has none: the next piece covers it).
  wall(p, q, y0, height, half, col, { cap = null, ext = [0, 0], ends = [true, true] } = {}) {
    const dx = q[0] - p[0], dy = q[1] - p[1], l = Math.hypot(dx, dy) || 1, ux = dx / l, uy = dy / l;
    const ax = (p[0] - ux * ext[0]) * UNIT, az = (p[1] - uy * ext[0]) * UNIT, bx = (q[0] + ux * ext[1]) * UNIT, bz = (q[1] + uy * ext[1]) * UNIT;
    const nx = -uy * half, nz = ux * half, y1 = y0 + height;
    const c = [[ax + nx, az + nz], [bx + nx, bz + nz], [bx - nx, bz - nz], [ax - nx, az - nz]], lo = c.map(([x, z]) => [x, y0, z]), hi = c.map(([x, z]) => [x, y1, z]);
    const out = (a, b2, c2, d, o, k) => { const n = cross(sub(b2, a), sub(c2, a)); if (n[0] * o[0] + n[1] * o[1] + n[2] * o[2] < 0) this.quad(d, c2, b2, a, k); else this.quad(a, b2, c2, d, k); };
    out(hi[0], hi[1], hi[2], hi[3], [0, 1, 0], cap ?? shade(col, 1.1));
    out(hi[0], hi[1], lo[1], lo[0], [nx, 0, nz], shade(col, 0.9)); out(hi[2], hi[3], lo[3], lo[2], [-nx, 0, -nz], shade(col, 0.9));
    if (ends[1]) out(hi[1], hi[2], lo[2], lo[1], [ux, 0, uy], shade(col, 0.7));
    if (ends[0]) out(hi[3], hi[0], lo[0], lo[3], [-ux, 0, -uy], shade(col, 0.7));
  }
  // An upright slab along a line given in map feet.
  slab(p, q, y0, height, half, col, cap = null) {
    const ax = p[0] * UNIT, az = p[1] * UNIT, bx = q[0] * UNIT, bz = q[1] * UNIT, len = Math.hypot(bx - ax, bz - az) || 1;
    const nx = (-(bz - az) / len) * half, nz = ((bx - ax) / len) * half, y1 = y0 + height;
    const c = [[ax + nx, az + nz], [bx + nx, bz + nz], [bx - nx, bz - nz], [ax - nx, az - nz]];
    const lo = c.map(([x, z]) => [x, y0, z]), hi = c.map(([x, z]) => [x, y1, z]);
    const face = (a, b2, c2, d, f) => { this.quad(a, b2, c2, d, shade(col, f)); this.quad(d, c2, b2, a, shade(col, f)); };
    if (cap) { this.quad(hi[0], hi[1], hi[2], hi[3], cap); this.quad(hi[3], hi[2], hi[1], hi[0], cap); } else face(hi[0], hi[1], hi[2], hi[3], 1.1);
    for (let i = 0; i < 4; i++) { const n = (i + 1) % 4; face(hi[i], hi[n], lo[n], lo[i], i % 2 ? 0.7 : 0.9); }
  }
}

// Where something stands on a hex (drawing units), and the middle of the hexes a creature fills.
// Is a floor of another level drawn over this creature (#2210)? Its name, bars and height tag are page elements, which would show through that floor. Water over a swimmer is no floor.
export function roofedOver(map, e, ceiling = Infinity) {
  if (!e?.pos) return false;
  const z = e.pos.z ?? 0, own = under(map, e.pos)?.level.id;
  return surfaces(map, e.pos).some((sf) => sf.z > z && sf.level.id !== own && sf.level.z <= ceiling && sf.tile.t !== 'water');
}
export function stand(map, h) { const w = gridOf(map).toWorld(h), z = h.z ?? 0; return { x: w.x, y: surfY(z, ground(map, { q: h.q, r: h.r, z })?.tile), z: w.z }; }
export function spot(map, e, pos) {
  const base = stand(map, pos), parts = footprint(e ?? {}, pos, gridOf(map));
  if (parts.length === 1) return base;
  let x = 0, z = 0;
  for (const f of parts) { const w = gridOf(map).toWorld(f); x += w.x; z += w.z; }
  return { x: x / parts.length, y: base.y, z: z / parts.length };
}

// The pawn of a creature: one lathe profile per theme, coloured by side and character.
export function makePawn(e, th, G = HEX, hue) {       // `hue` (#2450): a hero's own colour, for its base in place of the side's
  const b = new Builder(G), p = th.pawn, base = [...(hue ? hexToRgb(hue) : th.sides[e.side] || th.sides.foe), 1];
  let body = e.look?.color ? [...hexToRgb(e.look.color), 1] : [...th.foeBody, 1];
  if (e.dead) body = [0.4, 0.4, 0.4, 1];
  const k = girth(e, G);
  b.lathe(0, 0, 0, p.profile.map(([r, y]) => [r * k, y * k]), p.sides, p.sides === 4 ? Math.PI / 4 : 0, (seg) => (seg < 2 ? base : body));
  return b;
}
// How tall a creature's pawn stands (drawing units): where a rider on it sits.
export const pawnHeight = (th, e, G = HEX) => Math.max(...th.pawn.profile.map(([, y]) => y)) * girth(e, G);
export function makeBlob(th) { const b = new Builder(), sh = th.shadow ?? { a: 0.4 }; b.blob(0, 0, 0, 1, sh.a, sh); return b; }

const VEIL = [0.04, 0.05, 0.09];
export function makeVeil(map, r) {
  const G = gridOf(map), lv = map.levels.find((l) => l.id === r.level), b = new Builder(G);
  for (const k of r.hexes ?? []) {
    const t = lv?.tiles[k]; if (!t) continue;
    const w = G.toWorld(cellParse(k));
    b.flatHex(w.x, w.z, surfY(lv.z + (t.h ?? 0), t) + 0.05, 0, 1.02, [...VEIL, 1]);
  }
  return b;
}

// ---------- terrain ----------
// The tangle on an overgrown tile (#931): OVERGROW.blades thin blades standing on its top face, leaning outward, a few lighter than the ground and a few darker, so it
// reads as dense low growth. One triangle each, so it costs a phone almost nothing. `c` is the tile's own colour (already tinted and shaded).
function tangle(b, x, z, y, q, r, c, locked) {
  for (let i = 0; i < OVERGROW.blades; i++) {
    const a = jitter(q + i * 5, r - i * 3) * 6.28, d = 0.12 + 0.62 * jitter(r + i * 11, q + i * 2), hh = 0.2 + 0.26 * jitter(q - i, r + i * 7), lean = 0.1 + 0.1 * jitter(i, q + r);
    const bx = x + Math.cos(a) * d, bz = z + Math.sin(a) * d, tw = a + 1.57, hw = 0.06;
    const k = i % 3 === 0 ? 1.45 : i % 3 === 1 ? 0.7 : 1.05, col = [...c.map((v, j) => Math.min(1, v * k + (j === 1 && !locked ? 0.05 : 0))), 1];
    b.tri([bx - Math.cos(tw) * hw, y, bz - Math.sin(tw) * hw], [bx + Math.cos(tw) * hw, y, bz + Math.sin(tw) * hw], [bx + Math.cos(a) * lean, y + hh, bz + Math.sin(a) * lean], col);
  }
}
// ---- Light baked into the ground (S8a, docs/specs/sight.md "Build notes: S8 light sources (design)") ----
// Only what the view sends: a creature in `entities` carrying a `light` that stands in a tile in view now, and a map object in a lit state (the content table's `light`) in a tile in view now.
// A remembered thing lights nothing, and nothing is placed from `sight.light` alone. Returns [{ level, pos, bright, dim }]; none unless the party is on the rule `light` (`sight.light`).
export const WARM = [1, 0.62, 0.3];
const RANK = { bright: 2, dim: 1, dark: 0 };
export function sentSources(map, sight, entities) {
  if (!sight?.light) return [];
  const seen = (lv, h) => !!sight.now?.[lv]?.includes(cellCol(h)), out = [];
  for (const o of map.objects ?? []) {
    const l = objectDef(o)?.states[o.state]?.light, lv = l && map.levels.find((x) => x.id === o.level);
    if (lv && seen(lv.id, o.at)) out.push({ id: `o:${o.id}`, level: lv.id, pos: { q: o.at.q, r: o.at.r, z: lv.z + (lv.tiles[cellCol(o.at)]?.h ?? 0) }, bright: l.bright, dim: l.dim });
  }
  for (const e of Object.values(entities ?? {})) {
    if (!e?.pos || !e.light || !(e.light.bright > 0 || e.light.dim > 0)) continue;
    const sf = under(map, e.pos);
    if (sf && seen(sf.level.id, e.pos)) out.push({ id: `e:${e.id}`, level: sf.level.id, pos: e.pos, bright: e.light.bright, dim: e.light.dim });
  }
  return out;
}
export const sourceSig = (map, sight, entities) => sentSources(map, sight, entities).map((s) => `${s.level}@${s.pos.q},${s.pos.r},${s.pos.z}:${s.bright}/${s.dim}`).join(';');
// ---- Real lights (S8b, docs/specs/sight.md, Decision 3 and 7) ----
// The sources the terrain shader may take as points, in drawing units: { id, x, y, z, r } (r the radius, bright + dim). The same sources the baked term uses (`sentSources`: only what the view sends, in view now),
// and for the DM, who is sent the whole state and no `sight`, every source on the map when the table is on the rule `light` (Decision 7). None under any other rule, so a page not on `light` takes no point.
export const LAMP = 1.0;       // how high above the floor a point of light is, in drawing units (about three feet: a hand, a bowl)
export function lightPoints({ map, sight, entities, settings, ceiling = Infinity }) {
  let src;
  if (sight?.light) src = sentSources(map, sight, entities);
  else if (!sight && settings?.sight === 'light') {
    src = [];
    for (const o of map.objects ?? []) {
      const l = objectDef(o)?.states[o.state]?.light, lv = l && map.levels.find((x) => x.id === o.level);
      if (lv && lv.tiles[cellCol(o.at)]) src.push({ id: `o:${o.id}`, level: lv.id, pos: { q: o.at.q, r: o.at.r, z: lv.z + (lv.tiles[cellCol(o.at)].h ?? 0) }, bright: l.bright, dim: l.dim });
    }
    for (const e of Object.values(entities ?? {})) {
      if (!e?.pos || !e.light || !(e.light.bright > 0 || e.light.dim > 0) || e.dead || e.away || e.vanished) continue;
      const sf = under(map, e.pos);
      if (sf) src.push({ id: `e:${e.id}`, level: sf.level.id, pos: e.pos, bright: e.light.bright, dim: e.light.dim });
    }
  } else return [];
  const G = gridOf(map), a = G.toWorld({ q: 0, r: 0 }), n = G.toWorld({ q: 1, r: 0 }), ft = Math.hypot(n.x - a.x, n.z - a.z) / 5;       // drawing units in a foot
  return src.filter((s) => s.bright + s.dim > 0 && (map.levels.find((l) => l.id === s.level)?.z ?? 0) <= ceiling).map((s) => { const w = stand(map, s.pos); return { id: s.id, x: w.x, y: w.y + LAMP, z: w.z, r: (s.bright + s.dim) * ft }; });
}
// ---- The light a creature carries, as the DM's desk draws it (docs/specs/sight.md, Decision 7: DM client-side lighting) ----
// Only the desk (the view carries no `sight`) of a table on the rule `light`: every creature that carries a light, with its bright and dim radii in feet. Under any other rule, and for a player, none.
// The desk's floor stays fully lit (the DM sees everything); these are rings on it and a flame on the bearer, so he can see what the party sees by. Pure: it reads the state it is given.
export const deskShows = ({ sight, settings }) => !sight && settings?.sight === 'light';
export function deskLights({ map, sight, entities, settings, ceiling = Infinity }) {
  if (!deskShows({ sight, settings })) return [];
  const out = [];
  for (const e of Object.values(entities ?? {})) {
    if (!e?.pos || !e.light || !(e.light.bright > 0 || e.light.dim > 0) || e.dead || e.away || e.vanished) continue;
    const sf = under(map, e.pos);
    if (!sf || sf.level.z > ceiling) continue;
    out.push({ id: e.id, bright: e.light.bright ?? 0, dim: e.light.dim ?? 0, item: e.light.item ?? null, size: e.size, pos: e.pos });
  }
  return out;
}
// The radii to draw for one of them, in drawing units: the bright ring at `bright`, the dim ring at `bright + dim` (how far a dim light reaches). A light with no bright part has only the dim ring.
export function deskRings(l, G) {
  const a = G.toWorld({ q: 0, r: 0 }), n = G.toWorld({ q: 1, r: 0 }), ft = Math.hypot(n.x - a.x, n.z - a.z) / 5, out = [];
  if (l.bright > 0) out.push({ kind: 'bright', r: l.bright * ft });
  if (l.dim > 0) out.push({ kind: 'dim', r: (l.bright + l.dim) * ft });
  return out;
}
export const deskSig = (lights) => lights.map((l) => `${l.id}:${l.bright}/${l.dim}:${l.size ?? ''}`).join(';');
// A bearer's rings and flame, built about the origin (the piece is placed on the bearer's feet): two faint bands of the torch's colour on the floor, the dim one fainter, and a small flame over the head.
// Given the map, each point of a ring lies on the floor of the hex under it (the surface nearest the bearer's height, within a climb of 10 ft), so a ring runs over a hill and into a hollow; without it, or off the map, flat.
export function buildDeskLight(l, { theme: th, G = HEX, torch = WARM, map = null }) {
  const b = new Builder(G), w = 0.1, A = { bright: 0.6, dim: 0.34 }, N = 96, base = map && l.pos ? stand(map, l.pos) : null;
  const rise = (x, z) => {
    if (!base) return 0.05;
    const h = G.fromWorld(base.x + x, base.z + z); let best = null;
    for (const sf of surfaces(map, h)) if (Math.abs(sf.z - (l.pos.z ?? 0)) <= 10 && (!best || Math.abs(sf.z - (l.pos.z ?? 0)) < Math.abs(best.z - (l.pos.z ?? 0)))) best = sf;
    return best ? surfY(best.z, best.tile) - base.y + 0.05 : 0.05;
  };
  const circle = (r) => { const out = []; for (let i = 0; i < N; i++) { const a = (i * 2 * Math.PI) / N, x = r * Math.cos(a), z = r * Math.sin(a); out.push([x, rise(x, z), z]); } return out; };
  for (const { kind, r } of deskRings(l, G)) {
    const o = circle(r + w / 2), i = circle(Math.max(0.01, r - w / 2)), col = [torch[0], torch[1], torch[2], A[kind]];
    for (let k = 0; k < N; k++) { const j = (k + 1) % N; b.quad(o[j], o[k], i[k], i[j], col); }
  }
  const h = pawnHeight(th, l, G) + 0.12, s = Math.min(1, girth(l, G)) * 0.7 + 0.3;
  b.lathe(0, 0, h, [[0.17 * s, 0], [0.1 * s, 0.22 * s], [0.03 * s, 0.4 * s], [0, 0.5 * s]], 7, 0.2, (i) => [[1, 0.55, 0.12, 1], [1, 0.7, 0.2, 1], [1, 0.8, 0.3, 1]][i]);
  b.lathe(0, 0, h, [[0.08 * s, 0], [0.04 * s, 0.14 * s], [0, 0.26 * s]], 6, 0.5, (i) => [[1, 0.9, 0.55, 1], [1, 0.96, 0.75, 1]][i]);
  return b;
}
// A fingerprint of the lit things on the map, for the flame meshes: they are rebuilt when it changes.
export const flameSig = (map) => (map.objects ?? []).filter((o) => objectDef(o)?.states[o.state]?.light).map((o) => `${o.id}@${o.level}:${o.at.q},${o.at.r}`).join(';');
// A flame on each lit map object (a brazier, a campfire): a dark bowl and two cones, one inside the other. Drawn as last seen, so a remembered brazier keeps its flame though it lights nothing now.
// Presentation only: it is built from what the map sends. A level the ceiling lifts away shows none. Where a table's model stands for the thing (`models`, as buildWalls), no bowl is drawn under
// it: a model with a flame of its own has no other, and one without has the two cones at its top.
export function buildFlames({ map, ceiling = Infinity, mist = null, models = null }) {
  const G = gridOf(map), b = new Builder(G);
  for (const o of map.objects ?? []) {
    const lv = objectDef(o)?.states[o.state]?.light && map.levels.find((x) => x.id === o.level);
    if (!lv || lv.z > ceiling || !lv.tiles[cellCol(o.at)] || mist?.(lv.id, cellCol(o.at))) continue;
    const w = stand(map, { q: o.at.q, r: o.at.r, z: lv.z + (lv.tiles[cellCol(o.at)].h ?? 0) }), look = models?.(o);
    if (look?.flame) continue;
    const foot = w.y + (look ? Math.max(0, (look.top ?? 0.4) - 0.1) : 0.3);
    if (!look) b.lathe(w.x, w.z, w.y, [[0.3, 0], [0.34, 0.16], [0.3, 0.3], [0, 0.3]], 8, 0, () => [0.2, 0.17, 0.15, 1]);
    b.lathe(w.x, w.z, foot, [[0.24, 0], [0.16, 0.34], [0.05, 0.62], [0, 0.78]], 7, 0.2, (i) => [[1, 0.5, 0.1, 1], [1, 0.62, 0.15, 1], [1, 0.75, 0.25, 1]][i]);
    b.lathe(w.x, w.z, foot, [[0.12, 0], [0.07, 0.24], [0, 0.46]], 6, 0.5, (i) => [[1, 0.88, 0.5, 1], [1, 0.95, 0.7, 1]][i]);
  }
  return b;
}
// How warm a tile `d` feet from a source is, 0 to 1: full at the source, 0.7 at the edge of its bright light, half just past it, falling to nothing at bright + dim.
export const warmthAt = (d, bright, dim) => (d > bright + dim ? 0 : d <= bright ? 1 - 0.3 * (d / bright) : 0.5 * (1 - (d - bright) / (dim + 5)));
// What the party's sight makes of each tile of the ground: { f: how bright (the server's three steps; 0.5 remembered), w: warmth, g: 1 for a tile seen only by Darkvision }.
// `paint(colour, level, key, p)` is a tile's colour so lit; given a point p ([x, y, z] in drawing units) it is the colour there, the shade of the tiles in view round it blended
// smoothly (a remembered tile is never blended in, so the edge of what is seen stays sharp). Warmth only where the sent light is above the map's own ambient there.
export function litLook({ map, sight, entities, torch = WARM }) {
  const G = gridOf(map), now = new Map(Object.entries(sight.now ?? {}).map(([l, cols]) => [l, new Set(cols)])), memo = new Map(), warm = new Map();
  const reach = Math.max(...shapeOf(G).map(([x, z]) => Math.hypot(x, z))), cut = reach * (G.kind === 'hex' ? 1.5 : 1.35);
  const tileOf = (levelId, k) => map.levels.find((l) => l.id === levelId)?.tiles[k];
  const levelOf = (id) => map.levels.find((l) => l.id === id);
  for (const s of sentSources(map, sight, entities)) {
    const lv = levelOf(s.level), top = warm.get(s.level) ?? warm.set(s.level, new Map()).get(s.level);
    for (const h of G.range(s.pos, Math.ceil((s.bright + s.dim) / 5))) {
      const k = cellCol(h), t = lv.tiles[k];
      if (!t || !now.get(s.level)?.has(k)) continue;
      const w = warmthAt(G.dist(s.pos, h) * 5, s.bright, s.dim);
      if (w <= (top.get(k) ?? 0)) continue;
      if (!inView(map, s.pos, { q: h.q, r: h.r, z: lv.z + (t.h ?? 0) })) continue;
      top.set(k, w);
    }
  }
  // The ambient light of a level as far as the client can tell. A player's map is sent without `light` on its levels and regions (view-map.js), so `ambientAt` on it always says bright and a torch
  // would never read as the reason a tile is lit (KT45 finding 2, #2005). Where the map does carry one (the DM's, a test's) it is used; otherwise it is the brightest sent light of a tile in view
  // that no sent source reaches: that light is not any of these sources'. A tile lit by a source that is not sent only raises the guess, so the warmth is withheld, never wrongly added.
  const guess = new Map();
  const ambientGuess = (levelId) => {
    if (guess.has(levelId)) return guess.get(levelId);
    const srcs = sentSources(map, sight, entities).filter((s) => s.level === levelId);
    let best = 0;
    for (const k of now.get(levelId) ?? []) {
      const h = cellParse(k);
      if (srcs.some((s) => G.dist(s.pos, h) * 5 <= s.bright + s.dim)) continue;
      best = Math.max(best, RANK[sight.light?.[levelId]?.[k]] ?? 2);
      if (best === 2) break;
    }
    guess.set(levelId, best);
    return best;
  };
  const ambientRank = (levelId, lv, t, k) => {
    const h = { ...cellParse(k), z: lv.z + (t.h ?? 0) };
    const own = [regionAt(map, levelId, h), lv].find((p) => p?.light !== undefined || p?.daylight);       // a place lit by the hour (`daylight`) names no light: read from what is sent, as where nothing is named
    return own?.light !== undefined ? RANK[ambientAt(map, h)] ?? 2 : ambientGuess(levelId);
  };
  const look = (levelId, k) => {
    const mk = `${levelId}|${k}`;
    if (memo.has(mk)) return memo.get(mk);
    let v = null;
    if (now.get(levelId)?.has(k)) {
      const l = sight.light?.[levelId]?.[k], t = tileOf(levelId, k), lv = levelOf(levelId);
      const sent = RANK[l] ?? 2, amb = t ? ambientRank(levelId, lv, t, k) : 2;
      v = { f: l === 'dark' ? 0.38 : l === 'dim' ? 0.7 : 1, w: sent > amb ? warm.get(levelId)?.get(k) ?? 0 : 0, g: l === 'dark' ? 1 : 0 };
    }
    memo.set(mk, v);
    return v;
  };
  const paint = (c, levelId, k, p) => {
    const own = look(levelId, k);
    if (!own) return c.map((v) => v * 0.5);
    let { f, w, g } = own;
    if (p) {
      let sf = 0, sw = 0, sg = 0, sum = 0;
      const t0 = G.fromWorld(p[0], p[2]);
      for (const h of [t0, ...G.neighbors(t0)]) {
        const L = look(levelId, cellCol(h));
        if (!L) continue;
        const o = G.toWorld(h), wt = cut - Math.hypot(o.x - p[0], o.z - p[2]);
        if (wt <= 0) continue;
        sf += L.f * wt; sw += L.w * wt; sg += L.g * wt; sum += wt;
      }
      if (sum > 0) { f = sf / sum; w = sw / sum; g = sg / sum; }
    }
    const gray = (c[0] + c[1] + c[2]) / 3;
    return c.map((v, i) => Math.min(1, (v + (gray - v) * 0.6 * g) * f * (1 + 0.6 * w * (torch[i] * 1.15 - 1))));
  };
  return { look, paint };
}
// `hasPicture(levelId)` says whether a level's picture has arrived. Returns the builders, the floors (for walls and the cut-away) and
// the pictures to draw ({ asset, x0, x1, z0, z1, y }).
// `closed(col)` (B4): whether a column is one of a building nobody is in. The ceiling lifts away what is above the creature looked at, but a closed building
// keeps its lid: the first floor of its column above the ceiling is drawn as a flat roof at that height, where its walls (risen to the floor above) end.
export function buildTerrain({ map, enc, sight, entities, theme: th, ceiling, hasPicture = () => false, mist = null, closed = null, rock = null, steps = null }) {
  const G = gridOf(map), b = new Builder(G), sb = new Builder(), gb = new Builder(G), sh = th.shadow ?? { a: 0.4 };
  const hid = (levelId) => (map.levels.find((l) => l.id === levelId)?.z ?? 0) > ceiling;
  const caves = th.floors === 'rooms' && th.caves ? new Set(caveLevels(map)) : new Set();
  const rooms = th.floors === 'rooms' ? new Set([...map.levels.filter((l) => map.walls.some((w) => w.level === l.id) || map.regions.some((r) => r.level === l.id)).map((l) => l.id), ...caves]) : new Set();
  const now = new Map(Object.entries(sight?.now ?? {}).map(([l, cols]) => [l, new Set(cols)]));
  const lit = sight ? litLook({ map, sight, entities, torch: th.torch }) : null;       // S8a: what the sight rules make of each tile, smooth from corner to corner
  // A tile's colour as seen (`p` omitted), or the colour at a vertex of it (`p`): the shade of the tiles in view about it blended, a warm cast near a sent light, grey where only Darkvision sees.
  const paintOf = (levelId, k, c, p) => (lit ? lit.paint(c, levelId, k, p) : c);
  const tintOf = (lv, key, base) => {
    let c = base.slice();
    if (enc && !enc.arena[key]) { const g = (c[0] + c[1] + c[2]) / 3; c = c.map((v) => (v * 0.35 + g * 0.65) * 0.5); }
    if (!shown(map, lv.id, { ...cellParse(key), z: lv.z + (lv.tiles[key]?.h ?? 0) })) c = c.map((v, i) => v * 0.45 + (i === 2 ? 0.1 : 0.02));
    return paintOf(lv.id, key, c);
  };
  const pictured = new Set(map.levels.filter((l) => hasPicture(l.id) && !hid(l.id)).map((l) => l.id)), pictures = [];
  for (const l of map.levels) {
    if (!pictured.has(l.id)) continue;
    const { asset, feet: [fw, fh], origin: [ox, oy] } = l.image;
    pictures.push({ asset, y: surfY(l.z), x0: ox * UNIT, x1: (ox + fw) * UNIT, z0: oy * UNIT, z1: (oy + fh) * UNIT });
  }
  let overgrown = 0;
  const lid = shade(th.wall ?? [0.44, 0.42, 0.4], 0.68);
  for (const h of allTiles(map)) {
    if (h.z > ceiling) {
      if (steps?.has(`${h.level.id}:${cellCol(h)}`)) {       // #2331: a step on the way up, drawn by itself: a slab, nothing else of its level
        const w = G.toWorld(h), y = surfY(h.z, h.tile), c = paintOf(h.level.id, cellCol(h), tileColour(h.tile, th.tiles[h.tile.t], th));
        b.flatHex(w.x, w.z, y, 0, 0.86, [...c, 1]); b.flatHex(w.x, w.z, y, 0.86, 1, shade(c, th.rim));
        const top = b.cellRing(w.x, w.z, 1, y), bot = b.cellRing(w.x, w.z, 1, y - SLAB);
        for (let i = 0; i < top.length; i++) { const n = (i + 1) % top.length; b.quad(top[i], top[n], bot[n], bot[i], shade(c, th.side)); }
        continue;
      }
      if (closed?.(cellCol(h)) && surfaces(map, h).find((sf) => sf.z > ceiling)?.z === h.z) { const w = G.toWorld(h); b.flatHex(w.x, w.z, surfY(h.z, h.tile) - 0.05, 0, 1.0, lid); }
      continue;
    }
    if (mist?.(h.level.id, cellCol(h))) {       // #2032: a part the viewer has not explored, in a building the cut-away opens: an even grey block, nothing of the floor
      const w = G.toWorld(h), y = surfY(h.z, h.tile), top = b.cellRing(w.x, w.z, 1.02, y + MIST_H), bot = b.cellRing(w.x, w.z, 1.02, y - SLAB), c = [...MIST, 1];       // #2034: low, the height the shown rooms' cut walls stand at, never to the roof
      b.flatHex(w.x, w.z, y + MIST_H, 0, 1.02, c);
      for (let i = 0; i < top.length; i++) { const n = (i + 1) % top.length; b.quad(top[i], top[n], bot[n], bot[i], c); }
      continue;
    }
    if (pictured.has(h.level.id)) {
      const w = G.toWorld(h);
      gb.flatHex(w.x, w.z, surfY(h.z, h.tile) + 0.012, 0.94, 1, shown(map, h.level.id, h) ? [0.06, 0.06, 0.08, 0.3] : [0.3, 0.4, 0.9, 0.35]);
      continue;
    }
    if (caves.has(h.level.id)) continue;
    const t = h.tile, w = G.toWorld(h), locked = enc && !enc.arena[cellCol(h)], y = surfY(h.z, t), room = rooms.has(h.level.id);
    const lowest = surfaces(map, h)[0].z === h.z;
    const j = room ? 1 : 0.94 + jitter(h.q, h.r) * 0.12;
    let c = tileColour(t, th.tiles[t.t], th).map((v) => v * j);
    if (locked) { const g = (c[0] + c[1] + c[2]) / 3; c = c.map((v) => (v * 0.35 + g * 0.65) * 0.5); }
    if (!shown(map, h.level.id, h)) c = c.map((v, i) => v * 0.45 + (i === 2 ? 0.1 : 0.02));
    const c0 = c, hk = cellCol(h);
    c = paintOf(h.level.id, hk, c0);
    const at = (m) => (lit ? (p) => shade(paintOf(h.level.id, hk, c0, p), m) : null);       // by vertex, the shade blending from tile to tile
    const rim = shade(c, th.rim);
    if (!room) {
      b.flatHex(w.x, w.z, y, 0, 0.86, at(1) ?? [...c, 1]);
      b.flatHex(w.x, w.z, y, 0.86, 1, at(th.rim) ?? rim);
      const top = b.cellRing(w.x, w.z, 1, y), bot = b.cellRing(w.x, w.z, 1, lowest ? Math.min(-1.5, y - 1.5) : y - SLAB);
      for (let i = 0; i < top.length; i++) { const n = (i + 1) % top.length; b.quad(top[i], top[n], bot[n], bot[i], at(th.side) ?? shade(c, th.side)); }
    }
    if (t.overgrown === true) {
      overgrown++;
      if (!room) tangle(b, w.x, w.z, y, h.q, h.r, c, locked);
    }
    if (t.t === 'forest') {
      const tc = locked ? shade(th.tree, 0.45) : [...th.tree, 1];
      for (let i = 0; i < 2; i++) {
        const a = jitter(h.q + i * 7, h.r - i * 3) * 6.28, d = 0.28 + 0.2 * i, hh = 0.9 + jitter(h.r, h.q + i) * 0.7;
        const tx = w.x + Math.cos(a) * d, tz = w.z + Math.sin(a) * d;
        b.lathe(tx, tz, y, [[0.1, 0], [0.1, 0.25], [0.42, 0.25], [0, hh + 0.25]], 6, a, (s) => (s === 0 ? shade(tc, 0.5) : tc));
        sb.blob(tx - 0.16, tz - 0.12, y + 0.012, 0.5 + hh * 0.12, sh.a * (locked ? 0.6 : 1), sh);
      }
    }
  }
  if (rock) buildRock(b, G, map, rock);
  const floors = rooms.size ? buildFloors(map, { levels: [...rooms].filter((id) => !hid(id) && !pictured.has(id)), caves: [...caves] }) : { levels: [] };
  const wpt = (p, y) => [p[0] * UNIT, y, p[1] * UNIT];
  for (const fl of floors.levels) {
    const lv = map.levels.find((l) => l.id === fl.id);
    for (const pa of fl.patches) {
      const y = pa.top * UNIT;
      for (const cell of pa.cells) {
        if (mist?.(lv.id, cell.hex)) continue;
        const t = lv.tiles[cell.hex], key = cell.hex, locked = enc && !enc.arena[key], hex = cellParse(key), hz = lv.z + (t.h ?? 0);
        let c = tileColour(t, th.tiles[t.t], th).slice();
        if (locked) { const g = (c[0] + c[1] + c[2]) / 3; c = c.map((v) => (v * 0.35 + g * 0.65) * 0.5); }
        if (!shown(map, lv.id, { ...hex, z: hz })) c = c.map((v, i) => v * 0.45 + (i === 2 ? 0.1 : 0.02));
        const c0 = c;
        c = paintOf(lv.id, key, c0);
        const grid = lit ? (p) => shade(paintOf(lv.id, key, c0, p), th.grid ?? 0.92) : shade(c, th.grid ?? 0.92);
        const { inner, rim } = cellParts(cell, 0.955, G);
        const fan = (poly, col) => { const m = wpt(centroidOf(poly), y); for (let i = 0; i < poly.length; i++) b.tri(wpt(poly[(i + 1) % poly.length], y), wpt(poly[i], y), m, col); };
        if (inner) fan(inner, lit ? (p) => [...paintOf(lv.id, key, c0, p), 1] : [...c, 1]);
        for (const r of rim) fan(r, grid);
      }
      for (const e of pa.outline) {
        if (e.kind !== 'open' && e.kind !== 'drop') continue;
        if (e.kind === 'open' && caves.has(fl.id)) continue;
        if (mist?.(lv.id, e.hex)) continue;
        const t = lv.tiles[e.hex], key = e.hex, locked = enc && !enc.arena[key];
        let c = tileColour(t, th.tiles[t.t], th).slice();
        if (locked) { const g = (c[0] + c[1] + c[2]) / 3; c = c.map((v) => (v * 0.35 + g * 0.65) * 0.5); }
        if (!shown(map, lv.id, { ...cellParse(key), z: lv.z + (t.h ?? 0) })) c = c.map((v, i) => v * 0.45 + (i === 2 ? 0.1 : 0.02));
        const c0 = c;
        c = paintOf(lv.id, key, c0);
        const side = lit ? (p) => shade(paintOf(lv.id, key, c0, p), th.side) : shade(c, th.side), edge = (m) => (lit ? (p) => shade(paintOf(lv.id, key, c0, p), m) : shade(c, m));
        const low = e.lowest ? Math.min(-1.5, y - 1.5) : y - SLAB, bot = e.kind === 'drop' ? Math.min(low, e.toTop * UNIT) : low;
        const A = wpt(e.a, y), B = wpt(e.b, y), a2 = wpt(e.a, bot), b2 = wpt(e.b, bot);
        b.quad(A, B, b2, a2, side);
        const la = wpt(e.a, y + 0.03), lb = wpt(e.b, y + 0.03), ia = wpt(e.ia, y + 0.03), ib = wpt(e.ib, y + 0.03), fa = wpt(e.ia, y), fb = wpt(e.ib, y);
        b.quad(lb, la, ia, ib, edge(th.rim));
        b.quad(ib, ia, fa, fb, edge(th.rim * 0.9));
      }
    }
    if (caves.has(fl.id)) drawCave(b, caveOf(map, fl), lv, tintOf, th);
  }
  return { terrain: b, grid: gb, shadows: sb, floorData: floors.levels, pictures, overgrown };
}

// A cave: the strip of floor out to the pushed edge, a face of rock standing up from it, and the rock as a dark mass at one height.
function drawCave(b, cv, lv, tintOf, th) {
  const rock = th.tiles.rock ?? [0.45, 0.43, 0.4], wpt = (p, y) => [p[0] * UNIT, y, p[1] * UNIT], noise = (p, k) => 0.5 + 0.5 * Math.sin(p[0] * 7.31 + p[1] * 3.17 + k);
  const lit = (c, f) => [c[0] * f, c[1] * f, c[2] * f, 1];
  for (const { closed, points } of cv.chains) {
    const m = closed ? points.length : points.length - 1;
    for (let i = 0; i < m; i++) {
      const a = points[i], c = points[(i + 1) % points.length], y = a.z * UNIT, top = a.top * UNIT, floor = tintOf(lv, a.hex, tileColour(lv.tiles[a.hex], th.tiles[lv.tiles[a.hex].t], th));
      b.quad(wpt(a.p, y), wpt(c.p, y), wpt(c.q, y), wpt(a.q, y), [...floor, 1]);
      const rc = tintOf(lv, a.hex, rock), v = 0.8 + 0.2 * noise(a.q, 0), mid = y + (top - y) * 0.4;
      b.quad(wpt(a.q, y), wpt(c.q, y), wpt(c.q, mid), wpt(a.q, mid), lit(rc, 0.55 * v));
      b.quad(wpt(a.q, mid), wpt(c.q, mid), wpt(c.q, top), wpt(a.q, top), lit(rc, 0.85 * v));
    }
  }
  for (const r of cv.rock) {
    const c0 = tintOf(lv, r.hex, rock), col = lit(c0, 0.5), n = r.ring.length, top = r.top * UNIT;
    const mid = [r.ring.reduce((s, p) => s + p[0], 0) / n, r.ring.reduce((s, p) => s + p[1], 0) / n], M = wpt(mid, top);
    for (let i = 0; i < n; i++) b.tri(wpt(r.ring[(i + 1) % n], top), wpt(r.ring[i], top), M, col);
    const face = (s, to, f) => { for (let j = 0; j < 3; j++) { const p = r.ring[(s + j) % n], q = r.ring[(s + j + 1) % n]; b.quad(wpt(p, top), wpt(q, top), wpt(q, to), wpt(p, to), lit(c0, f)); } };
    for (const s of r.bare) face(s, Math.min(-1.5, top - 1.5), 0.42);
    for (const s of r.steps) face(s.at, s.to * UNIT, 0.4);
  }
}

// The keys of the wall faces that are cut down for a camera turned by `yaw`, or null if there is no cut-away. `opened(face)` (#2032) says whether the
// building a face belongs to may be cut at all: a building nobody is in stays closed, every wall at full height. Omitted, every face may be cut.
// B4 (buildings-look.md, Decision 2): the cut is decided a run at a time (floors.js `cutRuns`), so a wall goes down or stays up whole. `look` is the
// room of the selected creature (floors.js `roomLook`, with the camera's `reach` in feet), or null for the rule by facing alone; `prev` the state the
// last call returned, for the hysteresis (null after the room changed). The Set returned carries that state as `.state` and the run ids as `.runs`.
export function cutSetFor(th, floorData, yaw, opened = null, look = null, prev = null) {
  if (th.floors !== 'rooms' || th.cutaway === false || !floorData.length) return null;
  const runs = floorData.flatMap((fl) => fl.runs ?? []);
  if (!runs.length && floorData.some((fl) => fl.walls?.length)) {       // floors from before runs (a test's own): face by face, as it was
    const toCam = [Math.sin(yaw), Math.cos(yaw)], out = new Set();
    for (const fl of floorData) for (const i of cutaway(fl.walls, toCam)) if (!opened || opened(fl.walls[i])) out.add(fl.walls[i].key);
    return out;
  }
  const r = cutRuns(runs, yaw, look, prev, opened);
  return Object.assign(r.keys, { state: r.state, runs: r.cut });
}

// Has the viewer explored this tile of the map (#2032)? Its region is revealed (a tile in no region always is) and, under the light rule, when the map carries what
// the party remembers (the DM's does), it is among those tiles. A player's map holds only tiles they were sent, so every one of them is explored.
export function exploredAt(state, levelId, key) {
  const m = state.map, lv = m.levels.find((l) => l.id === levelId), t = lv?.tiles[key];
  if (!t) return true;
  if (!shown(m, levelId, { ...cellParse(key), z: lv.z + (t.h ?? 0) })) return false;
  if (state.settings?.sight === 'light' && m.seen?.tiles) return !!m.seen.tiles[levelId]?.includes(key);
  return true;
}
// Which buildings are open, and so what is drawn (#2032). A building is open while a creature of the party, or the one the app looks at (`selected`), is inside it (its
// floor under a roof). A map with buildings draws every level, closed, while none is open; once one is, the app's ceiling lifts what is above whoever is looked at, as it did
// before, and without one it is the highest inside + 9 ft. `bl` is floors.js `buildings(map)`. `eyes` says the viewer is a player (or the DM looking as one): then `grey(levelId, col)`
// is true for a tile of an open building that has not been explored, which is drawn as mist and holds nothing. Returns { open, ceiling, grey, sig }.
export function keepOf({ state, bl, appCeiling = Infinity, selected = null, eyes = false, yard = null, cut = false }) {
  const m = state.map, open = new Set();
  let top = -Infinity, courtyard = false;
  // #2198: `cut`, the app names the floor a tap lands on (the DM placing a creature). With nobody inside, a building would be drawn closed, every floor of it, and the tap would meet its roof: so every one is open and cut at the app's height.
  if (cut && bl.count && appCeiling !== Infinity) { for (let i = 0; i < bl.count; i++) open.add(i); return { open, ceiling: appCeiling, grey: null, sig: 'cut' }; }
  if (bl.count) for (const e of Object.values(state.entities)) {
    if (!e.pos || e.dead) continue;
    const col = yard?.has(cellCol(e.pos));
    if (col) top = Math.max(top, e.pos.z ?? 0);       // #2034: whoever stands in the yard sets the ceiling with the heroes, so a foe on the rampart is not lifted away
    if (!(e.side === 'party' || e.id === selected)) continue;
    const b = insideOf(m, bl, e.pos);
    if (b !== null) { open.add(b); top = Math.max(top, ownCut(m, e.pos) - CUT_ABOVE); } else if (col && e.side === 'party') courtyard = true;       // #2034: a hero in the yard of a keep is inside its outline: the building is open to him
  }
  if (courtyard && !open.size) for (let i = 0; i < bl.count; i++) open.add(i);
  // B4 (buildings-look.md, Decision 2): only a building someone is in opens; the others stay closed, their walls risen to the floor above and that floor drawn as
  // their lid (buildTerrain's `closed`), though the one ceiling lifts what is above the creature looked at.
  const ceiling = !bl.count ? appCeiling : !open.size ? Infinity : appCeiling !== Infinity ? appCeiling : top + 9;
  const grey = eyes && open.size ? (levelId, key) => { const b = bl.at(key); return b !== null && open.has(b) && !exploredAt(state, levelId, key); } : null;
  return { open, ceiling, grey, sig: `${[...open].sort().join()}:${grey ? 'g' : ''}` };
}
// Is this creature left out of the picture, as the floor it stands on is lifted away would be: it is inside a building nobody is in, or on a tile of an open one the viewer has not explored?
export function shutIn(state, bl, keep, e) {
  if (!bl?.count || !e.pos) return false;
  const sf = under(state.map, e.pos), k = cellCol(e.pos), b = bl.at(k);
  if (!sf || b === null) return false;
  return !!keep.grey?.(sf.level.id, k) || (!keep.open.has(b) && insideOf(state.map, bl, e.pos) !== null);
}
// The grey a part of a building the viewer has not explored is drawn in when the cut-away opens it (#2032): one flat colour, no floor, object or creature.
export const MIST = [0.62, 0.64, 0.68];
// #2072 (KT52 finding 2): the rock round a level below the land (grounds.js rockAround: { level, z, rings, cells: [[k, ring]], colour(ring) }): each cell a
// matte block from the level's floor to just under the cut-wall height (a cut wall's coping stands proud of it), its top going dark ring by ring into the clear
// colour, and a face of rock down to the floor on each side that meets a tile of the level, so the rooms are cut into the rock. A cell beside a tile that a wall
// of the level crosses (a straightened wall runs through the middle of the hexes on either side of it) keeps only its own side of the wall's line, so no tooth of
// rock stands out of the wall into the room. In the terrain mesh: no draw call, no shadow caster of its own (it is in no layer the sun draws).
export const ROCK_DROP = 0.03;
const ROCK_REACH = 0.75 * FT;       // a wall's line is carried this far past its ends (a player's pieces of one straight wall can stop short of a hex corner)
// The part of a convex polygon (pts, each edge labelled by `lab`: the edge from pts[i] to pts[i + 1]) where f >= 0; a new edge along the line is labelled 'clip'.
export function clipPoly(pts, lab, f) {
  const P = [], L = [];
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i], b = pts[(i + 1) % pts.length], fa = f(a), fb = f(b), at = () => { const t = fa / (fa - fb); return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]; };
    if (fa >= 0) { P.push(a); if (fb >= 0) L.push(lab[i]); else { L.push(lab[i]); P.push(at()); L.push('clip'); } }
    else if (fb >= 0) { P.push(at()); L.push(lab[i]); }
  }
  return { pts: P, lab: L };
}
// #2289: the creatures the viewer is shown that stand down a stair of the rock's level (on a tile of it sunk more than a step). The rock round each is cut
// into a bowl (buildRock), or seen tilted the blocks beside higher floor stand between the camera and the steps. `ceiling` picks the level as grounds.js rockAround does.
export const WELL_FLAT = 5;        // feet from the creature within which no rock stands higher than a cut wall over its floor
export const WELL_RISE = 0.5;      // and beyond that, feet of height a foot of distance: under the lowest tilt the camera starts at
export function wellsOf(map, entities, ceiling) {
  const land = map?.backdrop?.land;
  if (!land || !(ceiling < (land.z ?? 0))) return [];
  let lv = null;
  for (const l of map.levels ?? []) if (l.z <= ceiling && l.z < (land.z ?? 0) && Object.keys(l.tiles).length && (!lv || l.z > lv.z)) lv = l;
  if (!lv) return [];
  return Object.values(entities ?? {}).filter((e) => e.pos && (lv.tiles[cellCol(e.pos)]?.h ?? 0) < -5 && (e.pos.z ?? 0) < lv.z - 5)
    .map((e) => ({ q: e.pos.q, r: e.pos.r, z: e.pos.z })).sort((a, c) => a.q - c.q || a.r - c.r || a.z - c.z);
}
export function buildRock(b, G, map, rock) {
  const lv = map.levels.find((l) => l.id === rock.level);
  if (!lv) return 0;
  const y0 = surfY(rock.z);
  // The walls of the level by the hexes their lines cross (carried ROCK_REACH past their ends), so a cell looks only at its own.
  const near = new Map();
  for (const w of map.walls) {
    if (w.level !== lv.id) continue;
    const a = [w.a[0] * UNIT, w.a[1] * UNIT], d = [(w.b[0] - w.a[0]) * UNIT, (w.b[1] - w.a[1]) * UNIT], len = Math.hypot(d[0], d[1]);
    if (!len) continue;
    const wl = { a, u: [d[0] / len, d[1] / len], len }, n = Math.ceil((len + 2 * ROCK_REACH) / 0.15);
    for (let i = 0; i <= n; i++) {
      const t = -ROCK_REACH + ((len + 2 * ROCK_REACH) * i) / n, k = cellCol(G.fromWorld(a[0] + wl.u[0] * t, a[1] + wl.u[1] * t));
      let l = near.get(k); if (!l) near.set(k, (l = [])); if (l[l.length - 1] !== wl) l.push(wl);
    }
  }
  // #2273: a stair that goes on down from this level to a floor below (a step from a tile of it) leaves that floor open, all that is joined to it, or the rock would lie over the next steps and the creature on them.
  const open = new Map(), cells = new Set(rock.cells.map(([k]) => k));       // column -> the height of the floor left open there, feet
  for (const l of map.levels) {
    if (!(l.z < lv.z)) continue;
    const floor = (k) => (l.tiles[k] && l.tiles[k].t !== 'rock' ? l.z + (l.tiles[k].h ?? 0) : null), seen = new Set();
    const todo = Object.keys(l.tiles).filter((k) => floor(k) !== null && G.neighbors(cellParse(k)).some((m) => { const t = lv.tiles[cellCol(m)]; return t && Math.abs(lv.z + (t.h ?? 0) - floor(k)) <= 5; }));
    for (const k of todo) seen.add(k);
    while (todo.length) {
      const k = todo.pop();
      if (cells.has(k)) open.set(k, Math.min(floor(k), open.get(k) ?? Infinity));
      for (const m of G.neighbors(cellParse(k))) { const mk = cellCol(m); if (!seen.has(mk) && floor(mk) !== null) { seen.add(mk); todo.push(mk); } }
    }
  }
  for (const st of rock.steps ?? []) { const k = st.slice(st.indexOf(':') + 1); if (cells.has(k)) open.set(k, Math.min(lv.z, open.get(k) ?? Infinity)); }       // #2331: no rock over a step on the way up
  // Beside a floor sunk more than a step under the level (a stair, or the floor left open) the rock stands at that floor's height, or tilted it would be seen only from straight above: each cell takes the lowest of the floors nearest to it.
  const low = new Map();
  let front = new Map([...Object.entries(lv.tiles).map(([k, t]) => [k, (t.h ?? 0) < -5 ? lv.z + t.h : lv.z]), ...open]);
  while (front.size) {
    const next = new Map();
    for (const [k, z] of front) for (const m of G.neighbors(cellParse(k))) { const mk = cellCol(m); if (cells.has(mk) && !low.has(mk) && !open.has(mk)) next.set(mk, Math.min(z, lv.z, next.get(mk) ?? Infinity)); }
    for (const [k, z] of next) low.set(k, z);
    front = next;
  }
  const wells = (rock.wells ?? []).map((p) => ({ ...G.toWorld(p), y: surfY(p.z) + MIST_H - ROCK_DROP }));       // #2289
  const tops = new Map();
  const topOf = (k) => {
    let y = tops.get(k);
    if (y !== undefined) return y;
    y = surfY(low.get(k) ?? lv.z) + MIST_H - ROCK_DROP;
    if (wells.length) {
      const c = G.toWorld(cellParse(k));
      for (const p of wells) y = Math.min(y, p.y + Math.max(0, Math.hypot(c.x - p.x, c.z - p.z) - WELL_FLAT * UNIT) * WELL_RISE);
    }
    tops.set(k, y);
    return y;
  };
  let n = 0;
  for (const [k, ring] of rock.cells) {
    if (open.has(k)) continue;
    const top = topOf(k);
    const h = cellParse(k), w = G.toWorld(h), j = 0.9 + 0.2 * jitter(h.q, h.r), c = rock.colour(ring).map((v) => v * (ring === 1 ? j : 1)), col = [...c, 1];
    n++;
    for (let l = 0; l < b.shape.length; l++) {       // a step in the rock: its face down to the lower block beside it
      const [sx, sz] = sideAt(b.shape, l), next = cellCol(G.fromWorld(w.x + sx * 1.8, w.z + sz * 1.8));
      if (!low.has(next) || open.has(next) || topOf(next) >= top - 1e-6) continue;
      const [ax, az] = b.shape[l], [bx, bz] = b.shape[(l + 1) % b.shape.length], lo = topOf(next), face = shade(c, 0.72 + 0.12 * jitter(h.q + l, h.r - l));
      b.quad([w.x + ax, top, w.z + az], [w.x + bx, top, w.z + bz], [w.x + bx, lo, w.z + bz], [w.x + ax, lo, w.z + az], face);
    }
    if (ring !== 1) { b.flatHex(w.x, w.z, top, 0, 1, col); continue; }
    let poly = { pts: b.shape.map(([dx, dz]) => [w.x + dx, w.z + dz]), lab: b.shape.map((_, i) => i) };
    for (const wl of near.get(k) ?? []) {
      const along = (w.x - wl.a[0]) * wl.u[0] + (w.z - wl.a[1]) * wl.u[1], off = (w.x - wl.a[0]) * -wl.u[1] + (w.z - wl.a[1]) * wl.u[0];
      if (Math.abs(off) >= 1 || Math.abs(off) < 0.05 || along < -1 - ROCK_REACH || along > wl.len + 1 + ROCK_REACH) continue;       // the line misses the hex, or runs through its middle
      const sgn = Math.sign(off), f = (p) => sgn * ((p[0] - wl.a[0]) * -wl.u[1] + (p[1] - wl.a[1]) * wl.u[0]);
      const cut = clipPoly(poly.pts, poly.lab, f);
      // only where the wall stands: at least half the line's chord over the hex is within the wall's ends, carried ROCK_REACH past them (a player's pieces of a
      // straight wall can stop short of each other at a hex corner, where the hex beyond pokes through)
      const ts = cut.pts.filter((p) => Math.abs(f(p)) < 1e-6).map((p) => (p[0] - wl.a[0]) * wl.u[0] + (p[1] - wl.a[1]) * wl.u[1]);
      if (ts.length < 2 || cut.pts.length < 3) continue;
      const t0 = Math.min(...ts), t1 = Math.max(...ts), lap = Math.min(t1, wl.len + ROCK_REACH) - Math.max(t0, -ROCK_REACH);
      if (lap >= 0.5 * (t1 - t0)) poly = cut;
    }
    const m = [poly.pts.reduce((s, p) => s + p[0], 0) / poly.pts.length, poly.pts.reduce((s, p) => s + p[1], 0) / poly.pts.length];
    for (let i = 0; i < poly.pts.length; i++) { const p = poly.pts[i], q = poly.pts[(i + 1) % poly.pts.length]; b.tri([q[0], top, q[1]], [p[0], top, p[1]], [m[0], top, m[1]], col); }
    for (let i = 0; i < poly.pts.length; i++) {
      const l = poly.lab[i];
      let t = null;
      if (l === 'clip') t = true;
      else { const [sx, sz] = sideAt(b.shape, l), next = cellCol(G.fromWorld(w.x + sx * 1.8, w.z + sz * 1.8)); t = lv.tiles[next] ?? (open.has(next) || null); }
      if (!t) continue;
      // #2331: the floor beside it is the tile's own height, not the level's: beside a sunk stair the face stood up to the level's height, over the creature on it.
      const ty = t === true ? null : surfY(lv.z + (t.h ?? 0), t), p = poly.pts[i], q = poly.pts[(i + 1) % poly.pts.length], lo = (ty === null ? Math.min(y0, top) : Math.min(y0, top, ty)) - SLAB, hi = ty === null ? top : Math.max(top, ty), face = shade(c, 0.72 + 0.12 * jitter(h.q + i, h.r - i));
      b.quad([p[0], hi, p[1]], [q[0], hi, q[1]], [q[0], lo, q[1]], [p[0], lo, p[1]], face);
    }
  }
  return n;
}
// #2034: the height an unexplored part is drawn at beside a hero: the cut-wall height the shown rooms use (buildWalls' LOW), never to the roof.
export const MIST_H = 1.15;
// The yard of a keep (#2034): the columns of no building that the buildings and the walls shut in, so that a hero standing there is inside the outline of the keep. `footprint` is the set of
// columns of the buildings (a roof over a floor, and what the shell tells of); `shellWalls` are the walls a player is told of ({ a, b } in feet). Open ground that has any way out (round a wall's end, across a
// map edge) is no yard, and neither is an enclosure bigger than `cap` columns: it is a field with a wall round it. Returns the set of columns.
export function yardOf(map, footprint, shellWalls = [], cap = 160) {
  const out = new Set();
  if (!footprint?.size) return out;
  const G = gridOf(map), tiles = new Set(footprint);
  for (const l of map.levels) for (const k in l.tiles) tiles.add(k);
  const segs = [...map.walls.filter((w) => w.kind !== 'rail').map((w) => [w.a, w.b]), ...shellWalls.map((w) => [w.a, w.b])];
  for (const o of map.objects) { const sg = objectSegment(o, G); if (sg) segs.push(sg); }
  const feet = (c) => { const w = G.toWorld(c); return [w.x / UNIT, w.z / UNIT]; };
  const near = (m, [a, b]) => {
    const dx = b[0] - a[0], dy = b[1] - a[1], l2 = dx * dx + dy * dy, t = l2 ? Math.max(0, Math.min(1, ((m[0] - a[0]) * dx + (m[1] - a[1]) * dy) / l2)) : 0;
    return Math.hypot(m[0] - a[0] - dx * t, m[1] - a[1] - dy * t) < 0.6;
  };
  const shut = (a, b) => { const fa = feet(a), fb = feet(b), m = [(fa[0] + fb[0]) / 2, (fa[1] + fb[1]) / 2]; return segs.some((sg) => near(m, sg)); };
  let q0 = Infinity, q1 = -Infinity, r0 = Infinity, r1 = -Infinity;
  for (const k of tiles) { const c = cellParse(k); q0 = Math.min(q0, c.q); q1 = Math.max(q1, c.q); r0 = Math.min(r0, c.r); r1 = Math.max(r1, c.r); }
  q0--; q1++; r0--; r1++;
  const inBox = (c) => c.q >= q0 && c.q <= q1 && c.r >= r0 && c.r <= r1;
  const reached = new Set(), todo = [];
  for (let q = q0; q <= q1; q++) for (let r = r0; r <= r1; r++) if (q === q0 || q === q1 || r === r0 || r === r1) { const c = { q, r }, k = cellKey(c); if (!footprint.has(k)) { reached.add(k); todo.push(c); } }
  while (todo.length) {
    const c = todo.pop();
    for (const n of G.neighbors(c)) { const k = cellCol(n); if (!inBox(n) || reached.has(k) || footprint.has(k) || shut(c, n)) continue; reached.add(k); todo.push(n); }
  }
  const seen = new Set();
  for (const k0 of tiles) {
    if (footprint.has(k0) || reached.has(k0) || seen.has(k0)) continue;
    const comp = [k0], stack = [cellParse(k0)]; let touches = false;
    seen.add(k0);
    while (stack.length) {
      const c = stack.pop();
      for (const n of G.neighbors(c)) {
        const k = cellCol(n);
        if (footprint.has(k)) { touches = true; continue; }
        if (seen.has(k) || reached.has(k) || !tiles.has(k) || shut(c, n)) continue;
        seen.add(k); comp.push(k); stack.push(n);
      }
    }
    if (touches && comp.length <= cap) for (const k of comp) out.add(k);
  }
  return out;
}
// Which blocks and wall pieces stand between the eye and a creature that is drawn (#2034). All in drawing units. `eye` [x, y, z]; `targets` [{ x, y, z, h }] (the foot and the height of each); `blocks`
// [{ k, x, z, base, top }], a column's block taken as a disc of radius `r`; `walls` [{ i, a: [x, z], b: [x, z], base, top }]. The column it stands in is not one
// that hides it. A creature is looked at in the middle of its body and at its head, and 0.4 either side of the line, so a wall's edge does not leave half of it behind a slab. Returns { cols: Set of k, walls: Set of i }.
export function occluders({ eye, targets, blocks = [], walls = [], r = 0.9 }) {
  const cols = new Set(), wl = new Set();
  for (const t of targets) for (const f of [0.5, 1]) for (const side of [-0.4, 0, 0.4]) {       // the middle and the head, and the width of the body either side of the line
    const lx = t.x - eye[0], lz = t.z - eye[2], ll = Math.hypot(lx, lz) || 1;
    const dx = t.x - lz / ll * side - eye[0], dy = t.y + t.h * f - eye[1], dz = t.z + lx / ll * side - eye[2], A = dx * dx + dz * dz;
    if (A < 1e-9) continue;
    const yAt = (u) => eye[1] + dy * u;
    for (const c of blocks) {
      if (Math.hypot(c.x - t.x, c.z - t.z) < r) continue;
      const ex = eye[0] - c.x, ez = eye[2] - c.z, B = 2 * (ex * dx + ez * dz), C = ex * ex + ez * ez - r * r, D = B * B - 4 * A * C;
      if (D <= 0) continue;
      const sq = Math.sqrt(D), u0 = Math.max((-B - sq) / (2 * A), 0), u1 = Math.min((-B + sq) / (2 * A), 1);
      if (u0 >= u1) continue;
      const lo = Math.min(yAt(u0), yAt(u1)), hi = Math.max(yAt(u0), yAt(u1));
      if (lo < c.top - 0.05 && hi > c.base) cols.add(c.k);
    }
    for (const w of walls) {
      const sx = w.b[0] - w.a[0], sz = w.b[1] - w.a[1], den = dx * sz - dz * sx;
      if (Math.abs(den) < 1e-9) continue;
      const u = ((w.a[0] - eye[0]) * sz - (w.a[1] - eye[2]) * sx) / den, v = ((w.a[0] - eye[0]) * dz - (w.a[1] - eye[2]) * dx) / den;
      if (u > 0 && u < 1 && v >= 0 && v <= 1 && yAt(u) < w.top && yAt(u) > w.base - 0.5) wl.add(w.i);
    }
  }
  return { cols, walls: wl };
}
// #2351: the see-through opening. Where something solid of the map hides the selected hero, what is nearer the eye than he is, inside a cone round the line to him (its point at the eye, `r` wide at him, so
// it is one size on the screen at any distance from the eye), and above his feet, is not drawn, and a tap goes through it. The steps up from where he stands stay (they are what is tapped next), but for a
// small window (`window`, the same cone, narrower) where one of them hides him: looking down a stair, the steps above cover the hero on it. The outer `band` of the rim is dithered in the drawing and counts
// as opened for a tap. One rule for both: `openedAt` here, and the same words for the shader (`OPEN_GLSL`).
// All in drawing units. `o` = { eye: [x,y,z], to: [x,y,z] (the hero's chest), r, foot (the height of his feet), steps: [{ x, y, z }] (the middle and the top of each step cell, `openSteps`) }.
export const OPEN = { r: 2.5, window: 0.8, band: 0.18, near: 0.3, lift: 0.1, step: 1.02, steps: 8, chest: 0.9, reach: 6 };
export function openedAt(o, x, y, z) {
  if (!(o?.r > 0) || y <= o.foot + OPEN.lift) return false;                     // never the ground at or below his feet
  const [ex, ey, ez] = o.eye, dx = o.to[0] - ex, dy = o.to[1] - ey, dz = o.to[2] - ez, len = Math.hypot(dx, dy, dz);
  const fx = x - ex, fy = y - ey, fz = z - ez, s = (fx * dx + fy * dy + fz * dz) / len;
  const off = fx * fx + fy * fy + fz * fz - s * s;                              // how far from the line, squared
  const k = s / len;                                                            // the share of the way to him: the cone's width here
  if (!(s > 0 && s < len - OPEN.near) || off >= (o.r * k) ** 2) return false;   // nothing as far as he is, nothing outside the cone
  const w = Math.min(OPEN.window, o.r) * k;
  return off < w * w || !o.steps?.some((t) => y <= t.y + OPEN.lift && (x - t.x) ** 2 + (z - t.z) ** 2 <= OPEN.step * OPEN.step);
}
const glsl = (n) => (Number.isInteger(n) ? `${n}.0` : `${n}`);
export const OPEN_GLSL = `
uniform vec4 uOpenTo, uOpenEye; uniform vec3 uOpenStep[${OPEN.steps}];
bool opened(vec3 p) {
  if (!(uOpenTo.w > 0.0) || p.y <= uOpenEye.w + ${glsl(OPEN.lift)}) return false;
  vec3 d = uOpenTo.xyz - uOpenEye.xyz; float len = length(d); vec3 f = p - uOpenEye.xyz; float s = dot(f, d) / len;
  float off = dot(f, f) - s * s, k = s / len, R = uOpenTo.w * k, w = min(${glsl(OPEN.window)}, uOpenTo.w) * k;
  if (!(s > 0.0 && s < len - ${glsl(OPEN.near)}) || off >= R * R) return false;
  if (off < w * w) return true;
  for (int i = 0; i < ${OPEN.steps}; i++) { vec3 t = uOpenStep[i]; vec2 h = p.xz - t.xz; if (p.y <= t.y + ${glsl(OPEN.lift)} && dot(h, h) <= ${glsl(OPEN.step * OPEN.step)}) return false; }
  float rim = (sqrt(max(off, 0.0)) / R - ${glsl(1 - OPEN.band)}) / ${glsl(OPEN.band)};       // the rim, thinned out by a dither
  return rim <= 0.0 || fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715)))) > rim;
}`;
// The hero's own cell and the steps up from it (stair tiles, each at most 5 ft above the one before), the nearest first: what the opening leaves drawn above his feet, but for its window.
export function openSteps(map, pos) {
  if (!map || !pos) return [];
  const G = gridOf(map), out = [], seen = new Set();
  const add = (h, sf) => { const w = G.toWorld(h); out.push({ x: w.x, y: surfY(sf.z, sf.tile), z: w.z }); };
  const own = surfaces(map, pos).filter((s) => s.z <= (pos.z ?? 0)).pop();
  if (own) add(pos, own);
  let front = [{ q: pos.q, r: pos.r, z: pos.z ?? 0 }];
  for (let d = 0; d < OPEN.reach && front.length && out.length < OPEN.steps; d++) {
    const next = [];
    for (const c of front) for (const n of G.neighbors(c)) for (const sf of surfaces(map, n)) {
      const k = `${sf.level.id}:${cellCol(n)}`;
      if (out.length >= OPEN.steps || seen.has(k) || !sf.tile.h || !(sf.z > c.z && sf.z - c.z <= 5)) continue;
      seen.add(k); add(n, sf); next.push({ q: n.q, r: n.r, z: sf.z });
    }
    front = next;
  }
  return out;
}
// The first triangle of `arr` a ray meets from its front (as Three.js draws a FrontSide material) that `keep(t)` accepts: how far along, else null. `n` vertices, `stride` floats apart.
function firstKept(eye, dir, arr, n, stride, far, keep) {
  const [ox, oy, oz] = eye, [dx, dy, dz] = dir;
  let best = null;
  for (let v = 0; v + 2 < n; v += 3) {
    const i = v * stride, ax = arr[i], ay = arr[i + 1], az = arr[i + 2];
    const e1x = arr[i + stride] - ax, e1y = arr[i + stride + 1] - ay, e1z = arr[i + stride + 2] - az, e2x = arr[i + 2 * stride] - ax, e2y = arr[i + 2 * stride + 1] - ay, e2z = arr[i + 2 * stride + 2] - az;
    const px = dy * e2z - dz * e2y, py = dz * e2x - dx * e2z, pz = dx * e2y - dy * e2x, det = e1x * px + e1y * py + e1z * pz;
    if (!(det > 1e-12)) continue;                    // behind it, or edge-on: not drawn
    const tx = ox - ax, ty = oy - ay, tz = oz - az, u = (tx * px + ty * py + tz * pz) / det;
    if (u < 0 || u > 1) continue;
    const qx = ty * e1z - tz * e1y, qy = tz * e1x - tx * e1z, qz = tx * e1y - ty * e1x, w = (dx * qx + dy * qy + dz * qz) / det;
    if (w < 0 || u + w > 1) continue;
    const t = (e2x * qx + e2y * qy + e2z * qz) / det;
    if (t > 0 && t < far && (best === null || t < best) && keep(t)) best = t;
  }
  return best;
}
// Whether the ray meets something of these that is still drawn with the opening `o`.
export const meetsKept = (o, eye, dir, arr, n, stride = 10, far = 200) => !!arr && firstKept(eye, dir, arr, n, stride, far, (t) => !openedAt(o, eye[0] + dir[0] * t, eye[1] + dir[1] * t, eye[2] + dir[2] * t)) !== null;
// How many of the points `samples` something solid hides: a triangle before the point that the opening `o` (at its full radius) would take away. `soups`: [{ arr, n, stride }].
export function hiddenCount(o, samples, soups) {
  const lo = o.foot + OPEN.lift, e = o.eye, pad = 0.5;
  const min = [0, 2].map((i) => Math.min(e[i], ...samples.map((p) => p[i])) - pad), max = [0, 2].map((i) => Math.max(e[i], ...samples.map((p) => p[i])) + pad);
  const near = [];                                  // only triangles above his feet and over the ground between the eye and him
  for (const { arr, n, stride = 10 } of soups) for (let v = 0; arr && v + 2 < n; v += 3) {
    const a = v * stride, b = a + stride, c = b + stride;
    if (arr[a + 1] <= lo && arr[b + 1] <= lo && arr[c + 1] <= lo) continue;
    if (Math.max(arr[a], arr[b], arr[c]) < min[0] || Math.min(arr[a], arr[b], arr[c]) > max[0] || Math.max(arr[a + 2], arr[b + 2], arr[c + 2]) < min[1] || Math.min(arr[a + 2], arr[b + 2], arr[c + 2]) > max[1]) continue;
    for (const i of [a, b, c]) near.push(arr[i], arr[i + 1], arr[i + 2]);
  }
  let count = 0;
  for (const p of samples) {
    const d = [p[0] - e[0], p[1] - e[1], p[2] - e[2]], len = Math.hypot(...d), dir = d.map((v) => v / len);
    if (firstKept(e, dir, near, near.length / 3, 3, len - OPEN.near, (t) => openedAt(o, e[0] + dir[0] * t, e[1] + dir[1] * t, e[2] + dir[2] * t)) !== null) count++;
  }
  return count;
}
// Is a point of a wall inside such a part: has it floor beside it on the level, and every floor beside it is mist? A wall on the edge of an explored room is not.
// `mist(levelId, col)` says whether a tile is mist.
export function wallInMist(map, G, mist, levelId, pt, any = false) {
  if (!mist) return false;
  const lv = map.levels.find((l) => l.id === levelId), h = hexAt(pt[0], pt[1], G);
  const near = lv ? [h, ...G.neighbors(h)].map(cellCol).filter((k) => lv.tiles[k]) : [];
  return near.length > 0 && (any ? near.some((k) => mist(levelId, k)) : near.every((k) => mist(levelId, k)));       // `any` (#2034): the wall touches a part nobody has explored, as the edge of one does
}

// #2033: a window is a frame set in the wall, not a coloured half wall: wall below (with a ledge that stands out), wall above, a pier of wall at each end, and between them a recessed pane in the glass colour with a
// frame that stands proud and a cross of bars. A theme that says `windowStyle: 'shutters'` closes the pane's two sides with leaves in the door's colour. `H` is the wall's drawn height; `cap` is the top's colour (a tall wall's).
export function buildWindow(b, p, q, base, H, { wall, glass, frame, leaf = null, half = 0.09, cap = null }) {
  const at = (t) => [p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t], sill = H * 0.3, top = H * 0.72, open = top - sill, bar = Math.min(0.06, H * 0.05), edge = 0.07;
  b.slab(p, q, base, sill, half, wall); b.slab(p, q, base + sill - bar, bar * 0.9, half + 0.05, shade(wall, 1.12));
  b.slab(p, q, base + top, H - top, half, wall, cap);
  b.slab(p, at(edge), base + sill, open, half, wall); b.slab(at(1 - edge), q, base + sill, open, half, wall);
  const [a, z] = [edge, 1 - edge], side = leaf ? 0.24 : 0, [pa, pz] = [a + side * (z - a), z - side * (z - a)], mid = (pa + pz) / 2;
  b.slab(at(pa), at(pz), base + sill, open, 0.035, glass);
  for (const [u, v, y, h] of [[pa, pz, sill, bar], [pa, pz, top - bar, bar]]) b.slab(at(u), at(v), base + y, h, half + 0.025, frame);
  for (const u of [pa, pz]) b.slab(at(u - 0.012), at(u + 0.012), base + sill, open, half + 0.025, frame);
  b.slab(at(mid - 0.012), at(mid + 0.012), base + sill, open, half + 0.03, frame);       // the upright bar of the cross
  b.slab(at(pa), at(pz), base + sill + open / 2 - bar / 4, bar / 2, half + 0.03, frame);       // and its cross bar
  if (leaf) { b.slab(at(a), at(pa), base + sill, open, half + 0.04, leaf); b.slab(at(pz), at(z), base + sill, open, half + 0.04, leaf); }
}

// #2039 (KT49 finding 6): a portcullis is a grille that slides up inside its own frame (a door leaf swung on a hinge made a board five hexes long out of a raised one).
// `f` is how far up it is, 0 lowered to 1 raised; a raised one keeps a hand's height of grille hanging at the top of the arch.
export const isPortcullis = (o) => /portcullis/i.test(`${o.def} ${o.name ?? ''}`);
export const RAISED_GRILLE = 0.28, RAISED_IRON = [0.3, 0.3, 0.33];
export const riseOf = (f, h) => { const g = Math.min(RAISED_GRILLE, h), y = f * (h - g); return { y, h: h - y }; };
// Walls, doors and the things standing in hexes. `cut` is the set from cutSetFor (or null), `doors` maps an object id to its drawn state
// ({ v: 0 shut .. 1 open, tw }). Returns the builder and the info a swinging door is drawn from.
// A theme's battlements (B3): a merlon about every MERLON_EVERY feet of an outer wall, MERLON_LONG feet long and MERLON_H drawing units high.
export const MERLON_EVERY = 3, MERLON_LONG = 1.5, MERLON_H = 0.45;
// The stone of a building's outside under open sky (#2068 look pass): the theme's `stone`, else its wall colour. The closed keep's shell and the outer walls
// of a building with nothing over them are drawn in it, so the keep is the same stone shut and open; walls indoors keep the theme's `wall`.
export const outsideStone = (th) => th?.stone ?? th?.wall ?? [0.44, 0.42, 0.4];
// Merlons along the top of a wall from p to q (map feet) at height `top`, MERLON_EVERY feet apart (buildWalls' battlements, and the shell's).
function merlons(b, p, q, top, lip, col) {
  const len = Math.hypot(q[0] - p[0], q[1] - p[1]), n = Math.max(1, Math.round(len / MERLON_EVERY)), at = (t) => [p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t], w = Math.min(0.5, MERLON_LONG / len / 2);
  for (let i = 0; i < n; i++) { const m = (i + 0.5) / n; b.wall(at(m - w), at(m + w), top, MERLON_H, lip, col); }
}
// One wall of the closed keep's shell (#2034, map.shell.walls: { a, b, z0, z1, kind } in feet), drawn as the open building's outer walls are (#2068 look pass):
// a wall faced outward in the outside stone with its coping and, under a theme's battlements, merlons; a window wall with its glass; a curtain in its colour.
// `low`: cut down to the cut-wall height `lowH` (it stands between the camera and a creature), with no coping or merlons.
export function shellWall(b, w, th, { low = false, lowH = 1.15 } = {}) {
  const stone = outsideStone(th), glass = th.wallWindow ?? [0.55, 0.62, 0.68], curtain = th.curtain ?? [0.38, 0.3, 0.45], half = 0.09;
  const base = w.z0 * UNIT + 0.55, full = (w.z1 - w.z0) * UNIT, H = low ? Math.min(lowH, full) : full;
  if (w.kind === 'window' && H > 3 * UNIT) {
    const sill = 3 * UNIT, top = 7 * UNIT;
    b.wall(w.a, w.b, base, sill, half, stone); b.slab(w.a, w.b, base + sill, Math.min(top, H) - sill, half, glass);
    if (H > top) b.wall(w.a, w.b, base + top, H - top, half, stone);
  } else b.wall(w.a, w.b, base, H, half, w.kind === 'curtain' ? curtain : stone);
  if (low || w.kind === 'curtain') return;
  const lip = half + 0.035, ext = [0.035 / UNIT, 0.035 / UNIT];
  b.wall(w.a, w.b, base + H - 0.05, 0.09, lip, shade(stone, 0.86), { ext });       // the coping
  if (th.battlements) merlons(b, w.a, w.b, base + H + 0.04, lip - 0.01, shade(stone, 0.97));
}
// #2092 (look pass 4, item 3): the pieces of a wall from `p` to `q` (feet) by whether a floor stands over it along its length: `riseAt(point)` (floors.js `riseOf`: feet, or null
// for a wall's own height) read at the middle of each RISE_STEP of a wall longer than two of them. A step with a floor over it rises to the height read at the wall's middle
// (as the whole wall did before), or its own when the middle has none; a step with none is the wall's own height; steps alike are joined: [{ a, b, feet }]. One piece for a
// short wall or one with a floor over all of it, so a keep's long wall under floors at several heights stands as one. Pure.
export const RISE_STEP = 5;
export function risePieces(p, q, riseAt) {
  const dx = q[0] - p[0], dy = q[1] - p[1], len = Math.hypot(dx, dy), mid = riseAt([(p[0] + q[0]) / 2, (p[1] + q[1]) / 2]) ?? null;
  if (len <= 2 * RISE_STEP) return [{ a: p, b: q, feet: mid }];
  const n = Math.ceil(len / RISE_STEP), at = (t) => [p[0] + dx * t, p[1] + dy * t], out = [];
  for (let i = 0; i < n; i++) {
    const own = riseAt(at((i + 0.5) / n)) ?? null, feet = own === null ? null : mid ?? own, last = out[out.length - 1];
    if (last && last.feet === feet) last.b = at((i + 1) / n);
    else out.push({ a: i ? at(i / n) : p, b: at((i + 1) / n), feet });
  }
  out[out.length - 1].b = q;
  return out;
}
// `models(o)` says a thing is drawn with a table's model (objectmodels.js `info`): no slab is drawn for a door, no ring and post for a thing in a hex. Its place goes in
// `modelled`, and what would have been drawn, or a stand-in of the model's size, goes in `ghost`, which is never drawn: the pointer names the thing by it. A door cut down
// before the camera is its model cut off at the lowered height (#2416), and a thing the party has not found is never asked for. The outline ring is drawn beside the model; a chest's gold
// is not (#2416): its model has its own open and broken shapes.
export function buildWalls({ map, theme: th, ceiling, floorData, cut: cutIn, doors, mist = null, rise = null, models = null }) {
  const G = gridOf(map), b = new Builder(G), doorInfo = new Map(), modelled = [], ghost = new Builder(G);
  const cutting = cutIn !== null, high = (id) => cutting && floorData.some((f) => f.id === id), cut = cutIn ?? new Set();
  const hid = (levelId) => (map.levels.find((l) => l.id === levelId)?.z ?? 0) > ceiling;
  const col = { wall: th.wall ?? [0.44, 0.42, 0.4], window: th.wallWindow ?? [0.55, 0.62, 0.68], curtain: th.curtain ?? [0.38, 0.3, 0.45] };
  const LOW = { wall: 1.15, window: 1.15, rail: 0.5, curtain: 1.15 };
  const win = { wall: col.wall, glass: col.window, frame: th.windowFrame ?? shade(col.wall, 0.5), leaf: th.windowStyle === 'shutters' ? (th.door ?? [0.5, 0.33, 0.17]) : null };
  const baseOf = (id) => (map.levels.find((l) => l.id === id)?.z ?? 0) * UNIT + 0.55;
  const half = 0.09, capped = (c) => shade(c, 0.5);
  // The height of an uncut wall (#2032): its own, or up to the floor above while its building is closed (`rise(levelId, point)`, feet, from floors.js `riseOf`).
  const wallH = (level, p, q) => { const f = rise?.(level, [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2]); return f ? f * FT : FULL; };
  // B3: each face knows its run (floors.js `runsOf`): a face is mitred into the next one of its run, so a zigzag closes without a post at every joint,
  // and the top of a standing wall has a coping a hair wider than it; an outer wall of a building with open air over it has the theme's battlements.
  const faceOf = new Map(), runOf = new Map();
  for (const fl of floorData) { for (const f of fl.walls ?? []) faceOf.set(f.key, f); for (const r of fl.runs ?? []) runOf.set(r.id, r); }
  const cope = shade(col.wall, 0.78), merlon = shade(col.wall, 0.95), stone = outsideStone(th), copeOut = shade(stone, 0.86), merlonOut = shade(stone, 0.97);
  // How a face is drawn: not at all (in the mist), low, or to a height. A face whose neighbour in its run is drawn otherwise closes its end there.
  const drawnAs = (level, key, p, q) => {
    const m = [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2];
    if (mist && wallInMist(map, G, mist, level, m)) return 'mist';
    return !high(level) || cut.has(key) || (mist && wallInMist(map, G, mist, level, m, true)) ? 'low' : `${wallH(level, p, q).toFixed(3)}`;
  };
  const levelOfKey = new Map();
  for (const fl of floorData) for (const f of fl.walls ?? []) levelOfKey.set(f.key, fl.id);
  // Whether a face is on the outside of a building under open sky (its run is outer, nothing is over it, nothing rises over it at `m`).
  const outsideFace = (f, level, m) => { const fr = f && (f.run !== undefined ? runOf.get(f.run) : f); return !!fr?.outer && !!fr.sky && (f.building ?? fr.building) != null && !rise?.(level, m); };
  const run = (kind, level, key, p, q, base = baseOf(level)) => {
    const as = drawnAs(level, key, p, q);
    if (as === 'mist') return;       // inside a part nobody has explored: the grey block stands for it
    const H = wallH(level, p, q), lowered = as === 'low';       // #2034: the edge of an unexplored part stands as low as the mist beside it, so no wall of it hides a creature behind
    if (kind === 'window') return buildWindow(b, p, q, base, lowered ? LOW.window : H, { ...win, half, cap: high(level) ? capped(col.wall) : null });       // #2033 (the height of an uncut one is #2032's)
    const f = faceOf.get(key), j = f?.join ?? [null, null], ext = j.map((t) => (t === null ? 0 : (half / UNIT) * Math.min(t, 2)));
    // #2068 look pass: the outer wall of a building with open sky over it is the building's outside stone (as its shell is), not the indoor wall colour.
    const outside = kind === 'wall' && outsideFace(f, level, [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2]);
    const c = outside ? stone : col[kind] ?? col.wall;
    const ends = j.map((t, i) => { const o = t !== null && faceOf.get(f.next?.[i]); return t === null || !o || drawnAs(levelOfKey.get(o.key) ?? level, o.key, o.a, o.b) !== as; });
    // Merlons along the top at height `top`, on a building's outer wall or parapet with open air over it (a run's, or a rail's own).
    const crenel = (top, lip, pa = p, qa = q, out = outside) => {
      const r = f && (f.run !== undefined ? runOf.get(f.run) : f), bld = f?.building ?? r?.building;
      if (!th.battlements || !rise || !r?.outer || !r.sky || bld === null || bld === undefined || rise(level, [(pa[0] + qa[0]) / 2, (pa[1] + qa[1]) / 2])) return;       // `rise` is given only where the map has buildings
      merlons(b, pa, qa, top, lip, out ? merlonOut : merlon);
    };
    if (kind === 'rail') { b.wall(p, q, base, LOW.rail, half, c, { ext, ends }); return crenel(base + LOW.rail - 0.01, half + 0.01); }
    if (lowered) return b.wall(p, q, base, LOW[kind] ?? LOW.wall, half, c, { cap: high(level) ? capped(c) : null, ext, ends });
    // #2092 (look pass 4, item 3): a long wall rises to the floor over it piece by piece (`risePieces`), not all of it to the height read at its middle: a sea cave's
    // wall 100 ft long, whose middle is under a wing of the keep, stood 140 ft tall along all its length, out past the cliff over the sea (the sloped wedge east of the wing).
    const parts = rise ? risePieces(p, q, (m) => rise(level, m)) : null;
    if (parts && parts.length > 1) {
      const lip = half + 0.035;
      parts.forEach((pc, i) => {
        const first = i === 0, last = i === parts.length - 1, Hp = pc.feet ? pc.feet * FT : FULL;
        // Review of #2092: each piece is judged on its own: outside or not at its own middle, and an end of the wall whose piece stands at another height than the one its
        // neighbour was matched against (the wall's middle) is closed.
        const own = Hp.toFixed(3) !== H.toFixed(3), po = kind === 'wall' && outsideFace(f, level, [(pc.a[0] + pc.b[0]) / 2, (pc.a[1] + pc.b[1]) / 2]), pcol = po ? stone : col[kind] ?? col.wall;
        const e = [first ? ext[0] : 0, last ? ext[1] : 0], en = [first ? ends[0] || own : true, last ? ends[1] || own : true];
        b.wall(pc.a, pc.b, base, Hp, half, pcol, { ext: e, ends: en });
        if (kind !== 'wall') return;
        b.wall(pc.a, pc.b, base + Hp - 0.05, 0.09, lip, po ? copeOut : cope, { ext: [first && j[0] !== null ? (lip / UNIT) * Math.min(j[0], 2) : 0.035 / UNIT, last && j[1] !== null ? (lip / UNIT) * Math.min(j[1], 2) : 0.035 / UNIT], ends: en });
        crenel(base + Hp + 0.04, lip - 0.01, pc.a, pc.b, po);
      });
      return;
    }
    b.wall(p, q, base, H, half, c, { ext, ends });
    if (kind !== 'wall') return;
    const lip = half + 0.035, cext = j.map((t) => (t === null ? 0.035 / UNIT : (lip / UNIT) * Math.min(t, 2)));
    b.wall(p, q, base + H - 0.05, 0.09, lip, outside ? copeOut : cope, { ext: cext, ends });       // the coping
    crenel(base + H + 0.04, lip - 0.01);
  };
  b.mark(null);
  for (const fl of floorData) {
    if (hid(fl.id)) continue;
    for (const post of fl.posts) {
      if (mist && wallInMist(map, G, mist, fl.id, post.at)) continue;
      const s = 0.26, up = post.keys.some((k) => faceOf.get(k)?.kind !== 'rail' && !cut.has(k)),       /* a rail stands low and is never cut: a post where it meets walls follows the walls */ kind = post.kind === 'rail' ? 'rail' : post.kind === 'window' ? 'wall' : post.kind;
      const pc = kind === 'wall' && post.keys.some((k) => outsideFace(faceOf.get(k), fl.id, post.at)) ? stone : col[kind] ?? col.wall;       // a corner of the outside is the outside's stone
      if (high(fl.id) && up && kind !== 'rail') b.slab([post.at[0] - s, post.at[1]], [post.at[0] + s, post.at[1]], baseOf(fl.id), post.kind === 'window' ? Math.max(WINDOW_TOP, wallH(fl.id, post.at, post.at) - 0.01) : wallH(fl.id, post.at, post.at) + 0.04, half, pc);
      else b.slab([post.at[0] - s, post.at[1]], [post.at[0] + s, post.at[1]], baseOf(fl.id), (LOW[kind] ?? LOW.wall) + 0.04, half, pc, high(fl.id) && kind !== 'rail' ? capped(pc) : null);       // #2033: a corner post of a window is wall
    }
  }
  for (const w of map.walls) if (!hid(w.level)) { b.mark({ k: 'wall', id: w.id }); run(w.kind, w.level, `w:${w.id}`, w.a, w.b); }
  for (const o of map.objects) {
    if (hid(o.level)) continue;
    b.mark({ k: 'object', id: o.id });
    const seg = objectSegment(o, G), unseen = !!objectDef(o)?.states[o.state]?.hidden;
    if (mist && (seg ? wallInMist(map, G, mist, o.level, [(seg[0][0] + seg[1][0]) / 2, (seg[0][1] + seg[1][1]) / 2]) : mist(o.level, cellCol(o.at)))) continue;       // #2032: nothing of an object in a part nobody has explored
    if (!seg) {
      const lv = map.levels.find((l) => l.id === o.level), w = G.toWorld(o.at), y = stand(map, { q: o.at.q, r: o.at.r, z: (lv?.z ?? 0) + (lv?.tiles[cellCol(o.at)]?.h ?? 0) }).y + 0.02;
      const look = !unseen && models?.(o);
      if (o.outlined) {       // a ring and a soft halo round it, under the object's own mark, and outside a model that is wider than the mark
        const oc = outlineRgb(o.outlined.colour), r = Math.max(0.52, (look?.r ?? 0) + 0.04);
        b.flatHex(w.x, w.z, y + 0.014, r, r + 0.14, [...oc, 0.95]); b.flatHex(w.x, w.z, y + 0.012, r + 0.14, r + 0.4, [...oc, 0.3]);
      }
      if (look) {
        const R = look.r ?? 0.5, H = look.top ?? 1.2;
        modelled.push({ id: o.id, at: [w.x, y - 0.02, w.z], lit: !!objectDef(o)?.states[o.state]?.light });
        ghost.mark({ k: 'object', id: o.id });
        ghost.lathe(w.x, w.z, y, [[R, 0], [R, H], [0, H]], 8, 0, () => [0, 0, 0, 1]);
        continue;
      }
      if (o.def === 'glyph') {       // #958: a glyph the viewer was sent is a faint rune: a ring and a dot (found), fainter and grey once spent, and faintest where the DM sees one the party has not found
        const a = o.state === 'spent' ? 0.22 : unseen ? 0.2 : 0.55, c = o.state === 'spent' ? [0.5, 0.5, 0.55] : [0.5, 0.45, 0.95];
        b.flatHex(w.x, w.z, y, 0.36, 0.46, [...c, a]); b.flatHex(w.x, w.z, y + 0.004, 0.16, 0.22, [...c, a]); b.flatHex(w.x, w.z, y + 0.008, 0, 0.07, [...c, a]);
        continue;
      }
      if (o.def === 'portal' || o.def === 'teleportation-circle') {       // #967: a portal is a bright ring with a dark middle and a dot (a swirl: open ground that leads away); a permanent circle is the same in gold and fainter
        const gate = o.def === 'portal', a = unseen ? 0.35 : gate ? 0.8 : 0.5, c = gate ? [0.25, 0.85, 0.95] : [0.85, 0.7, 0.3];
        b.flatHex(w.x, w.z, y, 0.34, 0.5, [...c, a]); b.flatHex(w.x, w.z, y + 0.004, 0, 0.3, [0.05, 0.08, 0.2, gate ? 0.85 : 0.35]); b.flatHex(w.x, w.z, y + 0.008, 0, 0.1, [...c, a]);
        continue;
      }
      if (objectDef(o)?.carries) {       // a vehicle (travel.md, Decision 8): the planks of its deck, a rim round each cell
        for (const h of deckCells(map, o, objectDef(o).deck)) { const p = G.toWorld(h); b.flatHex(p.x, p.z, y, 0, 0.86, [0.45, 0.3, 0.16, 0.9]); b.flatHex(p.x, p.z, y + 0.004, 0.72, 0.86, [0.24, 0.15, 0.08, 1]); }
        continue;
      }
      const trap = !!objectDef(o)?.triggers?.some((t) => t.effects), c = trap ? [0.75, 0.2, 0.18] : [0.8, 0.68, 0.3];
      // #2416: a chest and a pile look like what they are; everything else keeps its marker.
      if (isChest(o)) { chestAt(b, w.x, w.z, y, th, { open: showsGold(o), trap, a: unseen ? 0.45 : 1, turn: o.turn ?? 0 }); continue; }
      if (objectDef(o)?.kind === 'pile') { pileAt(b, w.x, w.z, y, th); continue; }
      if (o.def === 'crate' && objectBlocks(o, 'move')) { crateAt(b, w.x, w.z, y, th, { a: unseen ? 0.45 : 1, turn: o.turn ?? 0 }); continue; }
      b.flatHex(w.x, w.z, y, 0.34, 0.5, [...c, unseen ? 0.45 : 1]);
      if (o.def === 'pit-trap' && o.state === 'open') b.flatHex(w.x, w.z, y + 0.005, 0, 0.6, [0.05, 0.05, 0.06, 1]);
      if (objectBlocks(o, 'move') || o.def === 'lever') b.lathe(w.x, w.z, y, [[0.12, 0], [0.12, o.def === 'lever' ? 0.7 : 1.1], [0, o.def === 'lever' ? 0.8 : 1.2]], 6, 0, () => [...c, 1]);
      continue;
    }
    const shut = objectBlocks(o, 'move'), c = th.door ?? [0.5, 0.33, 0.17], tall = high(o.level) && !cut.has(`o:${o.id}`), leaf = tall ? DOOR_TALL : unseen ? 1.25 : 1.0;
    if (tall) b.slab(seg[0], seg[1], baseOf(o.level) + DOOR_TALL, Math.max(FULL, wallH(o.level, seg[0], seg[1])) - DOOR_TALL, 0.09, th.wall ?? [0.44, 0.42, 0.4]);
    const d = doors.get(o.id), closing = Object.values(objectDef(o)?.states ?? {}).find((st) => st.blocks?.includes('move'));
    const shutCol = unseen ? [0.62, 0.3, 0.55] : (shut ? objectBlocks(o, 'sight') : closing?.blocks.includes('sight')) ? c : [0.3, 0.3, 0.32];
    const grille = isPortcullis(o);
    if (!unseen && models?.(o, true)) {       // #2416: in a lowered wall too, its model cut off at the lowered height
      const v = d ? d.v : shut ? 0 : 1, [p, q] = seg, dx = q[0] - p[0], dy = q[1] - p[1];
      modelled.push({ id: o.id, seg, y0: baseOf(o.level), h: leaf, top: baseOf(o.level) + (tall ? Math.max(FULL, wallH(o.level, p, q)) : LOW.wall), grille, v, outline: o.outlined ? outlineRgb(o.outlined.colour) : null });
      ghost.mark({ k: 'object', id: o.id });
      ghost.slab(p, grille || (d ? d.goal === 0 : shut) ? q : [p[0] - dy * 0.8, p[1] + dx * 0.8], baseOf(o.level), leaf, 0.09, c);
      continue;
    }
    if (d?.tw) { doorInfo.set(o.id, { seg, y0: baseOf(o.level), h: leaf, open: c, shut: shutCol, grille }); continue; }
    const isShut = d ? d.v === 0 : shut;
    if (o.outlined && !d?.tw) {       // a shut door is wrapped in the colour; an open leaf is thickened in it
      const oc = outlineRgb(o.outlined.colour);
      if (isShut || grille) { const r = riseOf(isShut ? 0 : 1, leaf); b.slab(seg[0], seg[1], baseOf(o.level) + r.y - 0.01, r.h + 0.06, 0.17, oc); }
      else { const [p, q] = seg, dx = q[0] - p[0], dy = q[1] - p[1]; b.slab(p, [p[0] - dy * 0.8, p[1] + dx * 0.8], baseOf(o.level) - 0.01, leaf + 0.06, 0.12, oc); }
    }
    if (grille) { const r = riseOf(isShut ? 0 : 1, leaf); b.slab(seg[0], seg[1], baseOf(o.level) + r.y, r.h, isShut ? 0.07 : 0.06, isShut ? shutCol : RAISED_IRON); }       // a portcullis goes up in its frame; it never swings out of it
    else if (isShut) b.slab(seg[0], seg[1], baseOf(o.level), leaf, 0.07, shutCol);
    else { const [p, q] = seg, dx = q[0] - p[0], dy = q[1] - p[1]; b.slab(p, [p[0] - dy * 0.8, p[1] + dx * 0.8], baseOf(o.level), leaf, 0.05, c); }
  }
  return { b, doorInfo, modelled, ghost };
}

// A door that is swinging: the leaf turns about its hinge (the first end of its line) from the shut line to the open one.
export function swingDoor(b, info, f) {
  if (info.grille) { const r = riseOf(f, info.h); b.slab(info.seg[0], info.seg[1], info.y0 + r.y, r.h, 0.07 - 0.01 * f, info.shut.map((v, i) => v + (RAISED_IRON[i] - v) * f)); return; }
  const [p, q] = info.seg, dx = q[0] - p[0], dy = q[1] - p[1], th = (f * Math.PI) / 2, len = 1 - 0.2 * f;
  const ex = p[0] + (dx * Math.cos(th) - dy * Math.sin(th)) * len, ey = p[1] + (dx * Math.sin(th) + dy * Math.cos(th)) * len;
  b.slab(p, [ex, ey], info.y0, info.h, 0.07 - 0.02 * f, info.shut.map((v, i) => v + (info.open[i] - v) * f));
}

// The glowing curtain round the arena of a fight. `base` is the mean height it grows from. The curtain is made only in the 'edge' look
// (edgeLook); in the 'dim' look it is empty, but `base` is still found. `only` (a Set of cols) and `tall` make the flash of a
// refused move, which is drawn in either look.
export function buildEdge({ map, enc, theme: th, ceiling, only = null, tall = 2.1 }) {
  const G = gridOf(map), eb = new Builder(G);
  let base = 0;
  if (enc) {
    const glow = th.arenaRim.map((v) => v * 0.95 + 0.05), v = (p, col) => eb.d.push(p[0], p[1], p[2], 0, 1, 0, col[0], col[1], col[2], col[3]);
    const quad2 = (a, b, c, d, ca, cb, cc, cd) => { for (const o of [[a, b, c, d, ca, cb, cc, cd], [d, c, b, a, cd, cc, cb, ca]]) { const [p0, p1, p2, p3, c0, c1, c2, c3] = o; v(p0, c0); v(p1, c1); v(p2, c2); v(p0, c0); v(p2, c2); v(p3, c3); } };
    let ys = 0, ny = 0;
    for (const h of allTiles(map)) {
      if (h.z > ceiling || !enc.arena[cellCol(h)]) continue;
      const w = G.toWorld(h), y = surfY(h.z, h.tile) + 0.03;
      if (!only) { ys += y; ny++; base = ys / ny; }
      if (only && !only.has(cellCol(h))) continue;
      const top = eb.cellRing(w.x, w.z, 1.02, y), inner = eb.cellRing(w.x, w.z, only ? 0.6 : 0.86, y);
      for (let i = 0; i < top.length; i++) {
        const n = (i + 1) % top.length, [sx, sz] = sideAt(eb.shape, i), out = G.fromWorld(w.x + sx * 1.8, w.z + sz * 1.8);
        if (enc.arena[cellCol(out)]) continue;
        const lo = [...glow, only ? 1 : 0.85], hi = [...glow, 0];
        quad2(top[i], top[n], [top[n][0], y + tall, top[n][2]], [top[i][0], y + tall, top[i][2]], lo, lo, hi, hi);
        quad2(inner[i], inner[n], top[n], top[i], [...glow, only ? 0.75 : 0.35], [...glow, only ? 0.75 : 0.35], [...glow.map((x) => x * 0.5 + 0.5), 1], [...glow.map((x) => x * 0.5 + 0.5), 1]);
      }
    }
  }
  return { b: only || edgeLook(th) ? eb : new Builder(G), base };
}

// Who holds whom, for the line on the map (docs/specs/grapple-shove.md, "Client controls"): [{ by, t }] with both creatures in the state, standing on
// the map and not dead. A record with `holds` (the DM's screen, a party member's own) names them; one a player was sent as seen has only `heldBy`.
export function grapplePairs(s) {
  const out = [];
  for (const t of Object.values(s?.entities ?? {})) {
    if (t.dead || !t.pos) continue;
    const holds = t.cond?.grappled?.holds, by = Array.isArray(holds) ? holds.map((h) => h.by) : Array.isArray(t.heldBy) ? t.heldBy : [];
    for (const id of by) { const g = s.entities[id]; if (g && g.pos && !g.dead && id !== t.id) out.push({ by: id, t: t.id }); }
  }
  return out;
}

const BAD_TINT = [0.85, 0.15, 0.15, 0.4];
// Highlights, lasting zones, the marks under fliers, rings, the editor's pins and the bars across steps a wall stops.
// ---- The column and the plane of a flyer (docs/specs/fly-swim-control.md, C2) ----
// How much of a cell a block of the column fills, and how tall it is drawn (5 ft, less a seam so the blocks read as separate).
export const BLOCK = { r: 0.6, tall: 5 * UNIT - 0.07 };
// A thumb needs 44 px. A block drawn smaller than that is picked over an area 1.5 times as tall as it is drawn ("Picking a block"); the renderer's pick and the
// app's drag (heights.js) grow by the same rule.
export const THUMB = 44, GROW = 1.5;
export const growFor = (px) => (px < THUMB ? GROW : 1);
// Where a block is drawn: its centre on the board and its bottom and top, in drawing units. The renderer picks with the same numbers.
export function blockBox(map, at, z) { const w = gridOf(map).toWorld(at), y0 = surfY(z) + 0.03; return { x: w.x, z: w.z, y0, y1: y0 + BLOCK.tall }; }
// The height the plane hangs at, in drawing units.
export const planeY = (z) => surfY(z) + 0.035;
const withA = (c, a) => [c[0], c[1], c[2], a];
// An upright wall of a prism between two rings, seen from both sides.
function prismSides(b, lo, hi, col) { const n = lo.length; for (let k = 0; k < n; k++) { const j = (k + 1) % n; b.quad(hi[k], hi[j], lo[j], lo[k], col); b.quad(lo[k], lo[j], hi[j], hi[k], col); } }
// Dashes along a cell's edge: the sign of a place in the air (never colour alone).
function dashes(b, cx, cz, y, r0, r1, col) {
  const o = b.cellRing(cx, cz, r1, y), i = b.cellRing(cx, cz, r0, y), n = o.length, at = (a, c2, t) => [a[0] + (c2[0] - a[0]) * t, y, a[2] + (c2[2] - a[2]) * t];
  for (let k = 0; k < n; k++) { const j = (k + 1) % n; for (const [t0, t1] of [[0.12, 0.42], [0.58, 0.88]]) b.quad(at(o[k], o[j], t1), at(o[k], o[j], t0), at(i[k], i[j], t0), at(i[k], i[j], t1), col); }
}
// Water in the column and the plane (C5): the theme's water colour, lifted so it reads on the water itself, and two zigzag lines across a cell
// (never colour alone). Both are drawn through the geometry too: below the surface a place is under the water that is drawn.
const waterTint = (th) => { const c = th.tiles?.water?.slice(0, 3) ?? [0.2, 0.45, 0.75]; return c.map((v) => v + (1 - v) * 0.35); };
function waves(b, cx, cz, y, col) {
  const n = 4, w = 0.9, a = 0.09, t = 0.035;
  for (const off of [-0.2, 0.2]) for (let i = 0; i < n; i++) {
    const x0 = cx - w / 2 + (w * i) / n, x1 = x0 + w / n, z0 = cz + off + (i % 2 ? a : -a), z1 = cz + off + (i % 2 ? -a : a);
    b.quad([x0, y, z0 + t], [x1, y, z1 + t], [x1, y, z1 - t], [x0, y, z0 - t], col);
  }
}
// The sides of a set of cells that face out of it (player-screen.md, Decision 3: the reach edge). A cell's side `i` runs from corner i to corner i + 1 of
// `G.corners`; the neighbour it faces is the one whose centre lies most in the direction of the side's middle. Pure, so a test can count them on hexes and squares.
const NEAR = new WeakMap();
function nearSides(G) {
  let o = NEAR.get(G);
  if (!o) {
    const sh = shapeOf(G), c0 = G.toWorld({ q: 0, r: 0 });
    o = [];       // a square's neighbours include its diagonals, which share a corner and no side: only a neighbour straight across a side is one
    for (const n of G.neighbors({ q: 0, r: 0 })) {
      const w = G.toWorld(n), dx = w.x - c0.x, dz = w.z - c0.z; let best = 0, bd = -Infinity;
      for (let i = 0; i < sh.length; i++) { const [sx, sz] = sideAt(sh, i), d = sx * dx + sz * dz; if (d > bd) { bd = d; best = i; } }
      if (bd >= Math.hypot(dx, dz) * 0.99) o.push({ dq: n.q, dr: n.r, i: best });
    }
    NEAR.set(G, o);
  }
  return o;
}
export function reachSides(keys, G) {
  const have = new Set(keys), out = [], near = nearSides(G);
  for (const k of have) { const h = cellParse(k); for (const { dq, dr, i } of near) if (!have.has(cellKey({ ...h, q: h.q + dq, r: h.r + dr }))) out.push({ k, i }); }
  return out;
}
// The tint of a place by the third of the reach its cost falls in (C3): the theme's three, or its one move colour.
export const moveTint = (th, band) => (band == null ? th.hl.move : th.hl.cost?.[band] ?? th.hl.move);
function drawFly(b, x, s, G, hl, th) {
  const c = th.hl, col = hl.column, pl = hl.plane;
  if (pl) {
    const k = pl.faint ? 0.45 : 1;
    for (const cell of pl.cells) {
      const w = G.toWorld(cell.h), tint = moveTint(th, cell.band);
      if (cell.wet) {
        const y = planeY(cell.h.z ?? 0), sea = waterTint(th), rgb = sea.map((v, i) => v + (tint[i] - v) * 0.35), a = [0.22, 0.34, 0.48][cell.band ?? 0] * k;
        x.flatHex(w.x, w.z, y, 0, 0.78, [...rgb, a]); waves(x, w.x, w.z, y + 0.004, [1, 1, 1, 0.6 * k]); x.flatHex(w.x, w.z, y + 0.002, 0.78, 0.86, [...rgb, Math.min(1, a * 2)]);
      } else if (cell.floor) { const y = stand(s.map, cell.h).y + 0.03; b.flatHex(w.x, w.z, y, 0, 0.78, withA(tint, tint[3] * k)); b.flatHex(w.x, w.z, y + 0.004, 0.78, 0.86, withA(tint, Math.min(1, tint[3] * 1.6) * k)); x.flatHex(w.x, w.z, y, 0.78, 0.84, withA(tint, 0.16 * k)); }
      else { const y = planeY(cell.h.z ?? 0); b.flatHex(w.x, w.z, y, 0, 0.78, withA(tint, tint[3] * 0.55 * k)); dashes(b, w.x, w.z, y + 0.004, 0.78, 0.88, withA(tint, Math.min(1, tint[3] * 2) * k)); dashes(x, w.x, w.z, y, 0.8, 0.86, withA(tint, 0.2 * k)); }
    }
    if (pl.point) {
      // A line straight down from the place pointed at to the floor under it, and a ring there: what is below if the flight ends.
      const h = pl.point.h, w = G.toWorld(h), y1 = planeY(h.z ?? 0), y0 = pl.point.wet ? surfY(pl.point.z) + 0.04 : pl.point.z === null ? surfY(Math.min(...s.map.levels.map((l) => l.z))) : stand(s.map, { q: h.q, r: h.r, z: pl.point.z }).y + 0.04;
      const line = pl.point.bad ? c.bad ? withA(c.bad, 0.95) : [0.8, 0.15, 0.15, 0.95] : c.select, t = 0.035;
      b.flatHex(w.x, w.z, y1 + 0.008, 0.6, 0.9, line);
      if (y1 - y0 > 0.1) {
        for (const [dx, dz] of [[t, 0], [0, t]]) { b.quad([w.x - dx, y1, w.z - dz], [w.x + dx, y1, w.z + dz], [w.x + dx, y0, w.z + dz], [w.x - dx, y0, w.z - dz], line); b.quad([w.x - dx, y0, w.z - dz], [w.x + dx, y0, w.z + dz], [w.x + dx, y1, w.z + dz], [w.x - dx, y1, w.z - dz], line); }
        if (pl.point.wet) { x.flatHex(w.x, w.z, y0, 0.3, 0.46, withA(line, 0.85)); for (const [dx, dz] of [[t / 2, 0], [0, t / 2]]) x.quad([w.x - dx, y1, w.z - dz], [w.x + dx, y1, w.z + dz], [w.x + dx, y0, w.z + dz], [w.x - dx, y0, w.z - dz], withA(line, 0.6)); }       // to the bed, seen through the water
        if (pl.point.z !== null) { b.flatHex(w.x, w.z, y0, 0.3, 0.46, line); x.flatHex(w.x, w.z, y0, 0.3, 0.46, withA(line, 0.3)); }
      }
    }
  }
  if (col) {
    const own = col.color ? hexToRgb(col.color) : c.select, w = G.toWorld(col.at), R = BLOCK.r;
    const ring = (y, r0, r1, colr, into = b) => into.flatHex(w.x, w.z, y, r0, r1, colr);
    for (const g of col.gaps) { const bx = blockBox(s.map, col.at, g.z); ring(bx.y0, R - 0.05, R, withA(c.select, 0.22)); ring(bx.y1, R - 0.05, R, withA(c.select, 0.22)); }
    for (const k of col.blocks) {
      const bx = blockBox(s.map, col.at, k.z), lit = k.picked ? 0.34 : k.hover ? 0.24 : 0.11, hue = k.water ? waterTint(th) : c.move, base = withA(hue, lit * (k.empty ? 0.5 : 1) * (k.water ? 1.6 : 1));
      prismSides(b, b.cellRing(w.x, w.z, R, bx.y0), b.cellRing(w.x, w.z, R, bx.y1), base);
      const edge = k.picked ? withA(c.select, 0.95) : withA(c.move, k.hover ? 0.8 : 0.5), wide = k.picked ? 0.14 : 0.05;
      ring(bx.y0, R - wide, R + (k.picked ? 0.06 : 0), edge); ring(bx.y1, R - wide, R + (k.picked ? 0.06 : 0), edge);
      if (k.picked) { ring(bx.y1, 0, R - wide, withA(c.move, 0.3)); ring(bx.y1, R - 0.05, R + 0.06, withA(c.select, 0.35), x); }
      else ring(bx.y1, R - 0.04, R, withA(c.move, 0.16), x);
      // Water (C5): the block's sides seen through the surface and a wave on its lid; the block at the surface has a second, wider lid of water.
      if (k.water) { prismSides(x, x.cellRing(w.x, w.z, R, bx.y0), x.cellRing(w.x, w.z, R, bx.y1), withA(hue, lit * 0.8)); waves(x, w.x, w.z, bx.y1 + 0.004, [1, 1, 1, 0.55]); }
      if (k.surface) { ring(bx.y0 + 0.004, R, R + 0.42, withA(waterTint(th), 0.55), x); waves(b, w.x, w.z, bx.y0 + 0.02, [1, 1, 1, 0.8]); }
      // "You are here": a band in the creature's own colour round the foot of the block it is at.
      if (k.here) { ring(bx.y0 + 0.01, R + 0.08, R + 0.2, withA(own, 0.95)); ring(bx.y0 + 0.01, R + 0.08, R + 0.2, withA(own, 0.3), x); }
      // A floor at this height (a roof, a ledge): a small shelf on the block's side, so it reads as a place to stand.
      if (k.stand) { const y = bx.y0 + 0.02, a = [w.x + R, y, w.z - 0.22], d = [w.x + R, y, w.z + 0.22], e2 = [w.x + R + 0.42, y, w.z + 0.22], f = [w.x + R + 0.42, y, w.z - 0.22], shelf = withA(c.select, 0.85); b.quad(a, d, e2, f, shelf); b.quad(f, e2, d, a, shelf); }
    }
  }
}

// The circle's name on the map: "Magic Circle (fey, undead), 1 hour" and "reversed" when it is. A pack's is its name alone.
export const zoneLabel = (fx) => { const w = fx?.zone?.ward; return w ? `${fx.name} (${(w.types ?? []).join(', ')})${fx.lasts ? `, ${fx.lasts}` : ''}${w.reverse ? ', reversed' : ''}` : fx?.name; };
// A Magic Circle (`zone.ward`): a ring of runes on the ground round the edge of its cells, in the theme's accent; a faint wash inside. A Conjure Animals pack (`zone.body`): a translucent
// spectral shape on each cell of its own space, and its 10-ft reach shaded faintly. Nothing here is a model: plain flat shapes, and only what the view carried (a player is sent its public shape, #842).
const accentOf = (th) => { const c = th.hl?.select ?? [1, 1, 1, 0.9]; return [c[0], c[1], c[2]]; };
function drawHeld(b, G, s, th, fx, zh) {
  const have = new Set(zh.hexes.map(cellCol)), rgb = accentOf(th), onGround = (h) => stand(s.map, { q: h.q, r: h.r, z: zh.at }).y;
  if (fx.zone.ward) {
    for (const h of zh.hexes) {
      const w = G.toWorld(h), y = onGround(h) + 0.02, rim = G.neighbors(h).some((n) => !have.has(cellCol(n)));
      b.flatHex(w.x, w.z, y, 0, 1.02, [...rgb, 0.07]);
      if (!rim) continue;
      b.flatHex(w.x, w.z, y + 0.004, 0.84, 0.94, [...rgb, 0.85]);       // the rune's ring
      dashes(b, w.x, w.z, y + 0.008, 0.5, 0.66, [...rgb, 0.8]);       // and the marks inside it: a rune is never colour alone
    }
    return;
  }
  const body = new Set((fx.zone.body ?? []).map((k) => cellCol(cellParse(k))));
  const ghost = [0.82, 0.9, 1];
  for (const h of zh.hexes) {
    if (body.has(cellCol(h))) continue;
    const w = G.toWorld(h), y = onGround(h) + 0.015;
    b.flatHex(w.x, w.z, y, 0, 1.0, [...ghost, 0.09]);
  }
  for (const k of body) {
    const h = cellParse(k), w = G.toWorld(h), y = onGround(h) + 0.03;
    b.flatHex(w.x, w.z, y, 0, 0.9, [...ghost, 0.3]);
    b.flatHex(w.x, w.z, y + 0.004, 0.62, 0.9, [...ghost, 0.55]);
    b.flatHex(w.x, w.z, y + 0.008, 0.22, 0.38, [...ghost, 0.7]);       // a shape inside the shape
  }
}

// ---- A lasting spell's terrain (`fx.terrain`, rules terrain.js): Fog Cloud, Grease, Darkness, Sleet Storm, Silence ----
// Drawing only: the rules read the same data for sight and for what a step costs. The DM and a solo table are sent it whole; a player is sent the same shape with `follows` and the
// source scrubbed (#1946), so everything here reads `hexes`, `origin`, `area` and the kind flags alone. Built into its own piece by `buildMist`, rebuilt only when `mistSig` changes.
// What the spell does says how it looks, and never by colour alone:
//   dark      magical Darkness: a near-black veil on the ground and a darker lid over it, with a solid violet-black edge.
//   heavy     Heavily Obscured (fog, Sleet Storm): a soft grey veil, a fainter lid at the height of the area and a faint curtain up its edge.
//   light     Lightly Obscured: a thinner veil with a dashed edge.
//   difficult Difficult Terrain (Grease, Sleet Storm, Web's ground): diagonal bars across each cell.
//   silence   Silence: a faint ring just inside the edge of the area.
export const TERRAIN_LOOK = { fog: [0.8, 0.82, 0.86], dark: [0.04, 0.02, 0.09], hatch: [0.7, 0.5, 0.22], hush: [0.72, 0.86, 1] };
export const TERRAIN_CAP = 40;          // a lid is never drawn higher than this many feet over its floor: a 300-ft storm is a veil over the ground, not a wall out of the picture
export function terrainKinds(t) {
  const out = [];
  if (!t) return out;
  if (t.dark) out.push('dark'); else if (t.obscured === 'heavy' || t.obscured === 'light') out.push(t.obscured);
  if (t.difficult) out.push('difficult');
  if (t.silence) out.push('silence');
  return out;
}
// The cells an effect's terrain covers, as { at, kinds, cells: [{ q, r, k, base, top, rim }] }: `base` and `top` are the feet the area spans in that column (a sphere is a dome, a cylinder or cube is flat),
// `rim` is true when a neighbour is not in the area. null when the effect has no terrain, or none that is drawn (a Globe), or it follows a creature that is gone.
export function terrainCells(state, fx) {
  const t = fx?.terrain, kinds = terrainKinds(t); if (!kinds.length) return null;
  const G = gridOf(state.map), area = t.area ?? {};
  let hexes, o = t.origin ?? { q: 0, r: 0, z: 0 };
  if (Array.isArray(t.hexes) && t.hexes.length) hexes = t.hexes.map((k) => cellParse(k));
  else if (t.follows) { const c = state.entities?.[t.follows]; if (!c || c.dead || !c.pos) return null; o = c.pos; hexes = G.range(c.pos, (area.size ?? 0) / 5); }
  else return null;
  const z0 = o.z ?? 0, size = area.size ?? 0, tall = area.height ?? size, have = new Set(hexes.map(cellCol));
  const height = (h) => {
    if (area.shape === 'sphere') { const d = G.dist(h, o) * 5; return Math.sqrt(Math.max(0, size * size - d * d)); }
    if (area.shape === 'cube') return size;
    if (area.shape === 'line' && area.placed) return area.height ?? 5;
    if (area.shape === 'cylinder') return tall;
    return area.height ?? 5;
  };
  const cells = hexes.map((h) => ({ q: h.q, r: h.r, k: cellCol(h), base: z0, top: z0 + Math.min(TERRAIN_CAP, height(h)), rim: G.neighbors(h).some((n) => !have.has(cellCol(n))) }));
  return { at: z0, kinds, cells };
}
// What the renderer must rebuild the veils for: each terrain effect's cells, kinds and heights, the ground they stand on and the theme's colours. A frame that changes none of it builds nothing.
export function mistSig(state, theme) {
  const parts = [];
  for (const fx of state?.effects ?? []) {
    if (fx.lamps) parts.push(`${fx.id}|${fx.lamps.form ? 'form' : ''}|${fx.lamps.list.map((p) => `${p.q},${p.r},${p.z ?? 0}${lampShared(state, p) ? '*' : ''}`).join(';')}`);
    if (!fx.terrain) continue;
    const t = fx.terrain, o = t.origin, c = !t.hexes?.length && t.follows ? state.entities?.[t.follows] : null;
    parts.push([fx.id, terrainKinds(t).join('+'), (t.hexes ?? []).join(';'), o ? `${o.q},${o.r},${o.z ?? 0}` : '', t.area?.shape, t.area?.size, t.area?.height, c && !c.dead && c.pos ? `${c.pos.q},${c.pos.r},${c.pos.z ?? 0}` : ''].join('|'));
  }
  return parts.length ? `${parts.join('\n')}\n${state.map.id}:${tileSig(state.map)}:${state.map.grid ?? ''}:${theme?.name ?? ''}` : '';
}
const both = (b, a, b2, c, d, col) => { b.quad(a, b2, c, d, col); b.quad(d, c, b2, a, col); };
// The sides of a cell (corner k to corner k + 1 of `b.shape`) that face a neighbour outside the area.
function outerSides(b, G, h, have) {
  const w = G.toWorld(h), sh = b.shape, n = sh.length, out = new Set();
  const mid = sh.map(([x, z], k) => { const [x2, z2] = sh[(k + 1) % n]; return [(x + x2) / 2, (z + z2) / 2]; });
  for (const nb of G.neighbors(h)) {
    if (have.has(cellCol(nb))) continue;
    const v = G.toWorld(nb), dx = v.x - w.x, dz = v.z - w.z; let best = 0, at = -1;
    mid.forEach(([mx, mz], k) => { const d = mx * dx + mz * dz; if (d > at) { at = d; best = k; } });
    out.add(best);
  }
  return [...out];
}
// A hung light (Dancing Lights, #2295, #2300): a glowing orb over its space, or the one taller, see-through form, over a gold ring on its space. It is read on a phone at the usual zoom and on
// light and dark floors: a pale core, an amber shell round it and a faint halo, and under it the ring with a dark edge inside. Where a creature stands in the space (`lampShared`) the orb or the form hangs toward
// the space's edge, so that seen from above it does not cover the creature; the ring stays on the space. Unlit and blended (render-three.js `mist`), so the colours are as they are given.
export const LAMP_FT = 4;       // the orb's middle over the floor, in feet: higher, and on a tilted view it reads as a light over the space behind (lampaim.js `orbTap` takes a finger on it)
const LAMP_ASIDE = 0.62;       // drawing units off the middle of a shared space (a hex's side is 1 from it)
export const lampShared = (s, p) => Object.values(s.entities ?? {}).some((e) => !e.dead && e.pos && e.pos.q === p.q && e.pos.r === p.r);
function lampOrb(b, G, map, p, form, shared) {
  const w = G.toWorld(p), x = w.x + (shared ? LAMP_ASIDE : 0), y = stand(map, p).y, mid = y + (form ? 4 : LAMP_FT) * UNIT;
  const gem = (r, h, col) => {
    const ring = b.ring(x, w.z, r, mid, 8, 0);
    ring.forEach((a, i) => { const c = ring[(i + 1) % ring.length]; for (const tip of [mid + h, mid - h]) { b.tri(a, c, [x, tip, w.z], col); b.tri(c, a, [x, tip, w.z], col); } });
  };
  b.flatHex(w.x, w.z, y + 0.03, 0, 0.5, [1, 0.85, 0.4, 0.3]);
  b.flatHex(w.x, w.z, y + 0.031, 0.5, 0.58, [0.4, 0.24, 0.03, 0.75]);
  b.flatHex(w.x, w.z, y + 0.031, 0.58, 0.76, [1, 0.76, 0.18, 0.9]);
  if (form) { gem(0.62, 3.6 * UNIT, [1, 0.8, 0.3, 0.16]); gem(0.42, 3 * UNIT, [1, 0.66, 0.12, 0.3]); gem(0.2, 2.4 * UNIT, [1, 0.96, 0.74, 0.5]); return; }
  gem(0.62, 0.62, [1, 0.8, 0.3, 0.22]); gem(0.42, 0.42, [1, 0.62, 0.08, 0.6]); gem(0.27, 0.27, [1, 0.97, 0.78, 1]);
}
export function buildMist({ state: s, theme: th }) {
  const G = gridOf(s.map), b = new Builder(G), look = { ...TERRAIN_LOOK, ...(th?.terrain ?? {}) }, n = b.shape.length;
  for (const fx of s.effects ?? []) {
    for (const p of fx.lamps?.list ?? []) lampOrb(b, G, s.map, p, !!fx.lamps.form, lampShared(s, p));
    const tc = terrainCells(s, fx); if (!tc) continue;
    const dark = tc.kinds.includes('dark'), heavy = dark || tc.kinds.includes('heavy'), light = tc.kinds.includes('light');
    const veil = dark ? look.dark : look.fog, edge = dark ? [0.5, 0.3, 0.85] : veil.map((v) => v * 0.7), edgeA = dark ? 0.8 : 0.7;
    const have = new Set(tc.cells.map((c) => c.k));
    for (const c of tc.cells) {
      const w = G.toWorld(c), y = stand(s.map, { q: c.q, r: c.r, z: tc.at }).y + 0.022, rise = (c.top - c.base) * UNIT, sides = c.rim ? outerSides(b, G, c, have) : [];
      const ring = (r) => b.cellRing(w.x, w.z, r, y);
      if (heavy || light) {
        b.flatHex(w.x, w.z, y, 0, 1.02, [...veil, dark ? 0.7 : heavy ? 0.5 : 0.22]);
        if (rise > 0.5) { const lid = y + rise; b.flatHex(w.x, w.z, lid, 0, 1.02, [...veil, dark ? 0.34 : heavy ? 0.16 : 0.07]); }
        const o = ring(1), i = ring(0.9);
        for (const k of sides) {
          const j = (k + 1) % n;
          if (heavy) {
            b.quad(o[j], o[k], i[k], i[j], [...edge, edgeA]);
            if (rise > 0.5) both(b, [o[k][0], y + rise, o[k][2]], [o[j][0], y + rise, o[j][2]], o[j], o[k], [...veil, dark ? 0.22 : 0.14]);
          } else for (const [t0, t1] of [[0.1, 0.4], [0.6, 0.9]]) {
            const at = (p, q2, t) => [p[0] + (q2[0] - p[0]) * t, y, p[2] + (q2[2] - p[2]) * t];
            both(b, at(o[j], o[k], 1 - t0), at(o[j], o[k], 1 - t1), at(i[j], i[k], 1 - t1), at(i[j], i[k], 1 - t0), [...edge, edgeA]);
          }
        }
      }
      if (tc.kinds.includes('difficult')) {
        // three diagonal bars across the cell, kept inside it (a hex is narrowest across its flats)
        const hy = y + 0.006, col = [...look.hatch, 0.75], s2 = Math.SQRT1_2;
        for (const [off, half] of [[-0.34, 0.5], [0, 0.66], [0.34, 0.5]]) {
          const wd = 0.075, ax = (off + half) * s2, az = (off - half) * s2, bx = (off - half) * s2, bz = (off + half) * s2;     // a bar along (1,-1), at offset `off` across (1,1)
          const px = wd * s2, pz = wd * s2;
          both(b, [w.x + ax - px, hy, w.z + az - pz], [w.x + ax + px, hy, w.z + az + pz], [w.x + bx + px, hy, w.z + bz + pz], [w.x + bx - px, hy, w.z + bz - pz], col);
        }
        b.flatHex(w.x, w.z, hy - 0.002, 0, 1.0, [...look.hatch, 0.14]);
      }
      if (tc.kinds.includes('silence')) {
        // a ring just inside the edge: a light band with a dark one inside it, so it reads on any floor; inside cells, a very faint hush
        const o = ring(1), m = ring(0.9), i = ring(0.78), lite = [...look.hush, 0.7], deep = [...look.hush.map((v) => v * 0.3), 0.5];
        b.flatHex(w.x, w.z, y + 0.008, 0, 1.0, [...look.hush, 0.07]);
        for (const k of sides) { const j = (k + 1) % n; both(b, o[j], o[k], m[k], m[j], lite); both(b, m[j], m[k], i[k], i[j], deep); }
      }
    }
  }
  return b;
}

// The overlay: what is marked on the board. The Builder returned carries `through`, a second Builder of the faint outlines that are
// drawn through walls and floors (a plane cell behind a wall is not lost); it is empty unless a column or a plane is up.
export function buildOverlay({ state: s, hl, theme: th, pins = [], pinZ = 0, bars = [], barZ = 0 }) {
  const G = gridOf(s.map), b = new Builder(G), c = th.hl;
  b.through = new Builder(G);
  b.rim = new Builder(G);       // the reach's edge and the path to the pointer: their own piece, drawn over the rest (render-three.js `reachLine`)
  if (hl.column || hl.plane) drawFly(b, b.through, s, G, hl, th);
  const top = (k) => stand(s.map, cellParse(k)).y + 0.03;
  const at = (k) => G.toWorld(cellParse(k));
  for (const fx of s.effects ?? []) {
    const zh = zoneHexes(s, fx); if (!zh?.hexes.length) continue;
    if (fx.zone.ward || fx.zone.body) { drawHeld(b, G, s, th, fx, zh); continue; }
    const t = zoneType(fx.zone), rgb = th.zones?.[t ?? 'neutral'] ?? ZONE_TINT[t ?? 'neutral'], have = new Set(zh.hexes.map(cellCol));
    for (const h of zh.hexes) {
      const w = G.toWorld(h), y = stand(s.map, { q: h.q, r: h.r, z: zh.at }).y + 0.015, rim = G.neighbors(h).some((n) => !have.has(cellCol(n)));
      b.flatHex(w.x, w.z, y, 0, rim ? 0.8 : 1.02, [...rgb, 0.3]);
      if (rim) b.flatHex(w.x, w.z, y, 0.8, 0.98, [...rgb, 0.12]);
    }
    // Wall of Fire's burning side (#1360): the band's cells in a fainter tint of the wall's own colour, with dashes round each so it is never colour alone. A player is sent them as
    // `band`, cut to the cells they are sent of the map (view.js); the DM's and a solo table's are the zone's own `area.band`. A cell of the wall itself is drawn as the wall.
    const band = fx.zone.band ?? fx.zone.area?.band;
    if (Array.isArray(band)) for (const k of band) {
      const h = cellParse(k); if (have.has(cellCol(h))) continue;
      const w = G.toWorld(h), y = stand(s.map, { q: h.q, r: h.r, z: zh.at }).y + 0.012;
      b.flatHex(w.x, w.z, y, 0, 1.02, [...rgb, 0.12]);
      dashes(b, w.x, w.z, y + 0.003, 0.72, 0.84, [...rgb, 0.32]);
    }
  }
  // The reach, shaded by the third of it each place's cost falls in when the app says so (`moveBand`, C3); with no word about a place it is the theme's one move colour.
  for (const k of hl.move) { const w = at(k); b.flatHex(w.x, w.z, top(k), 0, 0.78, moveTint(th, hl.moveBand?.[k])); }
  // The reach's edge (player-screen.md, Decision 3): a line round the outside of the reachable places, in the theme's ink, so the shape reads without the fill and without hue. A strip along each side that faces out of the set, set a little inside the cell's own edge and its ends run on so that a corner is closed.
  if (hl.move.length) {
    const col = c.edge ?? [1, 1, 1, 0.8], sh = b.rim.shape, d = 0.05, w = 0.03;
    for (const { k, i } of reachSides(hl.move, G)) {
      const o = at(k), y = top(k) + 0.006, p = sh[i], q = sh[(i + 1) % sh.length], [nx, nz] = sideAt(sh, i), len = Math.hypot(q[0] - p[0], q[1] - p[1]) || 1, ux = (q[0] - p[0]) / len, uz = (q[1] - p[1]) / len;
      const pt = (s0, t) => [o.x + s0[0] - nx * (d + t * w), y, o.z + s0[1] - nz * (d + t * w)];
      const a = [p[0] - ux * w, p[1] - uz * w], z = [q[0] + ux * w, q[1] + uz * w];
      b.rim.quad(pt(z, -1), pt(a, -1), pt(a, 1), pt(z, 1), col);       // the way round a flat hex is drawn: the outer corner of the later side first, so the face is up
    }
  }
  // The path to the place under the pointer: a dot in the middle of each place along it and one between each pair, the last one a ring.
  if (hl.path?.length > 1) {
    const ink = c.edge ?? [1, 1, 1, 0.8], dot = [ink[0], ink[1], ink[2], 0.95];
    for (let j = 0; j < hl.path.length; j++) {
      const k = hl.path[j], o = at(k), y = top(k) + 0.02;
      if (j === hl.path.length - 1) { b.rim.flatHex(o.x, o.z, y, 0.4, 0.58, dot); continue; }
      const o2 = at(hl.path[j + 1]), y2 = top(hl.path[j + 1]) + 0.02;
      b.rim.flatHex(o.x, o.z, y, 0, 0.19, dot); b.rim.flatHex((o.x + o2.x) / 2, (o.z + o2.z) / 2, (y + y2) / 2, 0, 0.15, dot);
    }
  }
  // #2210: an area's cells come with no height. `areaZ` is the height it is aimed at: each is drawn on the surface of its column nearest that (over water, the water's surface), not at height 0.
  const laid = (k) => { const h = cellParse(k); if (hl.areaZ === undefined || h.z) return k; const l = landing(s.map, { q: h.q, r: h.r }, hl.areaZ); return l ? cellKey(l) : k; };
  // The edge of a spell's reach while it is aimed (issue #600) as a thin band; a theme without its own colour gets one made from its area colour.
  for (const k of (hl.range ?? []).map(laid)) { const w = at(k); b.flatHex(w.x, w.z, top(k) + 0.005, 0.5, 0.98, c.range ?? [c.area[0], c.area[1], c.area[2], 0.4]); }
  // An area aimed beyond the reach is drawn in the theme's "no" colour (red), so it reads as dimmed and refused whatever the theme's area colour is.
  for (const k of hl.area.map(laid)) { const w = at(k); b.flatHex(w.x, w.z, top(k) + 0.01, 0, 0.92, hl.areaBad ? c.bad ?? BAD_TINT : c.area); }
  for (const e of Object.values(s.entities)) { const sf = !e.dead && !ground(s.map, e.pos) ? under(s.map, e.pos) : null; if (sf) { const w = G.toWorld(e.pos); b.flatHex(w.x, w.z, stand(s.map, { q: e.pos.q, r: e.pos.r, z: sf.z }).y + 0.02, 0.2, 0.42, [0, 0, 0, 0.45]); } }
  const ringOn = (id, col, r0 = 0.66, r1 = 0.94) => {
    const e = s.entities[id]; if (!e) return;
    for (const f of footprint(e, e.pos, G)) { const k = cellKey(f), w = at(k); b.flatHex(w.x, w.z, top(k) + 0.02, r0, r1, col); }
  };
  for (const id of hl.targets) ringOn(id, c.target);
  for (const id of hl.allies) ringOn(id, c.ally);
  if (hl.turn) ringOn(hl.turn, [...th.arenaRim, 0.95], 0.72, 0.98);
  if (hl.selected) ringOn(hl.selected, c.select, 0.56, 0.68);
  // A hold: a band from the grappler to the creature it holds, and an amber ring on the one held (it is Grappled, Speed 0).
  const hold = [0.95, 0.62, 0.12, 0.9];
  for (const { by, t } of grapplePairs(s)) {
    const A = s.entities[by], B = s.entities[t], pa = spot(s.map, A, A.pos), pb = spot(s.map, B, B.pos);
    const ya = pa.y + 0.12, yb = pb.y + 0.12, len = Math.hypot(pb.x - pa.x, pb.z - pa.z) || 1, nx = (-(pb.z - pa.z) / len) * 0.07, nz = ((pb.x - pa.x) / len) * 0.07;
    b.quad([pa.x + nx, ya, pa.z + nz], [pa.x - nx, ya, pa.z - nz], [pb.x - nx, yb, pb.z - nz], [pb.x + nx, yb, pb.z + nz], hold);
    b.quad([pa.x - nx, ya, pa.z - nz], [pa.x + nx, ya, pa.z + nz], [pb.x + nx, yb, pb.z + nz], [pb.x - nx, yb, pb.z - nz], hold);
    ringOn(t, hold, 0.46, 0.56);
  }
  if (pins.length) {
    const y = surfY(pinZ ?? 0) + 0.06, red = [0.95, 0.15, 0.15, 0.95];
    for (const [x, z] of pins) b.flatHex(x * UNIT, z * UNIT, y, 0, 0.32, red);
    for (let i = 1; i < pins.length; i++) {
      const p = pins[i - 1], q = pins[i], ax = p[0] * UNIT, az = p[1] * UNIT, bx = q[0] * UNIT, bz = q[1] * UNIT, len = Math.hypot(bx - ax, bz - az) || 1, nx = (-(bz - az) / len) * 0.06, nz = ((bx - ax) / len) * 0.06;
      b.quad([ax + nx, y, az + nz], [ax - nx, y, az - nz], [bx - nx, y, bz - nz], [bx + nx, y, bz + nz], red);
      b.quad([ax - nx, y, az - nz], [ax + nx, y, az + nz], [bx + nx, y, bz + nz], [bx - nx, y, bz - nz], red);
    }
  }
  if (bars.length) {
    const y = surfY(barZ) + 0.05, amber = [1, 0.62, 0.1, 0.95];
    for (const [x1, y1, x2, y2] of bars) {
      const mx = ((x1 + x2) / 2) * UNIT, mz = ((y1 + y2) / 2) * UNIT, dx = (x2 - x1) * UNIT, dz = (y2 - y1) * UNIT, len = Math.hypot(dx, dz) || 1, ux = (dx / len) * 0.2, uz = (dz / len) * 0.2, nx = (-uz / 0.2) * 0.04, nz = (ux / 0.2) * 0.04;
      b.quad([mx - ux + nx, y, mz - uz + nz], [mx - ux - nx, y, mz - uz - nz], [mx + ux - nx, y, mz + uz - nz], [mx + ux + nx, y, mz + uz + nz], amber);
      b.quad([mx - ux - nx, y, mz - uz - nz], [mx - ux + nx, y, mz - uz + nz], [mx + ux + nx, y, mz + uz + nz], [mx + ux - nx, y, mz + uz - nz], amber);
    }
  }
  return b;
}

// ---------- #2023: the things of the map that name themselves under a pointer ----------
// A mouse over a wall, a window, a door or a chest shows its name; a press of 400 ms on a phone does the same (render-three.js `#thingAt`). The names come from the map the viewer is given and nothing else:
// a player's map (view-map.js) holds an undiscovered door among its walls, as a wall, and leaves a hidden object out, so neither can be named as what it is; an object's own name is the one players are told (vision.js `nameSent`). Pure.
export const WALL_NAMES = { wall: 'Wall', window: 'Window', rail: 'Low wall', curtain: 'Curtain' };

// The words for a thing: "Wall", "Window", "Wooden door (closed)", "Chest (locked)". `tag` is { k: 'wall' | 'object', id } (three-build.js `Builder.mark`). Null where the map holds no such thing.
export function thingName(map, tag) {
  if (!map || !tag) return null;
  // #2042: the outer shell of a building (map.shell): its roof, its walls by the kind the shell sends. No name of the building and nothing of what is inside: the shell holds none.
  if (tag.k === 'shell') {
    if (tag.roof) return map.shell?.tiles?.length ? 'Roof' : null;
    const w = map.shell?.walls?.[tag.wall]; return w ? WALL_NAMES[w.kind] ?? 'Wall' : null;
  }
  if (tag.k === 'wall') { const w = (map.walls ?? []).find((x) => x.id === tag.id); return w ? WALL_NAMES[w.kind] ?? 'Wall' : null; }
  const o = (map.objects ?? []).find((x) => x.id === tag.id), def = o && objectDef(o);
  if (!o) return null;
  const name = o.name ?? def?.name ?? o.def, state = def?.states?.[o.state]?.name;
  return state && state !== name ? `${name} (${state})` : name;
}

// The thing standing in a cell of its own (a chest, a lever, a glyph) where the pointer is over that cell: a finger is wider than a post. `hex` is { q, r, z? } as the renderer's pick gives it; `z` is the floor the pointer met,
// and a thing on another level of the same column is not meant (the tolerance is the height of a step, 5 ft). A door or a window on a cell's edge is not here: the ray meets it.
export function thingInCell(map, hex, G) {
  if (!map || !hex) return null;
  for (const o of map.objects ?? []) {
    if (objectSegment(o, G) || o.at.q !== hex.q || o.at.r !== hex.r) continue;
    const lv = map.levels.find((l) => l.id === o.level), top = (lv?.z ?? 0) + (lv?.tiles?.[`${o.at.q},${o.at.r}`]?.h ?? 0);
    if (hex.z !== undefined && Math.abs(hex.z - top) > 5) continue;
    return { k: 'object', id: o.id };
  }
  return null;
}

// The nearest tagged triangle a ray meets: { tag, t } or null. `arr` is a builder's data (`stride` floats a vertex, position first, three vertices to a triangle, `n` vertices), `marks` its `marks`: a mark owns the
// triangles from its `at` (a vertex number) to the next mark. Either face counts: a wall is seen from both sides. `far` is the ray's reach in drawing units.
export function nearestTag(eye, dir, arr, n, marks, stride = 10, far = 200, skip = null) {       // `skip(t)`: a hit that is not drawn (the see-through opening, #2351)
  if (!arr || !(n >= 3) || !marks?.length) return null;
  const [ox, oy, oz] = eye, [dx, dy, dz] = dir;
  let best = null;
  for (let m = 0; m < marks.length; m++) {
    const tag = marks[m].tag; if (!tag) continue;
    const end = m + 1 < marks.length ? marks[m + 1].at : n;
    for (let v = marks[m].at; v + 2 < end + 0.5; v += 3) {
      const i = v * stride, ax = arr[i], ay = arr[i + 1], az = arr[i + 2];
      const e1x = arr[i + stride] - ax, e1y = arr[i + stride + 1] - ay, e1z = arr[i + stride + 2] - az, e2x = arr[i + 2 * stride] - ax, e2y = arr[i + 2 * stride + 1] - ay, e2z = arr[i + 2 * stride + 2] - az;
      const px = dy * e2z - dz * e2y, py = dz * e2x - dx * e2z, pz = dx * e2y - dy * e2x, det = e1x * px + e1y * py + e1z * pz;
      if (Math.abs(det) < 1e-12) continue;
      const inv = 1 / det, tx = ox - ax, ty = oy - ay, tz = oz - az, u = (tx * px + ty * py + tz * pz) * inv;
      if (u < 0 || u > 1) continue;
      const qx = ty * e1z - tz * e1y, qy = tz * e1x - tx * e1z, qz = tx * e1y - ty * e1x, w = (dx * qx + dy * qy + dz * qz) * inv;
      if (w < 0 || u + w > 1) continue;
      const t = (e2x * qx + e2y * qy + e2z * qz) * inv;
      if (t > 0 && t < far && (!best || t < best.t) && !skip?.(t)) best = { tag, t };
    }
  }
  return best;
}
