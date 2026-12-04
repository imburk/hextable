// My tables (dm-desks.md, step 3): the list's words, the desk key's way through the transport, and that the key never reaches a report.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, cpSync, rmSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { deskRow, deskRows, deskNote, deskSays, deskRefusal, DESK_WORDS, pairCodeText, cleanPairCode, pairLeft, deviceLabel, deviceRow, deviceRows, cleanSeatCode, devicesNote, REMOVED_NOTE, rescueRows, seatCodeText, seatLeft, seatSays, SEAT_BAD } from '../startflow.js';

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

// ---- devices (dm-desks.md, step 4) ----
test('a pairing code is read as 3 and 3 digits, typed with anything between, and counted down from when it arrived', () => {
  assert.equal(pairCodeText('123456789'), '123 456 789'); assert.equal(pairCodeText('12'), '12'); assert.equal(pairCodeText(undefined), '');
  assert.equal(cleanPairCode(' 123-456 789 0'), '123456789'); assert.equal(cleanPairCode('ab'), ''); assert.equal(cleanPairCode(null), '');
  assert.equal(pairLeft(NOW, NOW), '5:00'); assert.equal(pairLeft(NOW, NOW + 61_000), '3:59'); assert.equal(pairLeft(NOW, NOW + 5 * 60_000), ''); assert.equal(pairLeft(NOW, NOW + 9e9), '');
});

test('this device is named from the browser\'s words, and never by an address', () => {
  assert.equal(deviceLabel('Mozilla/5.0 (iPhone; CPU iPhone OS 17_0) AppleWebKit Version/17.0 Mobile/15E148 Safari/604.1'), 'Safari on a phone');
  assert.equal(deviceLabel('Mozilla/5.0 (X11; Linux x86_64; rv:120.0) Gecko/20100101 Firefox/120.0'), 'Firefox on a computer');
  assert.equal(deviceLabel('Mozilla/5.0 (iPad; CPU OS 17_0) AppleWebKit Version/17.0 Mobile Safari/604.1'), 'Safari on a tablet');
  assert.equal(deviceLabel('Mozilla/5.0 (Linux; Android 14; Pixel 8) Chrome/120.0 Mobile Safari/537.36'), 'Chrome on a phone');
  assert.equal(deviceLabel(''), 'A browser on a computer');
});

test('a device row says when it was added and last seen, how, and which is this one', () => {
  const r = deviceRow({ id: 'x', label: 'Phone', added: NOW - 2 * 86400_000, seen: NOW - 5 * 60_000, via: 'pairing code', current: true }, NOW);
  assert.equal(r.when, 'Added 2 days ago, last seen 5 minutes ago'); assert.equal(r.current, true); assert.match(r.text, /this device/);
  assert.match(deviceRow({ id: 'y', label: '', added: NOW, seen: 0, via: 'desk rescue' }, NOW).when, /^Added just now with the rescue code, not seen since$/);
  assert.deepEqual(deviceRows([null, { label: 'no id' }, { id: 'a', label: 'A' }], NOW).map((x) => x.id), ['a']); assert.deepEqual(deviceRows(undefined), []);
  assert.equal(deskSays('That pairing code did not work.'), 'That pairing code did not work.'); assert.equal(deskSays('A pairing code could not be made.'), 'A pairing code could not be made.');
});

