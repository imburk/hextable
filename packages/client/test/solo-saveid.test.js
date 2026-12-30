// #2354 (DEBT T532): each solo save says which game it is (`you.save`), for the pop-out windows' seat (popchannel.js): kept by a reload, new with a new game or a copy, none from a window that only looks.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, cpSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url)), tmp = mkdtempSync(join(tmpdir(), 'solo-saveid-'));
cpSync(join(here, '../../rules/src'), join(tmp, 'shared'), { recursive: true });
cpSync(join(here, '..'), tmp, { recursive: true, filter: (p) => !/[\\/](vendor|test)$/.test(p) });
process.on('exit', () => rmSync(tmp, { recursive: true, force: true }));
const mem = new Map();
globalThis.localStorage = { getItem: (k) => (mem.has(k) ? mem.get(k) : null), setItem: (k, v) => mem.set(k, String(v)), removeItem: (k) => mem.delete(k) };
const { localTransport, forgetSolo, SOLO_KEY } = await import(pathToFileURL(join(tmp, 'transport.js')));

test('the save names its game', async () => {
  const first = localTransport(), id = first.you.save;
  assert.match(id, /^[a-z0-9]+$/);
  first.flushSaves();
  first.on.update = () => {};
  first.start();
  first.send({ type: 'rest', actor: 'fighter', kind: 'short' });
  first.flushSaves();
  assert.ok(mem.has(SOLO_KEY));
  assert.equal(localTransport().you.save, id, 'a reload');
  assert.equal(localTransport({ readOnly: true }).you.save, null);
  assert.notEqual(localTransport({ saveKey: `${SOLO_KEY}.copy.a`, copyOf: SOLO_KEY }).you.save, id, 'a copy');
  first.reset();
  assert.notEqual(first.you.save, id, 'a new game');
  const next = first.you.save;
  forgetSolo();
  assert.notEqual(localTransport().you.save, next, 'a save that was thrown away');
});
