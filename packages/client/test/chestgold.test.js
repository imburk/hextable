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
const { buildWalls, isChest, outlineSig, CHEST } = await import(pathToFileURL(join(tmp, 'three-build.js')));
const { THEMES } = await import(pathToFileURL(join(tmp, 'themes.js')));
const drawn = (def, state, turn) => {
  const map = { id: 'm', grid: 'hex', levels: [{ id: 'g', name: 'G', z: 0, tiles: { '0,0': { t: 'stone' } } }], walls: [], regions: [], objects: [{ id: 'o', def, level: 'g', at: { q: 0, r: 0 }, state, ...(turn && { turn }) }] };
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

// #2415: the chest we draw turns with the thing, and the walls pass is done again for it.
test('a turned chest is drawn turned, and a turn rebuilds it', () => {
  const c = drawn('chest', 'closed'), q = drawn('chest', 'closed', 90), near = (a, b, what) => assert.ok(Math.abs(a - b) < 1e-6, `${what}: ${a} and ${b}`);
  near(q.x[1] - q.x[0], c.z[1] - c.z[0], 'a quarter turn: as wide as it was deep'); near(q.z[1] - q.z[0], c.x[1] - c.x[0], 'and as deep as it was wide');
  near(q.x[1], c.z[1], 'its front (+Z) now looks along +X, as a model turned by 90 does');
  near(q.y[1], c.y[1], 'no higher');
  const sig = (turn) => outlineSig({ objects: [{ id: 'o', ...(turn && { turn }) }] });
  assert.equal(sig(0), ''); assert.notEqual(sig(60), sig(120));
});

// #2453: a row of crates looked like a row of levers (both a gold ring and a post).
test('a standing crate is a wooden box, not the ring and post a lever has', () => {
  const crate = drawn('crate', 'standing'), lever = drawn('lever', 'up');
  assert.ok(crate.x[1] - crate.x[0] > 0.8 && crate.z[1] - crate.z[0] > 0.8, 'wide');
  assert.ok(crate.y[1] - crate.y[0] < 0.75 && lever.y[1] - lever.y[0] > crate.y[1] - crate.y[0], 'and squatter than a lever');
  assert.ok(lever.x[1] - lever.x[0] <= 1.01);
  const yellow = ({ b }) => Array.from({ length: b.count }, (_, i) => i).some((i) => Math.abs(b.d[i * 10 + 6] - 0.8) < 0.01 && Math.abs(b.d[i * 10 + 8] - 0.3) < 0.01);
  assert.equal(yellow(lever), true);
  assert.equal(yellow(crate), false, 'none of the lever\'s yellow');
  assert.deepEqual(crate.marks.at(-1).tag, { k: 'object', id: 'o' });
});
