// Spell shapes and trap effects (docs/specs/renderer.md, Decision 5 and R9). No Three.js and no DOM, so it runs in Node under test.
// Everything comes from the events a viewer was sent, the map they were sent and the content pack: never from a list of spell or trap names.
//   spellPlan(state, ev, after)  what to draw for a `cast` or `act` with cells: the shape (the entry's `target.area`), the damage type, the cells and where it comes from.
//   trapPlan(state, ev)          what to draw for `triggered`: a pit, a shot, an area filled, or a flash.
//   buildShape(...)              the triangles, cell by cell, in the order they appear; every vertex lies within a counted cell.
//   createEffects({ piece })     plays them on drawables the renderer makes, and frees each when its time is over.
import { Builder, UNIT, makeShot, stand } from './three-build.js';
import { gridOf, col } from './shared/grid.js';
import { landing } from './shared/space.js';
import { objectDef } from './shared/walls.js';
import { SPELLS } from './shared/content/index.js';
import { aimArea } from './shared/engine.js';
import { DAMAGE_TYPES } from './shared/content/schema.js';

export const SHAPES = ['cone', 'line', 'sphere', 'cylinder', 'cube', 'emanation'];
export const STILL_SECS = 0.9;          // reduced motion and pace `instant`: one still flash this long
const AT_CASTER = new Set(['cone', 'line', 'cube', 'emanation']);
const FT = 5;

// ---- what an event says ----
// The first damage type an entry's steps deal, else 'heal' where they heal, else null.
export function typeOfSteps(v) {
  let heals = false;
  const walk = (x) => {
    if (Array.isArray(x)) { for (const y of x) { const t = walk(y); if (t) return t; } return null; }
    if (!x || typeof x !== 'object') return null;
    if ('damage' in x && DAMAGE_TYPES.includes(x.type)) return x.type;       // not `chosen`: the caster picks that one
    if ('heal' in x) heals = true;
    for (const y of Object.values(x)) { const t = walk(y); if (t) return t; }
    return null;
  };
  return walk(v) ?? (heals ? 'heal' : null);
}
// The damage the beat's own events dealt comes first (a chosen or changed type), then the type the caster chose (the DM and a solo table are told it), then the entry's.
const typeFrom = (after, steps, choice) => after.find((x) => x.type === 'damage' && DAMAGE_TYPES.includes(x.dtype))?.dtype ?? (DAMAGE_TYPES.includes(choice) ? choice : null) ?? typeOfSteps(steps) ?? (after.some((x) => x.type === 'heal') ? 'heal' : 'arcane');

// Each cell at the surface of its column nearest `z`, once. A column with no surface (off the map, or not sent) is left out, and so is one above the ceiling.
export function cellsAt(map, hexes, z, ceiling = Infinity) {
  const out = new Map();
  for (const h of hexes ?? []) {
    const l = landing(map, { q: h.q, r: h.r, z: h.z }, z);
    if (l && l.z <= ceiling) out.set(col(l), { q: l.q, r: l.r, y: stand(map, l).y + 0.04 });
  }
  return [...out.values()];
}
const middle = (G, cells) => { let x = 0, z = 0; for (const c of cells) { const w = G.toWorld(c); x += w.x; z += w.z; } return { x: x / cells.length, z: z / cells.length }; };

export function spellPlan(state, ev, after = [], { spells = SPELLS, ceiling = Infinity } = {}) {
  if (!state?.map || !ev?.hexes?.length) return null;
  const e = state.entities?.[ev.actor], again = typeof ev.action === 'string' && ev.action.startsWith('again:') ? ev.action.slice(6) : null;
  const spell = Object.hasOwn(spells, ev.spell ?? again ?? '') ? spells[ev.spell ?? again].def : null;
  const own = ev.type === 'act' ? e?.actions?.find((a) => a.name === ev.name) : null;       // a foe's actions are not in a player's view: they are drawn a flash
  const entry = spell ?? own;
  const shape = SHAPES.includes(entry?.target?.area?.shape) ? entry.target.area.shape : 'flash';
  const hint = (AT_CASTER.has(shape) ? e?.pos?.z : state.entities?.[ev.targets?.[0]]?.pos?.z) ?? e?.pos?.z ?? 0;
  const cells = cellsAt(state.map, ev.hexes, hint, ceiling);
  if (!cells.length) return null;
  const G = gridOf(state.map), mid = middle(G, cells);
  const from = e?.pos && AT_CASTER.has(shape) ? G.toWorld(e.pos) : mid;       // a caster the viewer is not sent: from the cells' own middle
  return { kind: 'area', G, shape, type: typeFrom(after, entry?.effects ?? entry, ev.choice), cells, origin: { x: from.x, z: from.z }, mid };
}

