// Creature models (docs/specs/renderer.md, Decision 4 and R12): the pure half of models.js (which model a creature gets, which clip plays for a beat, how big it is
// drawn, the setting) and the starter pack's data in themes.js, and that every file the pack names is in assets/models/ with its licence beside it.
// The loading and the playing need a browser: `SMOKE_ONLY=models npm run smoke`.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, cpSync, writeFileSync, rmSync, existsSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url)), client = join(here, '..'), root = join(here, '../../..'), tmp = mkdtempSync(join(tmpdir(), 'models-'));
cpSync(join(here, '../../rules/src'), join(tmp, 'shared'), { recursive: true });
for (const f of ['models.js', 'three-build.js', 'floors.js', 'themes.js']) cpSync(join(client, f), join(tmp, f));
cpSync(join(client, 'vendor/three'), join(tmp, 'vendor/three'), { recursive: true });
writeFileSync(join(tmp, 'package.json'), '{"type":"module"}');
after(() => rmSync(tmp, { recursive: true, force: true }));
const M = await import(pathToFileURL(join(tmp, 'models.js')).href);
const { THEMES } = await import(pathToFileURL(join(tmp, 'themes.js')).href);
const { UNIT } = await import(pathToFileURL(join(tmp, 'three-build.js')).href);
const pack = THEMES.classic.models;

test('a creature in a form (Wild Shape) is drawn as the form, never as its own model', () => {
  const p = { models: { a: {}, b: {}, c: {}, d: {} }, byId: { gob: 'a' }, byType: { beast: 'b' }, byClass: { druid: 'd' } };
  const druid = { kind: 'pc', cls: 'Druid', look: { model: 'c' } };
  assert.equal(M.modelFor(p, druid), 'c', 'the druid as herself');
  assert.equal(M.modelFor(p, { ...druid, form: { block: 'gob', name: 'Goblin' } }, () => 'humanoid'), 'a', 'the form\'s own model');
  assert.equal(M.modelFor(p, { ...druid, form: { block: 'wolf', name: 'Wolf' } }, (t) => (t === 'wolf' ? 'beast' : null)), 'b', 'then its type');
  assert.equal(M.modelFor(p, { ...druid, form: { block: 'cat', name: 'Cat' } }, () => 'plant'), null, 'no model for the form: the pawn, not the druid');
});

test('a creature gets the model of its monster id, then its type, then its own look, then its class', () => {
  const p = { models: { a: {}, b: {}, c: {}, d: {} }, byId: { gob: 'a' }, byType: { fey: 'b', undead: 'b' }, byClass: { fighter: 'd', wizard: 'c' } };
  assert.equal(M.modelFor(p, { tpl: 'gob' }, () => 'fey'), 'a', 'the id wins over the type');
  assert.equal(M.modelFor(p, { tpl: 'other' }, () => 'fey'), 'b', 'then the type');
  assert.equal(M.modelFor(p, { tpl: 'other' }, () => 'beast'), null, 'a type the pack does not have is a pawn');
  assert.equal(M.modelFor(p, { kind: 'pc', cls: 'Fighter', look: { model: 'c' } }), 'c', 'a character\'s own look comes before its class');
  assert.equal(M.modelFor(p, { kind: 'pc', cls: 'Fighter' }), 'd');
  assert.equal(M.modelFor(p, { kind: 'pc', cls: 'Wizard 3 / Fighter 2' }), 'c', 'the first class word the pack knows');
  assert.equal(M.modelFor(p, { kind: 'pc', cls: 'Warlock' }), null);
  assert.equal(M.modelFor(p, { kind: 'npc', cls: 'Fighter' }), null, 'a class is for characters');
  assert.equal(M.modelFor(p, { tpl: 'gob', look: { model: 'nothing' } }), 'a');
  assert.equal(M.modelFor({ models: { a: {} }, byId: { x: 'gone' } }, { tpl: 'x' }), null, 'a model the pack does not hold is never answered');
  assert.equal(M.modelFor(undefined, { tpl: 'gob' }), null);
  assert.equal(M.modelFor(p, { tpl: 'toString', look: { model: 'constructor' } }), null, 'only the pack\'s own names count');
});

test('the starter pack draws the four starting heroes, the valley\'s goblins and skeletons, and an ogre', () => {
  const g = (e) => M.modelFor(pack, e);
  assert.equal(new Set(['fighter', 'rogue', 'cleric', 'wizard'].map((cls) => g({ kind: 'pc', cls }))).size, 4, 'four different heroes');
  assert.equal(g({ tpl: 'goblin-warrior' }), 'goblin');
  assert.equal(g({ tpl: 'skeleton' }), 'skeleton');
  assert.equal(g({ tpl: 'ogre' }), 'ogre');
  assert.equal(g({ tpl: 'wolf' }), null, 'no wolf: a pawn');
});

test('a beat with no clip falls back, and getting up plays the fall backwards', () => {
  const kay = pack.models.knight.clips, orc = pack.models.goblin.clips;
  assert.deepEqual(M.clipFor(kay, 'idle'), { name: 'Idle_A', reverse: false });
  assert.deepEqual(M.clipFor(kay, 'shoot'), { name: 'Throw', reverse: false }, 'no shoot: attack');
  assert.deepEqual(M.clipFor(orc, 'run'), { name: 'Walk', reverse: false }, 'no run: walk');
  assert.deepEqual(M.clipFor({ fall: 'Fell' }, 'die'), { name: 'Fell', reverse: false }, 'no die: fall');
  assert.deepEqual(M.clipFor({ die: 'Dead' }, 'fall'), { name: 'Dead', reverse: false });
  assert.deepEqual(M.clipFor(kay, 'stand'), { name: 'Death_A', reverse: true });
  assert.deepEqual(M.clipFor({ stand: 'Up', die: 'D' }, 'stand'), { name: 'Up', reverse: false });
  assert.equal(M.clipFor(kay, 'dodge'), null, 'nothing to play');
  assert.equal(M.clipFor({}, 'idle'), null);
  assert.equal(M.clipFor({ shoot: 'S' }, 'cast'), null, 'no cast and no attack: none');
  assert.equal(M.clipFor({ walk: 'W', run: 'R' }, 'fly').name, 'W');
});

