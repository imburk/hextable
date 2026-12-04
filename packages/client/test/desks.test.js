// My tables (dm-desks.md, step 3): the list's words, the desk key's way through the transport, and that the key never reaches a report.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, cpSync, rmSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { deskRow, deskRows, deskNote, deskSays, deskRefusal, DESK_WORDS } from '../startflow.js';

const read = (f) => readFileSync(new URL(`../${f}`, import.meta.url), 'utf8');
const NOW = Date.UTC(2026, 11, 4, 12, 0, 0);

// The client imports the rules as ./shared, so the transport tests lay the two side by side in a temporary folder (as packmanager.test.js does).
const here = dirname(fileURLToPath(import.meta.url)), tmp = mkdtempSync(join(tmpdir(), 'desks-'));
cpSync(join(here, '../../rules/src'), join(tmp, 'shared'), { recursive: true });
cpSync(join(here, '..'), tmp, { recursive: true, filter: (p) => !/[\\/](vendor|test)$/.test(p) });
test.after(() => rmSync(tmp, { recursive: true, force: true }));
const load = (f) => import(pathToFileURL(join(tmp, f)));

test('a row says the name, and whether the table is live or when it was last played', () => {
  assert.deepEqual(deskRow({ code: 'ABC123', name: "Wren's table", lastPlayed: NOW - 3 * 3600_000, online: false }, NOW), { code: 'ABC123', label: "Wren's table", when: 'Played 3 hours ago', live: false, text: "Wren's table, played 3 hours ago" });
  assert.equal(deskRow({ code: 'ABC123', name: 'Keep', lastPlayed: NOW - 60_000, online: true }, NOW).when, 'Live now');
  assert.equal(deskRow({ code: 'ABC123', name: 'Keep', lastPlayed: NOW - 10_000, online: false }, NOW).when, 'Played just now');
  assert.equal(deskRow({ code: 'ZZZ999', name: 'Keep', lastPlayed: NOW - 2 * 86400_000, online: false }, NOW).when, 'Played 2 days ago');
});

test('an archived table has no name and no time: it is still a row, in plain words', () => {
  const r = deskRow({ code: 'OLD111', name: null, lastPlayed: null, online: false }, NOW);
  assert.equal(r.label, 'Table OLD111'); assert.equal(r.when, 'Saved, not played lately'); assert.equal(r.live, false);
});

test('the list keeps the server\'s order, drops what is not a table, and says so when empty', () => {
  const rows = deskRows([{ code: 'B', name: 'b', online: false, lastPlayed: 1 }, null, { name: 'no code' }, { code: 'A', name: 'a', online: true, lastPlayed: 2 }], NOW);
  assert.deepEqual(rows.map((r) => r.code), ['B', 'A']);
  assert.equal(deskNote(rows), '');
  assert.match(deskNote([]), /No tables yet/); assert.deepEqual(deskRows(undefined), []);
});

test('refusals are said in the server\'s plain words; anything odd is said generally', () => {
  assert.equal(deskSays('That table is not on this desk.'), 'That table is not on this desk.');
  assert.equal(deskSays('DM desks are not available on this server.'), 'DM desks are not available on this server.');
  assert.equal(deskSays('Too many requests. Wait a moment and try again.'), 'Too many requests. Wait a moment and try again.');
  assert.equal(deskSays('Too many requests'), DESK_WORDS.busy);
  assert.match(deskSays('boom: stack trace'), /could not be reached/);
  assert.equal(deskRefusal(DESK_WORDS.badKey), 'forget'); assert.equal(deskRefusal(DESK_WORDS.off), 'silent'); assert.equal(deskRefusal(DESK_WORDS.busy), 'say');
});

// ---- the transport, with a socket that only records ----
const KEY = 'k'.repeat(43);
class FakeWS {
  static all = [];
  constructor(url) { this.url = url; this.sent = []; this.readyState = 1; FakeWS.all.push(this); queueMicrotask(() => this.onopen?.()); }
  send(m) { this.sent.push(JSON.parse(m)); }
  close() { this.readyState = 3; }
  say(o) { this.onmessage({ data: JSON.stringify(o) }); }
}
const mem = () => { const m = new Map(); return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => void m.set(k, String(v)), removeItem: (k) => void m.delete(k) }; };
async function world(fn) {
  const saved = Object.fromEntries(['WebSocket', 'localStorage', 'sessionStorage', 'location', 'window'].map((k) => [k, Object.getOwnPropertyDescriptor(globalThis, k)]));
  const set = (k, v) => Object.defineProperty(globalThis, k, { value: v, configurable: true, writable: true });
  set('WebSocket', FakeWS); set('localStorage', mem()); set('sessionStorage', mem()); set('location', { protocol: 'http:', host: 'x.test', search: '' }); set('window', { addEventListener() {}, removeEventListener() {} });
  FakeWS.all.length = 0;
  try { await fn(); } finally { for (const [k, d] of Object.entries(saved)) d ? Object.defineProperty(globalThis, k, d) : delete globalThis[k]; }
}
const tick = () => new Promise((r) => setTimeout(r, 0));

