// Leaving cells out of Plant Growth's area (issue #934): the pure part of the aim (exceptaim.js). It imports nothing, so it is read in place.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { hasExcept, toggled, shaded, exceptArg, exceptWords } from '../exceptaim.js';

const area = ['0,0', '1,0', '0,1', '1,1'];

test('only an area spell with an overgrow step asks for cells to leave out', () => {
  assert.equal(hasExcept({ area: { shape: 'sphere' }, def: { effects: [{ overgrow: true }, { manual: 'x' }] } }), true);
  assert.equal(hasExcept({ area: { shape: 'sphere' }, def: { effects: [{ save: 'dex' }] } }), false);
  assert.equal(hasExcept({ def: { effects: [{ overgrow: true }] } }), false);
  assert.equal(hasExcept(undefined), false);
});

test('a tap on a cell inside the area leaves it out, a second puts it back, a cell outside changes nothing', () => {
  let out = toggled([], { q: 1, r: 0 }, area);
  assert.deepEqual(out, ['1,0']);
  out = toggled(out, { q: 0, r: 1 }, area);
  assert.deepEqual(out, ['1,0', '0,1']);
  assert.deepEqual(toggled(out, { q: 1, r: 0 }, area), ['0,1']);
  assert.equal(toggled(out, { q: 9, r: 9 }, area), null);
});

test('the area is shaded without the cells left out', () => {
  assert.deepEqual(shaded(area, []), area);
  assert.deepEqual(shaded(area, ['1,0', '1,1']), ['0,0', '0,1']);
});

test('no cell left out sends no `except`; cells left out are sent as { q, r }, those no longer in the area dropped', () => {
  assert.deepEqual(exceptArg([], area), {});
  assert.deepEqual(exceptArg(['5,5'], area), {});
  assert.deepEqual(exceptArg(['1,0', '-3,4', '0,1'], area.concat('-3,4')), { except: [{ q: 1, r: 0 }, { q: -3, r: 4 }, { q: 0, r: 1 }] });
});

test('the words say how many cells are left out', () => {
  assert.match(exceptWords('Plant Growth', 0), /tap cells inside the area/);
  assert.match(exceptWords('Plant Growth', 1), /1 cell left out/);
  assert.match(exceptWords('Plant Growth', 3), /3 cells left out/);
});
