// A module whose heroes need a homebrew pack it carries begins with those heroes in a solo game as at a hosted table (#2182): the solo transport takes the
// module's packs into this browser and its game, as the table server takes them (tables.js, `addModule`). The page's own pack store lends them, as in the app.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, cpSync, rmSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createModuleFiles, moduleAssets } from '../../server/src/adventure-http.js';
import { createAssets } from '../../server/src/assets.js';
import { createTables } from '../../server/src/tables.js';

const here = dirname(fileURLToPath(import.meta.url)), tmp = mkdtempSync(join(tmpdir(), 'solomodulepacks-'));
cpSync(join(here, '../../rules/src'), join(tmp, 'shared'), { recursive: true });
cpSync(join(here, '..'), tmp, { recursive: true, filter: (p) => !/[\\/](vendor|test)$/.test(p) });
after(() => rmSync(tmp, { recursive: true, force: true }));

const mem = new Map(), rows = new Map();
globalThis.requestIdleCallback = (fn) => { fn(); return 0; };
globalThis.localStorage = { getItem: (k) => (mem.has(k) ? mem.get(k) : null), setItem: (k, v) => mem.set(k, String(v)), removeItem: (k) => mem.delete(k) };
// IndexedDB: a map per database, each transaction answered on the next turn.
globalThis.indexedDB = {
  open(name) {
    const req = {};
    setTimeout(() => {
      if (!rows.has(name)) rows.set(name, new Map());
      const m = rows.get(name);
      req.result = { createObjectStore() {}, transaction() {
        const tx = {};
        tx.objectStore = () => ({ get: (k) => ({ result: structuredClone(m.get(String(k))) }), getAll: () => ({ result: [...m.values()] }), put: (v, k) => { m.set(String(k ?? v.id), structuredClone(v)); return {}; }, delete: (k) => { m.delete(String(k)); return {}; } });
        setTimeout(() => tx.oncomplete?.(), 0);
        return tx;
      } };
      req.onupgradeneeded?.();
      req.onsuccess?.();
    }, 0);
    return req;
  },
};
const load = (f) => import(pathToFileURL(join(tmp, f)));
const T = await load('transport.js'), { createPackStore } = await load('packmanager.js');
const { lintAdventure, readAdventureJson } = await load('shared/adventure.js');
const { hashOf } = await load('shared/content/packs.js');
const { PREGEN_SHEETS } = await load('shared/content/index.js');

const SPELL = 'hb-gatehouse-cinder-lash';
const pack = (extra = {}) => ({ format: 'hextable-pack', v: 1, pack: { id: 'gatehouse', name: 'The gatehouse pack', version: 1, license: 'CC0, by the author', attribution: 'Written for a test.' },
  spells: [{ id: SPELL, name: 'Cinder Lash', source: 'homebrew:gatehouse', level: 1, school: 'evocation', classes: ['wizard'], time: 'action', range: 60, components: ['v', 's'], duration: 'instant',
    concentration: false, ritual: false, target: { creature: { count: 1 } }, effects: [{ save: 'dex', half: true, onFail: [{ damage: '3d6', type: 'fire' }] }], tier: 'auto', checked: false, text: 'A lash of embers.' }], ...extra });
// The example's mill made our own, carrying the pack, with one hero who knows its spell.
function made(id = 'gate-mill') {
  const r = readAdventureJson(readFileSync(join(here, '../../rules/test/fixtures/adventure-flooded-mill.json'), 'utf8'));
  const { manifest, data } = r.unpacked, p = pack();
  Object.assign(manifest.module, { id, title: 'Gate Mill', content: 'private', licence: { name: 'CC0-1.0', attribution: 'Written for a test.' } });
  manifest.needs.homebrew = [{ id: 'gatehouse', version: 1, hash: hashOf(p) }];
  data.homebrew = [p];
  data.pregens = [{ id: 'isolt', sheet: { ...structuredClone(PREGEN_SHEETS.wizard), name: 'Isolt', spells: [...PREGEN_SHEETS.wizard.spells, SPELL] } }];
  return { manifest, data, found: ['a-gate', 'a-oswin'], pictures: {} };
}
const heroes = (s) => Object.values(s.entities).filter((e) => e.side === 'party').map((e) => e.name);
// The solo page: its transport and its pack store, wired as packmanager.js `attach` wires them.
function page() {
  const t = T.localTransport(), seen = { errors: [], state: null };
  const store = createPackStore({ ask: (id) => t.packData(id), isDM: () => true });
  t.on.packs = (m) => store.packs(m); t.on.packData = (m) => store.packData(m);
  t.on.error = (e) => seen.errors.push(e); t.on.update = (s) => { seen.state = s; };
  t.start();
  return { t, store, seen };
}
const forget = () => { mem.clear(); rows.clear(); };

