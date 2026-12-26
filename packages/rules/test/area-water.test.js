// #2202: an area whose point of origin is aimed at water. With no depth named the point is at the water's surface, and a creature on the bank, on a ledge or swimming beside it is caught as from
// dry ground, on hexes and on squares, for the DM and for a player, and the preview on what a player is sent names the same creatures. A wall between the water and a ledge still shelters it.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { SPELLS } from '../src/content/index.js';
import { aimArea, apply } from '../src/engine.js';
import { gridOf } from '../src/grid.js';
import { newMap } from '../src/map.js';
import { newGame } from '../src/scenario.js';
import { view } from '../src/view.js';
import { walledOff } from '../../client/walledoff.js';

const DM = { role: 'dm', userId: 'dm' };
const ok = (r) => { assert.ok(r.ok, r.error); return r; };
const BALL = SPELLS.fireball.area;

// Water for q < 0 (`depth` feet deep, its surface at 0), a bank at 0 for q = 0 and 1, a ledge 10 feet up from q = 2. The wizard stands on the ledge; a foe on the bank, one on the ledge,
// one swimming at the surface and one under it.
function cove(grid, depth, walls = []) {
  const tiles = {};
  for (let q = -8; q < 8; q++) for (let r = 0; r < 6; r++) tiles[`${q},${r}`] = q < 0 ? { t: 'water', depth } : q < 2 ? { t: 'stone' } : { t: 'stone', h: 10 };
  const s = newGame(7);
  ok(apply(s, { type: 'loadMap', map: newMap({ id: 'cove', name: 'Cove', grid, starts: [{ q: 4, r: 2 }], walls, levels: [{ id: 'g', name: 'G', z: 0, tiles }] }) }, DM));
  ok(apply(s, { type: 'setting', key: 'autoEngage', value: false }, DM));
  const w = 'wizard', rest = ['bank', 'ledge', 'swim', 'under'];
  s.entities[w].owner = 'p';
  for (const id of rest) s.entities[id] = { ...structuredClone(s.entities.fighter), id, name: id, side: 'foe', kind: 'npc' };
  for (const id of Object.keys(s.entities)) if (id !== w && !rest.includes(id)) delete s.entities[id];
  Object.assign(s.entities[w], { pos: { q: 4, r: 2, z: 10 }, slots: { 3: 3 }, slotsMax: { 3: 3 } });
  if (!s.entities[w].spells.includes('fireball')) s.entities[w].spells.push('fireball');
  const at = [{ q: 0, r: 2, z: 0 }, { q: 2, r: 2, z: 10 }, { q: -2, r: 2, z: 0 }, { q: -3, r: 3, z: -5 }];
  rest.forEach((id, i) => Object.assign(s.entities[id], { pos: at[i], size: 'medium', hp: 200, maxHp: 200, hidden: false }));
  const [bank, ledge, swim] = rest;
  return { s, w, bank, ledge, swim };
}

for (const grid of ['hex', 'square']) for (const depth of [5, 10, 30]) {
  test(`${grid}, water ${depth} ft deep: a Fireball aimed at it catches the bank, the ledge and the swimmers`, () => {
    const { s, w, bank, ledge, swim } = cove(grid, depth);
    assert.equal(gridOf(s.map).kind, grid);
    const aim = { q: -1, r: 2 }, lay = aimArea(s, s.entities[w], 'Fireball', BALL, 150, aim);
    assert.deepEqual(lay.origin, { q: -1, r: 2, z: 0 });
    assert.deepEqual(lay.targets.map((t) => t.id).filter((id) => id !== w).sort(), [bank, ledge, swim].sort());      // not the one under the surface, which keeps the rule it has: the surface is between
    // the player's preview, on what the player is sent
    const seen = view(s, { role: 'player', userId: 'p', entities: [w] });
    assert.deepEqual(aimArea(seen, seen.entities[w], 'Fireball', BALL, 150, aim).targets.map((t) => t.id).sort(), lay.targets.map((t) => t.id).sort());
    for (const who of [DM, { role: 'player', userId: 'p', entities: [w] }]) {
      const g = structuredClone(s), cast = () => ok(apply(g, { type: 'cast', actor: w, spell: 'fireball', slot: 3, hex: aim }, who));
      cast();
      if (g.entities[swim].hp === 200) {      // a harmful cast out of a fight starts one, and spends nothing
        for (let i = 0; i < 6 && g.encounter.order[g.encounter.turn].id !== w; i++) ok(apply(g, { type: 'endTurn', actor: g.encounter.order[g.encounter.turn].id }, DM));
        cast();
      }
      const saved = new Set([bank, ledge, swim].filter((id) => g.entities[id].hp < 200));
      for (const id of [bank, ledge, swim]) assert.ok(saved.has(id), `${who.role}: ${id} is hurt`);
    }
  });
}

test('a wall between the water and the ledge shelters it, and the aim can say so', () => {
  const G = gridOf({ grid: 'square' });
  const x = G.center({ q: 0, r: 0 })[0] - 2.5, y = G.center({ q: 0, r: 0 })[1];      // the water's edge
  const { s, w, bank, ledge, swim } = cove('square', 10, [{ id: 'edge', level: 'g', kind: 'wall', a: [x, y - 20], b: [x, y + 40] }]);
  const aim = { q: -1, r: 2 }, lay = aimArea(s, s.entities[w], 'Fireball', BALL, 150, aim), ids = lay.targets.map((t) => t.id);
  assert.ok(ids.includes(swim) && !ids.includes(bank) && !ids.includes(ledge));
  const out = walledOff(aimArea, s, s.entities[w], 'Fireball', BALL, 150, aim, undefined, lay.targets).map((t) => t.id);
  assert.ok(out.includes(bank) && out.includes(ledge) && !out.includes(swim));
});
