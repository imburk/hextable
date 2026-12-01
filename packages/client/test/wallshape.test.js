// Walls the caster shapes (issue #1107, engine #1105): Wind Wall's path by taps, the ring toggle, and what the cast carries.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, cpSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url)), tmp = mkdtempSync(join(tmpdir(), 'wallshape-'));
cpSync(join(here, '../../rules/src'), join(tmp, 'shared'), { recursive: true });
cpSync(join(here, '..'), tmp, { recursive: true, filter: (p) => !/[\\/](vendor|test)$/.test(p) });
after(() => rmSync(tmp, { recursive: true, force: true }));
const imp = (f) => import(pathToFileURL(join(tmp, f)));
const { isPathWall, hasRing, pathMost, isRing, pathTap, ringCells, shapeArgs, pathWords, ringWords, shapeOptions } = await imp('wallaim.js');
const { SPELLS } = await imp('shared/content/index.js');
const { gridOf } = await imp('shared/grid.js');
const { newGame } = await imp('shared/scenario.js');

const G = gridOf(newGame(7).map);

test('which spells are drawn and which can be a ring', () => {
  assert.ok(isPathWall(SPELLS['wind-wall']));
  assert.equal(pathMost(SPELLS['wind-wall']), 10);
  for (const id of ['wall-of-thorns', 'wall-of-fire']) { assert.ok(hasRing(SPELLS[id]), id); assert.ok(!isPathWall(SPELLS[id]), id); }
  for (const id of ['blade-barrier', 'fireball', 'web']) assert.ok(!hasRing(SPELLS[id]) && !isPathWall(SPELLS[id]), id);
});

test('a path: the first cell starts it, each next is beside the last, a far or repeated cell is refused, the last again takes it off', () => {
  let p = [];
  let r = pathTap(p, { q: 0, r: 0 }, G, 3); assert.deepEqual(r.path, [{ q: 0, r: 0 }]); p = r.path;
  r = pathTap(p, { q: 2, r: 0 }, G, 3); assert.equal(r.path.length, 1); assert.match(r.why, /next to the last/);
  r = pathTap(p, { q: 1, r: 0 }, G, 3); p = r.path; assert.equal(p.length, 2);
  r = pathTap(p, { q: 1, r: -1 }, G, 3); p = r.path; assert.equal(p.length, 3);
  r = pathTap(p, { q: 2, r: -1 }, G, 3); assert.equal(r.path.length, 3); assert.match(r.why, /3 spaces is the most/);
  r = pathTap(p, { q: 0, r: 0 }, G, 3); assert.equal(r.path.length, 3); assert.match(r.why, /twice/);       // beside the last, but already in it
  r = pathTap(p, { q: 1, r: -1 }, G, 3); assert.deepEqual(r.path, [{ q: 0, r: 0 }, { q: 1, r: 0 }]);
  assert.deepEqual(pathTap([{ q: 0, r: 0 }], { q: 0, r: 0 }, G, 3).path, []);
});

test('a ring is the 12 hexes 10 feet out; the cast carries the path, or ring: true with the space', () => {
  const ring = ringCells({ q: 3, r: 3 }, 20, G);
  assert.equal(ring.length, 12);
  assert.ok(ring.every((c) => G.dist({ q: 3, r: 3 }, c) === 2));
  const wind = SPELLS['wind-wall'], thorns = SPELLS['wall-of-thorns'], stone = SPELLS['blade-barrier'];
  assert.equal(shapeArgs(wind, {}), null);
  assert.deepEqual(shapeArgs(wind, { path: [{ q: 0, r: 0, z: 0 }, { q: 1, r: 0 }] }), { path: [{ q: 0, r: 0 }, { q: 1, r: 0 }] });
  assert.deepEqual(shapeArgs(thorns, { shape: 'straight', aim: { q: 1, r: 1 } }), {});
  assert.equal(shapeArgs(thorns, { shape: 'ring' }), null);
  assert.deepEqual(shapeArgs(thorns, { shape: 'ring', aim: { q: 1, r: 1, z: 0 } }), { hex: { q: 1, r: 1 }, ring: true });
  assert.ok(isRing(thorns, { shape: 'ring' }) && !isRing(stone, { shape: 'ring' }));
  assert.deepEqual(shapeOptions(thorns, { shape: 'ring' }).map((o) => [o.value, o.on]), [['straight', false], ['ring', true]]);
});

test('the words', () => {
  assert.match(pathWords('Wind Wall', 0, 10), /tap the first space/);
  assert.match(pathWords('Wind Wall', 4, 10), /4 of 10 spaces/);
  assert.equal(pathWords('Wind Wall', 4, 10, 'Nothing there'), 'Wind Wall: Nothing there');
  assert.match(ringWords('Wall of Fire', ['Pip']), /catches Pip/);
});