// The nearest point of a wall the viewer's map holds to a point, within `reach` drawing units, or null.
export function nearestWall(map, level, x, z, reach = 12) {
  let best = null, d = reach;
  for (const w of map.walls ?? []) {
    if (w.level !== level) continue;
    const ax = w.a[0] * UNIT, az = w.a[1] * UNIT, bx = w.b[0] * UNIT - ax, bz = w.b[1] * UNIT - az, k = Math.max(0, Math.min(1, ((x - ax) * bx + (z - az) * bz) / (bx * bx + bz * bz || 1)));
    const px = ax + bx * k, pz = az + bz * k, far = Math.hypot(px - x, pz - z);
    if (far < d && far > 0.6) { d = far; best = { x: px, z: pz }; }
  }
  return best;
}

// A trap by what its entry does, never by its name: a step that drops (`fall`) is a pit; a ranged attack is a shot from the wall; a trigger with an `area` or a `cone` fills it; anything else flashes.
export function trapPlan(state, ev, { ceiling = Infinity, defOf = objectDef } = {}) {
  if (ev?.type !== 'triggered' || ev.open || !state?.map) return null;       // `open`: jumped down into a pit that stood open, nothing went off
  const o = state.map.objects?.find((x) => x.id === ev.object);
  if (!o?.at) return null;
  const def = defOf(o), lv = state.map.levels.find((l) => l.id === o.level);
  const z = (lv?.z ?? 0) + (lv?.tiles[col(o.at)]?.h ?? 0), at = cellsAt(state.map, [o.at], z, ceiling);
  if (!at.length) return null;
  const G = gridOf(state.map), here = G.toWorld(o.at), base = { G, origin: { x: here.x, z: here.z }, mid: { x: here.x, z: here.z }, cells: at };
  const triggers = def?.triggers ?? [], steps = triggers.map((t) => t.effects);
  const has = (test) => { const walk = (x) => (Array.isArray(x) ? x.some(walk) : !!x && typeof x === 'object' && (test(x) || Object.values(x).some(walk))); return walk(steps); };
  if (has((x) => typeof x.fall === 'number')) return { ...base, kind: 'pit', shape: 'pit', type: 'pit' };
  const spread = triggers.find((t) => t.area || t.cone);
  if (spread) {
    let hexes = [o.at], shape = spread.area ? 'sphere' : 'cone';
    if (spread.area) hexes = G.range(o.at, spread.area / FT);
    else if (o.aim) {       // the cells the rules lay a Cone in (objectsteps.js `coneTargets`); a player is sent no `aim`, so theirs is the object's own cell
      try {
        const who = { id: `${o.id}:cone`, name: ev.name, side: 'dm', size: 'medium', pos: { q: o.at.q, r: o.at.r, z }, cond: {} };
        hexes = [o.at, ...aimArea(state, who, ev.name, { shape: 'cone', size: spread.cone }, 0, { q: o.aim.q, r: o.aim.r, z }).hexes];
      } catch { /* the Cone cannot be laid: the object's cell */ }
    }
    if (hexes.length === 1) shape = 'flash';
    return { ...base, kind: 'area', shape, type: typeOfSteps(spread.effects) ?? 'arcane', cells: cellsAt(state.map, hexes, z, ceiling) };
  }
  if (has((x) => x.attack === 'ranged')) {
    const hit = cellsAt(state.map, [state.entities?.[ev.id]?.pos ?? o.at], z, ceiling), to = G.toWorld(hit[0] ?? at[0]), y = (hit[0] ?? at[0]).y + 1.1;
    const wall = nearestWall(state.map, o.level, to.x, to.z) ?? { x: to.x - 5, z: to.z - 3 };
    return { ...base, cells: hit.length ? hit : at, kind: 'arrow', shape: 'flash', type: typeOfSteps(steps) ?? 'piercing', from: [wall.x, y, wall.z], to: [to.x, y, to.z] };
  }
  return { ...base, kind: 'flash', shape: 'flash', type: typeOfSteps(steps) ?? 'arcane' };
}

