// #2213: doors and gates drawn with a table's models (docs/specs/model-packs.md, stage M4). Where each copy stands, what a file is made into, which doors get a
// model at all (buildWalls), and the share of a phone's memory they may take.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, cpSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url)), client = join(here, '..'), tmp = mkdtempSync(join(tmpdir(), 'objectmodels-'));
cpSync(client, tmp, { recursive: true, filter: (s) => !s.includes(join(client, 'test')) });
cpSync(join(client, '../rules/src'), join(tmp, 'shared'), { recursive: true });
writeFileSync(join(tmp, 'package.json'), '{"type":"module"}');
after(() => rmSync(tmp, { recursive: true, force: true }));
const load = (f) => import(pathToFileURL(join(tmp, f)).href);
const THREE = await load('vendor/three/three.module.js');
const BGU = await load('vendor/three/BufferGeometryUtils.js');
const OM = await load('objectmodels.js');
const TB = await load('three-build.js');
const { UNIT, riseOf } = TB;

const DOOR = (more = {}) => ({ id: 'o1', seg: [[10, 10], [13, 10]], y0: 0.55, h: 7 * UNIT, top: 0.55 + 10 * UNIT, grille: false, v: 0, outline: null, ...more });
const near = (a, b, what) => assert.ok(Math.abs(a - b) < 1e-6, `${what}: ${a} is not ${b}`);
// A point of the file (metres) where matrix `m` puts it.
const at = (m, x, y = 0, z = 0) => [m[0] * x + m[4] * y + m[8] * z + m[12], m[1] * x + m[5] * y + m[9] * z + m[13], m[2] * x + m[6] * y + m[10] * z + m[14]];

test('a door stands on the first end of its line, stretched to the opening, a metre a metre high', () => {
  const [m, ...rest] = OM.doorMatrices(DOOR(), 0.88, 0);
  assert.equal(rest.length, 0);
  const a = at(m, 0), b = at(m, 0.88), up = at(m, 0, 1);
  near(a[0], 10 * UNIT, 'x'); near(a[2], 10 * UNIT, 'z'); near(a[1], 0.55, 'foot');
  near(b[0], 13 * UNIT, 'the far end of the piece is the far end of the door'); near(b[2], 10 * UNIT, 'along');
  near(up[1] - 0.55, UNIT / 0.3048, 'one unit of the file is one metre');
});

test('a leaf turns on its hinge and a grille rises by the slab\'s values; a frame stays still', () => {
  const [open] = OM.doorMatrices(DOOR(), 0.88, 1), end = at(open, 0.88);
  near(end[0], 10 * UNIT, 'swung a quarter turn about the first end');
  near(end[2], 10 * UNIT + 3 * UNIT * 0.8, 'and as short as the open slab');
  const [up] = OM.doorMatrices(DOOR({ grille: true }), 0.88, 1);
  near(at(up, 0)[1], 0.55 + riseOf(1, 7 * UNIT).y, 'the grille\'s foot');
  near(at(up, 0.88)[0], 13 * UNIT, 'a grille does not swing');
  for (const grille of [false, true]) assert.deepEqual(OM.doorMatrices(DOOR({ grille }), 0.88, 1, true), OM.doorMatrices(DOOR({ grille }), 0.88, 0));
});

test('an opening much wider than the piece repeats it, on one hinge', () => {
  assert.deepEqual([2.5, 2.89, 4, 4.5, 18.5].map((ft) => OM.piecesOf(ft, 2.89)), [1, 1, 1, 2, 6]);
  const wide = DOOR({ seg: [[0, 0], [18, 0]] }), list = OM.doorMatrices(wide, 3 * 0.3048, 0);
  assert.equal(list.length, 6);
  near(at(list[5], 3 * 0.3048)[0], 18 * UNIT, 'the last piece ends at the door\'s end');
  near(at(list[1], 0)[0], 3 * UNIT, 'side by side');
  const open = OM.doorMatrices(wide, 3 * 0.3048, 1);
  for (const m of open) near(at(m, 0)[0], 0, 'every piece swings about the one hinge');
});

