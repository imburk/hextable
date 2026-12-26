// #2202: Move... starts on the floor last shown on the map, whoever has been selected since, and only on the map it was shown on.
import assert from 'node:assert/strict';
import { cpSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { after, test } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url)), tmp = mkdtempSync(join(tmpdir(), 'startlook-'));
cpSync(join(here, '../../rules/src'), join(tmp, 'shared'), { recursive: true });
cpSync(join(here, '..'), tmp, { recursive: true, filter: (p) => !/[\\/](vendor|test)$/.test(p) });
after(() => rmSync(tmp, { recursive: true, force: true }));
await import(pathToFileURL(join(tmp, 'shared/engine.js')));      // the rules load from their entry point
const { placeFloor, startLook } = await import(pathToFileURL(join(tmp, 'placeaim.js')));

const levels = [{ id: 'low', name: 'Cellars', z: -30 }, { id: 'g', name: 'Ground', z: 0 }];
test('the floor shown is the floor a tap places on', () => {
  const map = { id: 'm', from: 'x', levels }, look = startLook({ z: -21, map: 'm', from: 'x' }, map, 'hero');
  assert.deepEqual(look, { z: -21, sel: 'hero', from: 'x' });
  assert.equal(placeFloor(levels, look.z).level.name, 'Cellars');
});
test('nothing is taken from another map, or with nothing shown', () => {
  assert.equal(startLook({ z: -21, map: 'other', from: 'x' }, { id: 'm', from: 'x' }, 'hero'), null);
  assert.equal(startLook(null, { id: 'm' }, 'hero'), null);
  assert.equal(startLook({ z: -21, map: 'm' }, { id: 'm' }, null), null);
});
