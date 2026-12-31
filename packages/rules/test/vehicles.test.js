// Vehicles that carry creatures (docs/specs/travel.md, Decision 8, stage W11).
import test from 'node:test';
import assert from 'node:assert/strict';
import { apply } from '../src/engine.js';
import { newGame } from '../src/scenario.js';
import { newMap } from '../src/map.js';
import { waterAt } from '../src/space.js';
import { KIT } from '../src/engine/resolve.js';

const DM = { role: 'dm' };
const PLAYER = { role: 'player', userId: 'u1' };
const ok = (r) => { assert.ok(r.ok, r.error); return r; };

// An open field, the fighter and the rogue on a cart's deck (or a rowboat's on water).
function field(grid, def = 'cart', ground = 'grass', low = false) {
  const tiles = {};
  for (let q = 0; q < 14; q++) for (let r = 0; r < 6; r++) { const t = r > 3 ? 'grass' : ground; tiles[`${q},${r}`] = { t, h: low && q === 0 ? -20 : 0, ...(t === 'water' ? { depth: 10 } : {}) }; }
  const s = newGame(3, grid === 'square' ? { grid } : undefined);
  const keep = Object.values(s.entities).filter((e) => e.side === 'party').slice(0, 2);
  for (const id of Object.keys(s.entities)) if (!keep.some((e) => e.id === id)) delete s.entities[id];
  ok(apply(s, { type: 'loadMap', map: newMap({ grid, levels: [{ id: 'ground', name: 'Ground', z: 0, tiles }], objects: [{ id: 'v', def, level: 'ground', at: { q: 1, r: 2 }, state: def === 'cart' ? 'standing' : 'afloat' }] }) }, DM));
  const st = ok(apply(s, { type: 'place', actor: keep[0].id, to: { q: 1, r: 2 } }, DM));
  ok(apply(s, { type: 'place', actor: keep[1].id, to: { q: 2, r: 2 } }, DM));
  assert.ok(st);
  return { s, a: s.entities[keep[0].id], b: s.entities[keep[1].id] };
}

for (const grid of ['hex', 'square']) {
  test(`${grid}: a cart moved 30 feet takes its two passengers along`, () => {
    const { s, a, b } = field(grid);
    const r = ok(apply(s, { type: 'setObject', object: 'v', to: { q: 7, r: 2 } }, DM));
    assert.deepEqual([s.map.objects[0].at, a.pos, b.pos], [{ q: 7, r: 2 }, { q: 7, r: 2, z: 0 }, { q: 8, r: 2, z: 0 }]);
    assert.equal(r.events.filter((e) => e.type === 'placed').length, 2);
  });
  test(`${grid}: a move that cannot be is refused and changes nothing; only the DM drives`, () => {
    const { s } = field(grid);
    for (const [to, ctx] of [[{ q: 13, r: 2 }, DM], [{ q: 7, r: 2 }, PLAYER]]) {
      const before = JSON.stringify(s);
      assert.equal(apply(s, { type: 'setObject', object: 'v', to }, ctx).ok, false);
      assert.equal(JSON.stringify(s), before);
    }
  });
  test(`${grid}: a rowboat floats, and those in it are not in the water`, () => {
    const { s, a } = field(grid, 'rowboat', 'water');
    assert.equal(waterAt(s.map, a.pos), null);
    ok(apply(s, { type: 'setObject', object: 'v', to: { q: 7, r: 2 } }, DM));
    assert.equal(waterAt(s.map, a.pos), null);
    ok(apply(s, { type: 'place', actor: a.id, to: { q: 4, r: 0 } }, DM));
    assert.ok(waterAt(s.map, a.pos), 'off the deck is in the water');
  });
}

test('a passenger pushed off the deck is off it; one moved off it with nothing to hold it falls', () => {
  for (const grid of ['hex', 'square']) {
    const { s, a, b } = field(grid, 'cart', 'grass', true), ev = [];
    KIT.push(s, a, 5, 'toward', { q: 1, r: 0, z: 0 }, ev);
    assert.equal(a.pos.r, 1, JSON.stringify(ev));
    ok(apply(s, { type: 'setObject', object: 'v', to: { q: 7, r: 2 } }, DM));
    assert.deepEqual([a.pos.q, b.pos.q], [1, 8], 'the one pushed off stays behind');
    // Over the drop at q = 0, at the height of the cart's bed, there is nothing under it.
    const r = ok(apply(s, { type: 'place', actor: a.id, to: { q: 0, r: 1, z: 0 } }, DM));
    assert.equal(a.pos.z, -20, JSON.stringify(r.events));
    assert.ok(r.events.some((e) => e.type === 'fell'));
  }
});
