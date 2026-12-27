// #1844 (model packs, M3b; docs/specs/model-packs.md, Decisions 2 and 4): the client of a hosted table. The files of a table come by HTTP with the token header (never in a
// URL), the DM's list and files go up one or two at a time with a bounded retry, and a file that could not be fetched is a pawn that is asked for again with the next sheet, three
// times at most. The page itself is `SMOKE_ONLY=modelhost npm run smoke`.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, cpSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url)), tmp = mkdtempSync(join(tmpdir(), 'modelhosted-'));
cpSync(join(here, '../../rules/src'), join(tmp, 'shared'), { recursive: true });
cpSync(join(here, '..'), tmp, { recursive: true, filter: (p) => !/[\\/]test$/.test(p) });
after(() => rmSync(tmp, { recursive: true, force: true }));
globalThis.localStorage = { getItem: () => null, setItem() {}, removeItem() {} };
const T = await import(pathToFileURL(join(tmp, 'transport.js')));
const P = await import(pathToFileURL(join(tmp, 'modelpanel.js')));
const M = await import(pathToFileURL(join(tmp, 'models.js')));
const hex = (c) => c.repeat(64);

// ---- the HTTP client ----
const reply = (status, body, headers = {}) => ({ ok: status >= 200 && status < 300, status, headers: { get: (k) => headers[k.toLowerCase()] ?? null }, json: async () => body, arrayBuffer: async () => body });
import { createHash } from 'node:crypto';
const shaOf = (u8) => createHash('sha256').update(u8).digest('hex');
test('a file is asked for by its hash with the token in a header and never in the address; a refusal throws', async () => {
  const seen = [], body = new Uint8Array(8).fill(3), sha = shaOf(body);
  const c = T.modelpackClient(() => ({ code: 'ABC234', token: 'tok' }), async (url, init) => { seen.push([url, init]); return reply(200, body.buffer.slice(0)); });
  const bytes = await c.file(sha);
  assert.equal(bytes.byteLength, 8);
  assert.equal(seen[0][0], `./modelpack/ABC234/${sha}`);
  assert.deepEqual(seen[0][1].headers, { 'x-hextable-token': 'tok' });
  assert.ok(!seen[0][0].includes('tok'), 'the token is not in the address');
  const no = T.modelpackClient(() => ({ code: 'ABC234', token: 'tok' }), async () => reply(404, {}));
  await assert.rejects(no.file(hex('a')), /404/);
  await assert.rejects(c.file('../../etc/passwd'), /No table/, 'only a 64-letter hash is ever put in an address');
  const none = T.modelpackClient(() => null, async () => assert.fail('nothing is asked with no seat'));
  await assert.rejects(none.file(hex('a')));
  assert.deepEqual(await none.list(), { status: 0, body: { error: 'This window is not seated at a table.' } });
  const big = T.modelpackClient(() => ({ code: 'ABC234', token: 'tok' }), async () => reply(200, new ArrayBuffer(10), { 'content-length': String(T.MODEL_FILE_MOST + 1) }));
  await assert.rejects(big.file(hex('a')), /larger/);
});
test('bytes that are not those of the name asked for are refused', async () => {
  const body = new Uint8Array(8).fill(3);
  const c = T.modelpackClient(() => ({ code: 'ABC234', token: 'tok' }), async () => reply(200, body.buffer.slice(0)));
  await assert.rejects(c.file(hex('a')), /not the one that was asked for/);
  assert.equal((await c.file(shaOf(body))).byteLength, 8, 'and the right bytes pass');
});
test('a body with no Content-Length is read only up to the cap, and the rest is dropped', async () => {
  let reads = 0, cancelled = false;
  const chunk = new Uint8Array(1024 * 1024);
  const stream = { getReader: () => ({ read: async () => { reads++; if (reads > 100) assert.fail('read far past the cap'); return { done: false, value: chunk }; }, cancel: async () => { cancelled = true; } }) };
  const c = T.modelpackClient(() => ({ code: 'ABC234', token: 'tok' }), async () => ({ ok: true, status: 200, headers: { get: () => null }, body: stream }));
  await assert.rejects(c.file(hex('a')), /larger/);
  assert.ok(reads <= 5 && cancelled, `stopped at the cap after ${reads} reads of 1 MB, and cancelled the rest`);
});
test('the DM\'s calls say what they are: the list as JSON, a file as GLB, and a lost connection is status 0, never a throw', async () => {
  const seen = [];
  const c = T.modelpackClient(() => ({ code: 'ABC234', token: 'tok' }), async (url, init) => { seen.push([url, init.method, init.headers['content-type'], init.body]); return reply(200, { held: [] }); });
  await c.putList({ a: 1 }); await c.putFile(hex('b'), new Uint8Array(3)); await c.remove(); await c.list();
  assert.deepEqual(seen.map((s) => s.slice(0, 3)), [['./modelpack/ABC234', 'PUT', 'application/json'], [`./modelpack/ABC234/${hex('b')}`, 'PUT', 'model/gltf-binary'], ['./modelpack/ABC234', 'DELETE', undefined], ['./modelpack/ABC234', 'GET', undefined]]);
  assert.equal(seen[0][3], '{"a":1}');
  const down = T.modelpackClient(() => ({ code: 'ABC234', token: 'tok' }), async () => { throw new TypeError('offline'); });
  assert.equal((await down.putFile(hex('b'), new Uint8Array(1))).status, 0);
});

