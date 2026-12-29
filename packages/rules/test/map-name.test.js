// A map can be named (#2304, DEBT P8): a `mapEdit` of its own, cleaned and length-limited, and undone like any edit.
import test from 'node:test';
import assert from 'node:assert/strict';
import { apply } from '../src/engine.js';
import { newGame } from '../src/scenario.js';
import { MAP_NAME_MAX } from '../src/map.js';

const DM = { role: 'dm', userId: 'dm' };
const named = (s, name, ctx = DM) => apply(s, { type: 'mapEdit', ops: [{ op: 'name', name }] }, ctx);

test('the DM names the map: one cleaned line in the map document', () => {
  const s = newGame(1);
  assert.ok(named(s, '  The  drowned\n\tcrypt\u0007 ').ok);
  assert.equal(s.map.name, 'The drowned crypt');
});

test('an empty or too long name, and a player, change nothing', () => {
  const s = newGame(1), was = s.map.name;
  for (const bad of ['', '   ', '\n', 'x'.repeat(MAP_NAME_MAX + 1), 7, null, undefined, { a: 1 }]) assert.equal(named(s, bad).ok, false, String(bad));
  assert.equal(named(s, 'Mine', { role: 'player', userId: 'p1' }).ok, false);
  assert.equal(s.map.name, was);
  assert.ok(named(s, 'x'.repeat(MAP_NAME_MAX)).ok);
});
