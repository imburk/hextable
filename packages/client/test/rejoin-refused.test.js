// A table that answers "no longer available" to a seat (#2104): a server that has not loaded its tables says so, so the seat stays on the device and is asked for
// once more. A fake WebSocket and in-memory storage; the pages are checked by scripts/smoke/restart.mjs.
import { test, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, cpSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url)), tmp = mkdtempSync(join(tmpdir(), 'rejoin-'));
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
const mem = () => { const m = new Map(); return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k), clear: () => m.clear() }; };
const local = mem(), own = mem();
for (const [k, v] of Object.entries({ WebSocket: FakeWS, localStorage: local, sessionStorage: own, location: { protocol: 'http:', host: 'x.test', search: '' }, window: { addEventListener() {}, removeEventListener() {} } })) Object.defineProperty(globalThis, k, { value: v, configurable: true, writable: true });
const load = (f) => import(pathToFileURL(join(tmp, f)));
const { serverTransport, savedSession, lastSession } = await load('transport.js');
const { sessionKeeper } = await load('windowseat.js');
const { keepAsk, tryAgainFor, TRY_AGAIN } = await load('startflow.js');
const { LINK } = await load('linkquality.js');

beforeEach(() => { local.clear(); own.clear(); sockets.length = 0; });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (fn, ms = 4000) => { const end = Date.now() + ms; while (!fn()) { if (Date.now() > end) throw new Error(`timed out: ${fn}`); await sleep(5); } };
const cfg = { ...LINK, pingMs: 60000, answerMs: 500, againMs: 40 };
const GONE = { t: 'error', error: 'That table is no longer available. Host or join again.', expired: true };
const welcome = (over = {}) => ({ t: 'welcome', role: 'dm', userId: 'dm', name: 'Dee', code: 'ABC234', token: 'tok', approved: true, ...over });
const resume = { t: 'resume', code: 'ABC234', token: 'tok' };
function connect(first = resume, onError = () => {}) {
  const errors = [], welcomes = [], t = serverTransport(first, { link: cfg });
  t.on.error = (m, expired) => { errors.push([m, expired]); onError(); }; t.on.welcome = (you) => welcomes.push(you); t.on.update = () => {};
  t.start();
  return { t, errors, welcomes };
}
const next = async (n) => { await until(() => sockets.length === n); sockets[n - 1].open(); return sockets[n - 1]; };

test('a seat refused once is asked for again, and nothing is said when the table has it by then', async () => {
  const { t, errors, welcomes } = connect();
  (await next(1)).hear(welcome());
  sockets[0].close();                                    // the server restarts
  (await next(2)).hear(GONE);
  assert.equal(sockets[1].readyState, 3, 'that socket is let go of');
  const third = await next(3);
  assert.deepEqual(third.sent[0], resume);
  third.hear(welcome());
  assert.deepEqual(errors, []);
  assert.equal(welcomes.length, 2);
  assert.deepEqual(savedSession(), { code: 'ABC234', token: 'tok', name: 'Dee', dm: true });
  third.close();                                         // a later restart has its own second try
  (await next(4)).hear(GONE);
  (await next(5)).hear(welcome());
  assert.deepEqual(errors, []);
  t.close();
});

test('refused twice: the page is told once, and the seat, token and code stay on the device', async () => {
  // As app.js does after a refused Rejoin of the device's suggestion: it drops the suggestion.
  const { t, errors } = connect(resume, () => local.removeItem('hextable.lastSession'));
  (await next(1)).hear(welcome());
  sockets[0].close();
  (await next(2)).hear(GONE);
  (await next(3)).hear(GONE);
  assert.deepEqual(errors, [[GONE.error, true]]);
  const kept = { code: 'ABC234', token: 'tok', name: 'Dee', dm: true, refused: true };
  assert.deepEqual(savedSession(), kept);
  assert.deepEqual(lastSession(), kept);
  await sleep(120);
  assert.equal(sockets.length, 3, 'nothing more is tried by itself');
  t.close();
});

test('the rejoin of a reloaded page is tried twice too, and keeps a player\'s seat', async () => {
  sessionKeeper().remember({ code: 'ABC234', token: 'tok', name: 'Pat' });
  const { t, errors } = connect();
  (await next(1)).hear(GONE);
  (await next(2)).hear(GONE);
  assert.equal(errors.length, 1);
  assert.deepEqual(savedSession(), { code: 'ABC234', token: 'tok', name: 'Pat', refused: true });
  t.close();
});

test('a request that waited to be let in is withdrawn: forgotten at once, as before', async () => {
  for (const reloaded of [false, true]) {
    local.clear(); own.clear(); sockets.length = 0;
    let errors, t;
    if (reloaded) {
      sessionKeeper().remember({ code: 'ABC234', token: 'tok' }); keepAsk({ code: 'ABC234', token: 'tok', name: 'Pat' });
      ({ t, errors } = connect());
      (await next(1)).hear(GONE);
    } else {
      ({ t, errors } = connect({ t: 'join', code: 'ABC234', name: 'Pat' }));
      (await next(1)).hear(welcome({ role: 'player', approved: false }));
      sockets[0].close();
      (await next(2)).hear(GONE);
    }
    assert.equal(errors.length, 1, `reloaded ${reloaded}`);
    assert.equal(savedSession(), null);
    assert.equal(lastSession(), null);
    t.close();
  }
});

test('a seat the server moved is forgotten; a refused join does not touch the seat the device holds', async () => {
  const a = connect();
  (await next(1)).hear(welcome());
  sockets[0].hear({ t: 'error', error: 'Your seat was moved to another device.', expired: true });
  assert.equal(a.errors.length, 1);
  assert.equal(savedSession(), null);
  a.t.close(); sockets.length = 0;
  sessionKeeper().remember({ code: 'ABC234', token: 'tok' });
  const b = connect({ t: 'join', code: 'ZZZ999', name: 'Pat' });
  (await next(1)).hear({ t: 'error', error: 'No table has that code. Check it with your DM.', expired: true });
  assert.equal(b.errors.length, 1);
  assert.equal(savedSession().code, 'ABC234');
  b.t.close();
});

test('keeping a refused seat never writes over another seat\'s suggestion', () => {
  const shared = mem(), a = sessionKeeper({ own: mem(), shared }), b = sessionKeeper({ own: mem(), shared });
  a.remember({ code: 'AAA111', token: 'a', dm: true }); b.remember({ code: 'BBB222', token: 'b' });
  a.keepRefused({ code: 'AAA111', token: 'a' });
  assert.deepEqual(a.mine(), { code: 'AAA111', token: 'a', dm: true, refused: true });
  assert.equal(a.suggestion().token, 'b');
});

test('"Try my table again" is offered for a DM\'s refused seat only', () => {
  const seat = { code: 'ABC234', token: 'tok' };
  assert.equal(tryAgainFor(null), null);
  assert.equal(tryAgainFor({ ...seat, dm: true }), null);
  assert.equal(tryAgainFor({ ...seat, refused: true }), null);
  const o = tryAgainFor({ ...seat, dm: true, refused: true });
  assert.equal(o.button, TRY_AGAIN);
  assert.match(o.note, /ABC234/);
});