// ---- the upload loop ----
const manifest = { id: 'p', name: 'Pack', version: 1 };
const harness = ({ refs, held = [], files = {}, put = () => ({ status: 201, body: {} }), there = { status: 404, body: {} }, manifestHere = manifest } = {}) => {
  const log = { puts: [], lists: 0, peak: 0, now: 0, sleeps: [], changes: [] };
  const client = {
    async list() { return there; },
    async putList(m) { log.lists++; return { status: 200, body: { held } }; },
    async putFile(sha, bytes) { log.now++; log.peak = Math.max(log.peak, log.now); await new Promise((r) => setImmediate(r)); log.now--; log.puts.push(sha); return put(sha, log.puts.length); },
  };
  const store = { manifest: async () => (manifestHere ? { manifest: manifestHere, hash: 'h1' } : null), file: async (sha) => (sha in files && files[sha] === null ? null : new Uint8Array(4)) };
  const up = P.uploader({ client, store, refs: () => new Set(refs), hashOf: () => 'h1', sleep: async (ms) => { log.sleeps.push(ms); }, onChange: (s) => log.changes.push(s) });
  return { up, log };
};
const idle = async (up) => { for (let i = 0; i < 200 && up.status().busy; i++) await new Promise((r) => setImmediate(r)); };

test('the list goes up, then the files the table lacks for the creatures in play, two at a time at most; a file it holds is not sent', async () => {
  const { up, log } = harness({ refs: [hex('1'), hex('2'), hex('3'), hex('4'), hex('5')], held: [hex('3')] });
  up.sync({});
  assert.equal(await up.publish(), true);
  up.sync({});
  await idle(up);
  assert.equal(log.lists, 1);
  assert.deepEqual(log.puts.sort(), [hex('1'), hex('2'), hex('4'), hex('5')], 'what the table lacks, and not the file it holds');
  assert.ok(log.peak <= 2 && log.peak >= 1, `at most two at once (${log.peak})`);
  const st = up.status();
  assert.equal(st.busy, false); assert.equal(st.published, true); assert.deepEqual(st.failed, []); assert.equal(st.sent, 4);
  assert.equal(P.uploadWords(st), 'The table has the models for the creatures in play.');
  assert.ok(log.changes.some((s) => s.busy && /Sending models to the table: \d+ sent, \d+ to go\./.test(P.uploadWords(s))), 'progress is said in plain words');
  // A creature put in play later: only its file goes.
  const more = harness({ refs: [hex('1')], held: [hex('1')] });
  await more.up.publish(); more.up.sync({}); await idle(more.up);
  assert.deepEqual(more.log.puts, [], 'nothing to send');
});

test('a list the table already holds is not sent again, and its held files are learned', async () => {
  const { up, log } = harness({ refs: [hex('1')], there: { status: 200, body: { manifest, held: [hex('1')] } } });
  up.sync({}); assert.equal(await up.publish(), true); await idle(up);
  assert.equal(log.lists, 0); assert.deepEqual(log.puts, []);
});

