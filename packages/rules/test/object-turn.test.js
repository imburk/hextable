// Turning a thing on the map (#2415): the linter, the `object` edit, what the party remembers and what players are sent. Drawing only: nothing in the rules reads `turn`.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { newMap, lintMap, turnStep } from '../src/map.js';
import { gridOf } from '../src/grid.js';
import { objectBlocks } from '../src/walls.js';
import { rememberedAs } from '../src/vision.js';
import { view } from '../src/view.js';
import { apply } from '../src/engine.js';
import { newGame } from '../src/scenario.js';

const tiles = () => Object.fromEntries(['0,0', '1,0', '2,0', '3,0'].map((k) => [k, { t: 'stone' }]));
const map = (objects, grid = 'hex') => newMap({ grid, levels: [{ id: 'g', name: 'Ground', z: 0, tiles: tiles() }], objects });
const chest = (extra) => ({ id: 'o1', def: 'chest', level: 'g', at: { q: 1, r: 0 }, state: 'closed', ...extra });

test('a thing in a cell turns in steps of the grid: 60 on hexes, 90 on squares', () => {
  assert.equal(turnStep(gridOf(map([]))), 60);
  assert.equal(turnStep(gridOf(map([], 'square'))), 90);
  for (const turn of [0, 60, 120, 180, 240, 300]) assert.deepEqual(lintMap(map([chest({ turn })])), [], `hex ${turn}`);
  for (const turn of [0, 90, 180, 270]) assert.deepEqual(lintMap(map([chest({ turn })], 'square')), [], `square ${turn}`);
});

test('lintMap refuses any other value, in plain words', () => {
  for (const turn of [360, -60, 90, 30, 60.5, '60', null, true]) assert.match(lintMap(map([chest({ turn })])).join(' '), /"o1" is turned by something that is not a step of 60 degrees, from 0 to 300/, `hex ${turn}`);
  for (const turn of [60, 120, 360, -90]) assert.match(lintMap(map([chest({ turn })], 'square')).join(' '), /step of 90 degrees, from 0 to 270/, `square ${turn}`);
});

test('a door cannot be turned', () => {
  const door = { id: 'd1', def: 'door-wooden', level: 'g', at: { q: 1, r: 0 }, state: 'closed', edge: 0, turn: 60 };
  assert.deepEqual(lintMap(map([door])), ['Door "d1" cannot be turned: it stands the way its hex edge or line runs.']);
  delete door.turn;
  assert.deepEqual(lintMap(map([door])), []);
});

const DM = { role: 'dm', userId: 'dm' }, PAT = { role: 'player', userId: 'pat' };
const ok = (r) => { assert.ok(r.ok, r.error); return r; };
// The party in a lit yard with a chest in it, Pat playing the fighter.
function yard(rule, grid = 'hex') {
  const s = newGame(5), cols = {};
  for (let q = -8; q <= 8; q++) for (let r = -2; r <= 2; r++) cols[`${q},${r}`] = { t: 'stone' };
  const m = newMap({ grid, starts: [{ q: -6, r: 0 }], levels: [{ id: 'g', name: 'Ground', z: 0, tiles: cols }], objects: [chest()] });
  ok(apply(s, { type: 'loadMap', map: m }, DM));
  ok(apply(s, { type: 'setting', key: 'autoEngage', value: false }, DM));
  ok(apply(s, { type: 'claim', entity: 'fighter', user: 'pat', userName: 'pat' }, PAT));
  if (rule !== 'rooms') ok(apply(s, { type: 'setting', key: 'sight', value: rule }, DM));
  return s;
}
const edit = (s, object) => apply(s, { type: 'mapEdit', ops: [{ op: 'object', object }] }, DM);
const theirs = (s) => view(s, PAT).map.objects.find((o) => o.id === 'o1');

test('the object edit keeps the turn, a move keeps it, and it changes nothing a thing blocks', () => {
  const s = yard('rooms'), before = s.map.objects[0];
  const blocks = ['move', 'sight'].map((w) => objectBlocks(before, w));
  ok(edit(s, { ...before, turn: 120 }));
  assert.equal(s.map.objects[0].turn, 120);
  assert.deepEqual(['move', 'sight'].map((w) => objectBlocks(s.map.objects[0], w)), blocks);
  ok(edit(s, { ...s.map.objects[0], at: { q: 2, r: 0 } }));
  assert.equal(s.map.objects[0].turn, 120);
  assert.match(edit(s, { ...s.map.objects[0], turn: 45 }).error, /step of 60 degrees/);
  assert.equal(s.map.objects[0].turn, 120, 'a refused edit changes nothing');
});

test('players are sent the turn of a thing in view, under every sight rule, and the change when it is turned', () => {
  for (const rule of ['rooms', 'los', 'light']) {
    const s = yard(rule);
    assert.equal('turn' in theirs(s), false, rule);
    ok(edit(s, chest({ turn: 120 })));
    assert.equal(theirs(s).turn, 120, rule);
    ok(edit(s, chest({ turn: 240 })));       // nothing else changed: the map sent must not be the one kept from before
    assert.equal(theirs(s).turn, 240, rule);
    ok(edit(s, chest()));
    assert.equal('turn' in theirs(s), false, rule);
  }
});

test('a remembered thing is sent the turn last seen, never a turn made since', () => {
  const s = yard('los');
  ok(edit(s, chest({ turn: 60 })));
  assert.deepEqual(s.map.seen.at.o1, { q: 1, r: 0, turn: 60 });
  // Walled off from the party: out of sight from now on.
  ok(apply(s, { type: 'mapEdit', ops: [{ op: 'wall', wall: { level: 'g', kind: 'wall', a: [-5, -100], b: [-5, 100] } }] }, DM));
  ok(edit(s, { ...s.map.objects[0], turn: 180 }));
  assert.deepEqual(theirs(s), { id: 'o1', def: 'chest', level: 'g', at: { q: 1, r: 0 }, state: 'closed', turn: 60 });
  ok(edit(s, chest()));
  assert.equal(theirs(s).turn, 60);
});

test('what is remembered is the turn last seen, beside q and r, and `at` stays q and r', () => {
  const o = chest({ turn: 180 });
  const m = { ...map([o]), seen: { tiles: {}, objects: { o1: 'closed' }, at: { o1: { q: 0, r: 0, turn: 60 } } } };
  assert.deepEqual(rememberedAs(m, o), chest({ at: { q: 0, r: 0 }, turn: 60 }));
  m.seen.at.o1 = { q: 0, r: 0 };       // seen before it was turned (and any old save)
  assert.deepEqual(rememberedAs(m, o), chest({ at: { q: 0, r: 0 } }));
  assert.equal('turn' in rememberedAs(m, o), false);
  assert.deepEqual(lintMap({ ...m, seen: { ...m.seen, at: { o1: { q: 0, r: 0, turn: 60 } } } }), []);
  assert.match(lintMap({ ...m, seen: { ...m.seen, at: { o1: { q: 0, r: 0, turn: 'x' } } } }).join(' '), /What the party has seen/);
});
