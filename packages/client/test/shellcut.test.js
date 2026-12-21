// #2034: the closed keep never stands between the camera and a creature that is drawn. Pure parts: three-build.js `yardOf` (the yard of a keep: what the buildings and the walls shut in), `keepOf`'s yard
// (a hero standing there is inside the keep's outline), `MIST_H` (the unexplored parts are low mist, never to the roof), `occluders` (which columns and wall pieces stand between the eye and a drawn creature).
// The renderer's use of them is checked in a browser (see the pull request).
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, cpSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url)), client = join(here, '..'), tmp = mkdtempSync(join(tmpdir(), 'shellcut-'));
cpSync(join(here, '../../rules/src'), join(tmp, 'shared'), { recursive: true });
for (const f of ['floors.js', 'three-build.js']) cpSync(join(client, f), join(tmp, f));
writeFileSync(join(tmp, 'package.json'), '{"type":"module"}');
after(() => rmSync(tmp, { recursive: true, force: true }));
const load = (f) => import(pathToFileURL(join(tmp, f)).href);
const F = await load('floors.js'), B = await load('three-build.js');
const { newMap } = await load('shared/map.js');
const theme = (await import(pathToFileURL(join(client, 'themes.js')).href)).THEMES.classic;

// A test keep of my own: a ring of roofed columns (hex distance 2 to 3 from 3,3) with a yard of seven columns in the middle, a lawn outside, a gate gap that a test may close with a wall.
const dist = (q, r) => { const dq = q - 3, dr = r - 3; return (Math.abs(dq) + Math.abs(dr) + Math.abs(dq + dr)) / 2; };
const cells = (pred) => { const o = {}; for (let r = -2; r <= 8; r++) for (let q = -2; q <= 8; q++) if (pred(q, r)) o[`${q},${r}`] = { t: 'stone' }; return o; };
const ring = cells((q, r) => dist(q, r) >= 2 && dist(q, r) <= 3);
const keep = (extra = {}) => {
  const m = newMap();
  m.id = 'shellcut';
  m.levels = [
    { id: 'g', name: 'Ground', z: 0, tiles: cells((q, r) => dist(q, r) <= 5) },
    { id: 'r', name: 'Roof', z: 20, tiles: { ...ring } },
  ];
  m.regions = [{ id: 'ring', name: 'Ring', level: 'g', hexes: Object.keys(ring), revealed: false }];
  return Object.assign(m, extra);
};
const foot = (m) => { const bl = F.buildings(m), fp = new Set(); for (const l of m.levels) for (const k in l.tiles) if (bl.at(k) !== null) fp.add(k); return { bl, fp }; };
const hero = (q, r, z = 0) => ({ id: 'hero', side: 'party', pos: { q, r, z }, hp: 10 });
const foe = (q, r, z = 0) => ({ id: 'foe', side: 'foe', pos: { q, r, z }, hp: 10 });
const game = (m, ents) => ({ map: m, entities: ents, settings: {} });

test('the yard is what the buildings shut in; a field with a way out is none', () => {
  const m = keep(), { fp } = foot(m);
  assert.equal(fp.size, Object.keys(ring).length);
  const yard = B.yardOf(m, fp);
  assert.deepEqual([...yard].sort(), Object.keys(cells((q, r) => dist(q, r) <= 1)).sort(), 'the seven columns inside the ring');
  assert.equal(yard.has('3,3'), true);
  assert.equal(yard.has('-1,3'), false, 'the lawn outside is not the yard');
  // a gap in the ring: a column of it with no roof, which lets the yard out
  const gap = keep(); delete gap.levels[1].tiles['3,0']; delete gap.levels[1].tiles['3,1'];
  const g = foot(gap);
  assert.equal(B.yardOf(gap, g.fp).size, 0, 'open at the gate: a way out, so no yard');
  assert.equal(B.yardOf(m, new Set()).size, 0, 'no building, no yard');
});

test('a field walled in beside a building is no yard: the size caps it', () => {
  const m = keep(), { fp } = foot(m);
  assert.equal(B.yardOf(m, fp, [], 3).size, 0, 'seven columns are more than the cap of three');
});