test('solo: a module added to the game brings its pack, and Begin makes its hero; a reload keeps both', async () => {
  forget();
  const a = page();
  const r = await a.t.addModule(made());
  assert.equal(r.ok, true, JSON.stringify(r.problems));
  assert.deepEqual(a.seen.state.packs.map((p) => p.id), ['gatehouse']);
  a.t.send({ type: 'stage', begin: r.alias, party: 'pregens' });
  assert.deepEqual(a.seen.errors, []);
  assert.deepEqual(heroes(a.seen.state), ['Isolt']);
  T.flushSaves(); a.store.clear();
  const b = page();
  assert.deepEqual(b.seen.state.packs.map((p) => p.id), ['gatehouse']);
  assert.deepEqual(heroes(b.seen.state), ['Isolt']);
  b.store.clear();
});

test('solo: another pack by that id in the browser refuses the module whole, as at a table', async () => {
  forget();
  const data = pack({ items: [] });
  mem.set(T.SOLO_PACKS_KEY, JSON.stringify([{ id: 'gatehouse', version: 1, hash: hashOf(data), data }]));
  const a = page(), before = mem.get(T.SOLO_PACKS_KEY);
  const r = await a.t.addModule(made());
  assert.equal(r.ok, false);
  assert.match(r.problems[0], /a pack of that id with other contents/);
  assert.equal(mem.get(T.SOLO_PACKS_KEY), before);
  assert.deepEqual(Object.keys(a.seen.state.campaign?.modules ?? {}), []);
  a.store.clear();
});

test('solo: a new game from the module with its heroes keeps the pack they need', async () => {
  forget();
  const read = made(), party = read.data.pregens.map((p) => ({ sheet: structuredClone(p.sheet) }));
  const r = await T.startFromModule(read, { party });
  assert.equal(r.ok, true, JSON.stringify(r.problems));
  const a = page();
  assert.deepEqual(a.seen.state.packs.map((p) => p.id), ['gatehouse']);
  assert.deepEqual(heroes(a.seen.state), ['Isolt']);
  assert.ok(Object.values(a.seen.state.entities).some((e) => e.name === 'Isolt' && e.spells.includes(SPELL)));
  a.store.clear();
});

// A pack of this browser beside the module's (#2185): the page's store has it installed while the module is checked and added.
const keepPack = (data) => mem.set(T.SOLO_PACKS_KEY, JSON.stringify([{ id: data.pack.id, version: data.pack.version, hash: hashOf(data), data }]));
const ember = () => JSON.parse(JSON.stringify(pack()).replaceAll('gatehouse', 'ember').replace('Cinder Lash', 'Ember Lash'));

for (const [name, mine, ids] of [['an unrelated pack', ember, ['ember', 'gatehouse']], ['the same pack', pack, ['gatehouse']]]) {
  test(`solo: with ${name} in the browser, the module is added and makes its hero`, async () => {
    forget();
    keepPack(mine());
    const a = page();
    assert.ok(a.store.installed(), 'the page has the pack installed');
    const r = await a.t.addModule(made());
    assert.equal(r.ok, true, JSON.stringify(r.problems));
    a.t.send({ type: 'stage', begin: r.alias, party: 'pregens' });
    assert.deepEqual(a.seen.errors, []);
    assert.deepEqual(a.seen.state.packs.map((p) => p.id), ids);
    assert.deepEqual(heroes(a.seen.state), ['Isolt']);
    a.store.clear();
  });
}

const party = () => made().data.pregens.map((p) => ({ sheet: structuredClone(p.sheet) }));
const records = () => structuredClone([...(rows.get('hextable-modules') ?? new Map()).values()]);
const SAVE = 'hextable.solo';