test('a model is drawn at its footprint or its height, whichever is smaller', () => {
  const man = { w: 1.4, h: 2.2 };
  assert.ok(Math.abs(M.fit(man, 'medium') - (5 / 2.2) * UNIT) < 1e-9, 'a person: the height, 5 ft');
  assert.ok(Math.abs(M.fit({ w: 3, h: 2 }, 'medium') - (5 / 3) * UNIT) < 1e-9, 'a wide thing: the width, 5 ft across');
  assert.ok(Math.abs(M.fit({ w: 3.27, h: 3.05 }, 'large') - (9 / 3.27) * UNIT) < 1e-9, 'an ogre: 9 ft across fills its three hexes');
  assert.ok(Math.abs(M.fit({ w: 3.27, h: 3.05 }, 'large', 'square') - (10 / 3.27) * UNIT) < 1e-9, 'on squares a Large creature is 2 by 2');
  assert.ok(M.fit(man, 'huge') > M.fit(man, 'large') && M.fit(man, 'large') > M.fit(man, 'medium'));
  assert.ok(M.fit(man, 'unheard-of') > 0 && Number.isFinite(M.fit({ w: 0, h: 0 }, 'medium')));
});

test('the setting: the address, then the device, else on', () => {
  assert.equal(M.modelsMode('', undefined), 'on');
  assert.equal(M.modelsMode('?models=off', 'on'), 'off');
  assert.equal(M.modelsMode('?models=on', 'off'), 'on');
  assert.equal(M.modelsMode('', 'off'), 'off');
  assert.equal(M.modelsMode('?models=maybe', 'junk'), 'on');
});

test('the pack names only files that are in assets/models, with a licence beside each folder\'s files', () => {
  const files = [...Object.values(pack.rigs), ...Object.values(pack.models).map((m) => m.file)];
  for (const f of files) assert.ok(existsSync(join(root, 'assets/models', f)), `${f} is in assets/models`);
  for (const dir of new Set(files.map((f) => dirname(f)))) assert.ok(existsSync(join(root, 'assets/models', dir, 'License.txt')), `${dir} has its licence`);
  for (const m of Object.values(pack.models)) {
    if (m.rig) assert.ok(pack.rigs[m.rig], 'a model names a rig the pack has');
    assert.ok(m.clips.idle, 'every model idles');
  }
  for (const id of [...Object.values(pack.byId), ...Object.values(pack.byClass), ...Object.values(pack.byType)]) assert.ok(pack.models[id], `${id} is a model of the pack`);
  const credits = readFileSync(join(root, 'assets/models/CREDITS.md'), 'utf8');
  for (const dir of new Set(files.map((f) => dirname(f)))) assert.ok(credits.includes(`\`${dir}/\``), `CREDITS.md names ${dir}`);
  assert.ok(Object.values(THEMES).every((t) => t.models === pack), 'every theme has the starter pack');
});

test('only CC0 packs are here: no file of the Quaternius Asset License packs', () => {
  const credits = readFileSync(join(root, 'assets/models/CREDITS.md'), 'utf8');
  for (const dir of ['kaykit-adventurers', 'kaykit-skeletons', 'kaykit-rig-medium', 'quaternius-monsters']) {
    assert.match(readFileSync(join(root, 'assets/models', dir, 'License.txt'), 'utf8'), /CC0|Creative Commons Zero/i, `${dir}/License.txt is a CC0 licence`);
    assert.ok(credits.includes(dir));
  }
  for (const dir of ['bestiary', 'fantasy-races', 'fantasy-props', 'quaternius-bestiary']) assert.ok(!existsSync(join(root, 'assets/models', dir)));
});

test('the parts of a model that share a skeleton and a material are one draw; another material stays its own', async () => {
  const THREE = await import(pathToFileURL(join(client, 'vendor/three/three.module.js')).href);
  const BGU = await import(pathToFileURL(join(client, 'vendor/three/BufferGeometryUtils.js')).href);
  const bone = new THREE.Bone(), skeleton = new THREE.Skeleton([bone]), skin = new THREE.Material();
  const part = (mat, n) => {
    const g = new THREE.BufferGeometry(), pos = new Float32Array(n * 9).map((_, i) => i % 7);
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3)); g.setAttribute('normal', new THREE.BufferAttribute(pos.slice(), 3));
    g.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(new Uint16Array(n * 12), 4)); g.setAttribute('skinWeight', new THREE.BufferAttribute(new Float32Array(n * 12).fill(0.25), 4));
    const m = new THREE.SkinnedMesh(g, mat); return m;
  };
  const scene = new THREE.Group(); scene.add(bone);
  const glow = new THREE.Material();
  for (const m of [part(skin, 2), part(skin, 3), part(glow, 1), part(skin, 4)]) { scene.add(m); m.bind(skeleton); }
  assert.equal(M.mergeSkinned(THREE, BGU, scene), 1, 'one group had more than one part');
  const left = []; scene.traverse((o) => { if (o.isSkinnedMesh) left.push(o); });
  assert.equal(left.length, 2);
  const joined = left.find((m) => m.material === skin);
  assert.equal(joined.geometry.attributes.position.count, (2 + 3 + 4) * 3, 'every vertex of the parts is kept');
  assert.equal(joined.skeleton, skeleton);
});

