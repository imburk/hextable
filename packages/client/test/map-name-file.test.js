// #2304: the exported map file takes the map's name.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, cpSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url)), tmp = mkdtempSync(join(tmpdir(), 'mapname-'));
cpSync(join(here, '../../rules/src'), join(tmp, 'shared'), { recursive: true });
for (const f of ['editor.js', 'shopareas.js', 'symbols.js', 'esc.js']) cpSync(join(here, '..', f), join(tmp, f));
after(() => rmSync(tmp, { recursive: true, force: true }));
const { mapFileName, blankMap } = await import(pathToFileURL(join(tmp, 'editor.js')));

test('a named map is exported under its name, an unnamed one as before', () => {
  assert.equal(mapFileName(blankMap('square')), 'new-map.json');
  assert.equal(mapFileName({ id: 'new-map', name: 'The Drowned Crypt' }), 'the-drowned-crypt.json');
  assert.equal(mapFileName({ id: 'new-map', name: '\u5893\u5730' }), 'new-map.json');       // no Latin letters: the id
});
