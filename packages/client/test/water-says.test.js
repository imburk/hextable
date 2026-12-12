// #1699: a water action that is sent says what it did (a refusal replaces it).
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, cpSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url)), tmp = mkdtempSync(join(tmpdir(), 'water-says-'));
cpSync(join(here, '../../rules/src'), join(tmp, 'shared'), { recursive: true });
cpSync(join(here, '..', 'water.js'), join(tmp, 'water.js'));
writeFileSync(join(tmp, 'package.json'), '{"type":"module"}');
after(() => rmSync(tmp, { recursive: true, force: true }));
const { doneText } = await import(pathToFileURL(join(tmp, 'water.js')).href);

test('raise, lower, surface and tide are told in words', () => {
  assert.equal(doneText({ by: -5 }, 10), '10 cells lowered 5 ft.');
  assert.equal(doneText({ by: 5 }, 1), '1 cell raised 5 ft.');
  assert.equal(doneText({ surface: 0 }, 3), '3 cells set to a surface of 0 ft.');
  assert.equal(doneText({ rise: { by: 5, to: 10 } }, 4), 'A tide started on 4 cells, +5 ft each round to 10 ft.');
});