// ---------- a table's pack (docs/specs/model-packs.md, Decision 5; stage M2a) ----------
const hex = (c) => c.repeat(64);
const manifest = {
  format: 'hextable-models', v: 1, id: 'p', name: 'P', version: 1, rigs: { medium: 'rig.glb' }, rigHashes: { medium: hex('9') },
  models: { wolf: { file: 'wolf.glb', sha256: hex('a'), scale: 1.2, turn: 90, height: 3, rig: 'medium' }, mira: { file: 'mira.glb', sha256: hex('b') } },
  byId: { wolf: 'wolf' }, byName: { 'Mira Vale': 'mira' }, byType: { beast: 'wolf' }, defaults: { clips: { idle: 'Idle', walk: 'Walk' } },
};

test('a character is drawn by name first (any case), a creature that is not a character never is, and a form keeps its own rule', () => {
  const p = { models: { a: {}, b: {} }, byName: { 'mira vale': 'a' }, byClass: { fighter: 'b' } };
  assert.equal(M.modelFor(p, { kind: 'pc', name: 'Mira VALE', cls: 'Fighter' }), 'a', 'the name wins over the class');
  assert.equal(M.modelFor(p, { kind: 'pc', name: 'Someone', cls: 'Fighter' }), 'b');
  assert.equal(M.modelFor(p, { kind: 'npc', name: 'Mira Vale' }), null, 'a name is for characters');
  assert.equal(M.modelFor(p, { kind: 'pc', name: 'Mira Vale', form: { block: 'wolf' } }), null, 'in a form: the form\'s monster only');
  assert.equal(M.modelFor(p, { kind: 'pc', name: 'toString' }), null);
});

test('the sheet decides first: models are named by their file hash, rigs by theirs, and the same model is added once', () => {
  const R = new URL(pathToFileURL(join(tmp, 'shared/modelpack.js')).href);
  return import(R.href).then(({ sheetOf }) => {
    const view = { entities: { w1: { tpl: 'wolf', name: 'Wolf' }, w2: { tpl: 'wolf' }, m: { kind: 'pc', name: 'mira vale' }, g: { tpl: 'goblin' } } };
    const sheet = sheetOf(manifest, view, () => null);
    const pack = M.emptyPack();
    M.addSheet(pack, sheet); M.addSheet(pack, sheet);
    assert.deepEqual(Object.keys(pack.models).sort(), [hex('a'), hex('b')]);
    assert.equal(pack.models[hex('a')].rig, hex('9'));
    assert.equal(pack.rigs[hex('9')], hex('9'));
    assert.equal(pack.models[hex('a')].scale, 1.2); assert.equal(pack.models[hex('a')].turn, 90); assert.equal(pack.models[hex('a')].height, 3);
    assert.equal(pack.models[hex('a')].clips.idle, 'Idle', 'the pack\'s defaults are in');
    assert.equal(M.sheetModel(pack, sheet, 'w1'), hex('a'));
    assert.equal(M.sheetModel(pack, sheet, 'w2'), hex('a'));
    assert.equal(M.sheetModel(pack, sheet, 'm'), hex('b'));
    assert.equal(M.sheetModel(pack, sheet, 'g'), null, 'no model in the pack: the theme\'s pack, then the pawn');
    assert.equal(M.sheetModel(pack, null, 'w1'), null, 'no pack loaded: nothing');
    assert.equal(M.sheetModel(pack, { models: [{ ref: hex('c') }], by: { x: 0 } }, 'x'), null, 'a ref the pack never took is not answered');
  });
});

test('the memory share is 48 MB on a phone and 192 MB elsewhere, and a model\'s weight is its vertices and pictures', () => {
  assert.equal(M.modelBudget(true), 48 * 1024 * 1024);
  assert.equal(M.modelBudget(false), 192 * 1024 * 1024);
  const img = { width: 1024, height: 1024 }, tex = (image) => ({ isTexture: true, image, dispose() { this.freed = (this.freed ?? 0) + 1; } });
  const mesh = (n, material) => ({ isMesh: true, geometry: { attributes: { position: { count: n } }, dispose() { this.freed = (this.freed ?? 0) + 1; } }, material });
  const scene = { traverse: (f) => [mesh(1000, { map: tex(img) }), mesh(10, { map: tex(img) })].forEach(f) };
  assert.equal(M.memoryOf(scene), 1010 * 56 + Math.round(1024 * 1024 * 4 * 4 / 3), 'a picture shared by two parts counts once');
  // Every texture a material holds counts, not only three kinds: a pack cannot pass the budget unseen by putting its pictures in other slots.
  const other = { width: 512, height: 512 }, more = { width: 256, height: 256 };
  const rich = { traverse: (f) => f(mesh(0, { map: tex(img), normalMap: tex(other), roughnessMap: tex(other), aoMap: tex(more), clearcoatMap: tex(more), sheenColorMap: tex(new (class { width = 128; height = 128; })()) })) };
  assert.equal(M.memoryOf(rich), [1024 ** 2, 512 ** 2, 256 ** 2, 128 ** 2].reduce((n, px) => n + Math.round(px * 4 * 4 / 3), 0), 'five kinds beyond map, each distinct picture once');
});

test('models nobody uses are freed least recently used first, only over the budget, and never one in use or the one just loaded', () => {
  const m = new M.Models({}, M.emptyPack(), {}, { budget: 100 });
  const put = (id, used, users = 0) => m.entries.set(id, { state: 'ready', bytes: 40, used, users, scene: { traverse() {} } });
  put('a', 1); put('b', 2, 1); put('c', 3); put('d', 4);
  assert.equal(m.held(), 160);
  m.trim('d');
  assert.deepEqual([...m.entries.keys()], ['b', 'd'], 'a then c, the oldest unused, go until it fits; b is in use and d was just loaded');
  assert.equal(m.held(), 80);
  m.trim('d');
  assert.equal(m.entries.size, 2, 'nothing more to free');
  m.entries.get('d').bytes = 90; m.trim('d');
  assert.deepEqual([...m.entries.keys()], ['b', 'd'], 'over the budget with only models in use or just loaded: none is freed');
  const roomy = new M.Models({}, M.emptyPack(), {}, { budget: 1000 }); roomy.entries.set('x', { state: 'ready', bytes: 40, used: 1, users: 0, scene: { traverse() {} } });
  roomy.trim('y'); assert.equal(roomy.entries.size, 1, 'under the budget nothing is freed');
});

