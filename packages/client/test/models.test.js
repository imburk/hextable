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
