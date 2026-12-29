// The table connection's first join and its return after a drop (#2085), with a fake WebSocket: nothing here opens a socket.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, cpSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url)), tmp = mkdtempSync(join(tmpdir(), 'transport-'));
cpSync(join(here, '../../rules/src'), join(tmp, 'shared'), { recursive: true });
cpSync(join(here, '..'), tmp, { recursive: true, filter: (p) => !/[\\/](vendor|test)$/.test(p) });
after(() => rmSync(tmp, { recursive: true, force: true }));

const sockets = [];
class FakeWS {
  constructor() { this.readyState = 0; this.sent = []; sockets.push(this); }
  open() { this.readyState = 1; this.onopen?.(); }
  hear(msg) { this.onmessage?.({ data: JSON.stringify(msg) }); }
  send(text) { this.sent.push(JSON.parse(text)); }
  close() { if (this.readyState === 3) return; this.readyState = 3; queueMicrotask(() => this.onclose?.()); }
}
const mem = () => { const m = new Map(); return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k) }; };
for (const [k, v] of Object.entries({ WebSocket: FakeWS, localStorage: mem(), sessionStorage: mem(), location: { protocol: 'http:', host: 'x.test', search: '' }, window: { addEventListener() {}, removeEventListener() {} } })) Object.defineProperty(globalThis, k, { value: v, configurable: true, writable: true });
const { serverTransport, UNREACHED, UNANSWERED } = await import(pathToFileURL(join(tmp, 'transport.js')));
const { LINK } = await import(pathToFileURL(join(tmp, 'linkquality.js')));

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
// Short times, and no pings unless a test wants them: the same rules on a faster clock.
const cfg = { ...LINK, pingMs: 60000, answerMs: 80, joinMs: 1500, resumeMs: 2500 };
function connect(first, link = cfg) {
  sockets.length = 0;
  const errors = [], t = serverTransport(first, { link });
  t.on.error = (m) => errors.push(m); t.on.welcome = () => {}; t.on.update = () => {};
  t.start();
  return { t, errors };
}
const until = async (fn, ms = 4000) => { const end = Date.now() + ms; while (!fn()) { if (Date.now() > end) throw new Error(`timed out: ${fn}`); await sleep(10); } };
const welcome = (over = {}) => ({ t: 'welcome', role: 'player', userId: 'u1', name: 'Cal', code: 'ABC234', token: 'tok', approved: true, ...over });

test('a join that never opens is tried again, then told in words, and nothing more is tried', async () => {
  const { t, errors } = connect({ t: 'join', code: 'ABC234', name: 'Cal' });
  const seen = new Set();
  await until(() => { for (const s of sockets) if (!seen.has(s)) { seen.add(s); s.close(); } return errors.length; });
  assert.deepEqual(errors, [UNREACHED]);
  assert.ok(sockets.length >= 2, `retried (${sockets.length} sockets)`);
  const n = sockets.length;
  await sleep(300);
  assert.equal(sockets.length, n);
  t.close();
});

test('a join that was sent and not answered is not sent twice: the person is told', async () => {
  const { t, errors } = connect({ t: 'join', code: 'ABC234', name: 'Cal' });
  sockets[0].open();
  await until(() => errors.length);
  assert.deepEqual(errors, [UNANSWERED]);
  await sleep(300);
  assert.equal(sockets.length, 1);
  assert.equal(sockets[0].sent.filter((m) => m.t === 'join').length, 1);
  t.close();
});

test('a socket that never reports its close is still given up on, once', async () => {
  const { t, errors } = connect({ t: 'join', code: 'ABC234', name: 'Cal' });
  const sock = sockets[0];
  sock.close = () => {};                               // a dead network: the close is asked for and no event comes
  sock.open();
  const late = sock.onclose;
  await until(() => errors.length);
  assert.deepEqual(errors, [UNANSWERED]);
  assert.equal(sock.onclose, null);
  late();                                              // and one that was already on its way is not counted again
  await sleep(150);
  assert.deepEqual(errors, [UNANSWERED]);
  assert.equal(sockets.length, 1);
  t.close();
});

