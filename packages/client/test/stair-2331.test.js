// #2331: heroes on a stair were ghosts and the foot of a stair showed no way up. floors.js: the floor's picture fill stays beside its own hex, `ownCut` never lays a floor over a creature's head, and
// `stepsFor` names the steps of a lifted level that are on the way up (three-build.js draws them alone, and no rock over them). A small map of the test's own. Pure; the drawing is a browser's.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, cpSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url)), client = join(here, '..'), tmp = mkdtempSync(join(tmpdir(), 'stair-2331-'));
cpSync(join(here, '../../rules/src'), join(tmp, 'shared'), { recursive: true });
for (const f of ['floors.js', 'three-build.js', 'grounds.js']) cpSync(join(client, f), join(tmp, f));
writeFileSync(join(tmp, 'package.json'), '{"type":"module"}');
after(() => rmSync(tmp, { recursive: true, force: true }));
const load = (f) => import(pathToFileURL(join(tmp, f)).href);
const F = await load('floors.js'), B = await load('three-build.js'), Gd = await load('grounds.js');
const { newMap } = await load('shared/map.js'), { gridOf } = await load('shared/grid.js');

const row = (q0, q1, h = () => 0, r = 0) => Object.fromEntries(Array.from({ length: q1 - q0 + 1 }, (_, i) => [`${q0 + i},${r}`, { t: 'stone', ...(h(q0 + i) && { h: h(q0 + i) }) }]));

// A tower: a room at 20 ft, a stair of its own tiles up q 1..7 (22.5 to 37.5 ft), and the floor at 40 ft over all of it, going on to q 9.
const tower = () => {
  const m = newMap({});
  m.levels = [
    { id: 'room', name: 'Room', z: 20, tiles: { ...row(0, 7, (q) => q * 2.5), ...row(0, 7, () => 0, 1) } },
    { id: 'top', name: 'Top', z: 40, tiles: { ...row(0, 9), ...row(0, 7, () => 0, 1) } },
  ];
  delete m.levels[1].tiles['8,1'];
  return m;
};
const at = (q) => ({ q, r: 0, z: 20 + q * 2.5 });

test('#2331: high on a stair the floor it comes out on is not laid over the creature, and the step onto it is drawn by itself', () => {
  const m = tower();
  for (let q = 2; q <= 7; q++) assert.ok(F.cutFor(m, at(q)) < 40, `at ${at(q).z} ft the floor at 40 ft is lifted`);
  assert.deepEqual(F.stepsFor(m, at(7), F.cutFor(m, at(7))), ['top:8,0'], 'the hex of the landing beside the top step, with no floor under it');
  m.levels[0].tiles['8,0'] = { t: 'stone' };
  assert.deepEqual(F.stepsFor(m, at(7), 39), [], 'with a floor of the room under it, it is not laid over that floor');
});

test('#2331: at the foot of a stair the way up is named, step by step, and nothing else of that level', () => {
  const m = newMap({});
  m.levels = [
    { id: 'u', name: 'Galleries', z: -100, tiles: { ...row(0, 8, (q) => (q > 1 ? -5 * (q - 1) : 0)), ...row(0, 8, () => 0, 3) } },
    { id: 'c', name: 'Cave', z: -140, tiles: row(9, 12) },
  ];
  m.backdrop = { land: { z: 0, kind: 'grass' } };
  const foot = { q: 10, r: 0, z: -140 }, top = F.cutFor(m, foot);
  assert.equal(top, -131);
  const steps = F.stepsFor(m, foot, top);
  assert.deepEqual(steps, ['u:5,0', 'u:6,0', 'u:7,0', 'u:8,0'], 'the near end of the stair, not the gallery beside it');
  assert.deepEqual(F.stepsFor(m, { q: 12, r: 0, z: -140 }, Infinity), []);
  // And no rock of the cave level is laid over them.
  const r = Gd.rockAround(m, top), rock = { ...r, colour: (i) => Gd.rockColour(i, r.rings) }, G = gridOf(m);
  const blocks = (s) => B.buildRock(new B.Builder(), G, m, { ...rock, steps: s });
  assert.equal(blocks(steps), blocks([]) - r.cells.filter(([k]) => steps.includes(`u:${k}`)).length);
  assert.ok(blocks(steps) < blocks([]));
});

test('#2331: the fill of a floor up to a wall stays on its own hex or the next, so a stair\'s top is not laid along the outside', () => {
  const m = tower(), G = gridOf(m);
  m.levels = [m.levels[0]];
  // A long wall beside the stair's row: the hexes it crosses are made up to it from the floor on their side.
  const y = G.center({ q: 0, r: 0 })[1] - 1.9;
  m.walls = [{ id: 'w', level: 'room', a: [-10, y], b: [70, y], kind: 'wall' }];
  const [floor] = F.buildFloors(m, { levels: ['room'] }).levels;
  for (const p of floor.patches) for (const c of p.cells.filter((c) => c.fill)) {
    const [q, r] = c.at.split(',').map(Number), near = [{ q, r }, ...G.neighbors({ q, r })].map((h) => `${h.q},${h.r}`);
    assert.ok(near.includes(c.hex), `the fill in ${c.at} is from ${c.hex}`);
  }
});

test('#2331: beside a sunk stair the face of the rock stands no higher than its own block: up to the level\'s height it stood over the creature on the stair', () => {
  const m = newMap({}), rect = (q0, q1, r0, r1) => Object.assign({}, ...Array.from({ length: r1 - r0 + 1 }, (_, i) => row(q0, q1, () => 0, r0 + i)));
  const gallery = { ...rect(-3, 3, -2, 2), ...row(4, 10, (q) => -5 * (q - 3)) };
  m.levels = [{ id: 'g', name: 'Ground', z: 0, tiles: rect(-6, 16, -6, 6) }, { id: 'u', name: 'Galleries', z: -100, tiles: gallery }, { id: 'c', name: 'Cave', z: -140, tiles: rect(11, 15, -3, 3) }];
  m.backdrop = { land: { z: 0, kind: 'grass' } };
  const G = gridOf(m), r = Gd.rockAround(m, -100), wells = B.wellsOf(m, { a: { id: 'a', pos: { q: 7, r: 0, z: -120 } } }, -100), b = new B.Builder();
  B.buildRock(b, G, m, { ...r, wells, colour: (i) => Gd.rockColour(i, r.rings) });
  const at = G.toWorld({ q: 7, r: 0 });
  let top = -Infinity;
  for (let i = 0; i < b.d.length; i += 10) if (Math.hypot(b.d[i] - at.x, b.d[i + 2] - at.z) < 1.05) top = Math.max(top, b.d[i + 1]);
  assert.ok(Number.isFinite(top) && top <= B.surfY(-115) + B.MIST_H, `the rock at the step's sides reaches ${top}`);
});
