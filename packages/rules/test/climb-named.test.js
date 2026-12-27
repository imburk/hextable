// #2217: `move` with `climb` names a ladder or stair instead of a place; the engine finds its other end. Refusals about a far floor a player is not sent are one line.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { apply, current } from '../src/engine.js';
import { newGame } from '../src/scenario.js';
import { newMap } from '../src/map.js';
import * as H from '../src/hex.js';

const DM = { role: 'dm', userId: 'dm' }, PAT = { role: 'player', userId: 'pat' };
const ok = (r) => { assert.ok(r.ok, r.error); return r; };
// A stair at 2,0 down to a cellar under 3,0 and, with `beside`, its neighbours.
function game({ z = -30, beside = true, shown = false, cells = beside ? ['3,0', '4,0', '3,1'] : ['3,0'] } = {}) {
  const ground = Object.fromEntries(H.range({ q: 0, r: 0 }, 4).map((h) => [H.col(h), { t: 'stone' }]));
  const under = Object.fromEntries(cells.map((k) => [k, { t: 'stone' }]));
  const map = newMap({ id: 'stair', name: 'Stair', starts: [{ q: -1, r: 0 }],
    levels: [{ id: 'ground', name: 'Ground', z: 0, tiles: ground }, { id: 'cellar', name: 'Cellar', z, tiles: under }],
    objects: [{ id: 'stair', def: 'ladder', name: 'Stair', level: 'ground', at: { q: 2, r: 0 }, state: 'there', to: { q: 3, r: 0, z } }],
    regions: [{ id: 'yard', name: 'Yard', level: 'ground', hexes: Object.keys(ground), revealed: true }, { id: 'c', name: 'C', level: 'cellar', hexes: Object.keys(under), revealed: shown }] });
  const s = newGame(12);
  ok(apply(s, { type: 'loadMap', map }, DM));
  apply(s, { type: 'setting', key: 'autoEngage', value: false }, DM);
  for (const [id, q, r] of [['fighter', 2, 0], ['rogue', 0, 0], ['cleric', -2, 1], ['wizard', -2, 0]]) s.entities[id].pos = { q, r, z: 0 };
  s.entities.fighter.owner = 'pat';
  return s;
}
const climb = (s, who = PAT) => apply(s, { type: 'move', actor: 'fighter', climb: 'stair' }, who);
const goblin = (s, at) => ok(apply(s, { type: 'spawn', monster: 'goblin-warrior', at }, DM)).events.find((e) => e.type === 'spawned').id;
const fight = (s) => {
  goblin(s, { q: -4, r: 2 });
  ok(apply(s, { type: 'startEncounter', center: { q: 0, r: 0 }, radius: 8 }, DM));
  for (let i = 0; i < 20 && current(s) !== 'fighter'; i++) ok(apply(s, { type: 'endTurn', actor: current(s) }, DM));
  return s;
};

test('climb goes to the other end, from on or beside either end', () => {
  const s = game();
  ok(climb(s));
  assert.deepEqual(s.entities.fighter.pos, { q: 3, r: 0, z: -30 });
  ok(climb(s));
  assert.deepEqual(s.entities.fighter.pos, { q: 2, r: 0, z: 0 });
  s.entities.fighter.pos = { q: 1, r: 0, z: 0 };
  ok(climb(s));
  assert.equal(s.entities.fighter.pos.z, -30);
});

test('the far end held by one who climbed first: the climb ends beside it', () => {
  const s = game({ shown: true });
  s.entities.rogue.pos = { q: 3, r: 0, z: -30 };
  ok(climb(s));
  const p = s.entities.fighter.pos;
  assert.equal(p.z, -30);
  assert.equal(H.dist(p, { q: 3, r: 0 }), 1);
});

test('a creature the party does not know of on the only place beside the held far end is found, not refused', () => {
  for (const lurking of [false, true]) {
    const s = game({ shown: true, cells: ['3,0', '4,0'] });
    s.entities.rogue.pos = { q: 3, r: 0, z: -30 };
    const g = lurking ? goblin(s, { q: 4, r: 0, z: -30 }) : null;
    if (g) s.entities[g].hidden = true;
    ok(climb(s));
    if (g) assert.ok(!s.entities[g].hidden, 'it is found');
    else assert.deepEqual(s.entities.fighter.pos, { q: 4, r: 0, z: -30 });
  }
});

test('refused: far from both ends and an unknown thing (the same words), a place named with it, a bad id', () => {
  const s = game();
  s.entities.fighter.pos = { q: -3, r: 0, z: 0 };
  const before = JSON.stringify(s), a = climb(s), b = apply(s, { type: 'move', actor: 'fighter', climb: 'nothing' }, PAT);
  assert.equal(a.ok, false); assert.equal(a.error, b.error);
  assert.equal(apply(s, { type: 'move', actor: 'fighter', climb: 'stair', to: { q: 0, r: 0 } }, PAT).ok, false);
  assert.equal(apply(s, { type: 'move', actor: 'fighter', climb: 7 }, PAT).ok, false);
  assert.equal(JSON.stringify(s), before);
});

test('in a fight, too deep and a creature in the way read the same to a player; the DM is told how it is', () => {
  const deep = fight(game({ z: -60 })), held = game({ z: -10, beside: false });
  goblin(held, { q: 3, r: 0, z: -10 });
  fight(held);
  const before = JSON.stringify(deep), a = climb(deep), b = climb(held);
  assert.equal(a.ok, false); assert.equal(b.ok, false);
  assert.equal(a.error, b.error);
  assert.match(a.error, /can't climb Stair from here now/);
  assert.equal(JSON.stringify(deep), before);
  assert.match(climb(deep, DM).error, /Too far/);
});