test('the device calls: the key goes in each frame of a signed-in device and in none of a new one; keys that come back are kept, not handed on', async () => {
  await world(async () => {
    const { askPair, usePair, askDevices, signOutOthers, deskKey } = await load('transport.js');
    const { deskKeeper } = await load('windowseat.js');
    const NEW = 'n'.repeat(43), NEXT = 'x'.repeat(43);
    // a new device has no key; the pair frame carries none, and the key it is given is kept
    const u = usePair('123456', 'Safari on a phone'); await tick();
    const w0 = FakeWS.all.at(-1); assert.deepEqual(w0.sent, [{ t: 'pairUse', code: '123456', label: 'Safari on a phone' }]); assert.equal(w0.url, 'ws://x.test/ws');
    w0.say({ t: 'paired', key: NEW });
    assert.deepEqual(await u, {}, 'the answer carries no key'); assert.equal(deskKey.has(), true); assert.equal(deskKeeper().get(), NEW);
    // refused: one sentence, nothing kept
    deskKey.clear();
    const bad = usePair('000000', 'x'); await tick(); FakeWS.all.at(-1).say({ t: 'error', error: 'That pairing code did not work.' });
    await assert.rejects(bad, { error: 'That pairing code did not work.' }); assert.equal(deskKey.has(), false);
    // a key that is not a key is not kept
    const odd = usePair('123456', 'x'); await tick(); FakeWS.all.at(-1).say({ t: 'paired', key: 'short' });
    await assert.rejects(odd, { error: /could not be reached/ }); assert.equal(deskKey.has(), false);
    // a signed-in device
    deskKeeper().set(NEW);
    const p = askPair(); await tick(); const w1 = FakeWS.all.at(-1); assert.deepEqual(w1.sent, [{ t: 'pair', key: NEW }]);
    w1.say({ t: 'pair', code: '482913', expires: 5 }); assert.deepEqual(await p, { code: '482913', expires: 5 });
    const d = askDevices(); await tick(); const w2 = FakeWS.all.at(-1); assert.deepEqual(w2.sent, [{ t: 'devices', key: NEW }]);
    w2.say({ t: 'devices', devices: [{ id: 'a', label: 'Phone', current: true }] }); assert.equal((await d).devices.length, 1);
    const o = signOutOthers(); await tick(); const w3 = FakeWS.all.at(-1); assert.deepEqual(w3.sent, [{ t: 'signOut', key: NEW }]);
    w3.say({ t: 'signedOut', removed: 2, key: NEXT });
    assert.deepEqual(await o, { removed: 2 }); assert.equal(deskKeeper().get(), NEXT, 'the replacement desk key is kept');
    for (const w of FakeWS.all) assert.equal(w.readyState, 3, 'each socket is closed again');
    deskKey.clear();
    await assert.rejects(askPair(), { error: '' }, 'no key, no frame');
  });
});

test('the page reads no key and shows a code only on the screen that asked', () => {
  const app = read('app.js'), start = read('startflow.js');
  assert.doesNotMatch(app, /deskKey\.get|\.deskKey|desk\.get/); assert.doesNotMatch(start, /deskKey|hextable\.desk/);
  const t = read('transport.js'); for (const f of ['askPair', 'usePair', 'askDevices', 'signOutOthers']) assert.match(t, new RegExp(`export const ${f} =`));
  assert.doesNotMatch(t.slice(t.indexOf('function oneShot'), t.indexOf('// A DM opens one of')), /console\./);
});

// ---- seat codes (dm-desks.md, step 5) ----
test('a seat code is typed in any case, with spaces or a dash, and read as 2, 4 and 4', () => {
  assert.equal(cleanSeatCode(' ab-cdef gh '), 'ABCDEFGH'); assert.equal(cleanSeatCode('abcdefghjkm'), 'ABCDEFGHJK'); assert.equal(cleanSeatCode(null), '');
  assert.equal(seatCodeText('abcdefghjk'), 'AB CDEF GHJK'); assert.equal(seatCodeText('ab cdef g'), 'AB CDEF G'); assert.equal(seatCodeText('abc'), 'AB C'); assert.equal(seatCodeText('ab'), 'AB');
  assert.equal(seatLeft(NOW + 23 * 3600_000 + 1000, NOW), 'about 24 hours'); assert.equal(seatLeft(NOW + 30 * 60_000, NOW), 'under an hour'); assert.equal(seatLeft(NOW, NOW), '');
  assert.equal(seatSays(SEAT_BAD), SEAT_BAD); assert.match(seatSays('Too many requests. Wait.'), /Too many requests/); assert.match(seatSays('<b>odd</b>'), /could not be used/);
});

test('"I have a seat code" sends the table code and the seat code, and the welcome becomes an ordinary seat', async () => {
  await world(async () => {
    const { serverTransport, savedSession } = await load('transport.js');
    const t = serverTransport({ t: 'reseat', code: 'ABC234', reseat: 'ABCDEFGHJK' }); const errors = []; let you = null;
    t.on.error = (m, e) => errors.push([m, e]); t.on.welcome = (y) => { you = y; }; t.on.update = () => {}; t.start(); await tick();
    const w = FakeWS.all[0]; assert.deepEqual(w.sent, [{ t: 'reseat', code: 'ABC234', reseat: 'ABCDEFGHJK' }]);
    w.say({ t: 'welcome', role: 'player', userId: 'u1', name: 'Pat', code: 'ABC234', token: 'newtok', approved: true });
    assert.equal(you.userId, 'u1'); assert.deepEqual(savedSession(), { code: 'ABC234', token: 'newtok', name: 'Pat' }, 'the new token is the one kept');
    t.close();
  });
});