test('a file from the store that lintGlb refuses never reaches the loader: the model fails and the creature stays a pawn', async () => {
  const THREE = await import(pathToFileURL(join(tmp, 'vendor/three/three.module.js')).href);
  const bad = new Uint8Array(64).fill(7), asked = [];
  const pack = M.addSheet(M.emptyPack(), { models: [{ ref: hex('d'), clips: {}, speeds: {}, scale: 1, turn: 0, height: 0, rig: null }], rigs: [], by: {} });
  const done = [];
  const m = new M.Models(THREE, pack, {}, { source: async (f) => { asked.push(f); return bad.buffer; }, onReady: (id, ok) => done.push([id, ok]) });
  assert.equal(m.want(hex('d')), false);
  for (let i = 0; i < 100 && !done.length; i++) await new Promise((r) => setTimeout(r, 20));
  assert.deepEqual(done, [[hex('d'), false]]);
  assert.equal(m.state(hex('d')), 'failed');
  assert.deepEqual(asked, [hex('d')], 'the file was asked for by its hash');
  assert.equal(m.want(hex('d')), false, 'and is not tried again');
  assert.equal(asked.length, 1);
});

test('a file the table did not have yet (a failed fetch) is asked for again by itself, a lint refusal never is', async () => {
  const THREE = await import(pathToFileURL(join(tmp, 'vendor/three/three.module.js')).href);
  const asked = [], done = [];
  const pack = M.addSheet(M.emptyPack(), { models: [{ ref: hex('e'), clips: {}, speeds: {}, scale: 1, turn: 0, height: 0, rig: null }], rigs: [], by: {} });
  const m = new M.Models(THREE, pack, {}, { source: async (f) => { asked.push(f); throw new Error('the table did not give the file (404)'); }, onReady: (id, ok) => done.push([id, ok]) });
  m.want(hex('e'));
  for (let i = 0; i < 100 && done.length < 1; i++) await new Promise((r) => setTimeout(r, 20));
  assert.equal(m.state(hex('e')), 'failed'); assert.equal(m.entries.get(hex('e')).fetchFailed, true);
  for (let i = 0; i < 150 && done.length < 2; i++) await new Promise((r) => setTimeout(r, 20));
  assert.equal(done.length, 2, 'told again after a moment, so the page draws the creature again');
  assert.equal(m.entries.has(hex('e')), false, 'and the file is wanted afresh');
  m.want(hex('e'));
  for (let i = 0; i < 100 && asked.length < 2; i++) await new Promise((r) => setTimeout(r, 20));
  assert.equal(asked.length, 2, 'the second try asked the table again');
});

test('freeing a model disposes its geometry, its materials and every texture they hold, once each', () => {
  const t = () => ({ isTexture: true, dispose() { this.n = (this.n ?? 0) + 1; } });
  const shared = t(), maps = { map: shared, normalMap: t(), emissiveMap: t(), roughnessMap: t(), aoMap: t(), transmissionMap: t(), clearcoatNormalMap: t() };
  const mat = (extra) => ({ ...extra, color: { r: 1 }, dispose() { this.n = (this.n ?? 0) + 1; } });
  const m1 = mat(maps), m2 = mat({ map: shared, specularIntensityMap: t() });
  const geom = { dispose() { this.n = (this.n ?? 0) + 1; } };
  const parts = [{ isMesh: true, geometry: geom, material: m1 }, { isMesh: true, geometry: geom, material: [m1, m2] }, { isMesh: false }];
  const m = new M.Models({}, M.emptyPack(), {}, { budget: 1 });
  m.entries.set('a', { state: 'ready', bytes: 40, used: 1, users: 0, scene: { traverse: (f) => parts.forEach(f) } });
  m.entries.set('b', { state: 'ready', bytes: 40, used: 2, users: 0, scene: { traverse() {} } });
  m.trim('b');
  assert.equal(m.entries.has('a'), false);
  for (const x of [...Object.values(maps), m2.specularIntensityMap, m1, m2, geom]) assert.equal(x.n, 1, 'each disposed exactly once');
});

test('a file from a source is weighed by lintGlb\'s own estimate, not by a guess from the loaded scene', async () => {
  const THREE = await import(pathToFileURL(join(tmp, 'vendor/three/three.module.js')).href);
  const { lintGlb } = await import(pathToFileURL(join(tmp, 'shared/modelpack.js')).href);
  const pad = (u8, by) => { const n = (4 - (u8.length % 4)) % 4; const o = new Uint8Array(u8.length + n).fill(by); o.set(u8); return o; };
  const bin = new Uint8Array(new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]).buffer);
  const json = { asset: { version: '2.0' }, scene: 0, scenes: [{ nodes: [0] }], nodes: [{ mesh: 0 }], meshes: [{ primitives: [{ attributes: { POSITION: 0 } }] }],
    accessors: [{ bufferView: 0, componentType: 5126, count: 3, type: 'VEC3', min: [0, 0, 0], max: [1, 1, 0] }], bufferViews: [{ buffer: 0, byteLength: 36 }], buffers: [{ byteLength: 36 }] };
  const j = pad(new TextEncoder().encode(JSON.stringify(json)), 0x20), b = pad(bin, 0), out = Buffer.alloc(12 + 8 + j.length + 8 + b.length);
  out.writeUInt32LE(0x46546c67, 0); out.writeUInt32LE(2, 4); out.writeUInt32LE(out.length, 8);
  out.writeUInt32LE(j.length, 12); out.writeUInt32LE(0x4e4f534a, 16); out.set(j, 20);
  out.writeUInt32LE(b.length, 20 + j.length); out.writeUInt32LE(0x004e4942, 24 + j.length); out.set(b, 28 + j.length);
  const glb = new Uint8Array(out), lint = lintGlb(glb);
  assert.equal(lint.ok, true, JSON.stringify(lint.problems));
  assert.ok(lint.stats.gpuBytes > 0);
  const pack = M.addSheet(M.emptyPack(), { models: [{ ref: hex('e'), clips: {}, speeds: {}, scale: 1, turn: 0, height: 0, rig: null }], rigs: [], by: {} });
  const done = [];
  const m = new M.Models(THREE, pack, {}, { source: async () => glb.buffer.slice(glb.byteOffset, glb.byteOffset + glb.byteLength), onReady: (id, ok) => done.push(ok) });
  m.want(hex('e'));
  for (let i = 0; i < 100 && !done.length; i++) await new Promise((r) => setTimeout(r, 20));
  assert.deepEqual(done, [true]);
  assert.equal(m.entries.get(hex('e')).bytes, lint.stats.gpuBytes);
  assert.equal(m.held(), lint.stats.gpuBytes);
});