// ---- how it looks ----
const mix = (a, b, k) => a.map((v, i) => v + (b[i] - v) * k);
// The underlay and the core of a sign or an edge: near black and near white of the type's own hue.
export const inks = (rgb) => ({ ink: mix(rgb, [0, 0, 0], 0.85), core: mix(rgb, [1, 1, 1], 0.78) });

// Signs, as polygons in a cell's own units (a hex has radius 1); none reaches past 0.5, so a moving sign stays in its cell.
const bar = (ax, az, bx, bz, w = 0.05) => { const l = Math.hypot(bx - ax, bz - az) || 1, nx = (-(bz - az) / l) * w, nz = ((bx - ax) / l) * w; return [[ax + nx, az + nz], [ax - nx, az - nz], [bx - nx, bz - nz], [bx + nx, bz + nz]]; };
const poly = (cx, cz, r, n, rot = 0) => Array.from({ length: n }, (_, i) => [cx + r * Math.cos(rot + (i * 2 * Math.PI) / n), cz + r * Math.sin(rot + (i * 2 * Math.PI) / n)]);
const hoop = (cx, cz, r, n, w = 0.045) => poly(cx, cz, r, n).map((p, i, all) => bar(...p, ...all[(i + 1) % n], w));
export const MARKS = {
  flame: [[[0, -0.48], [0.22, -0.04], [0.2, 0.22], [0, 0.34], [-0.2, 0.22], [-0.22, -0.04]], [[-0.22, -0.04], [-0.3, -0.34], [-0.06, -0.18]], [[0.22, -0.04], [0.32, -0.24], [0.21, 0.12]]],
  flake: [0, 1, 2].map((i) => bar(...poly(0, 0, 0.42, 6)[i], ...poly(0, 0, 0.42, 6)[i + 3])),
  bolt: [bar(0.14, -0.44, -0.16, 0.02, 0.07), bar(-0.16, 0.02, 0.16, -0.02, 0.07), bar(0.16, -0.02, -0.14, 0.44, 0.07)],
  ring: [...hoop(0, 0, 0.4, 8), ...hoop(0, 0, 0.18, 8)],
  bubbles: [poly(-0.18, 0.1, 0.19, 8), poly(0.2, -0.04, 0.13, 8), poly(0, -0.28, 0.08, 8)],
  drops: [...hoop(-0.2, 0.14, 0.13, 6), ...hoop(0.2, 0.14, 0.13, 6), ...hoop(0, -0.22, 0.13, 6)],
  fang: [[[-0.36, -0.28], [0.36, -0.28], [0, 0.44]]],
  star: [[[0, -0.48], [0.1, -0.1], [-0.1, -0.1]], [[0.48, 0], [0.1, 0.1], [0.1, -0.1]], [[0, 0.48], [-0.1, 0.1], [0.1, 0.1]], [[-0.48, 0], [-0.1, -0.1], [-0.1, 0.1]], [[-0.1, -0.1], [0.1, -0.1], [0.1, 0.1], [-0.1, 0.1]]],
  cell: hoop(0, 0, 0.42, 6),
  wave: [-0.16, 0.16].flatMap((z) => [bar(-0.4, z, -0.2, z - 0.13), bar(-0.2, z - 0.13, 0.2, z + 0.13), bar(0.2, z + 0.13, 0.4, z)]),
  cross: [bar(-0.3, -0.3, 0.3, 0.3, 0.07), bar(0.3, -0.3, -0.3, 0.3, 0.07)],
  plus: [bar(-0.36, 0, 0.36, 0, 0.1), bar(0, -0.36, 0, 0.36, 0.1)],
  dot: [poly(0, 0, 0.2, 8)],
};
// How a sign moves over `t` seconds: a shift and a strength. Nothing flashes faster than three times a second.
export function motionAt(motion, t) {
  const s = (k) => Math.sin(t * k), saw = (k) => (t * k) % 1;
  switch (motion) {
    case 'rise': return { dx: 0, dy: saw(1.6) * 0.55, dz: 0, a: 1 };
    case 'fall': return { dx: 0, dy: (1 - saw(1.3)) * 0.6, dz: 0, a: 1 };
    case 'sink': return { dx: 0, dy: (1 - saw(0.9)) * 0.3, dz: 0, a: 0.6 + 0.4 * saw(0.9) };
    case 'jitter': return { dx: (Math.floor(t * 12) % 2 ? 0.06 : -0.06), dy: 0.25, dz: 0, a: 1 };
    case 'shake': return { dx: s(40) * 0.05, dy: 0, dz: s(33) * 0.05, a: 1 };
    case 'bob': return { dx: 0, dy: 0.12 + s(9) * 0.12, dz: 0, a: 1 };
    case 'drift': return { dx: s(3) * 0.07, dy: saw(0.7) * 0.3, dz: 0, a: 0.8 + 0.2 * s(5) };
    case 'sway': return { dx: s(7) * 0.07, dy: 0.15, dz: 0, a: 1 };
    case 'throb': return { dx: 0, dy: 0.1 + s(10) * 0.08, dz: 0, a: 0.75 + 0.25 * s(10) };
    default: return { dx: 0, dy: 0, dz: 0, a: 1 };
  }
}

