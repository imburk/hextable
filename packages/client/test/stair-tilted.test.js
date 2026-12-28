// #2289: below the land, a creature down a stair was shut in by the blocks of rock beside higher floor, which stood 30 ft and more over the steps: from above the stair was right, tilted it was
// black rock. three-build.js `wellsOf` (who stands down a stair) and `buildRock` (the bowl cut round each). Pure; the drawing is a browser's.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, cpSync, writeFileSync, rmSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url)), client = join(here, '..'), tmp = mkdtempSync(join(tmpdir(), 'stair-tilted-'));
cpSync(join(here, '../../rules/src'), join(tmp, 'shared'), { recursive: true });
for (const f of ['floors.js', 'three-build.js', 'grounds.js']) cpSync(join(client, f), join(tmp, f));
writeFileSync(join(tmp, 'package.json'), '{"type":"module"}');
after(() => rmSync(tmp, { recursive: true, force: true }));
const load = (f) => import(pathToFileURL(join(tmp, f)).href);
const B = await load('three-build.js'), Gd = await load('grounds.js');
const { newMap } = await load('shared/map.js'), { gridOf } = await load('shared/grid.js');

// Galleries at -100 ft, a stair of their own tiles down q 4..10 (5 ft a step, -105 to -135) through the rock, and a cave at -140 ft from q 11.
const rect = (q0, q1, r0, r1) => { const o = {}; for (let q = q0; q <= q1; q++) for (let r = r0; r <= r1; r++) o[`${q},${r}`] = { t: 'stone' }; return o; };
const cave = () => {
  const m = newMap({}), gallery = rect(-3, 3, -2, 2);
  for (let q = 4; q <= 10; q++) gallery[`${q},0`] = { t: 'stone', h: -5 * (q - 3) };
  m.levels = [{ id: 'g', name: 'Ground', z: 0, tiles: rect(-6, 16, -6, 6) }, { id: 'u', name: 'Galleries', z: -100, tiles: gallery }, { id: 'c', name: 'Cave', z: -140, tiles: rect(11, 15, -3, 3) }];
  m.backdrop = { land: { z: 0, kind: 'grass' } };
  return m;
};
const who = (q, z, r = 0) => ({ a: { id: 'a', pos: { q, r, z } } });

test('#2289: only a creature down a stair of the level in view has the rock cut round it', () => {
  const m = cave();
  for (const [q, z] of [[5, -110], [7, -120], [10, -135]]) assert.deepEqual(B.wellsOf(m, who(q, z), -100), [{ q, r: 0, z }]);
  for (const [q, z] of [[0, -100], [4, -105], [12, -140], [0, 0]]) assert.deepEqual(B.wellsOf(m, who(q, z), -100), [], `${q} at ${z} ft`);
  assert.deepEqual(B.wellsOf(m, who(7, -120), 9), [], 'seen from over the land there is no rock');
  delete m.backdrop;
  assert.deepEqual(B.wellsOf(m, who(7, -120), -100), []);
});

for (const [q, z] of [[7, -120], [10, -135]]) {
  test(`#2289: at ${z} ft no block of rock stands between the creature and a tilted camera, from any side`, () => {
    const m = cave(), G = gridOf(m), r = Gd.rockAround(m, -100), rock = { ...r, colour: (i) => Gd.rockColour(i, r.rings) };
    const blocking = (wells) => {
      const b = new B.Builder(), n = B.buildRock(b, G, m, { ...rock, wells }), at = G.toWorld({ q, r: 0 });
      let hidden = 0;
      for (const [k] of r.cells) {
        if (m.levels[2].tiles[k]) continue;       // the cave the stair goes down to is left open
        const [cq, cr] = k.split(',').map(Number), c = G.toWorld({ q: cq, r: cr });
        let top = -Infinity;
        for (let i = 0; i < b.d.length; i += 10) if (Math.hypot(b.d[i] - c.x, b.d[i + 2] - c.z) < 0.2) top = Math.max(top, b.d[i + 1]);
        // The line to the creature's head from the lowest tilt the camera starts at (0.47 rad).
        if (top > B.surfY(z + 4) + Math.tan(0.47) * Math.hypot(c.x - at.x, c.z - at.z)) hidden++;
      }
      return { n, hidden };
    };
    const shut = blocking([]), open = blocking(B.wellsOf(m, who(q, z), -100));
    assert.ok(shut.hidden > 0, 'without the bowl the rock is in the way');
    assert.equal(open.hidden, 0);
    assert.equal(open.n, shut.n, 'the rock is lowered, none of it taken away');
  });
}

test('#2289: the renderer hands the rock who is down the stair, and builds again as they move', () => {
  const r = readFileSync(join(client, 'render-three.js'), 'utf8');
  assert.match(r, /wells: wellsOf\(this\.state\.map, this\.state\.entities, this\.ceiling\)/);
  assert.match(r, /const wk = wellsOf\(state\.map, state\.entities, this\.ceiling\)[\s\S]{0,200}this\.terrainKey = tk \+ wk; this\.#buildTerrain\(\)/);
});