test('a failure that may pass is tried again twice, later each time, and then given up with its reason; Try again starts it afresh; nothing loops', async () => {
  let fail = true;
  const { up, log } = harness({ refs: [hex('1')], put: () => (fail ? { status: 0, body: { error: 'The table could not be reached.' } } : { status: 201, body: {} }) });
  up.sync({}); await up.publish(); await idle(up);
  assert.equal(log.puts.length, P.SEND_TRIES, 'three tries in all');
  assert.deepEqual(log.sleeps, [2000, 4000], 'a little later each time');
  const st = up.status();
  assert.equal(st.failed.length, 1);
  assert.match(P.uploadWords(st), /1 model could not be sent: The table could not be reached\./);
  up.sync({}); up.sync({}); await idle(up);
  assert.equal(log.puts.length, P.SEND_TRIES, 'a later update does not try a given-up file again');
  fail = false; up.retry(); await idle(up);
  assert.equal(log.puts.length, P.SEND_TRIES + 1); assert.deepEqual(up.status().failed, []);
});

test('a refusal that will not change is given up at once, in the table\'s own words', async () => {
  const { up, log } = harness({ refs: [hex('1'), hex('2')], put: (sha) => (sha === hex('1') ? { status: 413, body: { error: 'This table has no room left for model files (0 MB left).' } } : { status: 201, body: {} }) });
  up.sync({}); await up.publish(); await idle(up);
  assert.equal(log.puts.filter((s) => s === hex('1')).length, 1, 'no second try');
  assert.deepEqual(log.sleeps, []);
  assert.match(P.uploadWords(up.status()), /could not be sent: This table has no room left/);
  assert.deepEqual(up.status().failed.map((f) => f.sha), [hex('1')]);
});

