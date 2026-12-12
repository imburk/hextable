// #1729: which objects are drawn with a heap of gold: an open or broken-open container, and nothing else.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, cpSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url)), tmp = mkdtempSync(join(tmpdir(), 'chestgold-'));
cpSync(join(here, '../../rules/src'), join(tmp, 'shared'), { recursive: true });
cpSync(join(here, '..'), tmp, { recursive: true, filter: (p) => !/[\\/](vendor|test)$/.test(p) });
after(() => rmSync(tmp, { recursive: true, force: true }));
const { showsGold } = await import(pathToFileURL(join(tmp, 'three-build.js')));

const o = (def, state) => ({ id: 1, def, state, at: { q: 0, r: 0 }, level: 'g' });
test('an open or broken chest shows gold; a closed or locked one does not', () => {
  assert.equal(showsGold(o('chest', 'open')), true);
  assert.equal(showsGold(o('chest', 'broken')), true);
  assert.equal(showsGold(o('chest', 'closed')), false);
  assert.equal(showsGold(o('chest', 'locked')), false);
});
test('other things do not', () => {
  for (const [d, s] of [['crate', 'broken'], ['crate', 'standing'], ['pit-trap', 'open'], ['trapdoor', 'open'], ['portal', 'open'], ['door-wooden', 'open'], ['statue', 'standing'], ['nothing', 'open']]) assert.equal(showsGold(o(d, s)), false, `${d} ${s}`);
});
