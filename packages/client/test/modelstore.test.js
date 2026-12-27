// The DM's model store (docs/specs/model-packs.md, Decision 2, stage M2a): a pack loaded from a zip made here from the shipped CC0 files, each file checked by
// lintGlb before it is kept, a refused file left out and named, a full or missing storage answered in words, Remove, and the files read back by hash.
// The IndexedDB itself needs a browser (`SMOKE_ONLY=models npm run smoke`); the store is run here over the in-memory backend it shares its calls with.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, cpSync, writeFileSync, rmSync, readFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createHash } from 'node:crypto';

const here = dirname(fileURLToPath(import.meta.url)), client = join(here, '..'), tmp = mkdtempSync(join(tmpdir(), 'modelstore-'));
cpSync(join(here, '../../rules/src'), join(tmp, 'shared'), { recursive: true });
for (const f of ['modelstore.js', 'modulezip.js']) cpSync(join(client, f), join(tmp, f));
mkdirSync(join(tmp, 'vendor'), { recursive: true });
cpSync(join(client, 'vendor/zip.js'), join(tmp, 'vendor/zip.js'), { recursive: true });
writeFileSync(join(tmp, 'package.json'), '{"type":"module"}');
after(() => rmSync(tmp, { recursive: true, force: true }));
const S = await import(pathToFileURL(join(tmp, 'modelstore.js')).href);
const Z = await import(pathToFileURL(join(tmp, 'modulezip.js')).href);

const shipped = (p) => new Uint8Array(readFileSync(join(here, '../../../assets/models', p)));
const KNIGHT = shipped('kaykit-adventurers/Knight.glb'), MAGE = shipped('kaykit-adventurers/Mage.glb'), RIG = shipped('kaykit-rig-medium/Rig_Medium.glb');
const BIG = shipped('quaternius-monsters/Big_Orc.glb');      // its atlas is outside the file (a `uri`): refused in a pack
const sha = (u8) => createHash('sha256').update(u8).digest('hex');
const PACK = { format: 'hextable-models', v: 1, id: 'test-pack', name: 'Test pack', version: 1, rigs: { medium: 'rig-medium.glb' },
  models: { knight: { file: 'knight.glb' }, mage: { file: 'mage.glb' }, orc: { file: 'orc.glb' } }, byId: { wolf: 'knight', ogre: 'orc' }, byType: { beast: 'mage' } };
const zipOf = (manifest, files) => Z.writeModelZip({ manifest, files });
const fresh = (opts) => S.modelStore({ backend: S.memoryBackend(opts), persist: false });

test('a pack loads from a zip: every file is checked, kept by its SHA-256, and the manifest carries the hashes', async () => {
  const store = fresh();
  assert.equal(await store.manifest(), null);
  const seen = [];
  const r = await store.load(await zipOf({ ...PACK, rigs: undefined, models: { knight: PACK.models.knight, mage: PACK.models.mage }, byId: { wolf: 'knight' }, byType: {} }, { 'knight.glb': KNIGHT, 'mage.glb': MAGE }), { onProgress: (p) => seen.push(p.name) });
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.deepEqual(r.kept.sort(), ['knight', 'mage']);
  assert.deepEqual(r.leftOut, []);
  assert.equal(r.files, 2);
  assert.deepEqual(seen.sort(), ['knight.glb', 'mage.glb']);
  const m = await store.manifest();
  assert.equal(m.manifest.models.knight.sha256, sha(KNIGHT));
  assert.equal(m.hash, r.hash);
  assert.deepEqual(Buffer.from(await store.file(sha(KNIGHT))), Buffer.from(KNIGHT));
  assert.equal((await store.report()).name, 'Test pack');
  assert.equal(await store.file('0'.repeat(64)), null, 'a hash it does not hold');
  assert.equal(await store.file('../manifest'), null, 'only a hash is a file name');
});

test('a file lintGlb refuses is left out and named, and its creature stays on the theme or the pawn', async () => {
  const store = fresh();
  const r = await store.load(await zipOf(PACK, { 'knight.glb': KNIGHT, 'mage.glb': MAGE, 'orc.glb': BIG, 'rig-medium.glb': RIG }));
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.deepEqual(r.kept.sort(), ['knight', 'mage']);
  assert.equal(r.leftOut.length, 1);
  assert.equal(r.leftOut[0].id, 'orc');
  assert.match(r.leftOut[0].why.join(' '), /separate file|inside it/);
  const m = (await store.manifest()).manifest;
  assert.equal(m.models.orc, undefined);
  assert.equal(m.byId.ogre, undefined, 'the line that named it goes with it');
  assert.equal(await store.file(sha(BIG)), null, 'a refused file is never kept');
});

