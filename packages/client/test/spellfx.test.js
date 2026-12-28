// R9 (#2285): spell shapes and trap effects (spellfx.js), the beat that gives them their time (timeline.js) and that nothing made for them is left behind. Like the other
// client tests it lays the files and the rules side by side as the build does.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, cpSync, writeFileSync, rmSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url)), client = join(here, '..'), tmp = mkdtempSync(join(tmpdir(), 'spellfx-'));
cpSync(join(here, '../../rules/src'), join(tmp, 'shared'), { recursive: true });
for (const f of readdirSync(client).filter((f) => f.endsWith('.js'))) cpSync(join(client, f), join(tmp, f));
cpSync(join(client, 'vendor'), join(tmp, 'vendor'), { recursive: true });
writeFileSync(join(tmp, 'package.json'), '{"type":"module"}');
after(() => rmSync(tmp, { recursive: true, force: true }));
const load = (f) => import(pathToFileURL(join(tmp, f)).href);
const FX = await load('spellfx.js');
const { Piece } = await load('render-three.js');
const { THEMES } = await load('themes.js');
const { createTimeline, planBeats } = await load('timeline.js');
const { cheapFx } = await load('governor.js');
const { gridOf, col } = await load('shared/grid.js');
const { DAMAGE_TYPES } = await load('shared/content/schema.js');
const THREE = await load('vendor/three/three.module.js');

// A flat field of `grid`, radius 8, with a level 10 ft up over q >= 3.
function field(grid = 'hex', objects = []) {
  const tiles = {}, up = {};
  for (let q = -8; q <= 8; q++) for (let r = -8; r <= 8; r++) { if (grid === 'hex' && Math.abs(q + r) > 8) continue; tiles[`${q},${r}`] = { t: 'grass' }; if (q >= 3) up[`${q},${r}`] = { t: 'stone' }; }
  return { id: 'm', grid, levels: [{ id: 'l0', z: 0, tiles }, { id: 'l1', z: 10, tiles: up }], walls: [], objects, regions: [] };
}
// Is (x, z) inside the cell's outline (convex), with a hair to spare?
function inside(G, c, x, z) {
  const pts = G.corners({ q: 0, r: 0 }).map(([px, py]) => [px * (Math.sqrt(3) / 5), py * (Math.sqrt(3) / 5)]), w = G.toWorld(c);
  let sign = 0;
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i], b = pts[(i + 1) % pts.length], cr = (b[0] - a[0]) * (z - w.z - a[1]) - (b[1] - a[1]) * (x - w.x - a[0]);
    if (Math.abs(cr) < 1e-6) continue;
    if (sign && Math.sign(cr) !== sign) return false;
    sign = Math.sign(cr);
  }
  return true;
}
const vertices = (b) => Array.from({ length: b.count }, (_, i) => [b.d[i * 10], b.d[i * 10 + 1], b.d[i * 10 + 2]]);
const origin = { x: 0, z: 0 };
const cellsOn = (map, hint = 0) => FX.cellsAt(map, gridOf(map).range({ q: 3, r: 0 }, 2), hint);
const look = THEMES.classic.fx.fire;

test('each of the six shapes, on hexes and on squares, covers every counted cell and nothing else, level ground and raised', () => {
  for (const grid of ['hex', 'square']) for (const hint of [0, 10]) {
    const map = field(grid), G = gridOf(map), cells = cellsOn(map, hint), seen = new Set();
    assert.ok(cells.length > 8);
    for (const shape of FX.SHAPES) {
      const built = FX.buildShape({ G, shape, cells, origin, mid: G.toWorld({ q: 3, r: 0 }), look });
      for (const [x, y, z] of [...vertices(built.fill), ...vertices(built.marks)]) {
        assert.ok(cells.some((c) => inside(G, c, x, z)), `${shape} ${grid}: (${x}, ${z}) is in no counted cell`);
        assert.ok(y >= Math.min(...cells.map((c) => c.y)) - 1e-9, `${shape} ${grid}: drawn under its floor`);
      }
      for (const c of cells) assert.ok(vertices(built.fill).some(([x, y, z]) => inside(G, c, x, z) && Math.abs(y - c.y) < 0.05), `${shape} ${grid}: ${c.q},${c.r} is not filled`);
      assert.equal(built.steps.at(-1).fill, built.fill.count);
      assert.deepEqual(FX.drawRange(built.steps, 1, shape === 'emanation').fill, [0, built.fill.count]);
      seen.add(`${built.fill.count}:${vertices(built.fill).map((v) => v[1].toFixed(2)).join()}`);
    }
    assert.equal(seen.size, 6, 'no two shapes are drawn alike');
  }
});