const scene = () => {
  const root = new THREE.Group(), map = new THREE.Texture(), mat = new THREE.MeshStandardMaterial({ map }), frameMat = new THREE.MeshStandardMaterial();
  const box = (name, material, x) => { const m = new THREE.Mesh(new THREE.BoxGeometry(0.2, 2, 0.1), material); m.name = name; m.position.set(x, 1, 0); root.add(m); return m; };
  box('leaf', mat, 0.1); box('bar', mat, 0.78);
  const frame = new THREE.Group(); frame.name = 'frame'; root.add(frame);
  const post = new THREE.Mesh(new THREE.BoxGeometry(0.1, 2, 0.1), frameMat); post.position.set(0.85, 1, 0); frame.add(post);
  return root;
};

test('a file is made into one part a material, the frame\'s apart, and is as wide as it reaches along +X', () => {
  const made = OM.partsOf(THREE, BGU, scene());
  assert.deepEqual(made.parts.map((p) => p.still), [false, true]);
  near(made.wide, 0.9, 'width');
  assert.equal(made.parts[0].geometry.attributes.position.count, 48, 'two boxes of one material are one geometry');
  assert.equal(OM.partsOf(THREE, BGU, new THREE.Group()), null);
});

// ---- the doors on a screen ----
const fakeModels = (sizes) => {
  const entries = new Map(), m = { lib: { BufferGeometryUtils: BGU }, entries, dropped: [], waiting: new Set(Object.keys(sizes)),
    come(ref) { m.waiting.delete(ref); },
    item(ref) { if (m.waiting.has(ref)) return null; if (!entries.has(ref)) entries.set(ref, { scene: scene(), bytes: sizes[ref], users: 0 }); return { entry: entries.get(ref) }; },
    state: (ref) => (m.waiting.has(ref) ? 'loading' : 'ready'), drop(ref) { m.dropped.push(ref); entries.delete(ref); } };
  return m;
};
const uniforms = () => ({ light: {}, grade: {}, fog: {}, sky: {} });

test('one instanced mesh a part for all the doors of a model, redrawn only when something moves', () => {
  const sc = new THREE.Scene(), dm = new OM.ObjectModels(THREE, uniforms(), sc), models = fakeModels({ a: 1 });
  const wanted = [['o1', 'a'], ['o2', 'a']];
  assert.equal(dm.plan(models, wanted), false, 'the file has not come: the slab stays');
  assert.equal(dm.has('o1'), false);
  models.come('a');
  assert.equal(dm.plan(models, wanted), true);
  dm.place([DOOR(), DOOR({ id: 'o2', seg: [[0, 0], [3, 0]] })]);
  assert.equal(dm.draw((d) => d.v), true);
  assert.deepEqual(sc.children.map((c) => [c.isInstancedMesh, c.count, c.layers.isEnabled(1)]), [[true, 2, true], [true, 2, true]]);
  assert.equal(dm.draw((d) => d.v), false, 'nothing moved');
  assert.equal(dm.draw(() => 0.5), true, 'a swing');
  assert.equal(models.entries.get('a').users, 1);
  dm.place([DOOR()]); dm.draw((d) => d.v);
  assert.equal(sc.children[0].count, 1, 'a door cut down is no longer drawn');
  assert.equal(dm.clear(), true);
  assert.equal(sc.children.length, 0);
  assert.equal(models.entries.get('a').users, 0);
});

test('a door keeps its model while the file of its new state loads', () => {
  const dm = new OM.ObjectModels(THREE, uniforms(), new THREE.Scene()), models = fakeModels({ shut: 1, open: 1 });
  models.come('shut');
  dm.plan(models, [['o1', 'shut']]);
  assert.equal(dm.plan(models, [['o1', 'open']]), false);
  assert.equal(dm.chosen.get('o1'), 'shut');
  models.come('open');
  assert.equal(dm.plan(models, [['o1', 'open']]), true);
  assert.equal(dm.chosen.get('o1'), 'open');
  assert.equal(models.entries.get('shut').users, 0);
  assert.equal(dm.plan(models, []), true, 'a sheet with no line for it: the slab, not the old model');
  assert.equal(dm.has('o1'), false);
});