// The triangles of one effect. `fill` is the cells and the shape's own solids; `marks` the signs (they move). Cells are added in the order they appear, and `steps` says how
// many vertices of each are up when the reveal is at `at` (0 to 1). `still` and `cheap` drop the solids; `cheap` also signs only every other cell.
export function buildShape({ G, shape, cells, origin, mid = origin, look, still = false, cheap = false }) {
  const fill = new Builder(G), marks = new Builder(G), sh = fill.shape, n = sh.length, keys = new Set(cells.map(col));
  const { rgb } = look, { ink, core } = inks(rgb), solids = !still && !cheap, pit = shape === 'pit';
  const both = (b, a, c, d, e, colour) => { b.quad(a, c, d, e, colour); b.quad(e, d, c, a, colour); };
  const flat = (b, pts, w, y, colour) => { const p = pts.map(([x, z]) => [w.x + x, y, w.z + z]); for (let i = 1; i + 1 < p.length; i++) { b.tri(p[0], p[i], p[i + 1], colour); b.tri(p[i + 1], p[i], p[0], colour); } };
  const dist = (c) => { const w = G.toWorld(c); return Math.hypot(w.x - origin.x, w.z - origin.z); };
  const ahead = [mid.x - origin.x, mid.z - origin.z], al = Math.hypot(...ahead) || 1;
  const along = (c) => { const w = G.toWorld(c); return ((w.x - origin.x) * ahead[0] + (w.z - origin.z) * ahead[1]) / al; };
  const measure = shape === 'cube' ? along : shape === 'cylinder' || shape === 'flash' || pit ? () => 0 : dist;
  const ds = cells.map(measure), lo = Math.min(...ds), span = Math.max(...ds) - lo || 1, reach = Math.max(...cells.map(dist), 1);
  const tall = Math.min(2.4, Math.max(1, reach * 0.7));
  const order = cells.map((c, i) => ({ c, at: (ds[i] - lo) / span, i })).sort((a, b) => a.at - b.at || a.i - b.i);
  const steps = [];
  if (pit) {       // the floor drops to black, from the middle out
    for (const [at, r0, r1] of [[0, 0, 0.34], [0.5, 0.34, 0.64], [1, 0.64, 0.9]]) {
      for (const { c } of order) { const w = G.toWorld(c); fill.flatHex(w.x, w.z, c.y, r0, r1, [0, 0, 0, 0.94]); if (at === 1) fill.flatHex(w.x, w.z, c.y + 0.005, 0.9, 0.99, [...core, 0.95]); }
      steps.push({ at, fill: fill.count, marks: 0 });
    }
    return { fill, marks, steps };
  }
  order.forEach(({ c, at }, i) => {
    const w = G.toWorld(c), y = c.y, ring = fill.cellRing(w.x, w.z, 0.98, y + 0.006), inner = fill.cellRing(w.x, w.z, 0.86, y + 0.006), thin = fill.cellRing(w.x, w.z, 0.92, y + 0.012);
    fill.flatHex(w.x, w.z, y, 0, 0.98, [...rgb, 0.58]);
    for (let k = 0; k < n; k++) {       // the area's outline: the sides with no counted cell beyond them
      const j = (k + 1) % n, sx = sh[k][0] + sh[j][0], sz = sh[k][1] + sh[j][1], l = Math.hypot(sx, sz);
      if (keys.has(col(G.fromWorld(w.x + (sx / l) * 1.8, w.z + (sz / l) * 1.8)))) continue;
      both(fill, ring[k], ring[j], inner[j], inner[k], [...ink, 0.9]);
      both(fill, thin[k], thin[j], inner[j].map((v, q) => (q === 1 ? v + 0.006 : v)), inner[k].map((v, q) => (q === 1 ? v + 0.006 : v)), [...core, 0.95]);
      if (!solids) continue;
      const h = shape === 'cylinder' ? 2.4 : shape === 'cube' ? tall : shape === 'emanation' ? 0.5 : 0;
      if (!h) continue;
      const up = (p, d) => [p[0], y + d, p[2]];
      both(fill, inner[k], inner[j], up(inner[j], h), up(inner[k], h), [...rgb, 0.24]);
      both(fill, up(inner[k], h - 0.08), up(inner[j], h - 0.08), up(inner[j], h), up(inner[k], h), [...core, 0.85]);
    }
    if (solids) {
      const dx = w.x - origin.x, dz = w.z - origin.z, d = Math.hypot(dx, dz);
      const u = shape === 'line' ? [ahead[0] / al, ahead[1] / al] : d > 0.01 ? [dx / d, dz / d] : [1, 0];
      const streak = (half, wide, h, colour) => flat(fill, bar(-u[0] * half, -u[1] * half, u[0] * half, u[1] * half, wide), w, y + h, colour);
      if (shape === 'line') { streak(0.66, 0.2, 0.45, [...rgb, 0.75]); streak(0.66, 0.07, 0.46, [...core, 0.95]); }       // a beam
      if (shape === 'cone') { streak(0.5, 0.09, 0.3, [...core, 0.6]); }                                                    // spray, away from the caster
      if (shape === 'sphere') { const h = tall * 0.45 * Math.max(0, 1 - (d / reach) ** 2) + 0.03; fill.flatHex(w.x, w.z, y + h, 0.55, 0.86, [...rgb, 0.5]); }       // a low dome, flat at its rim so it never seems to cover a cell beyond it
      if (shape === 'cube') fill.flatHex(w.x, w.z, y + tall, 0, 0.98, [...rgb, 0.12]);                                      // the box's lid
      if (shape === 'emanation') fill.flatHex(w.x, w.z, y + 0.3, 0.5, 0.72, [...rgb, 0.7]);
    }
    if (look.mark && (!cheap || i % 2 === 0)) {
      for (const p of MARKS[look.mark] ?? MARKS.dot) {
        const cx = p.reduce((s, v) => s + v[0], 0) / p.length, cz = p.reduce((s, v) => s + v[1], 0) / p.length;
        flat(marks, p.map(([x, z]) => { const l = Math.hypot(x - cx, z - cz) || 1; return [x + ((x - cx) / l) * 0.06, z + ((z - cz) / l) * 0.06]; }), w, y + 0.05, [...ink, 0.95]);
        flat(marks, p, w, y + 0.065, [...core, 1]);
      }
    }
    steps.push({ at, fill: fill.count, marks: marks.count });
  });
  return { fill, marks, steps };
}

