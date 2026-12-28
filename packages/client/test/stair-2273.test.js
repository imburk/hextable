// #2273: a creature halfway down a stair between two levels was cut away with the floor it stood on: the stair is tiles of the upper level that stand far under that level's height, and the
// drawing was cut 9 ft over the creature's feet. floors.js `ownCut` and `cutFor` (the cut app.js asks for), three-build.js `buildRock` (no rock over the step below). Pure; the drawing is a browser's.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, cpSync, writeFileSync, rmSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url)), client = join(here, '..'), tmp = mkdtempSync(join(tmpdir(), 'stair-'));
cpSync(join(here, '../../rules/src'), join(tmp, 'shared'), { recursive: true });
for (const f of ['floors.js', 'three-build.js', 'grounds.js']) cpSync(join(client, f), join(tmp, f));
writeFileSync(join(tmp, 'package.json'), '{"type":"module"}');
after(() => rmSync(tmp, { recursive: true, force: true }));
const load = (f) => import(pathToFileURL(join(tmp, f)).href);
const F = await load('floors.js'), B = await load('three-build.js'), Gd = await load('grounds.js');
const { newMap } = await load('shared/map.js'), { gridOf } = await load('shared/grid.js');

// Ground at 0 ft, a gallery at -40 ft and a cave at -80 ft, none over another but the ground. The gallery's floor runs q 0..1, then a stair of its own tiles down q 2..8 (5 ft a step), and the cave goes on from q 9.
const row = (q0, q1, h = () => 0) => Object.fromEntries(Array.from({ length: q1 - q0 + 1 }, (_, i) => [`${q0 + i},0`, { t: 'stone', ...(h(q0 + i) && { h: h(q0 + i) }) }]));
const stairs = (grid) => {
  const m = newMap(grid ? { grid } : {});
  m.levels = [
    { id: 'g', name: 'Ground', z: 0, tiles: row(0, 12) },
    { id: 'u', name: 'Gallery', z: -40, tiles: row(0, 8, (q) => (q > 1 ? -5 * (q - 1) : 0)) },
    { id: 'c', name: 'Cave', z: -80, tiles: row(9, 12) },
  ];
  m.backdrop = { land: { z: 0, kind: 'grass' } };
  return m;
};
const height = (q) => (q < 2 ? -40 : q < 9 ? -40 - 5 * (q - 1) : -80);
const at = (q) => ({ q, r: 0, z: height(q) });
const under = (m, q, top) => m.levels.filter((l) => l.tiles[`${q},0`] && l.z + (l.tiles[`${q},0`].h ?? 0) === height(q)).every((l) => l.z <= top);

for (const grid of [undefined, 'square']) {
  test(`#2273 (${grid ?? 'hex'}): everywhere on the stair the creature's floor and the steps beside it are drawn, down and up; the ground over it is not`, () => {
    const m = stairs(grid);
    for (let q = 0; q <= 12; q++) {
      const top = F.cutFor(m, at(q));
      for (const n of [q - 1, q, q + 1]) if (n >= 0 && n <= 12) assert.ok(under(m, n, top), `standing on ${q} (${height(q)} ft), step ${n} is drawn (cut ${top})`);
      assert.ok(top < 0, `the ground is never drawn over him (${q}: ${top})`);
      assert.equal(F.levelOfPos(m, at(q)).id, q < 9 ? 'u' : 'c', 'the level said is the one the step belongs to');
    }
    assert.equal(F.cutFor(m, at(12)), -71, 'away from the stair\'s foot the cut is 9 ft over the feet, as before');
    assert.equal(F.ownCut(m, at(9)), -71, 'the DM\'s placing floor at the foot stays the cave');
  });
}

test('#2273: a flyer over the low end of a stair keeps the floor under it; a plain floor is cut 9 ft over the feet', () => {
  const m = stairs();
  assert.equal(F.cutFor(m, { q: 6, r: 0, z: -55 }), -40);
  assert.equal(F.cutFor(m, at(0)), -31);
  assert.equal(F.cutFor(newMap(), { q: 0, r: 0, z: 0 }), 9);
});

test('#2273: a step beside a creature on the floor below does not draw the upper floor over the room it is in', () => {
  const m = stairs();
  m.levels[1].tiles['9,1'] = m.levels[1].tiles['10,1'] = { t: 'stone' };       // the gallery now stands over floor of the cave
  m.levels[2].tiles['9,1'] = m.levels[2].tiles['10,1'] = { t: 'stone' };
  assert.equal(F.cutFor(m, at(9)), -71);
});

test('#2273: no rock is laid over the floor a stair goes down to', async () => {
  const m = stairs(), r = Gd.rockAround(m, -40), G = gridOf(m), rock = { ...r, colour: (i) => Gd.rockColour(i, r.rings) };
  assert.ok(r.cells.some(([k]) => k === '9,0'), 'the foot of the stair is no tile of the gallery');
  const b = new B.Builder();
  assert.equal(B.buildRock(b, G, m, rock), r.cells.filter(([k]) => !m.levels[2].tiles[k]).length, 'the cave the stair goes down to is left open, all of it');
  // Beside the low end of the stair no block of rock stands over the steps: tilted, they would lie at the bottom of a trench.
  const near = G.neighbors({ q: 8, r: 0 }).find((c) => !m.levels[1].tiles[`${c.q},${c.r}`] && c.r !== 0), [x, y] = G.center(near);
  const UNIT = Math.sqrt(3) / 5, tops = [];
  for (let i = 0; i < b.d.length; i += 10) if (Math.hypot(b.d[i] - x * UNIT, b.d[i + 2] - y * UNIT) < 0.2) tops.push(b.d[i + 1]);
  assert.ok(tops.length && Math.max(...tops) <= B.surfY(height(8)) + B.MIST_H, `the rock beside the step at ${height(8)} ft stands no higher than a cut wall over it`);
});

test('#2273: the app asks for this cut', () => {
  const app = readFileSync(join(client, 'app.js'), 'utf8');
  assert.match(app, /cutFor\(S\.map, S\.entities\[selId\]\.pos\) : Infinity\)\);[^\n]*\n  R\.setCeiling\(top, cut\)/);
});
