// #2110: what the build screen offers a new character, checked for all twelve classes against the SRD text.
// The client imports the rules as ./shared, so the test lays the two side by side in a temporary folder, as buildsheet.test.js does.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, cpSync, rmSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url)), tmp = mkdtempSync(join(tmpdir(), 'builddefaults-'));
cpSync(join(here, '../../rules/src'), join(tmp, 'shared'), { recursive: true });
cpSync(join(here, '..'), tmp, { recursive: true, filter: (p) => !/[\\/](vendor|test)$/.test(p) });
after(() => rmSync(tmp, { recursive: true, force: true }));
const imp = (f) => import(pathToFileURL(join(tmp, f)));
const D = await imp('builddefaults.js');
const { CONTENT } = await imp('shared/content/index.js');
const { ARRAY_BY_CLASS } = await imp('shared/scores.js');
const SRD = readFileSync(join(here, '../../../reference/srd52/srd52-flow.txt'), 'utf8');
const CLASSES = Object.keys(CONTENT.classes);

test('a new character of each class opens with the SRD table\'s scores, not 10s', () => {
  assert.equal(CLASSES.length, 12);
  for (const c of CLASSES) {
    assert.deepEqual(D.suggestedScores(c), ARRAY_BY_CLASS[c], c);       // the table itself is checked against the text in rules/test/scores.test.js
    assert.notStrictEqual(D.suggestedScores(c), ARRAY_BY_CLASS[c]);
  }
  assert.deepEqual(Object.values(D.suggestedScores('no-such-class')), [10, 10, 10, 10, 10, 10]);
});
