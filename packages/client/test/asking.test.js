// `ask` (#2278, docs/specs/popout-windows.md row 0): `send` with a promise of the answer, solo and at a table. A fake WebSocket: nothing is opened.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, cpSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url)), tmp = mkdtempSync(join(tmpdir(), 'asking-'));
cpSync(join(here, '../../rules/src'), join(tmp, 'shared'), { recursive: true });
cpSync(join(here, '..'), tmp, { recursive: true, filter: (p) => !/[\\/](vendor|test)$/.test(p) });
after(() => rmSync(tmp, { recursive: true, force: true }));

const sockets = [];
class FakeWS {
  constructor() { this.readyState = 0; this.sent = []; this.raw = []; sockets.push(this); }
  open() { this.readyState = 1; this.onopen?.(); }
  hear(msg) { this.onmessage?.({ data: JSON.stringify(msg) }); }
  send(text) { this.raw.push(text); this.sent.push(JSON.parse(text)); }
  close() { if (this.readyState === 3) return; this.readyState = 3; queueMicrotask(() => this.onclose?.()); }
}
const mem = () => { const m = new Map(); return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k) }; };
for (const [k, v] of Object.entries({ WebSocket: FakeWS, localStorage: mem(), sessionStorage: mem(), location: { protocol: 'http:', host: 'x.test', search: '' }, window: { addEventListener() {}, removeEventListener() {} }, requestIdleCallback: (fn) => { fn(); return 0; } })) Object.defineProperty(globalThis, k, { value: v, configurable: true, writable: true });
const { localTransport, serverTransport } = await import(pathToFileURL(join(tmp, 'transport.js')));

const listen = (t) => { const seen = { errors: [], updates: 0 }; t.on.error = (m) => seen.errors.push(m); t.on.update = () => seen.updates++; t.on.welcome = () => {}; t.on.packs = () => {}; t.on.packData = () => {}; t.start(); return seen; };

test('solo: ask resolves with the answer, and a refusal is not told to on.error', async () => {
  const t = localTransport(), seen = listen(t);
  assert.deepEqual(await t.ask({ type: 'setHp', actor: 'fighter', hp: 3 }), { ok: true });
  assert.ok(seen.updates >= 2, 'the update the action made was given');
  const no = await t.ask({ type: 'setHp', actor: 'nobody', hp: 3 });
  assert.equal(no.ok, false); assert.equal(no.code, 'refused'); assert.ok(no.error);
  assert.deepEqual(seen.errors, []);
  assert.equal((await t.ask({ type: 'setPacks', packs: [] })).ok, false);
  t.send({ type: 'setHp', actor: 'nobody', hp: 3 });
  assert.deepEqual(seen.errors, [no.error], 'send still tells on.error, in the same words');
});

test('solo: a watcher that wraps send (feedback.js) sees an asked action, and it is still answered', async () => {
  const t = localTransport(); listen(t);
  const saw = [], send0 = t.send.bind(t);
  t.send = (action) => { saw.push(action.type); return send0(action); };
  assert.deepEqual(await t.ask({ type: 'setHp', actor: 'fighter', hp: 4 }), { ok: true });
  assert.deepEqual(saw, ['setHp']);
  assert.deepEqual(await t.ask(null, () => t.send({ type: 'setHp', actor: 'fighter', hp: 5 })), { ok: true }, 'sent by a caller of its own, as the page\'s act() does');
  assert.equal((await t.ask(null, () => {})).code, 'not-sent', 'and said when that caller sent nothing');
});

test('at a table: send is the frame it always was; ask adds an id to the frame and is answered by re', async () => {
  const t = serverTransport({ t: 'resume', code: 'ABC234', token: 'tok' }), seen = listen(t), sock = sockets.at(-1);
  sock.open();
  sock.hear({ t: 'welcome', role: 'dm', userId: 'u1', name: 'Dana', code: 'ABC234', token: 'tok', approved: true, desk: true });
  const action = { type: 'setHp', actor: 'fighter', hp: 3 };
  t.send(action);
  assert.equal(sock.raw.at(-1), JSON.stringify({ t: 'act', action }), 'no id');
  const first = t.ask(action), second = t.ask(action);
  const [a, b] = sock.sent.slice(-2);
  assert.deepEqual(a.action, action); assert.ok(a.id !== b.id); assert.ok(!('id' in a.action));
  sock.hear({ t: 'error', error: 'No.', re: b.id, code: 'refused' });
  sock.hear({ t: 'ack', re: a.id });
  assert.deepEqual(await first, { ok: true });
  assert.deepEqual(await second, { ok: false, code: 'refused', error: 'No.' });
  assert.deepEqual(seen.errors, [], "an asked action's refusal is its asker's alone");
  sock.hear({ t: 'error', error: 'Loud.' });
  assert.deepEqual(seen.errors, ['Loud.']);
  const third = t.ask(action);
  sock.close();
  assert.equal((await third).code, 'no-answer', 'a dropped connection answers what waited');
  assert.equal((await t.ask(action)).code, 'offline');
  t.close();
});