test('solo: starting again from a module whose pack was since updated is refused, and the record the saved game uses stays', async () => {
  forget();
  assert.equal((await T.startFromModule(made(), { party: party() })).ok, true);
  const a = page(), newer = pack(); newer.pack.version = 2;
  await a.t.packOp({ t: 'pack', op: 'update', pack: newer });
  T.flushSaves(); a.store.clear();
  const before = records();
  assert.equal(before.length, 1);
  const r = await T.startFromModule(made(), { party: party() });
  assert.equal(r.ok, false);
  assert.match(r.problems[0], /a pack of that id with other contents/);
  assert.deepEqual(records(), before);
});

test('solo: a start that fails later keeps the record that was there, as it was, and forgets one it made itself', async () => {
  forget();
  const fail = () => { throw new Error('No.'); };
  assert.equal((await T.startFromModule(made(), { party: party(), then: fail })).ok, false);
  assert.deepEqual(records(), []);
  assert.equal((await T.startFromModule(made(), { party: party() })).ok, true);
  const before = records();
  assert.equal((await T.startFromModule(made(), { party: party(), alias: 'another-name', then: fail })).ok, false);
  assert.deepEqual(records(), before);
});

test('solo: the packs are written when a window takes the new game, not before', async () => {
  forget();
  assert.equal((await T.startFromModule(made(), { party: party() })).ok, true);
  assert.equal(mem.get(T.SOLO_PACKS_KEY), undefined, 'a window that is refused the save has changed no packs');
  const a = page();
  assert.deepEqual(JSON.parse(mem.get(T.SOLO_PACKS_KEY)).map((p) => p.id), ['gatehouse']);
  assert.deepEqual(a.seen.errors, []);
  a.store.clear();
});

test('solo: packs that cannot be kept when the game is taken are said, and the saved game stays', async () => {
  for (const [spoil, words] of [
    [() => { const set = globalThis.localStorage.setItem; globalThis.localStorage.setItem = (k, v) => { if (k === T.SOLO_PACKS_KEY) throw new Error('full'); set(k, v); }; return () => { globalThis.localStorage.setItem = set; }; }, /could not keep the module's homebrew packs/],
    [() => { const data = pack({ items: [] }); mem.set(T.SOLO_PACKS_KEY, JSON.stringify([{ id: 'gatehouse', version: 1, hash: hashOf(data), data }])); return () => {}; }, /a pack of that id with other contents/],       // another window kept one meanwhile
  ]) {
    forget();
    const old = page(); old.t.send({ type: 'setHp', actor: 'fighter', hp: 3 }); T.flushSaves(); old.store.clear();
    assert.equal((await T.startFromModule(made(), { party: party() })).ok, true);
    const undo = spoil();
    const a = page();
    await new Promise((res) => setTimeout(res, 30));            // the first update waits for the saved timeline
    undo();
    assert.equal(a.seen.errors.length, 1, String(words));
    assert.match(a.seen.errors[0], words);
    assert.equal(a.seen.state.entities.fighter?.hp, 3, 'the saved game is the one played');
    assert.deepEqual(records(), [], 'the module made for the game that was not taken is forgotten');
    a.store.clear();
    assert.ok(mem.get(SAVE));
  }
});

test('hosted: the same module begins with its hero', () => {
  const dir = mkdtempSync(join(tmp, 'table-'));
  const assets = createAssets({ dir: join(dir, 'assets') });
  const tables = createTables({ seed: () => 5, moduleFiles: createModuleFiles({ dir }), moduleAssets: moduleAssets(() => assets) });
  const got = [], dm = tables.connect({ send: (m) => got.push(JSON.parse(JSON.stringify(m))) });
  dm.receive({ t: 'host', name: 'Dana' });
  const { code, token } = got.findLast((m) => m.t === 'welcome');
  const read = made(), unpacked = { manifest: read.manifest, data: read.data, found: read.found }, lint = lintAdventure(unpacked, { found: read.found });
  assert.deepEqual(lint.problems, []);
  const r = tables.addModule(code, token, { unpacked, read: { found: [], pictures: {} }, lint, hash: `sha256:${hashOf(unpacked)}` }, {});
  assert.equal(r.status, 201, JSON.stringify(r.body));
  dm.receive({ t: 'act', action: { type: 'stage', begin: 'gate-mill', party: 'pregens' } });
  assert.equal(got.find((m) => m.t === 'error'), undefined);
  assert.deepEqual(heroes(tables.get(code).state), ['Isolt']);
});
