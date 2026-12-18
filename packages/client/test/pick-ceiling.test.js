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

// #1711 (T407 (1)): a tap on a floor lifted out of the drawing is reported, not dropped.
const { surfaces } = await import(pathToFileURL(join(tmp, 'shared/space.js')));
const { liftedFloor, liftedOver } = await import(pathToFileURL(join(tmp, 'render-three.js')));
const only = { id: 'm', levels: [{ id: 'r', z: 60, tiles: { '0,0': { t: 'stone' } } }] };
const topY = surfaces(only, { q: 0, r: 0 })[0], { surfY } = await import(pathToFileURL(join(tmp, 'three-build.js')));
test('a column with only a lifted floor reports it as hidden, with its hex, where the ray is inside the floor', () => {
  const y = surfY(topY.z, topY.tile) - 0.1;
  assert.deepEqual(liftedFloor(only, { q: 0, r: 0 }, y, 9), { q: 0, r: 0, z: 60 });
  assert.equal(liftedFloor(only, { q: 0, r: 0 }, y + 5, 9), null, 'a ray above the floor is not on it');
  assert.equal(liftedFloor(only, { q: 0, r: 0 }, y, 60 + 9), null, 'raised, the floor is drawn and the ordinary pick takes it');
});
test('a column with a drawn floor, or a ceiling that lifts nothing, reports nothing', () => {
  assert.equal(liftedFloor(map, { q: 1, r: 0 }, 5, 9), null);
  assert.equal(liftedFloor(map, { q: 1, r: 0 }, 5), null);
});
test('app.js tells a DM placing something, and the renderer interface documents the hit', () => {
  const app = readFileSync(new URL('../app.js', import.meta.url), 'utf8');
  assert.match(app, /if \(hit\.hidden\) \{[^}]*\['spawn', 'place', 'encounter'\]\.includes\(mode\.kind\)\) toast\(HIDDEN_FLOOR\)/s);
  assert.match(app, /HIDDEN_FLOOR = 'That floor is hidden: select someone on it, or raise the view\.'/);
  assert.match(readFileSync(new URL('../renderer.js', import.meta.url), 'utf8'), /hidden: true/);
});

// #1920: a ray that comes down through a lifted floor on its way to a drawn one is `over` that level.
test('liftedOver names the level a ray passes through above a drawn floor, and nothing without a ceiling', () => {
  const y = surfY(60, map.levels[1].tiles['1,0']) - 0.1;
  assert.equal(liftedOver(map, { q: 1, r: 0 }, y, 9), 60);
  assert.equal(liftedOver(map, { q: 1, r: 0 }, y, 60 + 9), null, 'raised, nothing is lifted');
  assert.equal(liftedOver(map, { q: 1, r: 0 }, y), null, 'a DM with no ceiling');
  assert.equal(liftedOver(map, { q: 1, r: 0 }, y + 5, 9), null, 'a ray above the floor is not in it');
  assert.equal(liftedOver(map, { q: 0, r: 0 }, 0, 9), null, 'a column with no lifted floor');
});
test('the march puts over on a hit, and app.js says so in move and party mode without walking', () => {
  assert.match(readFileSync(new URL('../render-three.js', import.meta.url), 'utf8'), /\.\.\.\(over === null \? \{\} : \{ over \}\)[\s\S]*over = liftedOver\(this\.state\.map, h, y, this\.ceiling\)/);
  assert.match(readFileSync(new URL('../app.js', import.meta.url), 'utf8'), /hit\.over != null && \(mode\.kind === 'party' \|\| mode\.kind === 'move'\)[^\n]*toast\(OTHER_LEVEL, true\)/);
  assert.match(readFileSync(new URL('../app.js', import.meta.url), 'utf8'), /OTHER_LEVEL = 'That is on another level\.'/);
  assert.match(readFileSync(new URL('../renderer.js', import.meta.url), 'utf8'), /over: <that level/);
});
