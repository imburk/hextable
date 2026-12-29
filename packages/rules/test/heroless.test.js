// #2316: the start page's Make a map runs a game with nobody in it: the engine, the views and the map editor's actions must take an empty party.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { apply } from '../src/engine.js';
import { newGame } from '../src/scenario.js';
import { view, viewEvents } from '../src/view.js';
import { newMap, lintMap } from '../src/map.js';

const DM = { role: 'dm' }, player = { role: 'player', userId: 'p1' };
const party = (s) => Object.values(s.entities).filter((e) => e.side === 'party');

for (const grid of ['hex', 'square']) {
  test(`a heroless game on ${grid}es: a new map, an edit and a second map go through apply(), and views are built`, () => {
    const s = newGame(3, { follow: true, heroless: true, ...(grid === 'square' && { grid }) });
    assert.deepEqual(party(s), []);
    assert.deepEqual(lintMap(s.map), []);
    const tiles = { '0,0': { t: 'grass', lift: 0.6 }, '1,0': { t: 'grass', lift: 0.6 } };
    const map = newMap({ id: 'new-map', name: 'New map', grid, levels: [{ id: 'ground', name: 'Ground', z: 0, tiles }], starts: [{ q: 0, r: 0, z: 0 }] });
    for (const action of [{ type: 'loadMap', map }, { type: 'mapEdit', ops: [{ op: 'tile', level: 'ground', at: { q: 1, r: 0 }, tile: { t: 'water', lift: 0.25, depth: 5 } }] }, { type: 'loadMap', map }]) {
      const r = apply(s, action, DM);
      assert.ok(r.ok, `${action.type}: ${r.error}`);
      assert.deepEqual(Object.values(s.entities), []);
      assert.ok(view(s, DM));
      assert.ok(view(s, player));
      viewEvents(r.events, s, player);
    }
  });
}

test('without the option the party is the four starters, as before', () => {
  assert.equal(party(newGame(3)).length, 4);
  assert.equal(party(newGame(3, { grid: 'square' })).length, 4);
});