// ---- open and closed hands, and what they hold (#2128; docs/specs/model-packs.md, Decision 6): the real loader on figures and items made by code from the shipped files ----
const F = await import(pathToFileURL(join(root, 'packages/server/test/modelpack-fixtures.js')).href);
const CLIP = { idle: 'Idle_A', walk: 'Walking_A', run: 'Running_A', hit: 'Hit_A', die: 'Death_A', attack: 'Throw', cast: 'Use_Item' };
const uniforms = () => ({ light: { value: null }, grade: { value: null }, fog: { value: null }, sky: { value: null } });
async function hall(files, { budget = Infinity } = {}) {
  const real = await import(pathToFileURL(join(tmp, 'vendor/three/three.module.js')).href);
  globalThis.self ??= globalThis;
  const T = { ...real, TextureLoader: class { setCrossOrigin() {} setRequestHeader() {} load(url, ok) { const t = new real.Texture(); t.image = { width: 1024, height: 1024 }; ok(t); } } };
  const pack = { base: '', rigs: { rig: 'rig' }, models: {} }, waits = new Map();
  for (const id of Object.keys(files)) pack.models[id] = { file: id, ...(files[id] === F.SWORD || files[id] === F.SHIELD || files[id] === F.TORCH ? {} : { rig: 'rig', clips: CLIP }) };
  const bytes = { ...files, rig: F.RIG };
  const m = new M.Models(T, pack, uniforms(), { budget, source: async (f) => new Uint8Array(bytes[f]), onReady: (id) => waits.get(id)?.() });
  const ready = async (id) => { if (!m.want(id)) await new Promise((r) => { waits.set(id, r); }); assert.equal(m.state(id), 'ready', m.entries.get(id)?.error); };
  for (const id of Object.keys(files)) await ready(id);
  const show = (p) => ['l', 'r'].map((s) => ['open', 'closed'].filter((k) => p.hands[s][k]?.visible).join('+')).join(' ');
  return { T, m, ready, show };
}

test('a figure with both shapes shows one a side, switched at once and in every clip; the shapes are never joined into the body', async () => {
  const { m, show, T } = await hall({ hero: F.withHands(F.KNIGHT), sword: F.SWORD, shield: F.SHIELD });
  const p = m.spawn('hero');
  assert.equal(show(p), 'open open', 'empty hands');
  for (const beat of ['idle', 'attack', 'cast', 'hit', 'die']) {
    if (beat === 'die') p.setBase('die'); else if (beat !== 'idle') p.once(beat);
    p.update(0.2);
    const at = p.cur.time, clip = p.cur, sig = p.sig();
    p.hold('r', true, m.item('sword'));
    assert.equal(show(p), 'open closed', `${beat}: the right hand alone, with no update between`);
    assert.ok(p.cur === clip && p.cur.time === at, `${beat}: the clip goes on where it was`);
    assert.notEqual(p.sig(), sig, `${beat}: the shadow is drawn again`);
    // It is in the fist and goes with it: its place is the bone's, its Y the bone's Y.
    p.place(new T.Matrix4().makeScale(0.7, 0.7, 0.7).elements); p.update(0.1); p.root.updateMatrixWorld(true);
    const slot = p.hands.r.slot, grip = p.held.r.grip, a = new T.Vector3().setFromMatrixPosition(slot.matrixWorld), b = new T.Vector3().setFromMatrixPosition(grip.matrixWorld);
    assert.ok(a.distanceTo(b) < 1e-6);
    // and the bone stays in the hand, to the end of the clip (Death_A of the shipped rig slides it out: that track is not played)
    p.update(p.cur.getClip().duration); p.root.updateMatrixWorld(true);
    assert.ok(Math.abs(slot.position.length() - 0.112) < 0.003, `${beat}: the grip is ${slot.position.length().toFixed(3)} from the hand bone`);
    assert.ok(new T.Vector3().setFromMatrixColumn(slot.matrixWorld, 1).normalize().dot(new T.Vector3().setFromMatrixColumn(grip.matrixWorld, 1).normalize()) > 0.999);
    p.hold('l', true, m.item('shield'));
    assert.equal(show(p), 'closed closed');
    p.hold('l', false); p.hold('r', false);
    assert.equal(show(p), 'open open');
    assert.ok(!p.held.l && !p.held.r && !slot.children.length, `${beat}: put away, nothing is left on the bone`);
  }
  let sig = p.sig(); p.hold('r', false); assert.equal(p.sig(), sig, 'nothing changed: nothing to draw again');
  p.dispose();
});

