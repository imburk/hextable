// #2016: a region on a level above the party's (a roof or ceiling layer) is not announced as a place. The client imports the rules as ./shared, so the
// test lays the two side by side in a temporary folder, as tablecontrols.test.js does.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, cpSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url)), tmp = mkdtempSync(join(tmpdir(), 'regionwords-'));
cpSync(join(here, '../../rules/src'), join(tmp, 'shared'), { recursive: true });
cpSync(join(here, '..'), tmp, { recursive: true, filter: (p) => !/[\\/](vendor|test)$/.test(p) });
after(() => rmSync(tmp, { recursive: true, force: true }));
const { regionAbove } = await import(pathToFileURL(join(tmp, 'tablecontrols.js')));

// A corridor on the ground (z 0), a stair landing above it (z 10) and a roof layer (z 20), all over the same hexes.
const tiles = (...ks) => Object.fromEntries(ks.map((k) => [k, {}]));
const map = {
  levels: [{ id: 'ground', name: 'Ground', z: 0, tiles: tiles('0,0', '1,0') }, { id: 'stair', name: 'Stair', z: 10, tiles: tiles('2,0') }, { id: 'roof', name: 'Roof', z: 20, tiles: tiles('0,0', '1,0', '2,0') }],
  regions: [
    { id: 'c3', name: 'The Lower Stair', level: 'ground', hexes: ['0,0'], revealed: true },
    { id: 'rock', name: 'Rock over C3', level: 'roof', hexes: ['0,0', '1,0'], revealed: true },
    { id: 'land', name: 'The Landing', level: 'stair', hexes: ['2,0'], revealed: true },
  ],
};
const pc = (id, pos, extra = {}) => [id, { id, side: 'party', pos, ...extra }];

test('#2016: a roof level\'s region is not told when the party is below it; the party\'s own level is', () => {
  const party = Object.fromEntries([pc('a', { q: 0, r: 0, z: 0 }), pc('b', { q: 1, r: 0, z: 0 })]);
  assert.equal(regionAbove(map, party, 'rock'), true, 'Rock over C3 is a roof: not a place the party is in');
  assert.equal(regionAbove(map, party, 'land'), true, 'a landing above is above');
  assert.equal(regionAbove(map, party, 'c3'), false, 'the party\'s own level is told as before');
});

test('#2016: a region on a lower level, or on a level somebody of the party stands on, is told', () => {
  const up = Object.fromEntries([pc('a', { q: 2, r: 0, z: 10 })]);
  assert.equal(regionAbove(map, up, 'c3'), false, 'a level below the party');
  assert.equal(regionAbove(map, up, 'land'), false, 'its own level');
  assert.equal(regionAbove(map, up, 'rock'), true);
  const spread = Object.fromEntries([pc('a', { q: 0, r: 0, z: 0 }), pc('b', { q: 2, r: 0, z: 10 })]);
  assert.equal(regionAbove(map, spread, 'land'), false, 'one of them is on it');
  assert.equal(regionAbove(map, spread, 'rock'), true, 'above all of them');
});

test('#2016: with no party placed, or a region the map does not have, nothing is above (the line is told)', () => {
  assert.equal(regionAbove(map, {}, 'rock'), false);
  assert.equal(regionAbove(map, Object.fromEntries([pc('a', { q: 0, r: 0, z: 0 }, { dead: true })]), 'rock'), false, 'the dead stand nowhere');
  assert.equal(regionAbove(map, Object.fromEntries([pc('a', { q: 0, r: 0, z: 0 })]), 'nowhere'), false);
  assert.equal(regionAbove(undefined, {}, 'rock'), false);
  const foe = { x: { id: 'x', side: 'foe', pos: { q: 0, r: 0, z: 0 } } };
  assert.equal(regionAbove(map, foe, 'rock'), false, 'only the party\'s own levels count');
});