test('cells lie on the surface nearest the height given, and what is off the map or above the ceiling is left out', () => {
  const map = field(), G = gridOf(map);
  const low = FX.cellsAt(map, [{ q: 4, r: 0 }], 0)[0], high = FX.cellsAt(map, [{ q: 4, r: 0 }], 10)[0];
  assert.ok(high.y > low.y + 3, 'the raised level');
  assert.equal(FX.cellsAt(map, [{ q: 4, r: 0 }], 10, 5).length, 0, 'above the ceiling');
  const edge = G.range({ q: 8, r: -4 }, 2), got = FX.cellsAt(map, edge, 0);
  assert.ok(got.length > 0 && got.length < edge.length, 'clipped by the edge');
  assert.ok(got.every((c) => map.levels[0].tiles[col(c)]));
});

test('a reveal grows from its start, an emanation is a ring that spreads, a still or cheap one is the flat cells', () => {
  const map = field(), G = gridOf(map), cells = FX.cellsAt(map, G.range({ q: -2, r: 0 }, 3), 0), o = G.toWorld({ q: -2, r: 0 });
  const full = FX.buildShape({ G, shape: 'sphere', cells, origin: o, look });
  assert.ok(FX.drawRange(full.steps, 0).fill[1] < FX.drawRange(full.steps, 0.5).fill[1]);
  assert.ok(FX.drawRange(full.steps, 0.5).fill[1] < full.fill.count);
  const ring = FX.drawRange(FX.buildShape({ G, shape: 'emanation', cells, origin: o, look }).steps, 0.9, true);
  assert.ok(ring.fill[0] > 0, 'the middle has been passed');
  const still = FX.buildShape({ G, shape: 'cylinder', cells, origin: o, look, still: true }), tall = FX.buildShape({ G, shape: 'cylinder', cells, origin: o, look });
  assert.ok(still.fill.count < tall.fill.count);
  assert.ok(vertices(still.fill).every((v) => v[1] < cells[0].y + 0.1), 'still: nothing stands up');
  const cheap = FX.buildShape({ G, shape: 'cylinder', cells, origin: o, look, cheap: true });
  assert.equal(cheap.fill.count, still.fill.count);
  assert.ok(cheap.marks.count <= still.marks.count / 2 + still.marks.count / cells.length, 'half the signs');
  assert.ok(cheapFx(true, {}) && cheapFx(false, { half: true }) && !cheapFx(false, { ratio: 2 }));
});

test('every damage type has a sign and a motion of its own, and reads on every floor of every theme', () => {
  const lum = (c) => c.map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)).reduce((s, v, i) => s + v * [0.2126, 0.7152, 0.0722][i], 0);
  const contrast = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };
  const family = (t) => (['bludgeoning', 'piercing', 'slashing'].includes(t) ? 'physical' : t);
  for (const [name, th] of Object.entries(THEMES)) {
    const marks = new Map();
    for (const t of [...DAMAGE_TYPES, 'heal']) {
      const f = th.fx[t]; assert.ok(f, `${name}: ${t}`);
      assert.ok(FX.MARKS[f.mark], `${name}: ${t} has a sign`);
      marks.set(f.mark, family(t));
      assert.equal(marks.get(f.mark), family(t), `${name}: ${t} shares a sign`);
      const { ink, core } = FX.inks(f.rgb);
      assert.ok(contrast(ink, core) >= 7, `${name}: ${t} sign on its underlay ${contrast(ink, core)}`);
      for (const [tile, rgb] of Object.entries(th.tiles)) assert.ok(Math.max(contrast(ink, rgb), contrast(core, rgb)) >= 3, `${name}: ${t} on ${tile}`);
    }
  }
});

// ---------- what is read from the events ----------
const hexes = (map, at, n) => gridOf(map).range(at, n);
const spells = { boom: { def: { target: { area: { shape: 'sphere', size: 10 } }, effects: [{ save: 'dex', onFail: [{ damage: '1d6', type: 'fire' }] }] } }, mend: { def: { target: { area: { shape: 'emanation', size: 10 } }, effects: [{ heal: '1d6' }] } } };
const table = (map, entities = {}) => ({ map, entities });