test('a weapon is turned half round its Y in the left hand, a Shield is not; an item keeps its size whatever scale the bones are under', async () => {
  const { m, T } = await hall({ hero: F.withHands(F.KNIGHT), sword: F.SWORD, shield: F.SHIELD });
  const p = m.spawn('hero'), col = (o, i) => new T.Vector3().setFromMatrixColumn(o.matrixWorld, i);
  p.hold('r', true, m.item('sword')); p.hold('l', true, m.item('sword', true)); p.root.updateMatrixWorld(true);
  // The two edges (+X of the item) point the same way out of the two hands as mirrored: on this rig the two bones' X are opposite.
  assert.ok(col(p.held.l.grip, 0).dot(col(p.hands.l.slot, 0)) < -0.99 && col(p.held.r.grip, 0).dot(col(p.hands.r.slot, 0)) > 0.99);
  assert.ok(col(p.held.l.grip, 1).dot(col(p.hands.l.slot, 1)) > 0.99, 'the blade still points out past the thumb');
  p.hold('l', true, m.item('shield')); p.root.updateMatrixWorld(true);
  assert.ok(col(p.held.l.grip, 2).dot(col(p.hands.l.slot, 2)) > 0.99);
  p.dispose();
  // The same figure with its skeleton a hundredth the size: the sword is still as long as its file says.
  const e = m.entries.get('hero'), rig = e.scene.getObjectByName('Rig_Medium'); rig.scale.setScalar(0.01);
  const q = m.spawn('hero'), size = (o) => o.getWorldScale(new T.Vector3()).y;
  q.hold('r', true, m.item('sword')); q.root.updateMatrixWorld(true);
  assert.ok(size(q.hands.r.slot) < 0.011, 'the bones are a hundredth'); assert.ok(Math.abs(size(q.held.r.grip) - 1) < 1e-4, 'the sword is not');
  q.dispose();
});

test('a side with one shape, or with the hand in the arm, uses it for both and holds its item; a figure with no handslot bone holds nothing', async () => {
  const { m, show } = await hall({ one: F.withHands(F.KNIGHT, ['hand_open.r', 'hand_closed.r', 'hand_open.l']), plain: F.KNIGHT, sword: F.SWORD });
  const p = m.spawn('one');
  assert.equal(show(p), 'open open');
  p.hold('l', true, m.item('sword')); p.hold('r', true, m.item('sword'));
  assert.equal(show(p), 'open closed', 'the left has one shape and keeps it');
  assert.ok(p.held.l && p.held.r, 'and both hold a sword');
  const mat = p.held.l.grip.getObjectByProperty('isMesh', true).material;
  p.hold('l', false); assert.ok([...p.mats.values()].includes(mat), 'the other hand still draws with the same material');
  p.dispose();
  const k = m.spawn('plain'); assert.equal(show(k), ' ');
  k.hold('r', true, m.item('sword')); assert.ok(k.held.r);
  k.hands.r.slot = null; k.hold('r', true, null); k.hold('r', true, m.item('sword')); assert.equal(k.held.r, null);
  // A pack that names the figure's own file as the item: letting go must not take the figure's material away.
  const own = m.spawn('plain'), mats = own.mats.size; own.hold('r', true, m.item('plain')); own.hold('r', false);
  assert.equal(own.mats.size, mats); own.dispose();
  k.dispose();
});

test('a held item counts in what is held in memory and is never freed while a hand has it; put away, it is freed as any model is', async () => {
  const { m } = await hall({ hero: F.KNIGHT, sword: F.SWORD });
  assert.ok(m.held() >= m.entries.get('sword').bytes + m.entries.get('hero').bytes && m.entries.get('sword').bytes > 0);
  const p = m.spawn('hero');
  p.hold('r', true, m.item('sword')); p.hold('r', true, m.item('sword'));
  assert.equal(m.entries.get('sword').users, 1, 'asked again, counted once');
  m.budget = 1; m.trim(); assert.ok(m.entries.has('sword'), 'in a hand: kept');
  p.hold('r', false); assert.equal(m.entries.get('sword').users, 0);
  m.trim(); assert.ok(!m.entries.has('sword') && m.entries.has('hero'), 'freed; the figure is still drawn');
  m.budget = Infinity;
  p.dispose(); assert.equal(m.entries.get('hero').users, 0);
});

test('the shipped figures are as they were: one shape, the same parts joined into the same draws, and nothing in their hands', async () => {
  const { m } = await hall({ knight: F.KNIGHT, barbarian: F.BARBARIAN, rogue: F.ROGUE, mage: F.MAGE });
  for (const id of ['knight', 'barbarian', 'rogue', 'mage']) {
    const p = m.spawn(id), meshes = () => { const l = []; p.root.traverse((o) => { if (o.isMesh && o.visible) l.push(o); }); return l; };
    assert.equal(meshes().length, 1, `${id} is one draw`);
    p.hold('l', true, null); p.hold('r', true, null);          // a sword in hand and no item file in the pack
    assert.equal(meshes().length, 1); assert.equal(p.sig(), 1, 'and nothing to draw again');
    assert.ok(p.hands.l.slot && p.hands.r.slot && !p.hands.l.open && !p.hands.l.closed);
    p.dispose();
  }
  for (const t of Object.values(THEMES)) assert.equal(t.models?.byItem, undefined, 'the starter pack has no item files');
});

test('the sheet\'s items: the first line it has, and only a model the pack holds', () => {
  const sheet = { models: [{ ref: 'a' }, { ref: 'b' }, { ref: 'gone' }], rigs: [], by: {}, objects: {}, items: { longsword: 0, 'item-x': 1, torch: 2 } }, p = { base: '', rigs: {}, models: { a: {}, b: {} } };
  assert.equal(M.sheetItem(p, sheet, ['item-x', 'longsword']), 'b');
  assert.equal(M.sheetItem(p, sheet, ['item-y', 'longsword']), 'a');
  assert.equal(M.sheetItem(p, sheet, ['torch']), null); assert.equal(M.sheetItem(p, sheet, ['constructor']), null);
  assert.equal(M.sheetItem(p, { models: [] }, ['longsword']), null); assert.equal(M.sheetItem(p, null, ['longsword']), null);
});