test('a hero in the yard opens the keep; a foe there, or a hero on the lawn, does not', () => {
  const m = keep(), { bl, fp } = foot(m), yard = B.yardOf(m, fp);
  assert.equal(bl.count, 1);
  const shut = B.keepOf({ state: game(m, { hero: hero(-1, 3) }), bl, yard });
  assert.equal(shut.open.size, 0, 'a hero on the lawn: the keep stays shut');
  assert.equal(shut.ceiling, Infinity);
  const foeOnly = B.keepOf({ state: game(m, { foe: foe(3, 3) }), bl, yard });
  assert.equal(foeOnly.open.size, 0, 'a foe in the yard does not open it');
  const inYard = B.keepOf({ state: game(m, { hero: hero(3, 3), foe: foe(3, 2, 0) }), bl, yard, eyes: true });
  assert.equal(inYard.open.has(0), true, 'a hero in the yard is inside its outline');
  assert.equal(inYard.ceiling, 9, 'the ceiling is the hero\'s own floor and nine feet, not the roof');
  assert.equal(inYard.grey('g', '3,1'), true, 'the unexplored ring is mist to a player');
  assert.equal(inYard.grey('g', '3,3'), false, 'the yard itself is no part of the building');
  const without = B.keepOf({ state: game(m, { hero: hero(3, 3) }), bl, eyes: true });
  assert.equal(without.open.size, 0, 'without a yard the keep is closed as it was');
});

test('what stands in the yard sets the ceiling, so a foe on the wall walk is not lifted away', () => {
  const m = keep(), { bl, fp } = foot(m), yard = B.yardOf(m, fp);
  const k = B.keepOf({ state: game(m, { hero: hero(3, 3), foe: { ...foe(2, 3, 12) } }), bl, yard, eyes: true });
  assert.equal(k.ceiling, 21, 'nine feet over the highest creature in the yard');
});

test('the unexplored parts are low mist, at the cut-wall height, never to the roof', () => {
  const m = keep(), { bl, fp } = foot(m), yard = B.yardOf(m, fp);
  const k = B.keepOf({ state: game(m, { hero: hero(3, 3) }), bl, yard, eyes: true });
  const built = B.buildTerrain({ map: m, enc: null, sight: null, theme, ceiling: k.ceiling, mist: k.grey });
  const isMist = (c) => B.MIST.every((v, i) => Math.abs(v - c[i]) < 1e-6);
  let peak = -Infinity, n = 0;
  for (let i = 0; i < built.terrain.d.length; i += 10) if (isMist(built.terrain.d.slice(i + 6, i + 9))) { n++; peak = Math.max(peak, built.terrain.d[i + 1]); }
  assert.ok(n > 0, 'mist is drawn');
  assert.ok(Math.abs(peak - (0.6 + B.MIST_H)) < 0.01, 'its top is the cut-wall height over the floor');
  assert.ok(peak < 0.6 + 10 * B.UNIT, 'lower than a wall of ten feet');
});

test('a wall at the edge of an unexplored part is cut as low as the mist beside it', () => {
  const m = keep(), { bl, fp } = foot(m), yard = B.yardOf(m, fp);
  const poly = F.hexPoly({ q: 3, r: 2 }), out = F.hexPoly({ q: 3, r: 1 }), mid = (pts) => [pts.reduce((n, p) => n + p[0], 0) / pts.length, pts.reduce((n, p) => n + p[1], 0) / pts.length], o = mid(out);
  const sides = poly.map((p, i) => [p, poly[(i + 1) % poly.length]]).sort((x, y) => Math.hypot((x[0][0] + x[1][0]) / 2 - o[0], (x[0][1] + x[1][1]) / 2 - o[1]) - Math.hypot((y[0][0] + y[1][0]) / 2 - o[0], (y[0][1] + y[1][1]) / 2 - o[1]));
  const [a, b] = sides[0];       // the edge of a yard column that the unexplored ring stands beside
  m.walls.push({ id: 'w1', level: 'g', kind: 'wall', a, b });
  const k = B.keepOf({ state: game(m, { hero: hero(3, 3) }), bl, yard, eyes: true });
  const floorData = B.buildTerrain({ map: m, enc: null, sight: null, theme, ceiling: k.ceiling, mist: k.grey }).floorData;
  const top = (mist) => { const w = B.buildWalls({ map: m, theme, ceiling: k.ceiling, floorData, cut: new Set(), doors: new Map(), mist }).b; let y = -Infinity; for (let i = 0; i < w.d.length; i += 10) y = Math.max(y, w.d[i + 1]); return y; };
  const tall = top(null), low = top(k.grey);
  assert.ok(tall > 0.55 + 1.5, 'a wall standing as its own, ten feet');
  assert.ok(low < 0.55 + 1.3, 'at the edge of mist it stands at the cut height');
});

