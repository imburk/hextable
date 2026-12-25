// Make a map with no game (#2149, docs/specs/start-page.md S3): the blank maps and the reading of a chosen map file. editor.js imports the rules as `./shared`,
// so the client is copied beside them in a temporary folder. The page itself is checked by the smoke pass `workshop`.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, cpSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url)), tmp = mkdtempSync(join(tmpdir(), 'workshop-'));
cpSync(join(here, '../../rules/src'), join(tmp, 'shared'), { recursive: true });
cpSync(join(here, '..'), tmp, { recursive: true, filter: (p) => !/[\\/](vendor|test)$/.test(p) });
after(() => rmSync(tmp, { recursive: true, force: true }));
const { blankMap, readMapFile } = await import(pathToFileURL(join(tmp, 'editor.js')));
const { lintMap } = await import(pathToFileURL(join(tmp, 'shared/map.js')));
const file = (text) => ({ size: text.length, text: async () => text });

test('a blank map on either grid is one the engine takes, and reads back from its own file', async () => {
  for (const grid of ['square', 'hex']) {
    const map = blankMap(grid);
    assert.deepEqual(lintMap(map), []);
    assert.equal(map.grid ?? 'hex', grid);
    assert.deepEqual((await readMapFile(file(JSON.stringify(map)))).map, map);
  }
});

test('a file that is no map says why and gives none', async () => {
  for (const [text, why] of [['nope', /not JSON/], ['{}', /not a map|can't be used/]]) {
    const r = await readMapFile(file(text));
    assert.equal(r.map, undefined);
    assert.match(r.error, why);
  }
  assert.match((await readMapFile({ size: 9e6, text: async () => '' })).error, /too big/);
});