// #2208: a DM loads the pack again with the same figure and a mended second file of clips (`moves`); a browser that already holds the figure plays the new clips, without a reload.
test('a model whose moves file is replaced plays the new clips; what the model itself has stays its own', async () => {
  const THREE = await import(pathToFileURL(join(tmp, 'vendor/three/three.module.js')).href);
  globalThis.self ??= globalThis;
  const T = { ...THREE, TextureLoader: class { setCrossOrigin() {} setRequestHeader() {} load(url, ok) { const t = new THREE.Texture(); t.image = { width: 64, height: 64 }; ok(t); } } };
  // The shipped rig's file with its animations given by `pick`: [name, index of one of its own animations].
  const moves = (pick) => {
    const b = F.RIG, n = b.readUInt32LE(12), json = JSON.parse(b.subarray(20, 20 + n).toString('utf8'));
    json.animations = pick(json.animations).map(([name, at]) => ({ ...json.animations[at], name }));
    let text = Buffer.from(JSON.stringify(json)); text = Buffer.concat([text, Buffer.alloc((4 - (text.length % 4)) % 4, 0x20)]);
    const out = Buffer.concat([b.subarray(0, 20), text, b.subarray(20 + n)]); out.writeUInt32LE(out.length, 8); out.writeUInt32LE(text.length, 12);
    return out;
  };
  const at = (all, name) => all.findIndex((a) => a.name === name);
  const hex = (c) => c.repeat(64), bytes = {
    [hex('a')]: F.KNIGHT, [hex('b')]: F.RIG,
    [hex('c')]: moves((all) => [['Slash', at(all, 'Death_A')], ['Sweep', at(all, 'Hit_A')], ['Idle_A', at(all, 'Death_A')]]),
    [hex('d')]: moves((all) => [['Slash', at(all, 'Throw')], ['Idle_A', at(all, 'Death_A')]]),
  };
  const sheet = (second) => ({ models: [{ ref: hex('a'), clips: CLIP, speeds: {}, scale: 1, turn: 0, height: 0, rig: 0, ...(second ? { moves: 1 } : {}) }], rigs: [hex('b'), ...(second ? [hex(second)] : [])], by: {} });
  const pack = M.addSheet(M.emptyPack(), sheet('c'));
  let loaded;
  const m = new M.Models(T, pack, uniforms(), { source: async (f) => new Uint8Array(bytes[f]), onReady: () => loaded?.() });
  await new Promise((r) => { loaded = r; m.want(hex('a')); });
  const e = m.entries.get(hex('a'));
  const came = async (second) => { for (let i = 0; i < 200 && e.moves !== (second && hex(second)); i++) { m.want(hex('a')); await new Promise((r) => setTimeout(r, 10)); } assert.equal(e.moves, second && hex(second)); };
  await came('c');
  const own = e.clips.get('Idle_A'), p = m.spawn(hex('a'));
  const first = e.clips.get('Slash').duration;
  assert.equal(p.strike('Slash'), first);
  assert.equal(p.hasClip('Sweep'), true);
  // A second swing while the first is still going: the same clip starts again at its full weight (nothing else plays, so less would show the file's own pose).
  p.update(0.3); p.strike('Slash'); p.update(0.03);
  assert.equal(p.mixer._actions.slice(0, p.mixer._nActiveActions).reduce((n, x) => n + (x.enabled ? x.getEffectiveWeight() : 0), 0), 1);

  M.addSheet(pack, sheet('d'));
  await came('d');
  const next = e.clips.get('Slash').duration;
  assert.notEqual(next, first, 'the two files\' clips differ');
  assert.equal(p.strike('Slash'), next, 'a figure already drawn plays the new clip');
  assert.equal(p.cur.getClip(), e.clips.get('Slash'));
  assert.equal(p.hasClip('Sweep'), false, 'a name the new file lacks goes with the old one');
  assert.equal(e.clips.get('Idle_A'), own, 'the model\'s own wins over both files');

  M.addSheet(pack, sheet(null));
  m.want(hex('a'));
  assert.equal(p.hasClip('Slash'), false, 'no second file any more: its clips go');
  assert.equal(e.clips.get('Idle_A'), own);
  p.dispose(); m.dispose();
});

test('what a clip\'s hit and release times mean for one attack (#2245)', () => {
  assert.deepEqual(M.attackTiming({ hit: 0.5 }, { len: 1.2 }), { len: 1.2, land: 0.5 });
  assert.deepEqual(M.attackTiming({ hit: 1, release: 1 }, { len: 2, flies: 'arrow', cells: 4 }), { len: 2, release: 1, flight: M.flightSecs(4), flies: 'arrow', land: 1 + M.flightSecs(4) });
  assert.equal(M.attackTiming({ hit: 0.5, release: 0.5 }, { len: 1.2 }).land, 0.5, 'nothing flies: the number comes at hit');
  assert.equal(M.attackTiming({ hit: 0.5 }, { len: 1.2, flies: 'thrown' }).release, undefined, 'no release time: the thing stays in the hand');
  assert.deepEqual(M.attackTiming({ hit: 1, release: 1 }, { speed: 2, len: 1, flies: 'bolt' }), { len: 1, release: 0.5, flight: M.flightSecs(0), flies: 'bolt', land: 0.5 + M.flightSecs(0) });
  assert.equal(M.attackTiming({ release: 1.19 }, { len: 1.2, flies: 'arrow', cells: 40 }).land, 1.2, 'nothing is past the clip');
  for (const [line, o] of [[undefined, { len: 1 }], [{ hit: 0.5 }, { len: 0 }], [{ release: 0.5 }, { len: 1 }]]) assert.equal(M.attackTiming(line, o), null);
});