test('hosting with no key asks for none; the welcome\'s key is kept, and the next host sends it', async () => {
  await world(async () => {
    const { serverTransport, deskKey } = await load('transport.js');
    deskKey.clear();
    const t1 = serverTransport({ t: 'host', name: 'Wren' }); t1.on.error = () => {}; t1.on.welcome = () => {}; t1.on.update = () => {}; t1.start(); await tick();
    const w1 = FakeWS.all[0]; assert.equal(w1.sent[0].key, undefined);
    w1.say({ t: 'welcome', role: 'dm', userId: 'u', name: 'Wren', code: 'ABC123', token: 'tok', approved: true, desk: 'd1', deskKey: KEY });
    assert.equal(deskKey.has(), true);
    assert.equal(JSON.stringify(t1.you).includes(KEY), false, 'the key is not on the transport\'s public face');
    t1.close();
    const t2 = serverTransport({ t: 'host', name: 'Wren' }); t2.on.error = () => {}; t2.start(); await tick();
    assert.equal(FakeWS.all.at(-1).sent[0].key, KEY);
    t2.close(); deskKey.clear();
  });
});

test('resuming an old table with a key sends one claim; success is silent, failure is one quiet line', async () => {
  await world(async () => {
    const { serverTransport, deskKey } = await load('transport.js');
    const { deskKeeper } = await load('windowseat.js');
    deskKeeper().set(KEY);
    const notes = [], errors = [];
    const t = serverTransport({ t: 'resume', code: 'ABC123', token: 'tok' }); t.on.note = (m) => notes.push(m); t.on.error = (m) => errors.push(m); t.on.welcome = () => {}; t.start(); await tick();
    const w = FakeWS.all[0];
    w.say({ t: 'welcome', role: 'dm', userId: 'u', name: 'Wren', code: 'ABC123', token: 'tok', approved: true });
    assert.deepEqual(w.sent.filter((m) => m.t === 'claim'), [{ t: 'claim', code: 'ABC123', token: 'tok', key: KEY }]);
    w.say({ t: 'welcome', role: 'dm', userId: 'u', name: 'Wren', code: 'ABC123', token: 'tok', approved: true });
    assert.equal(w.sent.filter((m) => m.t === 'claim').length, 1, 'once');
    w.say({ t: 'error', error: 'That table could not be claimed.' });
    assert.deepEqual(notes, ['That table could not be claimed.']); assert.equal(errors.length, 0, 'not the page\'s ordinary error toast');
    t.close();
    // success says nothing; a player's welcome, or a table that already has a desk, sends nothing
    const t2 = serverTransport({ t: 'resume', code: 'ABC123', token: 'tok' }); t2.on.note = (m) => notes.push(m); t2.on.error = () => {}; t2.on.welcome = () => {}; t2.start(); await tick();
    const w2 = FakeWS.all.at(-1);
    w2.say({ t: 'welcome', role: 'dm', userId: 'u', name: 'W', code: 'ABC123', token: 'tok', approved: true, desk: 'd1' });
    assert.equal(w2.sent.filter((m) => m.t === 'claim').length, 0);
    t2.close();
    const t3 = serverTransport({ t: 'resume', code: 'ABC123', token: 'tp' }); t3.on.note = (m) => notes.push(m); t3.on.error = () => {}; t3.on.welcome = () => {}; t3.start(); await tick();
    const w3 = FakeWS.all.at(-1);
    w3.say({ t: 'welcome', role: 'player', userId: 'p', name: 'P', code: 'ABC123', token: 'tp', approved: true });
    assert.equal(w3.sent.filter((m) => m.t === 'claim').length, 0);
    t3.close(); deskKey.clear();
  });
});

test('askDesk sends the key in one desk frame on its own socket, and gives back the list or the refusal', async () => {
  await world(async () => {
    const { askDesk } = await load('transport.js');
    const { deskKeeper } = await load('windowseat.js');
    await assert.rejects(askDesk(), { error: '' });
    deskKeeper().set(KEY);
    const p = askDesk(); await tick();
    const w = FakeWS.all.at(-1); assert.deepEqual(w.sent, [{ t: 'desk', key: KEY }]); assert.equal(w.url, 'ws://x.test/ws', 'no key in the address');
    w.say({ t: 'desk', tables: [{ code: 'A', name: 'a', lastPlayed: 1, online: false }] });
    assert.deepEqual((await p).tables.map((x) => x.code), ['A']); assert.equal(w.readyState, 3, 'the socket is closed again');
    const q = askDesk(); await tick(); FakeWS.all.at(-1).say({ t: 'error', error: 'DM desks are not available on this server.' });
    await assert.rejects(q, { error: 'DM desks are not available on this server.', said: 'DM desks are not available on this server.' });
    const r = askDesk({ timeout: 20 }); await assert.rejects(r, { error: /could not be reached/ });
    deskKeeper().clear();
  });
});

test('the key has no way into a report, the page or an address: read from the sources', () => {
  const app = read('app.js'), transport = read('transport.js');
  const { deskKey } = { deskKey: transport.match(/export const deskKey = \{([^}]*)\}/)[1] };
  assert.doesNotMatch(deskKey, /get/, 'the page can ask whether a key is held, and forget it, but cannot read it');
  for (const f of ['feedback.js', 'errorreport.js', 'startflow.js', 'hostcard.js']) assert.doesNotMatch(read(f), /deskKey|hextable\.desk|openMessage/, `${f} does not touch the key`);
  assert.doesNotMatch(app, /deskKey\.get|\.deskKey|key\s*[:=]\s*desk/, 'app.js never reads the key');
  // the welcome's deskKey is read in the transport only, and not copied to t.you or to the page's on.welcome
  assert.match(transport, /desk\.set\(msg\.deskKey\)/); assert.doesNotMatch(transport, /t\.you = \{[^}]*deskKey/);
  const deskCode = transport.slice(transport.indexOf('const desk = deskKeeper()'), transport.indexOf('// Online: a table server owns the state.') + 1) + transport.slice(transport.indexOf('export function serverTransport'));
  assert.doesNotMatch(deskCode, /console\./, 'no logging in the desk or table code');
});
