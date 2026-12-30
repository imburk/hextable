// #2139: four things the KT57 rehearsal found.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { allDarts, dartWords, tappable } from '../hints.js';
import { createFirstSteps } from '../firststeps.js';

const app = readFileSync(new URL('../app.js', import.meta.url), 'utf8');
const name = (id) => ({ a: 'Rat 1', b: 'Rat 2' })[id];

test('darts not tapped go to the last target tapped, and the hint says so before the die', () => {
  assert.deepEqual(allDarts(['a'], 3), ['a', 'a', 'a']);
  assert.deepEqual(allDarts(['a', 'b'], 3), ['a', 'b', 'b']);
  assert.deepEqual(allDarts(['a', 'b', 'a'], 3), ['a', 'b', 'a']);
  assert.deepEqual(allDarts([], 3), [], 'none tapped: nothing is cast');
  assert.equal(dartWords(['a'], 3, name), 'all 3 at Rat 1; tap another to split');
  assert.equal(dartWords(['a', 'b'], 3, name), '1 at Rat 1, 2 at Rat 2; tap another to split');
  assert.equal(dartWords(['a', 'a', 'a'], 3, name), 'all 3 at Rat 1');
  assert.match(app, /targets: sp\.repeat \? allDarts\(mode\.picked \?\? \[\], most\)/, 'what is sent is what was said');
  assert.match(app, /dartWords\(picked, most, who\)/);
});

test('the lit reach holds no space of a floor the ceiling lifts away', () => {
  const z = { 'a': -10, 'b': 0, 'c': -10 };       // the cellar and the mill floor above it; the hero stands in the cellar
  assert.deepEqual(tappable(['a', 'b', 'c'], (k) => z[k], -10 + 9), ['a', 'c']);
  assert.deepEqual(tappable(['a', 'b'], (k) => z[k]), ['a', 'b'], 'no ceiling: all of it');
  assert.deepEqual(tappable(['x'], () => undefined, 0), ['x'], 'a space over no floor is kept');
  assert.match(app, /hl\.move = tappable\(hl\.move, \(k\) => \{ const h = parseKey\(k\), sf = under\(S\.map, h\); return sf && steps\.includes\(`\$\{sf\.level\.id\}:\$\{cellCol\(h\)\}`\) \? top : sf\?\.level\.z; \}, top\)/);       // #2331: a step drawn on its own is lit
});

test('every hero\'s turn of the first fight has a hint, until the fight is over or tips are hidden', () => {
  const m = {}, F = createFirstSteps({ prefs: { get: (k) => m[k] ?? null, set: (k, v) => { m[k] = v; } } });
  const S = (encounter) => ({ entities: { p: { id: 'p', side: 'party', pos: { q: 0, r: 0, z: 0 } } }, encounter });
  assert.equal(F.see(S({ id: 1, round: 1, turn: 0 }), { mine: true }), 'turn');       // Brenna
  assert.equal(F.see(S({ id: 1, round: 1, turn: 1 }), { mine: true }), 'turn');       // Odessa
  assert.equal(F.see(S({ id: 1, round: 1, turn: 2 }), { mine: false }), null);
  assert.equal(F.see(S({ id: 1, round: 2, turn: 0 }), { mine: true }), 'turn');
  assert.equal(F.see(S(null)), 'after');
  assert.equal(F.see(S({ id: 2, round: 1, turn: 0 }), { mine: true }), null, 'the next fight is not told again');
});
