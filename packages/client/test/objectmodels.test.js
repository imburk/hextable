// #2213, #2220: the things on the map drawn with a table's models (docs/specs/model-packs.md, stage M4): doors and gates, and what stands in a hex. Where each copy
// stands, what a file is made into, which things get a model at all (buildWalls, buildFlames), and the share of a phone's memory they may take.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, cpSync, rmSync, writeFileSync, readFileSync } from 'node:fs';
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
const Models = await load('models.js');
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

// #2416: the share was a fixed 12 MB: 19 things of about 1.4 MB drew 9, while four heroes left 25 MB of the 48 unused.
test('on a phone things take what the creatures\' models leave free of the 48 MB, and never more', () => {
  const MB = 1024 * 1024;
  assert.equal(OM.objectBudget(true), 48 * MB);
  assert.equal(OM.objectBudget(true, 22 * MB), 26 * MB);
  assert.equal(OM.objectBudget(true, 60 * MB), 0);
  assert.equal(OM.objectBudget(false, 60 * MB), Infinity);
  const hero = { state: 'ready', bytes: 5 * MB }, sword = { state: 'ready', bytes: MB };
  assert.equal(Models.bytesOf([hero, hero, sword, { state: 'loading' }, undefined]), 6 * MB, 'each file once');
});

