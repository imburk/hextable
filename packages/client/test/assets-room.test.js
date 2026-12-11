// The solo file store keeps many pictures in linear time (#1666): it counts the device's files once and then follows
// its own writes, instead of reading every record before each upload. The limits and their words are unchanged.
// assets.js imports the rules as ./shared, so the test lays the two side by side in a temporary folder.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, cpSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url)), tmp = mkdtempSync(join(tmpdir(), 'assets-room-'));
cpSync(join(here, '../../rules/src'), join(tmp, 'shared'), { recursive: true });
cpSync(join(here, '..'), tmp, { recursive: true, filter: (p) => !/[\\/](vendor|test)$/.test(p) });
after(() => rmSync(tmp, { recursive: true, force: true }));

// a stand-in IndexedDB that counts how often the whole store is read
let reads = 0;
const rows = new Map();
globalThis.indexedDB = {
  open() {
    const req = {};
    setTimeout(() => {
      req.result = { createObjectStore() {}, transaction() {
        const tx = {};
        tx.objectStore = () => ({
          get: (k) => ({ result: structuredClone(rows.get(String(k))) }),
          getAll: () => { reads++; return { result: [...rows.values()] }; },
          put: (v) => { rows.set(v.id, v); return {}; },
          delete: (k) => { rows.delete(String(k)); return {}; },
        });
        setTimeout(() => tx.oncomplete?.(), 0);
        return tx;
      } };
      req.onupgradeneeded?.();
      req.onsuccess?.();
    }, 0);
    return req;
  },
};
const { localAssets, MODULE_ROOM, SOLO_LIMITS } = await import(pathToFileURL(join(tmp, 'assets.js')));
const png = (n = 0) => {
  const b = new Uint8Array(Math.max(33, n));
  b.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]);
  return new File([b], 'p.png', { type: 'image/png' });
};
const reset = () => { rows.clear(); reads = 0; };

test('300 uploads read the whole store once, not once each', async () => {
  reset();
  const a = localAssets();
  for (let i = 0; i < 300; i++) await a.upload(png(), { room: 'module', sha256: `h${i}` });
  assert.ok(reads <= 1, `store read ${reads} times`);
  assert.equal(rows.size, 300);
  assert.equal((await a.list({ room: 'module' })).usage.files, 300);
});

test('uploads started together are counted one after another', async () => {
  reset();
  const a = localAssets();
  const out = await Promise.allSettled(Array.from({ length: MODULE_ROOM.files + 5 }, () => a.upload(png(), { room: 'module' })));
  assert.equal(out.filter((o) => o.status === 'fulfilled').length, MODULE_ROOM.files);
  assert.equal(rows.size, MODULE_ROOM.files);
});

test('the file count refuses at the edge, with its words, per room', async () => {
  reset();
  const a = localAssets();
  for (let i = 0; i < SOLO_LIMITS.files; i++) await a.upload(png());
  await assert.rejects(a.upload(png()), /Solo play keeps at most 50 files\. Remove some first\./);
  await a.upload(png(), { room: 'module' });                       // the modules' room is separate
  const first = [...rows.keys()][0];
  await a.remove(first);                                          // a remove makes room, and the count is taken again
  await a.upload(png());
  await assert.rejects(a.upload(png()), /at most 50 files/);
});

test('the byte limit refuses at the edge', async () => {
  reset();
  const a = localAssets(), big = SOLO_LIMITS.file;
  for (let i = 0; i < 10; i++) await a.upload(png(big));          // 10 x 2 MB = the 20 MB
  await assert.rejects(a.upload(png(big)), /Solo play keeps at most 20 MB of files\. Remove some first\./);
  await a.upload(png(100)).then(() => assert.fail('over the byte limit'), (e) => assert.match(e.message, /20 MB/));
  assert.equal(rows.size, 10);
});

test('a failed write makes the next upload count again', async () => {
  reset();
  const a = localAssets();
  await a.upload(png());
  const before = reads;
  const put = rows.set; rows.set = () => { throw new Error('boom'); };
  await assert.rejects(a.upload(png()));
  rows.set = put;
  await a.upload(png());
  assert.equal(reads, before + 1);
});