test('a rejoin that is cut before its answer is asked again, and a late welcome is taken', async () => {
  const { t, errors } = connect({ t: 'resume', code: 'ABC234', token: 'tok' });
  sockets[0].open(); sockets[0].close();
  await until(() => sockets.length === 2);
  sockets[1].open(); sockets[1].hear(welcome());
  await sleep(150);                                    // past answerMs: a welcomed socket is left alone
  assert.equal(sockets[1].readyState, 1);
  assert.deepEqual(errors, []);
  t.close();
});

test('a table that refuses says it once, in its own words', async () => {
  const { t, errors } = connect({ t: 'join', code: 'ZZZZZZ', name: 'Cal' });
  sockets[0].open(); sockets[0].hear({ t: 'error', error: 'No table has that code.' }); sockets[0].close();
  await sleep(300);
  assert.deepEqual(errors, ['No table has that code.']);
  assert.equal(sockets.length, 1);
  t.close();
});

test('closing while a retry waits opens nothing and says nothing', async () => {
  const { t, errors } = connect({ t: 'join', code: 'ABC234', name: 'Cal' });
  sockets[0].close();
  await sleep(0);
  t.close();
  await sleep(700);
  assert.equal(sockets.length, 1);
  assert.deepEqual(errors, []);
});

test('back after a drop the link is good at the welcome, and the table is told at once', async () => {
  const { t, errors } = connect({ t: 'join', code: 'ABC234', name: 'Cal' }, { ...cfg, pingMs: 20, pongMs: 15 });
  sockets[0].open(); sockets[0].hear(welcome());
  sockets[0].close();
  await until(() => t.link.state === 'lost' && sockets.length === 2);
  sockets[1].open(); sockets[1].hear(welcome());
  assert.equal(t.link.state, 'good');
  assert.deepEqual(sockets[1].sent.filter((m) => m.t === 'link'), [{ t: 'link', state: 'good' }]);
  assert.deepEqual(errors, []);
  t.close();
});

test('the DM\'s heartbeat makes a player whose own timers are slow report again', async () => {
  const { t } = connect({ t: 'join', code: 'ABC234', name: 'Cal' }, { ...cfg, reportMs: 20, heartbeatMs: 100 });
  sockets[0].open(); sockets[0].hear(welcome());
  const reports = () => sockets[0].sent.filter((m) => m.t === 'link').length;
  const dm = { t: 'link', from: 'dm', state: 'good' };
  sockets[0].hear(dm);                                 // the first report
  assert.equal(reports(), 1);
  sockets[0].hear(dm);
  assert.equal(reports(), 1);                          // not before the heartbeat is due
  await sleep(130);
  sockets[0].hear(dm);
  assert.equal(reports(), 2);
  sockets[0].hear({ ...dm, from: 'u1' });              // its own report echoed back is no clock
  await sleep(130);
  sockets[0].hear({ ...dm, from: 'u1' });
  assert.equal(reports(), 2);
  t.close();
});

// #2303: "Leaving forgets this table on this device": the DM's private notes kept for Save as module go too.
test('leaving a table for good drops its kept Save as module form, and no other', async () => {
  const mine = 'hextable.savemodule:table:ABC234', theirs = 'hextable.savemodule:table:XYZ987';
  localStorage.setItem(mine, 'notes'); localStorage.setItem(theirs, 'notes');
  const { t } = connect({ t: 'host', name: 'Cal' });
  sockets[0].open(); sockets[0].hear(welcome({ role: 'dm' }));
  assert.equal(localStorage.getItem(mine), 'notes', 'kept while the DM sits at the table');
  t.leave();
  assert.equal(localStorage.getItem(mine), null);
  assert.equal(localStorage.getItem(theirs), 'notes');
});