test('things past the share keep today\'s drawing, and one drawn gives its model up when creatures need the memory', () => {
  const MB = 1024 * 1024;
  const dm = new OM.ObjectModels(THREE, uniforms(), new THREE.Scene(), { budget: 12 * MB }), models = fakeModels({ a: 7 * MB, b: 7 * MB, c: 4 * MB });
  const wanted = [['o1', 'a'], ['o2', 'b'], ['o3', 'c']];
  dm.plan(models, wanted);
  for (const ref of ['a', 'b', 'c']) { models.come(ref); dm.plan(models, wanted); }
  assert.deepEqual([...dm.chosen.keys()], ['o1', 'o3']);
  assert.deepEqual(models.dropped, ['b'], 'the one past the share is let go');
  assert.equal(dm.plan(models, wanted), false);
  assert.equal(models.entries.has('b'), false, 'and not asked for again');
  dm.budget = OM.objectBudget(true, 41 * MB);       // a creature has come: 7 MB are left
  assert.equal(dm.plan(models, wanted), true);
  assert.deepEqual([...dm.chosen.keys()], ['o1']);
  dm.budget = OM.objectBudget(true, 20 * MB);       // and gone again: all three fit
  for (let i = 0; i < 3; i++) dm.plan(models, wanted);
  assert.deepEqual([...dm.chosen.keys()], ['o1', 'o2', 'o3']);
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

// #2416: before, a door in a lowered wall was the slab whatever its state, and a pack's door was never seen on a phone.
test('a door in a lowered wall is its model, cut off at the lowered height, and still named to a tap', () => {
  const tall = walls(MAP('closed')).modelled[0];
  for (const over of [{ cut: new Set(['o:o1']) }, { cut: null }]) {
    const made = walls(MAP('broken'), over), d = made.modelled[0];
    assert.equal(made.modelled.length, 1);
    assert.equal(made.b.count, 0, 'no slab');
    near(d.top - d.y0, 1.15, 'the lowered wall\'s height');
    assert.ok(d.top < tall.top);
    assert.equal(d.v, 1);
    assert.deepEqual(made.ghost.marks.at(-1).tag, { k: 'object', id: 'o1' });
  }
  const swung = walls(MAP('open'), { cut: null, doors: new Map([['o1', { v: 0.3, goal: 1, tw: {} }]]) });
  assert.equal(swung.modelled.length, 1);
  assert.equal(swung.doorInfo.size, 0);
});

test('without a model, an open or broken door in a lowered wall stands out of its doorway, not in it as a shut one does', () => {
  const [p, q] = walls(MAP('closed'), { cut: null }).modelled[0].seg.map(([x, y]) => [x * UNIT, y * UNIT]), len = Math.hypot(q[0] - p[0], q[1] - p[1]);
  // How far the furthest vertex of the leaf stands from the door's own line.
  const off = (state) => { const { b } = walls(MAP(state), { cut: null, models: null }); return Math.max(...Array.from({ length: b.count }, (_, i) => Math.abs((q[0] - p[0]) * (b.d[i * 10 + 2] - p[1]) - (q[1] - p[1]) * (b.d[i * 10] - p[0])) / len)); };
  assert.ok(off('closed') < 0.1, 'a shut leaf is in the doorway');
  assert.ok(off('open') > 0.6 && off('broken') > 0.6, 'an open or broken one stands out of it');
});

test('no model for a door on a level lifted away, in an unexplored part, or not yet found', () => {
  assert.equal(walls(MAP('closed'), { ceiling: -1 }).modelled.length, 0);
  assert.equal(walls(MAP('closed'), { mist: () => true }).modelled.length, 0);
  const asked = [];
  assert.equal(walls(MAP('secret', 'secret-door'), { models: (o) => { asked.push(o.id); return true; } }).modelled.length, 0);
  assert.deepEqual(asked, [], 'a secret door stays a wall until it is found');
});

// ---- #2220: the things that stand in a hex ----
const withFlame = () => {
  const root = scene(), flame = new THREE.Group(); flame.name = 'flame'; root.add(flame);
  const f = new THREE.Mesh(new THREE.BoxGeometry(0.4, 1, 0.4), root.children[0].material); f.position.set(0, 2.5, 0); flame.add(f);
  return root;
};

test('a thing stands on its place, a metre a metre, turned by the model\'s turn and sized by its scale', () => {
  const m = OM.thingMatrix([3, 0.55, 4], 0, 1);
  assert.deepEqual(at(m, 0), [3, 0.55, 4]);
  near(at(m, 0, 0, 1)[2], 4 + OM.METRE, 'the front faces +Z');
  near(at(m, 0, 1)[1], 0.55 + OM.METRE, 'up');
  const t = OM.thingMatrix([0, 0, 0], 90, 0.5);
  near(at(t, 0, 0, 1)[0], 0.5 * OM.METRE, 'a quarter turn brings the front to +X');
  near(at(t, 0, 0, 1)[2], 0, 'and off +Z');
});

test('a flame is a part of its own and no part of what the thing takes up', () => {
  const made = OM.partsOf(THREE, BGU, withFlame());
  assert.equal(made.flame, true);
  assert.deepEqual(made.parts.map((p) => [p.still, p.flame]), [[false, false], [true, false], [false, true]]);
  near(made.box.y1, 2, 'the flame reaches higher, and is not counted');
  assert.equal(OM.partsOf(THREE, BGU, scene()).flame, false);
});

const flaming = () => {
  const m = fakeModels({ a: 1 }), item = m.item;
  m.item = (ref) => { if (!m.waiting.has(ref) && !m.entries.has(ref)) m.entries.set(ref, { scene: withFlame(), bytes: 1, users: 0 }); return item(ref); };
  m.come('a');
  return m;
};

test('the flame is drawn only while the thing gives light, and casts no shadow', () => {
  const sc = new THREE.Scene(), dm = new OM.ObjectModels(THREE, uniforms(), sc);
  dm.plan(flaming(), [['o1', 'a', { scale: 1, turn: 0 }]]);
  const info = dm.info('o1');
  assert.equal(info.flame, true);
  near(info.top, 2 * OM.METRE, 'its height without the flame');
  dm.place([{ id: 'o1', at: [1, 0, 1], lit: false }]); dm.draw(() => 0);
  assert.equal(sc.children.length, 2, 'the two parts that are not the flame');
  dm.place([{ id: 'o1', at: [1, 0, 1], lit: true }]); dm.draw(() => 0);
  assert.equal(sc.children.length, 3);
  assert.deepEqual(sc.children.map((c) => c.layers.isEnabled(1)), [true, true, false]);
  assert.equal(dm.info('o2'), null);
});

test('a model turned or sized otherwise is drawn again', () => {
  const dm = new OM.ObjectModels(THREE, uniforms(), new THREE.Scene()), models = fakeModels({ a: 1 });
  models.come('a');
  assert.equal(dm.plan(models, [['o1', 'a', { scale: 1, turn: 0 }]]), true);
  assert.equal(dm.plan(models, [['o1', 'a', { scale: 1, turn: 0 }]]), false);
  assert.equal(dm.plan(models, [['o1', 'a', { scale: 1, turn: 90 }]]), true);
});

// #2415: render-three.js `#planObjects` hands over the model's own turn with the object's added to it.
test('a thing the DM turned is drawn turned: the instance\'s matrix is the sum of the two turns', () => {
  const sc = new THREE.Scene(), dm = new OM.ObjectModels(THREE, uniforms(), sc), models = fakeModels({ a: 1 });
  models.come('a');
  dm.plan(models, [['o1', 'a', { scale: 1, turn: 90 + 60 }]]);
  dm.place([{ id: 'o1', at: [1, 0, 1], lit: false }]); dm.draw(() => 0);
  const want = OM.thingMatrix([1, 0, 1], 150, 1);
  [...sc.children[0].instanceMatrix.array.slice(0, 16)].forEach((v, i) => near(v, want[i], `element ${i}`));
  near(dm.info('o1').turn, (150 * Math.PI) / 180, 'and the gold in front of a chest goes round with it');
  const source = readFileSync(join(client, 'render-three.js'), 'utf8');
  assert.match(source, /turn: \(m\.turn \?\? 0\) \+ \(o\.turn \?\? 0\)/);
});

test('on a phone the nearest are served first, and one already drawn gives way only to a clearly nearer one', () => {
  const MB = 1024 * 1024, dm = new OM.ObjectModels(THREE, uniforms(), new THREE.Scene(), { budget: 12 * MB }), models = fakeModels({ a: 7 * MB, b: 7 * MB });
  const wanted = (a, b) => [['o1', 'a', { dist: a }], ['o2', 'b', { dist: b }]];
  for (const ref of ['a', 'b']) models.come(ref);
  dm.plan(models, wanted(10, 5));
  assert.deepEqual([...dm.chosen.keys()], ['o2'], 'the nearer of the two, whatever the order of the ids');
  dm.plan(models, wanted(4.5, 5));
  assert.deepEqual([...dm.chosen.keys()], ['o2'], 'a little nearer is not enough');
  models.dropped.length = 0;
  dm.plan(models, wanted(2, 5));
  assert.deepEqual([...dm.chosen.keys()], ['o1']);
  assert.ok(models.dropped.includes('b'), 'the one that made way is let go of altogether');
  assert.ok(dm.plan(models, wanted(9, 1)), 'and comes back when it is the nearest again');
  assert.deepEqual([...dm.chosen.keys()], ['o2']);
});

const THING = (def, state, more = {}) => ({ id: 'm', grid: 'hex', levels: [{ id: 'g', name: 'G', z: 0, tiles: { '0,0': { t: 'stone' }, '1,0': { t: 'stone' } } }], walls: [], regions: [],
  objects: [{ id: 'o1', def, level: 'g', at: { q: 0, r: 0 }, state, ...more }] });
const LOOK = () => ({ r: 0.8, top: 2, flame: false });

test('buildWalls hands a thing in a hex over in place of its ring and post, with a stand-in of its size to name it by', () => {
  for (const [def, state] of [['crate', 'standing'], ['statue', 'standing'], ['chest', 'closed'], ['lever', 'up'], ['winch', 'slack'], ['brazier', 'out']]) {
    const plain = walls(THING(def, state), { models: null }), made = walls(THING(def, state), { models: LOOK });
    assert.equal(made.modelled.length, 1, def);
    assert.equal(made.b.count, 0, `${def}: no marker`);
    assert.ok(plain.b.count > 0 && made.ghost.count > 0, def);
    assert.deepEqual(made.ghost.marks.at(-1).tag, { k: 'object', id: 'o1' });
  }
  assert.equal(walls(THING('brazier', 'lit'), { models: LOOK }).modelled[0].lit, true);
  assert.equal(walls(THING('brazier', 'out'), { models: LOOK }).modelled[0].lit, false);
  assert.equal(walls(THING('crate', 'standing'), { models: () => null }).modelled.length, 0);
});

test('the outline ring is drawn beside the model, and no heap of gold over a chest\'s', () => {
  const ringed = walls(THING('crate', 'standing', { outlined: { colour: 'violet' } }), { models: LOOK });
  assert.ok(ringed.b.count > 0 && ringed.modelled.length === 1);
  for (const state of ['open', 'broken']) assert.equal(walls(THING('chest', state), { models: LOOK }).b.count, 0, `${state}: the model shows it`);
});

test('no model for a thing on a level lifted away, in an unexplored part, or not yet found', () => {
  const asked = [], models = (o) => { asked.push(o.id); return LOOK(); };
  assert.equal(walls(THING('crate', 'standing'), { models, ceiling: -1 }).modelled.length, 0);
  assert.equal(walls(THING('crate', 'standing'), { models, mist: () => true }).modelled.length, 0);
  assert.equal(walls(THING('pit-trap', 'hidden'), { models }).modelled.length, 0);
  assert.deepEqual(asked, []);
});

test('no bowl is drawn under a brazier\'s model, and no flame of the game\'s over one with its own', () => {
  const build = (models) => TB.buildFlames({ map: THING('brazier', 'lit'), models }).count;
  const plain = build(null), bare = build(LOOK), own = build(() => ({ ...LOOK(), flame: true }));
  assert.equal(own, 0);
  assert.ok(bare > 0 && bare < plain);
});
