// #1800: with a weapon armed, a tap on a foe that the ground drawn in front of it covers (the rim of its pit) is a tap on the foe, never a swing at the wall beside it.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, mkdtempSync, cpSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

// The client imports the rules as ./shared, so the test lays the two side by side in a temporary folder (the vendored Three.js comes too: render-three.js imports it).
const here = dirname(fileURLToPath(import.meta.url)), tmp = mkdtempSync(join(tmpdir(), 'foe-over-wall-'));
cpSync(join(here, '../../rules/src'), join(tmp, 'shared'), { recursive: true });
cpSync(join(here, '..'), tmp, { recursive: true, filter: (p) => !/[\\/]test$/.test(p) });
after(() => rmSync(tmp, { recursive: true, force: true }));
const { restsBy, bodyUnder } = await import(pathToFileURL(join(tmp, 'render-three.js')));
const { gridOf } = await import(pathToFileURL(join(tmp, 'shared/grid.js')));
const G = gridOf({ grid: 'hex', cellFeet: 5, levels: [{ id: 'ground', z: 0, tiles: {} }] });
const foe = (q, r, z, size = 'medium') => ({ id: 'm1', size, pos: { q, r, z } });

test('the ground a ray came down on is the creature\'s own space or the next to it', () => {
  assert.equal(restsBy({ q: 2, r: 0, z: 0 }, foe(2, 0, -5), G), true);
  assert.equal(restsBy({ q: 2, r: 1, z: 0 }, foe(2, 0, -5), G), true);
  assert.equal(restsBy({ q: 3, r: -1, z: 0 }, foe(2, 0, -5), G), true);
  assert.equal(restsBy({ q: 4, r: 0, z: 0 }, foe(2, 0, -5), G), false);
});
test('only ground higher than its feet can cover it: level ground beside it is the tap\'s own (a wall lit beside a fighter, #981)', () => {
  assert.equal(restsBy({ q: 2, r: 1, z: 0 }, foe(2, 0, 0), G), false);
  assert.equal(restsBy({ q: 2, r: 0, z: -5 }, foe(2, 0, -5), G), false);
  assert.equal(restsBy({ q: 2, r: 1, z: -10 }, foe(2, 0, -5), G), false);
});
test('a floor high above it is not the rim in front of it (the silhouette of #1792 is for that)', () => {
  assert.equal(restsBy({ q: 2, r: 0, z: 20 }, foe(2, 0, 0), G), false);
  assert.equal(restsBy({ q: 2, r: 0, z: 10 }, foe(2, 0, 0), G), true);
  assert.equal(restsBy({ q: 2, r: 0, z: -40 }, foe(2, 0, 0), G), false);
});
test('a bigger creature counts from every space it fills', () => {
  const big = foe(2, 0, -5, 'large');
  assert.equal(restsBy({ q: 2, r: 0, z: 0 }, big, G), true);
  assert.equal(restsBy({ q: 5, r: 0, z: 0 }, big, G), false);
});
test('nothing hit, no creature: nothing', () => {
  assert.equal(restsBy(null, foe(2, 0, 0), G), false);
  assert.equal(restsBy({ q: 0, r: 0, z: 0 }, null, G), false);
});

test('the body is the line from the foot to the head, as wide as the radius', () => {
  const foot = { x: 100, y: 200 }, head = { x: 100, y: 150 };
  assert.equal(bodyUnder([100, 190], foot, head, 6), true);       // low on the body, where a rim draws over it
  assert.equal(bodyUnder([105, 175], foot, head, 6), true);
  assert.equal(bodyUnder([108, 175], foot, head, 6), false);
  assert.equal(bodyUnder([100, 210], foot, head, 6), false);       // below the foot: beyond the radius
  assert.equal(bodyUnder([100, 140], foot, head, 6), false);       // above the head
  assert.equal(bodyUnder([100, 204], foot, head, 6), true);        // a finger under the foot is still the foot
  assert.equal(bodyUnder([100, 200], foot, foot, 6), true);       // a body drawn as a point
});

test('the pick asks for the creature under the finger where it met only ground, before it offers the silhouette of #1792', () => {
  const src = readFileSync(new URL('../render-three.js', import.meta.url), 'utf8');
  const at = (re) => src.search(re);
  assert.ok(at(/const body = ground \? this\.#bodyAt\(px, py, hit\.hex\) : null/) > 0);
  assert.ok(at(/const body = ground \? this\.#bodyAt/) < at(/if \(ground\) \{ const ghost = this\.#ghostAt/));
  assert.match(src, /restsBy\(at, e, this\.G\)/);
  assert.match(src, /id === this\.hl\.selected/);
});