test('the sheet\'s times reach the table\'s model and go again with a sheet that has none', () => {
  const p = M.emptyPack(), line = { ref: hex('a'), clips: {}, speeds: {}, scale: 1, turn: 0, height: 0, rig: null };
  M.addSheet(p, { models: [{ ...line, times: { Bow: { hit: 1 } } }], rigs: [] });
  assert.deepEqual(p.models[hex('a')].times, { Bow: { hit: 1 } });
  M.addSheet(p, { models: [line], rigs: [] });
  assert.equal('times' in p.models[hex('a')], false);
});

test('a thrown weapon leaves the hand, and what it wore is freed when it has landed (#2245)', async () => {
  const { m } = await hall({ hero: F.withHands(F.KNIGHT), sword: F.SWORD });
  const p = m.spawn('hero');
  p.hold('r', true, m.item('sword'));
  const users = m.entries.get('sword').users, thrown = p.take('r');
  assert.equal(p.held.r, null);
  assert.equal(p.hands.r.open.visible, true, 'the hand is open');
  assert.equal(m.entries.get('sword').users, users, 'the file is still in use while it flies');
  thrown.done();
  assert.equal(m.entries.get('sword').users, users - 1);
  assert.equal(thrown.node.parent, null);
  assert.equal(p.take('r'), null);
  p.hold('r', true, m.item('sword'));
  assert.ok(p.held.r, 'and it is back when the hand is told again');
  p.dispose();
});

// #2251: a held item's shape in use (a flail with its chain out) is another file, in the hand while the swing plays.
test('the shape in use of the item the sheet names, and none for any other line', () => {
  const sheet = { models: [{ ref: 'a', inUse: 2 }, { ref: 'b' }, { ref: 'c' }, { ref: 'd', inUse: 7 }], items: { flail: 0, mace: 1, whip: 3 } }, p = { models: { a: {}, b: {}, c: {}, d: {} } };
  assert.equal(M.sheetUse(p, sheet, ['flail']), 'c');
  assert.equal(M.sheetUse(p, sheet, ['item-x', 'flail']), 'c', 'of the line the item itself is drawn from');
  assert.equal(M.sheetUse(p, sheet, ['mace', 'flail']), null, 'an item with a line of its own and no shape borrows none');
  assert.equal(M.sheetUse(p, sheet, ['whip']), null); assert.equal(M.sheetUse(p, sheet, ['constructor']), null);
  assert.equal(M.sheetUse({ models: { a: {} } }, sheet, ['flail']), null); assert.equal(M.sheetUse(p, null, ['flail']), null);
});

test('the hand changes to the shape in use and back: each file counted once, and no material of a shape still drawn is let go', async () => {
  const { m } = await hall({ hero: F.withHands(F.KNIGHT), sword: F.SWORD, shield: F.SHIELD });
  const p = m.spawn('hero'), mat = () => p.held.r.grip.getObjectByProperty('isMesh', true).material;
  p.hold('r', true, m.item('sword')); p.hold('l', true, m.item('sword', true));
  p.hold('r', true, m.item('shield'));                                   // the swing: the other shape
  assert.ok([...p.mats.values()].includes(p.held.l.grip.getObjectByProperty('isMesh', true).material), 'the other hand keeps its material');
  assert.deepEqual([m.entries.get('sword').users, m.entries.get('shield').users], [1, 1]);
  p.hold('r', true, m.item('sword'));                                    // and back
  assert.ok([...p.mats.values()].includes(mat()));
  assert.deepEqual([m.entries.get('sword').users, m.entries.get('shield').users], [2, 0]);
  p.tint(1, 1, 1, 0.5); assert.equal(mat().transparent, true, 'and it is still tinted with the figure');
  p.dispose();
  assert.deepEqual([m.entries.get('sword').users, m.entries.get('shield').users], [0, 0]);
});

// #2287 (DEBT T488, 1): the renderer's swap, as far as it goes without a browser: which hand holds the shape in use, and until when.
test('the shape in use is in the swinging hand until the release, and the plain one after', () => {
  const side = () => 'r', swing = { loose: 10.5 };
  assert.equal(M.usedSide(swing, false, side), 'r');
  assert.equal(M.letGo(swing, 10.4), false); assert.equal(M.usedSide(swing, false, side), 'r', 'still drawn');
  assert.equal(M.letGo(swing, 10.5), true, 'at the release'); assert.equal(M.usedSide(swing, false, side), null);
  assert.equal(M.letGo(swing, 10.6), false, 'the hands are set again once, not every frame');
});

test('a swing with no release keeps its shape; none is held by a phone or once the swing is over', () => {
  const never = () => assert.fail('not asked'), swing = { loose: undefined };
  assert.equal(M.letGo(swing, 1e9), false); assert.equal(M.usedSide(swing, false, () => 'l'), 'l', 'a flail, a whip');
  assert.equal(M.usedSide(swing, true, never), null, 'a phone');
  assert.equal(M.usedSide(null, false, never), null, 'broken off or undone: the swing is gone'); assert.equal(M.letGo(null, 1), false);
});

test('the plain shape serves the other hand, and the swinging one while the shape in use has not come', () => {
  const both = (use) => (use ? 'drawn' : 'plain'), late = (use) => (use ? null : 'plain');
  assert.equal(M.handShape('r', 'r', both), 'drawn'); assert.equal(M.handShape('l', 'r', both), 'plain');
  assert.equal(M.handShape('r', null, both), 'plain'); assert.equal(M.handShape('r', 'r', late), 'plain');
});

test('a model\'s lines for named actions come with the sheet, and go with a later sheet that has none (#2423)', () => {
  const ref = 'e'.repeat(64), line = { ref, scale: 1, turn: 0, height: 0, clips: {}, speeds: {}, rig: null };
  const p = M.emptyPack();
  M.addSheet(p, { models: [{ ...line, actions: { claw: 'Claw' } }], rigs: [] });
  assert.deepEqual(p.models[ref].actions, { claw: 'Claw' });
  M.addSheet(p, { models: [line], rigs: [] });
  assert.equal(p.models[ref].actions, undefined);
});
