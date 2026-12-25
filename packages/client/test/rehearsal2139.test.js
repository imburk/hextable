// #2139: four things the KT57 rehearsal found.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { allDarts, dartWords } from '../hints.js';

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
