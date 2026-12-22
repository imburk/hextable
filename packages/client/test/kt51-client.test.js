// #2058: the client findings of dress rehearsal KT51.
// The client imports the rules as ./shared, so the test lays the two side by side in a temporary folder.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, cpSync, rmSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url)), tmp = mkdtempSync(join(tmpdir(), 'kt51-'));
cpSync(join(here, '..'), tmp, { recursive: true, filter: (p) => !p.startsWith(join(here, '..', 'test')) });
cpSync(join(here, '../../rules/src'), join(tmp, 'shared'), { recursive: true });
after(() => rmSync(tmp, { recursive: true, force: true }));
const imp = (f) => import(pathToFileURL(join(tmp, f)));
const { tapAgainCasts, wallFriendWords } = await imp('castaims.js');
const { aimedWords } = await imp('tablecontrols.js');
const { HEX, SQUARE } = await imp('shared/grid.js');

const read = (f) => readFileSync(new URL(`../${f}`, import.meta.url), 'utf8');
const app = read('app.js');
const hostile = (a, b) => a.side !== b.side;
const me = { side: 'party' }, friend = { side: 'party' }, foe = { side: 'foe' };

test('a second tap casts an area unless it harms and a friend is in it', () => {
  assert.equal(tapAgainCasts(true, [foe], me, hostile), true);
  assert.equal(tapAgainCasts(true, [], me, hostile), true);
  assert.equal(tapAgainCasts(true, [foe, friend], me, hostile), false);
  assert.equal(tapAgainCasts(true, [me], me, hostile), false);
  assert.equal(tapAgainCasts(false, [friend], me, hostile), true);
});

test('the hint says a second tap casts only where it does', () => {
  const G = HEX, sq = SQUARE;
  assert.equal(aimedWords(G, true), 'Aimed: tap another hex to move it, or tap the die or that hex again to cast');
  assert.equal(aimedWords(sq, true), 'Aimed: tap another square to move it, or tap the die or that square again to cast');
  assert.equal(aimedWords(G, false), 'Aimed: tap another hex to move it, or tap the die');
  assert.doesNotMatch(wallFriendWords('Wall of Fire catches Ana'), /again/);
});

test('both second-tap paths of an aimed area ask first whether a friend is in it (app.js)', () => {
  assert.match(app, /next\.cast && Date\.now\(\) - pinnedAt > 400 && waitFor && mode\.tapCasts !== false\) return confirmDie\(\)/);
  assert.match(app, /if \(same && Date\.now\(\) - pinnedAt > 400 && waitFor && mode\.tapCasts !== false\) return confirmDie\(\);[^\n]*\n  if \(!same\) pinnedAt/);
});

test('the rests have their own row on DM tools\' first screen, out of a fight (app.js moves the same buttons there)', () => {
  assert.match(app, /restsBox\.lastChild\.append\(\$\('dm-rest'\), \$\('dm-short-rest'\), \$\('dm-rest-all'\), \$\('dm-rest-all-dying'\)\)/);
  assert.match(app, /\$\('dm-table'\)\.before\(restsBox\)/);
  assert.match(app, /if \(r\) r\.hidden = !!enc;/);
});
