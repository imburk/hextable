// Aiming Dancing Lights (#2295): taps put lights down and take them off; on a later turn a light is picked up and set down.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, cpSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url)), tmp = mkdtempSync(join(tmpdir(), 'lampaim-'));
cpSync(join(here, '../../rules/src'), join(tmp, 'shared'), { recursive: true });
cpSync(join(here, '..'), tmp, { recursive: true, filter: (p) => !/[\\/](vendor|test)$/.test(p) });
after(() => rmSync(tmp, { recursive: true, force: true }));
const { hangTap, moveTap, movedPoints } = await import(pathToFileURL(join(tmp, 'lampaim.js')).href);

test('a tap puts a light down, the same again takes it off, and five is one too many', () => {
  let p = hangTap([], { q: 1, r: 0 }, 4).points;
  assert.equal(p.length, 1);
  assert.equal(hangTap(p, { q: 1, r: 0 }, 4).points.length, 0);
  for (const q of [2, 3, 4]) p = hangTap(p, { q, r: 0 }, 4).points;
  assert.match(hangTap(p, { q: 5, r: 0 }, 4).why, /4 lights/);
  assert.deepEqual(hangTap([{ q: 1, r: 0 }], { q: 2, r: 0 }, 1).points, [{ q: 2, r: 0 }]);
});

test('a light picked up goes where tapped; with none, the nearest goes; only those moved are sent', () => {
  const was = [{ n: 1, q: 0, r: 0 }, { n: 2, q: 5, r: 0 }], map = { grid: 'hex' };
  const held = moveTap(map, was, null, { q: 5, r: 0 });
  assert.equal(held.held, 2);
  assert.deepEqual(movedPoints(was, moveTap(map, held.list, held.held, { q: 3, r: 0 }).list), [{ light: 2, q: 3, r: 0 }]);
  assert.deepEqual(movedPoints(was, moveTap(map, was, null, { q: 1, r: 0 }).list), [{ light: 1, q: 1, r: 0 }]);
});