test('a file this device no longer holds is said, not retried; a list the table refuses is said, and no file goes', async () => {
  const a = harness({ refs: [hex('1')], files: { [hex('1')]: null } });
  a.up.sync({}); await a.up.publish(); await idle(a.up);
  assert.deepEqual(a.log.puts, []); assert.match(P.uploadWords(a.up.status()), /no longer holds one of the files/);
  const refused = P.uploader({ client: { list: async () => ({ status: 404, body: {} }), putList: async () => ({ status: 422, body: { error: 'The list was refused. A model is missing.' } }), putFile: async () => assert.fail('no file goes after a refused list') }, store: { manifest: async () => ({ manifest, hash: 'h1' }), file: async () => new Uint8Array(1) }, refs: () => [hex('1')], hashOf: () => 'h1' });
  refused.sync({});
  assert.equal(await refused.publish(), false);
  assert.match(P.uploadWords(refused.status()), /did not take the pack's list. The list was refused/);
});

test('with no pack on this device, a pack the table holds is named, and nothing is sent; stopping drops everything', async () => {
  const { up, log } = harness({ refs: [hex('1')], manifestHere: null, there: { status: 200, body: { manifest: { name: 'Gloom', version: 3 }, held: [] } } });
  up.sync({}); assert.equal(await up.publish(), false); await idle(up);
  assert.deepEqual(up.status().remote, { name: 'Gloom', version: 3 }); assert.deepEqual(log.puts, []);
  up.stop();
  assert.equal(up.status().remote, null); assert.equal(up.status().published, false);
  const { up: u2, log: l2 } = harness({ refs: [hex('1'), hex('2')] });
  u2.sync({}); await u2.publish(); u2.stop(); await idle(u2);
  assert.ok(l2.puts.length <= 2, 'stopped: no more is started');
});

// ---- the loader ----
test('a file that could not be fetched is a pawn, asked for again with the next sheet, three times in all; a file the checks refused never is', () => {
  const pack = M.addSheet(M.emptyPack(), { models: [{ ref: hex('a'), clips: {}, speeds: {}, scale: 1, turn: 0, height: 0, rig: null }, { ref: hex('b'), clips: {}, speeds: {}, scale: 1, turn: 0, height: 0, rig: null }], rigs: [], by: {} });
  const m = new M.Models({}, pack, {}, {});
  m.entries.set(hex('a'), { state: 'failed', fetchFailed: true });
  m.entries.set(hex('b'), { state: 'failed', fetchFailed: false });
  for (let i = 0; i < 2; i++) { m.forgetFailed(); assert.ok(!m.entries.has(hex('a')), `try ${i + 2} is allowed`); assert.ok(m.entries.has(hex('b')), 'a refused file stays a pawn'); m.entries.set(hex('a'), { state: 'failed', fetchFailed: true }); }
  m.forgetFailed();
  assert.ok(m.entries.has(hex('a')), 'after three, it is not asked for again');
});

// ---- Remove or leaving while the list is on its way ----
test('a Remove (stop) while the pack is read, or the table asked, or the list sent, sends nothing more: a removed pack does not come back', async () => {
  for (const slow of ['manifest', 'list', 'putList']) {
    const calls = []; let release; const gate = new Promise((r) => { release = r; });
    const wait = (name, v) => (slow === name ? gate.then(() => v) : v);
    const up = P.uploader({
      client: { list: async () => { calls.push('list'); return wait('list', { status: 404, body: {} }); }, putList: async () => { calls.push('putList'); return wait('putList', { status: 200, body: { held: [] } }); }, putFile: async (sha) => { calls.push(`file ${sha}`); return { status: 201, body: {} }; } },
      store: { manifest: async () => wait('manifest', { manifest, hash: 'h1' }), file: async () => new Uint8Array(1) }, refs: () => [hex('1')], hashOf: () => 'h1',
    });
    up.sync({});
    const p = up.publish();
    await new Promise((r) => setImmediate(r));
    up.stop();
    release();
    assert.equal(await p, false, `${slow}: the publish gives up`);
    await new Promise((r) => setTimeout(r, 20));
    if (slow !== 'putList') assert.ok(!calls.includes('putList'), `${slow}: the list was not sent after the stop (${calls})`);
    assert.ok(!calls.some((c) => c.startsWith('file')), `${slow}: no file after the stop (${calls})`);
    assert.equal(up.status().published, false);
  }
});

// ---- the table's models put away ----
const fakeScene = (log, name) => ({ traverse(fn) { fn({ isMesh: true, geometry: { dispose: () => log.push(`geom ${name}`) }, material: { dispose: () => log.push(`mat ${name}`) } }); } });
test('putting a pack\'s models away frees every model held, stops the retries, and a load that fails afterwards says nothing', async () => {
  const log = [], done = [];
  let fail; const failing = new Promise((_, no) => { fail = no; });
  const pack = M.addSheet(M.emptyPack(), { models: [{ ref: hex('a'), clips: {}, speeds: {}, scale: 1, turn: 0, height: 0, rig: null }, { ref: hex('b'), clips: {}, speeds: {}, scale: 1, turn: 0, height: 0, rig: null }], rigs: [], by: {} });
  const m = new M.Models({}, pack, {}, { source: () => failing.catch((e) => { e.fetchFailed = true; throw e; }), onReady: (id, ok) => done.push([id, ok]) });
  m.entries.set(hex('r1'), { state: 'ready', bytes: 5, used: 1, users: 0, scene: fakeScene(log, 'r1') });
  m.entries.set(hex('r2'), { state: 'ready', bytes: 5, used: 2, users: 1, scene: fakeScene(log, 'r2') });
  m.want(hex('a'));
  const e = m.entries.get(hex('a'));
  m.entries.set(hex('f'), { state: 'failed', fetchFailed: true });
  m.dispose();
  assert.deepEqual(log.sort(), ['geom r1', 'geom r2', 'mat r1', 'mat r2'], 'each model that was ready is freed, in use or not (its creatures were put away first)');
  assert.equal(m.entries.size, 0);
  fail(new Error('the table did not give the file (404)'));
  await new Promise((r) => setTimeout(r, 50));
  assert.deepEqual(done, [], 'a load that ends after the models were put away says nothing');
  assert.ok(e && !m.entries.has(hex('a')) && !(m.timers?.size), 'and sets no retry');
});

test('after the quick tries, a file that could not be fetched is asked for again when it is next wanted: once a minute at most, ten times in all; one the checks refused never', async () => {
  let t = 0; const asked = [];
  const pack = M.addSheet(M.emptyPack(), { models: [{ ref: hex('a'), clips: {}, speeds: {}, scale: 1, turn: 0, height: 0, rig: null }, { ref: hex('b'), clips: {}, speeds: {}, scale: 1, turn: 0, height: 0, rig: null }], rigs: [], by: {} });
  const m = new M.Models({}, pack, {}, { now: () => t, source: async (f) => { asked.push(f); const e = new Error('nope'); e.fetchFailed = true; throw e; } });
  m.tries = new Map([[hex('a'), 2], [hex('b'), 2]]);
  m.entries.set(hex('a'), { state: 'failed', fetchFailed: true, failedAt: 0 });
  m.entries.set(hex('b'), { state: 'failed', fetchFailed: false, failedAt: 0 });
  const settle = () => new Promise((r) => setTimeout(r, 30));
  t = 30000; m.want(hex('a')); m.want(hex('b')); await settle();
  assert.deepEqual(asked, [], 'not before a minute has passed');
  for (let i = 1; i <= 12; i++) {
    t = i * 61000; m.want(hex('a')); m.want(hex('b')); m.want(hex('a')); await settle();
  }
  assert.equal(asked.filter((f) => f === hex('a')).length, 10, 'ten in all, once for each minute');
  assert.equal(asked.filter((f) => f === hex('b')).length, 0, 'a file the checks refused is never asked for again');
  m.dispose();
});

// ---- join, then load (#2237): the sheet comes before the files, and the table is at rest ----
const { SWORD, TORCH, RIG } = await import('../../server/test/modelpack-fixtures.js');
const THREE = await import(pathToFileURL(join(tmp, 'vendor/three/three.module.js')));
const line = (ref, more = {}) => ({ ref, clips: {}, speeds: {}, scale: 1, turn: 0, height: 0, rig: null, ...more });
// A table that holds a file only from the second `from` on (`files`: hash -> { bytes, from }), a clock the test turns, and the renderer's part: what is drawn is wanted again
// whenever `onReady` says so, and at no other time (no update comes, and no new sheet).
async function atRest(t, files, sheet, draw) {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 1000 });
  const asked = [], start = Date.now(), seconds = () => (Date.now() - start) / 1000;
  const m = new M.Models(THREE, M.addSheet(M.emptyPack(), sheet), {}, {
    now: () => Date.now(), onReady: () => draw(m),
    source: async (ref) => {
      asked.push([ref, seconds()]);
      const f = files[ref];
      if (!f || seconds() < f.from) throw Object.assign(new Error('The table did not give the file (404).'), { fetchFailed: true });
      return f.bytes.buffer.slice(f.bytes.byteOffset, f.bytes.byteOffset + f.bytes.byteLength);
    },
  });
  const settle = async () => { for (let i = 0; i < 40; i++) await new Promise((r) => setImmediate(r)); };
  // A load ends over real turns (the loader's imports, the parse), so wait for it rather than count turns.
  const until = async (secs) => {
    while (seconds() < secs) {
      t.mock.timers.tick(500);
      await settle();
      for (let i = 0; i < 2000 && ([...m.entries.values()].some((e) => e.state === 'loading' || e.movesBusy)); i++) await new Promise((r) => setImmediate(r));
    }
  };
  draw(m);
  await settle();
  return { m, asked, until, of: (ref) => asked.filter((a) => a[0] === ref).map((a) => a[1]) };
}

