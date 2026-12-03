// Where a creature is drawn (#1219): the middle of the cells it fills, on hexes and on squares; a Medium creature stays on its own cell.
// The client imports the rules as ./shared, so the test lays the two side by side in a temporary folder, as allowance.test.js does.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, cpSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url)), tmp = mkdtempSync(join(tmpdir(), 'spot-'));
cpSync(join(here, '../../rules/src'), join(tmp, 'shared'), { recursive: true });
cpSync(join(here, '..'), tmp, { recursive: true, filter: (p) => !/[\\/](vendor|test)$/.test(p) });
after(() => rmSync(tmp, { recursive: true, force: true }));
const imp = (f) => import(pathToFileURL(join(tmp, f)));
const { newGame } = await imp('shared/scenario.js');
const { gridOf } = await imp('shared/grid.js');
const B = await imp('three-build.js');

const { newMap } = await imp('shared/map.js');
const { footprint } = await imp('shared/space.js');
const grid = (kind) => (kind === 'hex' ? newMap() : newMap({ grid: 'square' }));
const mean = (G, cells) => { const w = cells.map((c) => G.toWorld(c)); return { x: w.reduce((a, c) => a + c.x, 0) / w.length, z: w.reduce((a, c) => a + c.z, 0) / w.length }; };
const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-9, `${a} vs ${b}`);

for (const kind of ['hex', 'square']) {
  const map = grid(kind), G = gridOf(map), pos = { q: 4, r: 3, z: 0 };
  test(`${kind}: a Medium creature is drawn on its own cell`, () => {
    const p = B.spot(map, { size: 'medium' }, pos), w = G.toWorld(pos);
    near(p.x, w.x); near(p.z, w.z);
  });
  for (const size of ['large', 'huge']) {
    test(`${kind}: a ${size} creature is drawn at the centroid of its cells`, () => {
      const e = { size }, cells = footprint(e, pos, G), p = B.spot(map, e, pos), m = mean(G, cells);
      assert.ok(cells.length > 1);
      near(p.x, m.x); near(p.z, m.z);
    });
  }
}
test('hex: a Large creature is not drawn on its anchor hex', () => {
  const map = grid('hex'), G = gridOf(map), pos = { q: 4, r: 3, z: 0 }, p = B.spot(map, { size: 'large' }, pos), w = G.toWorld(pos);
  assert.ok(Math.hypot(p.x - w.x, p.z - w.z) > 0.1);
});
