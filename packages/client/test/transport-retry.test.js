// Client transport (#1399): the reconnect delay carries jitter inside the same cap, and a burst of solo actions is written once, on idle or when the page hides.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, cpSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url)), tmp = mkdtempSync(join(tmpdir(), 'transport-retry-'));
cpSync(join(here, '../../rules/src'), join(tmp, 'shared'), { recursive: true });
cpSync(join(here, '..'), tmp, { recursive: true, filter: (p) => !/[\\/](vendor|test)$/.test(p) });
after(() => rmSync(tmp, { recursive: true, force: true }));

const mem = new Map(); let writes = 0;
globalThis.localStorage = { getItem: (k) => (mem.has(k) ? mem.get(k) : null), setItem: (k, v) => { if (k === 'hextable.solo') writes++; mem.set(k, String(v)); }, removeItem: (k) => mem.delete(k) };
const idle = []; globalThis.requestIdleCallback = (fn) => idle.push(fn);
globalThis.cancelIdleCallback = (id) => { idle[id - 1] = null; };
const T = await import(pathToFileURL(join(tmp, 'transport.js')));

test('reconnectDelay: within half the step and the step, capped at 8 s, and spread by the random value', () => {
  for (let retry = 0; retry < 40; retry++) {
    const top = Math.min(8000, 500 * 2 ** retry);
    for (const r of [0, 0.25, 0.5, 0.999999]) {
      const d = T.reconnectDelay(retry, r);
      assert.ok(d >= top / 2 && d <= top && d <= 8000, `retry ${retry} rand ${r}: ${d}`);
    }
    assert.ok(T.reconnectDelay(retry, 0.9) > T.reconnectDelay(retry, 0.1), 'different random values give different delays');
  }
  assert.equal(T.reconnectDelay(0, 0), 250); assert.equal(T.reconnectDelay(10, 0.5), 6000);
  const seen = new Set(Array.from({ length: 50 }, (_, i) => T.reconnectDelay(3, i / 50)));
  assert.ok(seen.size > 20, 'the clients are spread');
});

test('a burst of actions writes the save once, when idle; a hidden page writes at once', () => {
  mem.clear(); writes = 0; idle.length = 0;
  const t = T.localTransport();
  t.on.error = () => {}; t.on.saveError = () => {}; t.on.update = () => {}; t.on.packs = () => {}; t.on.packData = () => {};
  t.start();
  for (let hp = 9; hp > 4; hp--) t.send({ type: 'setHp', actor: 'fighter', hp });
  assert.equal(writes, 0, 'nothing is written while actions come');
  for (const f of idle) f?.();
  assert.equal(writes, 1, 'one write for the burst');
  assert.equal(JSON.parse(mem.get('hextable.solo')).entities.fighter.hp, 5);
  t.send({ type: 'setHp', actor: 'fighter', hp: 2 });
  assert.equal(writes, 1);
  globalThis.document = { visibilityState: 'hidden', addEventListener() {} };
  T.flushSaves();
  assert.equal(writes, 2, 'the page leaving writes what is waiting');
  assert.equal(JSON.parse(mem.get('hextable.solo')).entities.fighter.hp, 2);
  T.flushSaves(); assert.equal(writes, 2, 'nothing waiting, nothing written');
});

test('a forgotten game is not written back by a waiting save, on idle or on hide; a replaced transport does not write', () => {
  mem.clear(); writes = 0; idle.length = 0;
  const quiet = (t) => { t.on.error = () => {}; t.on.saveError = () => {}; t.on.update = () => {}; t.on.packs = () => {}; t.on.packData = () => {}; t.start(); };
  const a = T.localTransport(); quiet(a);
  a.send({ type: 'setHp', actor: 'fighter', hp: 4 });
  T.forgetSolo();
  for (const f of idle) f?.();
  T.flushSaves();
  assert.equal(mem.get('hextable.solo'), undefined, 'the key stays empty');
  idle.length = 0;
  const b = T.localTransport(); quiet(b);       // a newer transport under the same key
  a.send({ type: 'setHp', actor: 'fighter', hp: 1 });
  b.send({ type: 'setHp', actor: 'fighter', hp: 6 });
  T.flushSaves();
  assert.equal(JSON.parse(mem.get('hextable.solo')).entities.fighter.hp, 6, 'only the current transport writes');
});