test('join, then load: a file the DM is still sending is asked for until the table has it, with no update and no new sheet; one that is truly missing stops being asked for (#2237)', async (t) => {
  const sword = shaOf(SWORD), gone = hex('9');
  const drawn = (m) => { m.want(sword); m.want(gone); };
  const { m, of, until } = await atRest(t, { [sword]: { bytes: SWORD, from: 40 } }, { models: [line(sword), line(gone)], rigs: [], by: {} }, drawn);
  await until(20);
  assert.equal(m.state(sword), 'failed', 'the table does not hold it yet');
  await until(100);
  assert.equal(m.state(sword), 'ready', `the upload ended at 40 s: ${of(sword)}`);
  const n = of(sword).length;
  await until(900);
  assert.equal(of(sword).length, n, 'a file that has come is not asked for again');
  const all = of(gone);
  assert.ok(all.length >= 10 && all.length <= 16, `a bounded number of asks: ${all}`);
  assert.ok(all.at(-1) >= 300 && all.at(-1) <= 800, `for some minutes, and then never: ${all}`);
  await until(2000);
  drawn(m);
  await until(2200);
  assert.equal(of(gone).length, all.length, 'no more, even when it is drawn again');
  assert.ok(!(m.timers?.size), 'and no timer is left');
  m.dispose();
});

test('a weapon carried but not yet held (asked for ahead) and a second file of clips (`moves`) come the same way (#2237)', async (t) => {
  const sword = shaOf(SWORD), rig = shaOf(RIG), body = shaOf(TORCH);
  const files = { [body]: { bytes: TORCH, from: 0 }, [sword]: { bytes: SWORD, from: 40 }, [rig]: { bytes: RIG, from: 40 } };
  const sheet = { models: [line(body, { moves: 0 }), line(sword)], rigs: [rig], by: {} };
  const { m, of, until } = await atRest(t, files, sheet, (x) => { x.want(body); x.ahead(sword); });
  await until(200);
  assert.equal(m.state(sword), 'ready', `asked ahead: ${of(sword)}`);
  assert.equal(m.entries.get(body).moves, rig, `the moves: ${of(rig)}`);
  m.dispose();
});