test('on a phone the doors take a quarter of the memory for models and the rest keep the slab', () => {
  const MB = 1024 * 1024;
  assert.equal(OM.objectBudget(true), 12 * MB);
  assert.equal(OM.objectBudget(false), Infinity);
  const dm = new OM.ObjectModels(THREE, uniforms(), new THREE.Scene(), { budget: OM.objectBudget(true) }), models = fakeModels({ a: 7 * MB, b: 7 * MB, c: 4 * MB });
  const wanted = [['o1', 'a'], ['o2', 'b'], ['o3', 'c']];
  dm.plan(models, wanted);
  for (const ref of ['a', 'b', 'c']) { models.come(ref); dm.plan(models, wanted); }
  assert.deepEqual([...dm.chosen.keys()], ['o1', 'o3']);
  assert.deepEqual(models.dropped, ['b'], 'the one past the share is let go');
  assert.equal(dm.plan(models, wanted), false);
  assert.equal(models.entries.has('b'), false, 'and not asked for again');
});

// ---- which doors get a model ----
const theme = (await load('themes.js')).THEMES.classic;
const MAP = (state, def = 'door-wooden') => ({ id: 'm', grid: 'hex', levels: [{ id: 'g', name: 'G', z: 0, tiles: { '0,0': { t: 'stone' }, '1,0': { t: 'stone' } } }], walls: [], regions: [],
  objects: [{ id: 'o1', def, level: 'g', at: { q: 0, r: 0 }, edge: 0, state }] });
const walls = (map, over = {}) => TB.buildWalls({ map, theme, ceiling: Infinity, floorData: [{ id: 'g', walls: [], posts: [], runs: [] }], cut: new Set(), doors: new Map(), models: () => true, ...over });

test('buildWalls hands a tall door over in place of its slab, and keeps the slab to name it by', () => {
  const plain = walls(MAP('closed'), { models: null }), made = walls(MAP('closed'));
  assert.equal(plain.modelled.length, 0);
  assert.equal(made.modelled.length, 1);
  assert.equal(made.modelled[0].v, 0);
  assert.ok(made.b.count < plain.b.count, 'the slab is not drawn');
  assert.ok(made.b.count > 0, 'the wall over the door is');
  assert.equal(made.ghost.count, plain.b.count - made.b.count);
  assert.deepEqual(made.ghost.marks.at(-1).tag, { k: 'object', id: 'o1' });
  assert.equal(walls(MAP('open')).modelled[0].v, 1);
  assert.equal(walls(MAP('raised', 'portcullis')).modelled[0].grille, true);
  const swinging = walls(MAP('open'), { doors: new Map([['o1', { v: 0.3, goal: 1, tw: {} }]]) });
  assert.equal(swinging.modelled.length, 1);
  assert.equal(swinging.doorInfo.size, 0, 'no swinging slab beside the model');
});

test('no model for a door cut down, on a level lifted away, in an unexplored part, or not yet found', () => {
  assert.equal(walls(MAP('closed'), { cut: new Set(['o:o1']) }).modelled.length, 0);
  assert.equal(walls(MAP('closed'), { cut: null }).modelled.length, 0);
  assert.equal(walls(MAP('closed'), { ceiling: -1 }).modelled.length, 0);
  assert.equal(walls(MAP('closed'), { mist: () => true }).modelled.length, 0);
  const asked = [];
  assert.equal(walls(MAP('secret', 'secret-door'), { models: (o) => { asked.push(o.id); return true; } }).modelled.length, 0);
  assert.deepEqual(asked, [], 'a secret door stays a wall until it is found');
});
