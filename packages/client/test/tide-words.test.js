// #1887: the words of a tide that moved at the start of a round: the log line and the toast, for a player (who is sent `{ type: 'water', by }`) and the DM (who is sent the engine's event).
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, cpSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url)), tmp = mkdtempSync(join(tmpdir(), 'tide-words-'));
cpSync(join(here, '../../rules/src'), join(tmp, 'shared'), { recursive: true });
cpSync(join(here, '..', 'water.js'), join(tmp, 'water.js'));
writeFileSync(join(tmp, 'package.json'), '{"type":"module"}');
after(() => rmSync(tmp, { recursive: true, force: true }));
const { tideWords, riseWords, heroWords, tideDepth } = await import(pathToFileURL(join(tmp, 'water.js')).href);

// A cave: floor at 0 on cells 0..3, the water standing at `top` over cells 1..3 (a cell the water covers is a water tile that keeps its dry one), a hero on cell 0 and one in the water.
const cave = (top) => {
  const tiles = { '0,0': { t: 'stone' } };
  for (const q of [1, 2, 3]) tiles[`${q},0`] = top > 0 ? { t: 'water', h: top, depth: top, dry: { t: 'stone' } } : { t: 'stone' };
  return { map: { id: 'cave', levels: [{ id: 'g', name: 'Sea cave', z: 0, tiles }] },
    entities: { jed: { id: 'jed', name: 'Jed', pos: { q: 2, r: 0, z: top }, side: 'party', kind: 'pc' }, mara: { id: 'mara', name: 'Mara', pos: { q: 0, r: 0, z: 0 }, side: 'party', kind: 'pc' } } };
};
const heroes = (S) => Object.values(S.entities);

test('the words of a step: rises, falls, and a step it cannot read', () => {
  assert.equal(riseWords(5), 'The water rises 5 ft.');
  assert.equal(riseWords(-10), 'The water falls 10 ft.');
  assert.equal(riseWords(null), 'The water moves.');
  assert.equal(heroWords([]), '');
  assert.equal(heroWords(['Jed']), 'Jed is in the water.');
  assert.equal(heroWords(['Jed', 'Mara']), 'Jed and Mara are in the water.');
  assert.equal(heroWords(['Jed', 'Mara', 'Orin']), 'Jed, Mara and Orin are in the water.');
});

test('a player is told how far the water they can see moved, and which of their heroes is in it', () => {
  const S = cave(5);
  assert.deepEqual(tideWords({ type: 'water', by: 5 }, { S, heroes: heroes(S) }), { line: 'The water rises 5 ft. Jed is in the water.', toast: 'The water rises 5 ft. Jed is in the water.' });
  assert.deepEqual(tideWords({ type: 'water', by: -5 }, { S: cave(0), heroes: heroes(cave(0)) }), { line: 'The water falls 5 ft.', toast: 'The water falls 5 ft.' });
  assert.deepEqual(tideWords({ type: 'water', by: 5 }, { S, heroes: [S.entities.mara] }).toast, 'The water rises 5 ft.', 'a hero out of the water is not named');
  assert.equal(tideWords({ type: 'water', by: 5 }, { S }).line, 'The water rises 5 ft.', 'with no heroes of the viewer in the picture');
});

test('a player is told of no tide, level or place, and an event that says nothing is not worded', () => {
  assert.equal(tideWords({ type: 'water' }, { S: cave(5) }), null);
  assert.equal(tideWords({ type: 'water', tide: 'T1', stop: true, level: 'g' }, { S: cave(5), dm: true }), null, 'a tide stopped');
  assert.equal(tideWords({ type: 'water', level: 'g', cells: 3 }, { S: cave(5), dm: true }), null, 'a change made at once names no tide');
  assert.equal(tideWords({ type: 'attack' }, { S: cave(5) }), null);
});

test('the DM is told which tide and where it stands, by the step read from the tide before it', () => {
  const memo = new Map(), S = cave(5);
  assert.equal(tideWords({ type: 'water', tide: 'T1', level: 'g', set: true, by: 10, to: 10, at: -5 }, { S, memo, dm: true }), null, 'setting a tide is the DM\'s own action');
  S.tides = [{ id: 'T1', map: 'cave', level: 'g', cells: ['1,0', '2,0', '3,0'], by: 10, to: 10, at: 5 }];
  const w = tideWords({ type: 'water', tide: 'T1', level: 'g', cells: 3, surface: 5 }, { S, memo, dm: true, heroes: heroes(S) });
  assert.equal(w.line, 'The water rises 10 ft. Sea cave water: now 5 ft deep over the lowest ground. Jed is in the water.');
  assert.equal(w.toast, 'The water rises 10 ft. Jed is in the water.', 'the toast is short');
  // the last step: the tide's record is gone, its cells and place are remembered, and the step shorter than its `by` is the rest of the way to `to`, and an earlier step with no event (no cell was wet yet) does not throw it off
  const S2 = cave(10); delete S2.tides;
  assert.equal(tideWords({ type: 'water', tide: 'T1', level: 'g', cells: 3, surface: 10 }, { S: S2, memo, dm: true }).line, 'The water rises 5 ft. Sea cave water: now 10 ft deep over the lowest ground.');
});

test('the DM is told of a step with no memory of the tide: by the record, or not at all how far', () => {
  const S = cave(5); S.tides = [{ id: 'T1', map: 'cave', level: 'g', cells: ['1,0', '2,0'], by: -5, to: 0, at: 5 }];
  assert.match(tideWords({ type: 'water', tide: 'T1', level: 'g', cells: 2, surface: 5 }, { S, memo: new Map(), dm: true }).line, /^The water falls 5 ft\. Sea cave water: now 5 ft deep/);
  delete S.tides;
  assert.equal(tideWords({ type: 'water', tide: 'T9', level: 'g', cells: 2, surface: 5 }, { S, memo: new Map(), dm: true }).line, 'The water moves. Sea cave water: now at 5 ft.');
});

test('depth over the lowest ground', () => {
  const S = cave(5);
  assert.equal(tideDepth(S.map, 'g', ['1,0', '2,0'], 5), 5);
  assert.equal(tideDepth(S.map, 'g', ['0,0', '1,0'], 5), 5);
  assert.equal(tideDepth(S.map, 'g', ['9,9'], 5), null);
  assert.equal(tideDepth(S.map, 'nope', ['1,0'], 5), null);
});
