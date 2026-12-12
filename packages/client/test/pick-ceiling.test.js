// #1699: the tap picker takes only surfaces at or below the ceiling, so a tap under a roof or gallery lands on the floor that is drawn, not the one lifted out of the picture.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, mkdtempSync, cpSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

// The client imports the rules as ./shared, so the test lays the two side by side in a temporary folder (the vendored Three.js comes too: render-three.js imports it).
const here = dirname(fileURLToPath(import.meta.url)), tmp = mkdtempSync(join(tmpdir(), 'pick-ceiling-'));
cpSync(join(here, '../../rules/src'), join(tmp, 'shared'), { recursive: true });
cpSync(join(here, '..'), tmp, { recursive: true, filter: (p) => !/[\\/]test$/.test(p) });
after(() => rmSync(tmp, { recursive: true, force: true }));
const { pickable } = await import(pathToFileURL(join(tmp, 'render-three.js')));

const map = { id: 'm', levels: [
  { id: 'ground', z: 0, tiles: { '0,0': { t: 'stone' }, '1,0': { t: 'stone' } } },
  { id: 'roof', z: 60, tiles: { '1,0': { t: 'stone' } } }] };
const top = (h, ceiling) => { const c = pickable(map, h, ceiling); return c[c.length - 1]?.z; };

test('under an upper floor, a ceiling at the hero lifts the roof out of the pick and the lower floor comes back', () => {
  assert.equal(top({ q: 1, r: 0 }, 0 + 9), 0);
});
test('with the ceiling raised the upper floor is found again', () => {
  assert.equal(top({ q: 1, r: 0 }, 60 + 9), 60);
  assert.equal(top({ q: 1, r: 0 }), 60);
});
test('a column with only the lower floor is unchanged, and a column with only a hidden floor has nothing', () => {
  assert.equal(top({ q: 0, r: 0 }, 9), 0);
  assert.deepEqual(pickable({ levels: [{ id: 'r', z: 60, tiles: { '0,0': {} } }] }, { q: 0, r: 0 }, 9), []);
});
test('the renderer marches over pickable(), with its own ceiling', () => {
  assert.match(readFileSync(new URL('../render-three.js', import.meta.url), 'utf8'), /column = pickable\(this\.state\.map, h, this\.ceiling\)/);
});
