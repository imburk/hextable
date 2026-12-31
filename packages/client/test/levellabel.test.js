// #2018: how a creature's level is said on a label (render-three.js `levelTag`): a pill off a phone; on a phone after the name, and the selected one's once in a corner.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, cpSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url)), tmp = mkdtempSync(join(tmpdir(), 'levellabel-'));
cpSync(join(here, '../../rules/src'), join(tmp, 'shared'), { recursive: true });
cpSync(join(here, '..'), tmp, { recursive: true, filter: (p) => !/[\\/]test$/.test(p) });
after(() => rmSync(tmp, { recursive: true, force: true }));
const { levelTag } = await import(pathToFileURL(join(tmp, 'render-three.js')).href);
const cellar = { id: 'c', words: 'Cellars (-30 ft)' };

test('off a phone: a pill on another level; the selected one on the level in view says it in the corner, so no plate lies where a neighbour\'s name stands (#2358)', () => {
  assert.deepEqual(levelTag({ lvl: cellar, here: 'g' }), { label: 'Cellars (-30 ft)', inline: false, corner: '' });
  assert.deepEqual(levelTag({ lvl: cellar, here: 'c', selected: true }), { label: '', inline: false, corner: 'Cellars (-30 ft)' });
  assert.equal(levelTag({ lvl: cellar, here: 'c' }).label, '');
});
test('on a phone: a creature on another level has it after its name', () => {
  assert.deepEqual(levelTag({ lvl: cellar, here: 'g', phone: true }), { label: 'Cellars (-30 ft)', inline: true, corner: '' });
  assert.equal(levelTag({ lvl: cellar, here: 'g', phone: true, selected: true }).corner, '', 'said once, on its label');
});
test('on a phone: the selected one on the level in view says it in the corner, not on its label', () => {
  assert.deepEqual(levelTag({ lvl: cellar, here: 'c', phone: true, selected: true }), { label: '', inline: true, corner: 'Cellars (-30 ft)' });
  assert.equal(levelTag({ lvl: cellar, here: 'c', phone: true }).corner, '', 'only the selected one');
});
test('no level, nothing said', () => {
  assert.deepEqual(levelTag({ lvl: null, here: 'c', phone: true, selected: true }), { label: '', inline: false, corner: '' });
});