// The vertices up at reveal `r` (0 to 1), as [start, count] of each. An emanation is a ring that spreads: only the band just reached, until it has swept out.
export function drawRange(steps, r, ring = false) {
  let hi = null, lo = null;
  for (const s of steps) { if (s.at <= r + 1e-9) hi = s; if (ring && r < 1 && s.at < r - 0.45) lo = s; }
  const of = (k) => [lo?.[k] ?? 0, (hi?.[k] ?? 0) - (lo?.[k] ?? 0)];
  return { fill: of('fill'), marks: of('marks') };
}

// A thing in the air (three-build.js `makeShot`, which lies along +y) turned to fly from `a` to `b`.
function aimed(kind, a, b) {
  const s = makeShot(kind), d = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], l = Math.hypot(...d) || 1, f = d.map((v) => v / l);
  const r0 = Math.hypot(f[0], f[2]) > 1e-6 ? [f[2], 0, -f[0]] : [1, 0, 0], rl = Math.hypot(...r0), r = r0.map((v) => v / rl);
  const u = [r[1] * f[2] - r[2] * f[1], r[2] * f[0] - r[0] * f[2], r[0] * f[1] - r[1] * f[0]];
  for (let i = 0; i < s.d.length; i += 10) for (const o of [i, i + 3]) { const [x, y, z] = [s.d[o], s.d[o + 1], s.d[o + 2]]; for (let k = 0; k < 3; k++) s.d[o + k] = r[k] * x + f[k] * y + u[k] * z; }
  return s;
}