test('a spell\'s plan takes its shape from the entry, its type from the damage dealt or the entry, and its cells from the event', () => {
  const map = field(), st = table(map, { a: { pos: { q: -5, r: 0, z: 0 } } }), ev = { type: 'cast', actor: 'a', spell: 'boom', hexes: hexes(map, { q: 0, r: 0 }, 2), targets: [] };
  const p = FX.spellPlan(st, ev, [], { spells });
  assert.equal(p.shape, 'sphere'); assert.equal(p.type, 'fire'); assert.equal(p.cells.length, ev.hexes.length);
  assert.equal(FX.spellPlan(st, ev, [{ type: 'damage', dtype: 'cold' }], { spells }).type, 'cold', 'what was dealt comes first');
  assert.equal(FX.spellPlan(st, { ...ev, spell: 'mend' }, [], { spells }).type, 'heal');
  const pick = { boom: { def: { target: { area: { shape: 'sphere', size: 10 } }, effects: [{ damage: '1d6', type: 'chosen' }] } } };
  assert.equal(FX.spellPlan(st, { ...ev, choice: 'radiant' }, [], { spells: pick }).type, 'radiant');
  assert.equal(FX.spellPlan(st, ev, [], { spells: pick }).type, 'arcane', 'a player is not sent the choice');
  assert.equal(FX.spellPlan(st, { ...ev, hexes: null }, [], { spells }), null);
});
test('an entry or an actor the viewer has not: a flash of the cells sent, from their own middle', () => {
  const map = field(), ev = { type: 'act', actor: 'w', name: 'Breath', hexes: hexes(map, { q: 0, r: 0 }, 1), targets: [] };
  const p = FX.spellPlan(table(map, { w: { pos: { q: -5, r: 0, z: 0 } } }), ev, [{ type: 'damage', dtype: 'acid' }], { spells });
  assert.equal(p.shape, 'flash'); assert.equal(p.type, 'acid');
  const dm = FX.spellPlan(table(map, { w: { pos: { q: -5, r: 0, z: 0 }, actions: [{ name: 'Breath', target: { area: { shape: 'cone', size: 15 } } }] } }), ev, [], { spells });
  assert.equal(dm.shape, 'cone');
  const gone = FX.spellPlan(table(map), { ...ev, type: 'cast', spell: 'boom' }, [], { spells: { boom: { def: { target: { area: { shape: 'cone', size: 10 } } } } } });
  assert.deepEqual([gone.origin.x, gone.origin.z].map((v) => v.toFixed(2)), [gone.mid.x, gone.mid.z].map((v) => v.toFixed(2)));
});

test('a trap by what its entry does: a pit, a shot from the nearest wall, an area filled, and an unknown one flashes', () => {
  const trap = (effects, extra = {}) => ({ triggers: [{ on: 'enter', effects, ...extra }] });
  const o = { id: 't', def: 'x', level: 'l0', at: { q: 0, r: 0 } }, map = field('hex', [o]);
  map.walls = [{ level: 'l0', a: [-12, -10], b: [-12, 10] }];
  const st = table(map, { h: { pos: { q: 0, r: 0, z: 0 } } }), ev = { type: 'triggered', object: 't', name: 'Thing', id: 'h' };
  const plan = (def, s = st) => FX.trapPlan(s, ev, { defOf: () => def });
  assert.equal(plan(trap([{ save: 'dex', onFail: [{ fall: 10 }] }])).kind, 'pit');
  const arrow = plan(trap([{ attack: 'ranged', onHit: [{ damage: '1d8', type: 'piercing' }] }]));
  assert.equal(arrow.kind, 'arrow'); assert.ok(arrow.from[0] < -3, 'from the wall'); assert.ok(Math.abs(arrow.to[0]) < 0.01);
  const gas = plan(trap([{ save: 'con', onFail: [{ damage: '2d6', type: 'poison' }] }], { area: 10 }));
  assert.equal(gas.kind, 'area'); assert.equal(gas.shape, 'sphere'); assert.equal(gas.type, 'poison'); assert.equal(gas.cells.length, gridOf(map).range(o.at, 2).length);
  const cone = trap([{ damage: '2d10', type: 'fire' }], { cone: 15 });
  assert.equal(plan(cone).cells.length, 1, 'no `aim` (a player is sent none): the object\'s own cell');
  o.aim = { q: 3, r: 0 };
  const laid = plan(cone);
  assert.equal(laid.shape, 'cone'); assert.ok(laid.cells.length > 2);
  assert.equal(plan(trap([{ save: 'dex' }])).kind, 'flash');
  assert.equal(plan(undefined).kind, 'flash', 'a trap this page has no entry for');
  assert.equal(FX.trapPlan(st, { ...ev, open: true }, { defOf: () => trap([{ fall: 10 }]) }), null, 'jumped into an open pit');
  assert.equal(FX.trapPlan(table(field()), ev, { defOf: () => trap([]) }), null, 'an object the viewer was not sent');
});

