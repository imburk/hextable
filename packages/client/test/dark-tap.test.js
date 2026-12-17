// #1908 (replay KT28, 17 Dec): a tap on the black of a place the party has not seen is no tap on the first revealed floor behind it. The pick took the lowest floor of a column at any depth below its top, so a ray that passed over
// unsent columns came into the side of a revealed yard far beyond, below anything drawn. A floor is now taken only where the ray is inside what is drawn of it (tilepick.js `floorHit`).
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, mkdtempSync, cpSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url)), tmp = mkdtempSync(join(tmpdir(), 'dark-tap-'));
cpSync(join(here, '../../rules/src'), join(tmp, 'shared'), { recursive: true });
cpSync(join(here, '..'), tmp, { recursive: true, filter: (p) => !/[\\/]test$/.test(p) });
after(() => rmSync(tmp, { recursive: true, force: true }));
const load = (f) => import(pathToFileURL(join(tmp, f)).href);
const { floorHit, drawnBottom, SKIRT } = await load('tilepick.js');
const { pickable } = await load('render-three.js');
const { surfY, UNIT } = await load('three-build.js');
const { gridOf } = await load('shared/grid.js');

test('a lowest floor is taken from its top down to the skirt it is drawn with, and no deeper', () => {
  const top = 0.6;
  assert.equal(floorHit([top], top + 0.1), -1, 'above the floor');
  assert.equal(floorHit([top], top), 0);
  assert.equal(floorHit([top], -SKIRT), 0, 'on the drawn side');
  assert.equal(floorHit([top], -SKIRT - 0.01), -1, 'below the drawn side there is nothing');
  assert.equal(floorHit([top], -40), -1, 'a plane with no bottom was the fault');
  assert.equal(drawnBottom(-30 * UNIT + 0.6, true), -30 * UNIT + 0.6 - SKIRT, 'a floor far down is drawn a skirt below its own top');
});
test('a floor above another is taken a slab thick; the lower one below it is still met', () => {
  const tops = [0.6, 10 * UNIT + 0.6];
  assert.equal(floorHit(tops, tops[1] - 0.1), 1);
  assert.equal(floorHit(tops, tops[1] - 0.5), -1, 'between the slab and the lower floor: air');
  assert.equal(floorHit(tops, 0.5), 0);
  assert.deepEqual([floorHit([], 0), floorHit(undefined, 0)], [-1, -1]);
});

// The gate: columns r 0..5 (the yard) are sent, r 6..13 (the passage) are not; the camera stands at the south and looks north along q=0.
const map = { id: 'm', grid: 'hex', cellFeet: 5, levels: [{ id: 'g', z: 0, tiles: Object.fromEntries([0, 1, 2, 3, 4, 5].map((r) => [`0,${r}`, { t: 'stone' }])) }], walls: [], regions: [], objects: [] };
const G = gridOf(map);
// March a ray as render-three.js `#march` does for ground: the highest floor it is inside, where it first is, or null.
function march(eye, dir, take) {
  for (let t = 1; t < 140; t += 0.08) {
    const x = eye[0] + dir[0] * t, y = eye[1] + dir[1] * t, z = eye[2] + dir[2] * t, h = G.fromWorld(x, z), col = pickable(map, h);
    const i = take(col.map((sf) => surfY(sf.z, sf.tile)), y);
    if (i >= 0) return { q: h.q, r: h.r, z: col[i].z };
    if (y < -60) break;
  }
  return null;
}
const old = (tops, y) => { for (let i = tops.length - 1; i >= 0; i--) { if (y > tops[i] || (i > 0 && y < tops[i] - 0.35)) continue; return i; } return -1; };
const toward = (eye, x, z, y = surfY(0)) => { const d = [x - eye[0], y - eye[1], z - eye[2]], l = Math.hypot(...d); return d.map((v) => v / l); };
const yard = G.toWorld({ q: 0, r: 3 }), dark = G.toWorld({ q: 0, r: 9 });
const edge5 = G.toWorld({ q: 0, r: 5 }), back = Math.hypot(dark.x - edge5.x, dark.z - edge5.z), eye = [dark.x + (dark.x - edge5.x) / back * 14, 14, dark.z + (dark.z - edge5.z) / back * 14];       // above and behind the passage, on the line through it and the yard

test('a ray that comes down on the black of an unsent passage meets nothing, where it used to meet the yard beyond', () => {
  const d = toward(eye, dark.x, dark.z);
  assert.deepEqual(march(eye, d, old)?.r, 5, 'the old rule: the yard behind the dark');
  assert.equal(march(eye, d, floorHit), null, 'now: nothing is drawn there, nothing is picked');
});
test('a ray that comes down on a drawn floor, or on the side of one it comes in at, still meets it', () => {
  assert.deepEqual(march(eye, toward(eye, yard.x, yard.z), floorHit), { q: 0, r: 3, z: 0 });
  // just in front of the yard's near edge (the finger's margin): the ray goes in at the drawn side of the nearest hex
  const near = [edge5.x + (dark.x - edge5.x) / back * 1.05, surfY(0), edge5.z + (dark.z - edge5.z) / back * 1.05];
  assert.deepEqual(march(eye, toward(eye, near[0], near[2]), floorHit)?.r, 5);
});
test('a lower floor seen past the edge of an upper one is met, and one far below is too', () => {
  const cell = (k) => ({ t: 'stone' }), both = { ...map, levels: [{ id: 'g', z: 0, tiles: { '0,5': cell(), '0,6': cell() } }, { id: 'low', z: -30, tiles: { '0,2': cell(), '0,3': cell() } }] };
  const lowAt = G.toWorld({ q: 0, r: 2 }), e = [lowAt.x + (dark.x - edge5.x) / back * 30, 20, lowAt.z + (dark.z - edge5.z) / back * 30];
  const m = (en, tx, tz, ty) => { const dd = toward(en, tx, tz, ty); for (let t = 1; t < 140; t += 0.08) { const x = en[0] + dd[0] * t, y = en[1] + dd[1] * t, z = en[2] + dd[2] * t, h = G.fromWorld(x, z), c = pickable(both, h), i = floorHit(c.map((sf) => surfY(sf.z, sf.tile)), y); if (i >= 0) return { q: h.q, r: h.r, z: c[i].z }; } return null; };
  assert.deepEqual(m(e, lowAt.x, lowAt.z, surfY(-30)), { q: 0, r: 2, z: -30 }, 'down past the edge of the upper floor, at the floor of the pit');
});
test('the renderer takes floors by it, and a creature whose body is under the finger over nothing is still the tap', () => {
  const src = readFileSync(new URL('../render-three.js', import.meta.url), 'utf8');
  assert.match(src, /const i = floorHit\(column\.map\(\(sf\) => surfY\(sf\.z, sf\.tile\)\), y\);/);
  assert.match(src, /if \(!hit\) \{ const \[id\] = this\.#bodiesUnder\(px, py\); if \(id\) return \{ id, hex: this\.state\.entities\[id\]\.pos, along: \[id\] \}; \}/);
});
