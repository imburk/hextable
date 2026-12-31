// Vehicles that carry creatures (docs/specs/travel.md, Decision 8, stage W11).
import test from 'node:test';
import assert from 'node:assert/strict';
import { apply } from '../src/engine.js';
import { newGame } from '../src/scenario.js';
import { newMap } from '../src/map.js';
import { waterAt } from '../src/space.js';
import { KIT } from '../src/engine/resolve.js';
import { startEffect } from '../src/durations.js';
import { startZone } from '../src/zones.js';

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

// A fight on the field with a goblin far off in the order, the cart beside the fighter.
function fight(grid) {
  const t = field(grid), { s } = t;
  s.entities.foe = { ...structuredClone(Object.values(newGame(3).entities).find((e) => e.side !== 'party')), id: 'foe', pos: { q: 12, r: 5, z: 0 }, hidden: false };
  ok(apply(s, { type: 'startEncounter', center: { q: 6, r: 2 }, radius: 40 }, DM));
  assert.ok(s.encounter);
  return t;
}
for (const grid of ['hex', 'square']) {
  test(`${grid}: in a fight the move brings in nobody who was already on its ground, and shows no hidden passenger`, () => {
    const { s, a } = fight(grid);
    s.entities.foe.pos = { ...a.pos };
    s.entities.foe.pos.q += 1;
    s.entities[Object.keys(s.entities).find((id) => id !== a.id && id !== 'foe')].pos = { q: 9, r: 5, z: 0 };
    s.entities.foe.hidden = true;
    s.encounter.order = s.encounter.order.filter((o) => o.id !== 'foe');
    s.encounter.turn = 0;
    const r = ok(apply(s, { type: 'setObject', object: 'v', to: { q: 7, r: 2 } }, DM));
    assert.equal(s.entities.foe.pos.q, 8, 'carried');
    assert.ok(s.entities.foe.hidden);
    assert.ok(!r.events.some((e) => e.type === 'joined' || e.type === 'revealed'), JSON.stringify(r.events));
  });
  test(`${grid}: a passenger carried into Moonbeam makes its save`, () => {
    const { s, a } = fight(grid);
    const caster = Object.values(s.entities).find((e) => e.side === 'party' && e.id !== a.id);
    const fx = startEffect(s, { name: 'Moonbeam', spell: 'moonbeam', source: caster.id, conc: true, duration: '1 minute', level: 2 });
    startZone(s, fx, { def: { on: ['enter'], once: 'turn' }, area: { shape: 'sphere', size: 5 }, holder: caster, hexes: [{ q: 7, r: 2 }], origin: { q: 7, r: 2, z: 0 }, steps: [{ save: 'con', half: true, onFail: [{ damage: '2d10', type: 'radiant' }] }], src: { name: 'Moonbeam', spell: 'moonbeam', dc: 13 } }, []);
    const r = ok(apply(s, { type: 'setObject', object: 'v', to: { q: 7, r: 2 } }, DM));
    assert.ok(r.events.some((e) => e.type === 'save' && e.id === a.id), JSON.stringify(r.events));
  });
}