// The eye is south and up (z large, y high) looking north at a creature at z = 0; a block stands between at z = 3.
const eye = [0, 10, 12];
const target = { x: 0, y: 0, z: 0, h: 2 };
test('a block between the camera and a drawn creature is cut; one beside, behind or under the line is not', () => {
  const wall = { k: 'in', x: 0, z: 3, base: 0, top: 3.5 }, aside = { k: 'aside', x: 5, z: 3, base: 0, top: 3.5 }, behind = { k: 'behind', x: 0, z: -4, base: 0, top: 3.5 };
  const h = B.occluders({ eye, targets: [target], blocks: [wall, aside, behind] });
  assert.deepEqual([...h.cols], ['in']);
  const low = B.occluders({ eye, targets: [target], blocks: [{ k: 'low', x: 0, z: 3, base: 0, top: 1.15 }] });
  assert.equal(low.cols.size, 0, 'a block of the cut-wall height lets the line over');
  const roof = B.occluders({ eye, targets: [target], blocks: [{ k: 'roof', x: 0, z: 3, base: 2.8, top: 3.6 }] });
  assert.equal(roof.cols.has('roof'), true, 'a roof slab hides a creature under the line it is on');
  const stood = B.occluders({ eye, targets: [target], blocks: [{ k: 'own', x: 0.3, z: 0, base: 0, top: 3.5 }] });
  assert.equal(stood.cols.size, 0, 'the column a creature stands in does not hide it');
  assert.equal(B.occluders({ eye, targets: [], blocks: [wall] }).cols.size, 0, 'no creature, nothing in the way');
});

test('a wall piece across the line is cut when it is higher than the line there', () => {
  const across = { i: 0, a: [-2, 3], b: [2, 3], base: 0.55, top: 4 }, beside = { i: 1, a: [4, 3], b: [8, 3], base: 0.55, top: 4 }, high = { i: 2, a: [-2, 9], b: [2, 9], base: 0.55, top: 4 }, behind = { i: 3, a: [-2, -3], b: [2, -3], base: 0.55, top: 4 };
  const h = B.occluders({ eye, targets: [target], walls: [across, beside, high, behind] });
  assert.deepEqual([...h.walls].sort(), [0]);
});

test('a creature is hidden if the middle of its body or its head is: the nearer the block, the more it hides', () => {
  const near = { k: 'n', x: 0, z: 1.5, base: 0, top: 1.2 };
  assert.equal(B.occluders({ eye, targets: [{ x: 0, y: 0, z: 0, h: 0.5 }], blocks: [near] }).cols.has('n'), true, 'a small creature is hidden behind it');
  assert.equal(B.occluders({ eye, targets: [{ x: 0, y: 0, z: 0, h: 6 }], blocks: [near] }).cols.size, 0, 'a tall one is seen over it');
});

test('a slab whose end stops just beside the line still hides the side of a creature it stands before', () => {
  const edge = { i: 0, a: [-3, 3], b: [-0.3, 3], base: 0.55, top: 4 }, far = { i: 1, a: [-3, 3], b: [-1.5, 3], base: 0.55, top: 4 };
  assert.deepEqual([...B.occluders({ eye, targets: [target], walls: [edge] }).walls], [0], 'the body is wider than the line to its middle');
  assert.equal(B.occluders({ eye, targets: [target], walls: [far] }).walls.size, 0, 'a slab that ends well clear of the body is left standing');
});
