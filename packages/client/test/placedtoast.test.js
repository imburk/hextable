// #2157: the DM is told where an added or placed creature landed: the level and height when it is off the ground.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cpSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

// placeaim.js imports './shared/...', as the build lays it out.
const here = dirname(fileURLToPath(import.meta.url)), tmp = mkdtempSync(join(tmpdir(), 'placedtoast-'));
cpSync(join(here, '../../rules/src'), join(tmp, 'shared'), { recursive: true });
cpSync(join(here, '../placeaim.js'), join(tmp, 'placeaim.js'));
cpSync(join(here, '../../../package.json'), join(tmp, 'package.json'));
await import(pathToFileURL(join(tmp, 'shared/content/index.js')));       // first, as the app loads it (the content's own import cycle)
const { placedWords } = await import(pathToFileURL(join(tmp, 'placeaim.js')));

test('on the ground only the name is said', () => {
  assert.equal(placedWords('Skeleton 7', { name: 'Ground', z: 0 }, 0, 'added'), 'Skeleton 7 added.');
  assert.equal(placedWords('Skeleton 7', undefined, 0, 'placed'), 'Skeleton 7 placed.');
});

test('off the ground the level and the height are said, the height once', () => {
  assert.equal(placedWords('Skeleton 7', { name: 'Low roofs', z: 20 }, 20, 'added'), 'Skeleton 7 added on Low roofs (+20 ft).');
  assert.equal(placedWords('Skeleton 7', { name: 'Cellars (-30 ft)', z: -30 }, -30, 'added'), 'Skeleton 7 added on Cellars (-30 ft).');
  assert.equal(placedWords('Skeleton 7', { name: 'Ground', z: 0 }, 5, 'added'), 'Skeleton 7 added on Ground (+5 ft).');
  assert.equal(placedWords('Skeleton 7', undefined, 60, 'added'), 'Skeleton 7 added at +60 ft.');
});