// ---- playing ----
const MOST = 8;       // effects up at once; the oldest goes first
// `piece()` makes a drawable: set(builder), range(start, count), tint(r, g, b, a), place(matrix elements) and free(). Every one made here is freed here.
export function createEffects({ piece }) {
  let live = [];
  const end = (f) => { for (const p of [f.fill, f.marks, f.shot]) p?.free(); };
  const shift = (x, y, z, sy = 1) => [1, 0, 0, 0, 0, sy, 0, 0, 0, 0, 1, 0, x, y, z, 1];
  const set = (p, range, m, a) => { p.range(range[0], range[1]); p.place(m); p.tint(1, 1, 1, a); };
  function frame(f, now) {
    const p = (now - f.t0) / f.secs;
    if (p >= 1) return false;
    const { plan, still } = f;
    const r = still ? 1 : Math.max(0, Math.min(1, (p - 0.05) / 0.5)), a = still || p < 0.78 ? 1 : (1 - p) / 0.22;
    const range = drawRange(f.steps, r, !still && plan.shape === 'emanation'), m = still ? { dx: 0, dy: 0, dz: 0, a: 1 } : motionAt(f.look.motion, now - f.t0);
    const grow = !still && plan.shape === 'cylinder' ? Math.max(0.05, Math.min(1, p / 0.5)) : 1;       // the column rises from the floor
    const k = f.shot ? Math.min(1, p / 0.45) : 1;       // a shot flies first, and the cell flashes when it arrives
    set(f.fill, range.fill, shift(0, f.base * (1 - grow), 0, grow), k < 1 ? 0 : a);
    if (f.marks) set(f.marks, range.marks, shift(m.dx, m.dy, m.dz), k < 1 ? 0 : a * m.a);
    if (f.shot) { f.shot.place(shift(...plan.from.map((v, i) => v + (plan.to[i] - v) * k))); f.shot.tint(1, 1, 1, k < 1 ? 1 : 0); }
    return true;
  }
  return {
    get size() { return live.length; },
    play(plan, { theme, secs = 0, still = false, cheap = false, now = 0 }) {
      if (!plan) return false;
      const flash = still || !(secs > 0), look = theme.fx[plan.type] ?? theme.fx.arcane;
      const { fill, marks, steps } = buildShape({ ...plan, look, still: flash, cheap });
      if (!fill.count) return false;
      const f = { plan, look, steps, still: flash, t0: now, secs: flash ? STILL_SECS : Math.max(0.2, secs), base: Math.min(...plan.cells.map((c) => c.y)),
        fill: piece().set(fill), marks: marks.count ? piece().set(marks) : null, shot: plan.kind === 'arrow' && !flash ? piece().set(aimed('arrow', plan.from, plan.to)) : null };
      live.push(f);
      while (live.length > MOST) end(live.shift());
      frame(f, now);
      return true;
    },
    step(now) { if (live.length) live = live.filter((f) => frame(f, now) || (end(f), false)); },
    clear() { for (const f of live) end(f); live = []; },
  };
}