// ---------- playing and freeing ----------
function fakePieces() {
  const all = [];
  return { all, piece: () => { const p = { freed: 0, set(b) { this.n = b.count; return this; }, range(s, c) { this.r = [s, c]; }, tint(...t) { this.t = t; }, place(m) { this.m = m; }, free() { this.freed++; } }; all.push(p); return p; } };
}
test('an effect comes, goes when its time is over, and everything made for it is freed once; a skip frees at once; an unknown trap\'s flash too', () => {
  const map = field(), st = table(map, { a: { pos: { q: -5, r: 0, z: 0 } } }), f = fakePieces(), fx = FX.createEffects({ piece: f.piece });
  const plan = FX.spellPlan(st, { type: 'cast', actor: 'a', spell: 'boom', hexes: hexes(map, { q: 0, r: 0 }, 2) }, [], { spells });
  assert.ok(fx.play(plan, { theme: THEMES.classic, secs: 1, now: 10 }));
  assert.equal(fx.size, 1);
  fx.step(10.5); assert.equal(fx.size, 1);
  fx.step(11); assert.equal(fx.size, 0, 'over inside its time');
  assert.ok(f.all.length >= 2 && f.all.every((p) => p.freed === 1));
  fx.play(plan, { theme: THEMES.sunlit, secs: 5, now: 0 }); fx.clear();
  assert.equal(fx.size, 0); assert.ok(f.all.every((p) => p.freed === 1));
  fx.play(plan, { theme: THEMES.classic, secs: 0, now: 0 });       // shown at once: one still flash
  const held = f.all.at(-1).m.slice(); fx.step(0.4); assert.deepEqual(f.all.at(-1).m, held, 'nothing moves');
  fx.step(FX.STILL_SECS); assert.equal(fx.size, 0);
  for (let i = 0; i < 12; i++) fx.play(plan, { theme: THEMES.classic, secs: 9, now: 0 });
  assert.equal(fx.size, 8);
  fx.clear(); assert.ok(f.all.every((p) => p.freed === 1));
  const flash = FX.trapPlan(table(field('square', [{ id: 't', level: 'l0', at: { q: 0, r: 0 } }])), { type: 'triggered', object: 't' }, { defOf: () => null });
  assert.equal(flash.kind, 'flash');
  assert.ok(fx.play(flash, { theme: THEMES.pocket, secs: 0.6, now: 0 })); fx.step(0.6); assert.equal(fx.size, 0);
  assert.ok(f.all.every((p) => p.freed === 1));
  assert.equal(fx.play(null, { theme: THEMES.classic }), false);
});
test('the renderer\'s drawable gives back its geometry and material when freed', () => {
  const R = { u: { light: {}, grade: {}, flat: {}, noFill: {}, fill: {}, fog: {}, sky: {} }, scene: new THREE.Scene(), receivers: new Set(), lit: new Set() };
  const p = new Piece(R, { flat: true, lit: 0, blend: true, order: 15 });
  const map = field(), built = FX.buildShape({ G: gridOf(map), shape: 'cube', cells: cellsOn(map), origin, look });
  p.set(built.fill);
  let geometry = 0, material = 0;
  p.geom.addEventListener('dispose', () => geometry++); p.mat.addEventListener('dispose', () => material++);
  p.range(3, 9); assert.deepEqual([p.geom.drawRange.start, p.geom.drawRange.count], [3, 9]);
  p.free();
  assert.deepEqual([geometry, material, R.scene.children.length], [1, 1, 0]);
});

// ---------- the beat ----------
test('the timeline tells how long a shape has, gives an action with an area that time, and names none for a beat that was skipped', () => {
  const s = { entities: {} }, cast = { type: 'cast', actor: 'a', hexes: [{ q: 0, r: 0 }] }, hurt = { type: 'damage', target: 'b', dtype: 'fire' };
  const plan = planBeats([{ type: 'act', actor: 'a', hexes: cast.hexes }, hurt], s);
  assert.equal(plan.items[1].at, 0.9, 'the damage waits for the breath');
  assert.ok(Math.abs(plan.items[0].span - 1.3) < 1e-9);
  assert.equal(planBeats([{ type: 'act', actor: 'a' }], s).total, 0);
  let now = 0;
  const run = (pace, after = () => {}) => {
    const got = [], tl = createTimeline({ clock: () => now, pace, onShow: (_s, _e, _l, spans) => got.push(...spans ?? []) });
    tl.push(s, [cast, hurt]); after(tl); return got;
  };
  const [[ev, span]] = run('wait');
  assert.equal(ev, cast); assert.ok(Math.abs(span.secs - 1.3) < 1e-9); assert.deepEqual(span.after, [hurt]);
  assert.equal(run('instant')[0][1].secs, 0); assert.deepEqual(run('instant')[0][1].after, [hurt]);
  const behind = [], tl = createTimeline({ clock: () => now, onShow: (_s, _e, _l, spans) => behind.push(...spans.keys()) });
  tl.push(s, [{ type: 'encounterStart' }]); tl.push(s, [cast]); tl.skip();
  assert.deepEqual(behind, [], 'a beat that was skipped draws nothing');
});