test('a refused seat code is an error before any seat, and the DM asks for a code through the transport', async () => {
  await world(async () => {
    const { serverTransport } = await load('transport.js');
    const errors = [];
    const t = serverTransport({ t: 'reseat', code: 'ABC234', reseat: 'ABCDEFGHJK' }); t.on.error = (m, e) => errors.push([m, e]); t.start(); await tick();
    FakeWS.all[0].say({ t: 'error', error: SEAT_BAD }); assert.deepEqual(errors, [[SEAT_BAD, undefined]]); t.close();
    const d = serverTransport({ t: 'resume', code: 'ABC234', token: 'dmtok' }); d.on.error = () => {}; d.on.welcome = () => {}; d.on.update = () => {}; d.start(); await tick();
    const w = FakeWS.all.at(-1); w.say({ t: 'welcome', role: 'dm', userId: 'dm', name: 'Dana', code: 'ABC234', token: 'dmtok', approved: true });
    const ask = d.reseatCode('u1'); assert.deepEqual(w.sent.at(-1), { t: 'reseatCode', userId: 'u1' });
    w.say({ t: 'reseatCode', userId: 'u1', code: 'ABCDEFGHJK', expires: 99 }); assert.deepEqual(await ask, { userId: 'u1', code: 'ABCDEFGHJK', expires: 99 });
    const bad = d.reseatCode('zz'); w.say({ t: 'error', error: 'That player is not at the table.' }); await assert.rejects(bad, { error: 'That player is not at the table.' });
    d.close();
  });
});

test('the DM\'s seat codes are kept in memory only: not in storage, not in a report', () => {
  const app = read('app.js');
  assert.doesNotMatch(app, /(prefs|localStorage|sessionStorage)\.[a-z]+\([^)]*seatCodes/);
  assert.match(app, /const seatCodes = new Map\(\)/); assert.match(app, /seatCodes\.clear\(\)/);
  assert.doesNotMatch(read('transport.js'), /console\.[a-z]+\([^)]*(reseat|seat code)/i);
});

test('the answer to "Sign out other devices" is not overwritten when the device list is read again', () => {
  assert.equal(devicesNote(1, 'Signed out 1 other device. They need a new code to come back.'), 'Signed out 1 other device. They need a new code to come back.');
  assert.equal(devicesNote(1), 'This is the only device.'); assert.equal(devicesNote(2), '');
  const app = read('app.js');
  assert.match(app, /showDevices\(said\)/); assert.match(app, /deskMsg\(devicesNote\(rows\.length, keep\)\)/);
});

test('only another device that has its own id can be removed: not this one, not the first device', () => {
  const rows = deviceRows([{ id: 'desk', label: 'First device', current: false }, { id: 'abc123', label: 'Phone', current: false }, { id: 'me', label: 'Mine', current: true }], NOW);
  assert.deepEqual(rows.map((r) => r.removable), [false, true, false]);
  assert.equal(deviceRow({ label: 'x' }, NOW).removable, false);
  assert.match(REMOVED_NOTE, /Sign out other devices/);
});

test('rescue rows name a desk by its tables, and say so when it has none', () => {
  const rows = rescueRows([{ desk: 'd1', tables: [{ code: 'AAA111', name: 'Keep' }, { code: 'BBB222', name: null }], devices: 1 }, { desk: 'd2', tables: [], devices: 2 }, { desk: '' }, null, { tables: [] }]);
  assert.deepEqual(rows.map((r) => r.desk), ['d1', 'd2']);
  assert.equal(rows[0].label, 'Keep, Table BBB222'); assert.match(rows[1].label, /no tables/);
  assert.deepEqual(rescueRows(undefined), []);
  assert.equal(rescueRows([{ desk: 'd', tables: ['a', 'b', 'c', 'd'].map((n) => ({ code: n, name: n })) }])[0].label, 'a, b, c and 1 more');
});

test('the new refusals are said in the server\'s words, and the transport asks with the right frames and never shows a key', async () => {
  assert.equal(deskSays('That device could not be removed.'), DESK_WORDS.deviceBad);
  assert.equal(deskSays('That is not available here.'), DESK_WORDS.notHere);
  const t = await load('transport.js');
  const sent = [];
  const WS = class { constructor() { setTimeout(() => this.onopen?.(), 0); } send(m) { sent.push(JSON.parse(m)); const f = sent.at(-1); setTimeout(() => this.onmessage?.({ data: JSON.stringify(f.t === 'rescue' && f.ask ? { t: 'rescue', open: true } : f.t === 'removeDevice' ? { t: 'deviceRemoved' } : { t: 'error', error: 'x' }) }), 0); } close() {} };
  const where = { protocol: 'http:', host: 'x' };
  assert.equal(await t.rescueOpen({ WS, where }), true);
  assert.deepEqual(sent.at(-1), { t: 'rescue', ask: true });
  await assert.rejects(t.removeDevice('abc', { WS, where }));       // no key held: nothing is sent
  assert.equal(sent.length, 1);
});