test('a pack with no usable model, and a zip that is not a pack, change nothing that was loaded', async () => {
  const store = fresh();
  await store.load(await zipOf({ ...PACK, rigs: undefined, models: { knight: { file: 'knight.glb' } }, byId: {}, byType: {} }, { 'knight.glb': KNIGHT }));
  const before = await store.manifest();
  const none = await store.load(await zipOf({ ...PACK, rigs: undefined, models: { orc: { file: 'orc.glb' } }, byId: {}, byType: {} }, { 'orc.glb': BIG }));
  assert.equal(none.ok, false);
  assert.match(none.problems[0], /None of the pack's models/);
  const junk = await store.load(new Uint8Array([1, 2, 3, 4, 5]));
  assert.equal(junk.ok, false);
  assert.ok(junk.problems.length > 0);
  assert.deepEqual(await store.manifest(), before);
  assert.equal(await store.file(sha(KNIGHT)) !== null, true);
});

test('loading another pack replaces the first, and the files only the first used are dropped', async () => {
  const be = S.memoryBackend(), store = S.modelStore({ backend: be, persist: false });
  await store.load(await zipOf({ ...PACK, rigs: undefined, models: { knight: { file: 'knight.glb' } }, byId: {}, byType: {} }, { 'knight.glb': KNIGHT }));
  await store.load(await zipOf({ ...PACK, id: 'second', rigs: undefined, models: { mage: { file: 'mage.glb' } }, byId: {}, byType: {} }, { 'mage.glb': MAGE }));
  assert.deepEqual((await be.keys()).sort(), ['glb:' + sha(MAGE), 'manifest'].sort());
  assert.equal((await store.manifest()).manifest.id, 'second');
});

test('a full storage says so in words, keeps nothing of the new pack, and leaves the old one', async () => {
  const be = S.memoryBackend({ limit: KNIGHT.length + 10 }), store = S.modelStore({ backend: be, persist: false });
  await store.load(await zipOf({ ...PACK, rigs: undefined, models: { knight: { file: 'knight.glb' } }, byId: {}, byType: {} }, { 'knight.glb': KNIGHT }));
  const r = await store.load(await zipOf({ ...PACK, id: 'second', rigs: undefined, models: { mage: { file: 'mage.glb' } }, byId: {}, byType: {} }, { 'mage.glb': MAGE }));
  assert.equal(r.ok, false);
  assert.match(r.problems[0], /no room left/);
  assert.deepEqual((await be.keys()).sort(), ['glb:' + sha(KNIGHT), 'manifest'].sort());
  assert.equal((await store.manifest()).manifest.id, 'test-pack');
});

test('a browser with no storage says so in words and does not throw; the store reads as empty', async () => {
  const store = S.modelStore({ backend: S.idbBackend(undefined), persist: false });
  const r = await store.load(await zipOf({ ...PACK, rigs: undefined, models: { knight: { file: 'knight.glb' } }, byId: {}, byType: {} }, { 'knight.glb': KNIGHT }));
  assert.equal(r.ok, false);
  assert.match(r.problems[0], /will not keep model files/);
  assert.equal(await store.manifest(), null);
  assert.equal(await store.file(sha(KNIGHT)), null);
  assert.equal(await store.remove(), false);
});

test('Remove empties the store', async () => {
  const be = S.memoryBackend(), store = S.modelStore({ backend: be, persist: false });
  await store.load(await zipOf({ ...PACK, rigs: undefined, models: { knight: { file: 'knight.glb' } }, byId: {}, byType: {} }, { 'knight.glb': KNIGHT }));
  assert.equal(await store.remove(), true);
  assert.deepEqual(await be.keys(), []);
  assert.equal(await store.manifest(), null);
  assert.equal(await store.report(), null);
});

test('the record a saved table or an export names is the same hash as the server writes for the same pack (the list as the table stores it)', async () => {
  const { savedRecord } = await import(pathToFileURL(join(here, '../../server/src/modelfiles.js')).href);
  const store = fresh();
  const r = await store.load(await zipOf({ ...PACK, rigs: undefined, models: { knight: PACK.models.knight }, byId: { wolf: 'knight' }, byType: {} }, { 'knight.glb': KNIGHT }));
  assert.equal(r.ok, true, JSON.stringify(r));
  const m = await store.manifest();
  const stored = JSON.parse(JSON.stringify(m.manifest));       // what the table keeps: the list written as JSON and read back (modelfiles.js putManifest)
  const theirs = savedRecord(stored), mine = S.recordOf(m);
  assert.deepEqual(mine, { id: 'test-pack', name: 'Test pack', version: 1, hash: theirs.hash });
  assert.deepEqual(mine, theirs);
  assert.equal(S.recordOf(null), null);
  // another edition (a file changed) is another hash on both sides
  const other = fresh();
  await other.load(await zipOf({ ...PACK, rigs: undefined, models: { knight: { file: 'mage.glb' } }, byId: { wolf: 'knight' }, byType: {} }, { 'mage.glb': MAGE }));
  assert.notEqual(S.recordOf(await other.manifest()).hash, mine.hash);
});

// #2237: the DM's own pack is given longer to unpack than a module from anyone (the zip reader's 60 s), since the page draws while it loads.
test('a pack is unpacked under the store\'s own time limit, five minutes', async () => {
  let given = null;
  const store = S.modelStore({ backend: S.memoryBackend(), persist: false, readZip: async (file, opts) => { given = opts.timeLimitMs; return { ok: false, problems: ['stopped here'] }; } });
  await store.load(new Uint8Array(1));
  assert.equal(given, S.UNPACK_MS);
  assert.equal(S.UNPACK_MS, 300000);
});
