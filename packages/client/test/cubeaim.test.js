// Fire Storm's cubes by taps (issue #1111, engine #1109): which spells are laid in cubes, the taps, the loose cubes, what the cast carries.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, cpSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url)), tmp = mkdtempSync(join(tmpdir(), 'cubeaim-'));
cpSync(join(here, '../../rules/src'), join(tmp, 'shared'), { recursive: true });
cpSync(join(here, '..'), tmp, { recursive: true, filter: (p) => !/[\\/](vendor|test)$/.test(p) });
after(() => rmSync(tmp, { recursive: true, force: true }));
const imp = (f) => import(pathToFileURL(join(tmp, f)));
const { isCubes, cubeMost, cubeTap, looseCubes, cubeArgs, cubeWords } = await imp('cubeaim.js');
const { SPELLS } = await imp('shared/content/index.js');
const { gridOf } = await imp('shared/grid.js');
const { newGame } = await imp('shared/scenario.js');

const G = gridOf(newGame(7).map);

test('only a ranged cube with a count is laid in cubes', () => {
  assert.ok(isCubes(SPELLS['fire-storm']));
  assert.equal(cubeMost(SPELLS['fire-storm']), 10);
  for (const id of ['fireball', 'web', 'wind-wall', 'wall-of-fire', 'magic-missile']) assert.ok(!isCubes(SPELLS[id]), id);
});

test('a tap puts a cube down, a tap on a placed one takes it off, the most is held', () => {
  let r = cubeTap([], { q: 0, r: 0 }, 3); assert.deepEqual(r.cubes, [{ q: 0, r: 0 }]);
  r = cubeTap(r.cubes, { q: 1, r: 0 }, 3); r = cubeTap(r.cubes, { q: 2, r: 0 }, 3); assert.equal(r.cubes.length, 3);
  const full = cubeTap(r.cubes, { q: 3, r: 0 }, 3); assert.equal(full.cubes.length, 3); assert.match(full.why, /3 cubes is the most/);
  r = cubeTap(r.cubes, { q: 1, r: 0, z: 0 }, 3); assert.deepEqual(r.cubes, [{ q: 0, r: 0 }, { q: 2, r: 0 }]); assert.equal(r.why, '');
});

test('a cube that touches no other is found; one alone is fine', () => {
  const a = [{ q: 0, r: 0 }, { q: 1, r: 0 }], b = [{ q: 2, r: 0 }], far = [{ q: 9, r: 9 }];
  assert.deepEqual(looseCubes([a], G), []);
  assert.deepEqual(looseCubes([a, b], G), []);
  assert.deepEqual(looseCubes([a, b, far], G), [2]);
});

test('the cast carries the cubes in order, or nothing when none is placed', () => {
  assert.equal(cubeArgs({}), null);
  assert.deepEqual(cubeArgs({ cubes: [{ q: 2, r: 1, z: 0 }, { q: 0, r: 0 }] }), { cubes: [{ q: 2, r: 1 }, { q: 0, r: 0 }] });
});

test('the words', () => {
  assert.match(cubeWords('Fire Storm', 0, 10, []), /tap a space for each cube/);
  assert.match(cubeWords('Fire Storm', 3, 10, ['Pip']), /3 of 10 cubes, catching Pip/);
  assert.match(cubeWords('Fire Storm', 3, 10, [], { loose: 1 }), /One cube touches no other/);
  assert.equal(cubeWords('Fire Storm', 3, 10, [], { why: 'Too far' }), 'Fire Storm: Too far');
});
