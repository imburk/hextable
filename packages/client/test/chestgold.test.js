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

// #2416: with no model, a chest is drawn as a small chest and things on the ground as a sack beside the middle of the cell; before, a ring with a post and a faint ring hidden under a hero.
const { buildWalls, isChest, CHEST } = await import(pathToFileURL(join(tmp, 'three-build.js')));
const { THEMES } = await import(pathToFileURL(join(tmp, 'themes.js')));
const drawn = (def, state) => {
  const map = { id: 'm', grid: 'hex', levels: [{ id: 'g', name: 'G', z: 0, tiles: { '0,0': { t: 'stone' } } }], walls: [], regions: [], objects: [{ id: 'o', def, level: 'g', at: { q: 0, r: 0 }, state }] };
  const { b } = buildWalls({ map, theme: THEMES.classic, ceiling: Infinity, floorData: [], cut: null, doors: new Map() });
  const at = (k) => Array.from({ length: b.count }, (_, i) => b.d[i * 10 + k]);
  const span = (k) => [Math.min(...at(k)), Math.max(...at(k))];
  return { b, x: span(0), y: span(1), z: span(2), marks: b.marks, gold: at(6).some((v, i) => v > 0.8 && at(8)[i] < 0.2) };
};
test('a closed chest is a box with a lid, inside its hex and about as wide as a chest', () => {
  const c = drawn('chest', 'closed');
  assert.equal(isChest(o('chest', 'locked')), true);
  assert.ok(c.x[1] - c.x[0] > 2 * CHEST.w - 0.01 && c.x[1] - c.x[0] < 1.1);
  assert.ok(c.y[1] - c.y[0] > CHEST.h && c.y[1] - c.y[0] < 0.7, 'a low thing, not a post');
  assert.equal(c.gold, false);
  assert.deepEqual(c.marks.at(-1).tag, { k: 'object', id: 'o' }, 'a tap still names it');
});
test('an open or broken chest has its lid up and the heap in it', () => {
  for (const state of ['open', 'broken']) {
    const c = drawn('chest', state);
    assert.ok(c.y[1] > drawn('chest', 'closed').y[1] + 0.2, state);
    assert.equal(c.gold, true);
    assert.ok(c.x[1] - c.x[0] < 1.1 && c.z[1] - c.z[0] < 1, 'the heap is inside it, not beside it');
  }
});
test('a pile is a sack beside the middle of its cell, clear of whoever stands there and inside the cell', () => {
  const p = drawn('pile', 'lying');
  for (let i = 0; i < p.b.count; i++) { const d = Math.hypot(p.b.d[i * 10], p.b.d[i * 10 + 2]); assert.ok(d > 0.3 && d < 1, `${d}`); }
  assert.ok(p.x[0] > 0 && p.y[1] - p.y[0] > 0.35);
});
