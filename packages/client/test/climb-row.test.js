// "Climb down/up <name>" (#1700): the Move row for a ladder or stair (an object that `connects`), read from the state and `moveOptions` only. The client imports the rules as ./shared,
// so the test lays the two side by side in a temporary folder, as water-walk-rows.test.js does.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, cpSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url)), tmp = mkdtempSync(join(tmpdir(), 'climbrow-'));
cpSync(join(here, '../../rules/src'), join(tmp, 'shared'), { recursive: true });
cpSync(join(here, '..'), tmp, { recursive: true, filter: (p) => !/[\\/](vendor|test)$/.test(p) });
after(() => rmSync(tmp, { recursive: true, force: true }));
const { climbRows, moveRows, groupRows } = await import(pathToFileURL(join(tmp, 'actionpanel.js')));
const { apply, current } = await import(pathToFileURL(join(tmp, 'shared/engine.js')));
const { newGame } = await import(pathToFileURL(join(tmp, 'shared/scenario.js')));
const { newMap } = await import(pathToFileURL(join(tmp, 'shared/map.js')));
const H = await import(pathToFileURL(join(tmp, 'shared/hex.js')));

const DM = { role: 'dm', userId: 'dm' };
const ok = (r) => { assert.ok(r.ok, r.error); return r; };

// Open ground; a ladder at -3,2 up to a platform 15 ft over the same hex; a "stair" down from 2,2 to a cellar at -20 ft under the hex 3,2 beside it.
function game({ fight = false } = {}) {
  const ground = Object.fromEntries(H.range({ q: 0, r: 0 }, 6).map((h) => [H.col(h), { t: 'stone' }]));
  const map = newMap({ id: 'rungs', name: 'Rungs', starts: [{ q: -1, r: 0 }],
    levels: [{ id: 'ground', name: 'Ground', z: 0, tiles: ground }, { id: 'deck', name: 'Deck', z: 15, tiles: { '-3,2': { t: 'stone' } } }, { id: 'cellar', name: 'Cellar', z: -20, tiles: { '3,2': { t: 'stone' }, '3,3': { t: 'stone' } } }],
    objects: [{ id: 'ladder', def: 'ladder', level: 'ground', at: { q: -3, r: 2 }, state: 'there', to: { q: -3, r: 2, z: 15 } },
      { id: 'stair', def: 'ladder', name: 'Stair down', level: 'ground', at: { q: 2, r: 2 }, state: 'there', to: { q: 3, r: 2, z: -20 } }] });
  const s = newGame(12);
  ok(apply(s, { type: 'loadMap', map }, DM));
  apply(s, { type: 'setting', key: 'autoEngage', value: false }, DM);
  for (const [id, q, r] of [['fighter', -3, 2], ['rogue', 0, 0], ['cleric', 5, -3], ['wizard', 4, 0]]) s.entities[id].pos = { q, r, z: 0 };
  if (fight) {
    const g = ok(apply(s, { type: 'spawn', monster: 'goblin-warrior', at: { q: 6, r: -2 } }, DM)).events.find((e) => e.type === 'spawned').id;
    Object.assign(s.entities[g], { hp: 500, maxHp: 500 });
    ok(apply(s, { type: 'startEncounter', center: { q: 0, r: 0 }, radius: 8 }, DM));
    for (let i = 0; i < 20 && current(s) !== 'fighter'; i++) ok(apply(s, { type: 'endTurn', actor: current(s) }, DM));
  }
  return s;
}
const rows = (s, id = 'fighter') => climbRows(s, s.entities[id]);

test('at the foot of a ladder the row is "Climb up Ladder", and its send is the move the engine lists', () => {
  const s = game();
  const [r] = rows(s);
  assert.equal(r.id, 'climb:ladder'); assert.equal(r.label, 'Climb up Ladder'); assert.equal(r.why, '');
  assert.deepEqual(r.send, { type: 'move', actor: 'fighter', to: { q: -3, r: 2, z: 15 } });
  assert.match(r.sub, /Up 15 ft/);
  ok(apply(s, r.send, DM));
  assert.deepEqual(s.entities.fighter.pos, { q: -3, r: 2, z: 15 });
  const [back] = rows(s);
  assert.equal(back.label, 'Climb down Ladder');
  assert.deepEqual(back.send.to, { q: -3, r: 2, z: 0 });
  ok(apply(s, back.send, DM));
  assert.deepEqual(s.entities.fighter.pos, { q: -3, r: 2, z: 0 });
});

test('beside the ladder the row is offered too, and it is a stair when it is named one', () => {
  const s = game();
  s.entities.fighter.pos = { q: -2, r: 2, z: 0 };
  assert.deepEqual(rows(s).map((r) => r.id), ['climb:ladder']);
  ok(apply(s, rows(s)[0].send, DM));
  assert.equal(s.entities.fighter.pos.z, 15);
  s.entities.rogue.pos = { q: 1, r: 2, z: 0 };
  const [st] = rows(s, 'rogue');
  assert.equal(st.label, 'Take the stair'); assert.match(st.sub, /Stair down · Down 20 ft/);
  assert.deepEqual(st.send.to, { q: 3, r: 2, z: -20 });
  ok(apply(s, st.send, DM));
  assert.deepEqual(s.entities.rogue.pos, { q: 3, r: 2, z: -20 });
});

test('the far end that cannot be tapped is left from the cellar, and a creature far from both ends has no row', () => {
  const s = game();
  s.entities.wizard.pos = { q: 3, r: 2, z: -20 };
  const [up] = rows(s, 'wizard');
  assert.equal(up.id, 'climb:stair'); assert.deepEqual(up.send.to, { q: 2, r: 2, z: 0 });
  assert.deepEqual(rows(s, 'cleric'), []);
  assert.deepEqual(rows(s, 'rogue'), []);
  assert.deepEqual(rows(s, 'cleric'), []);
});

test('a creature that cannot get across is shown the row greyed with a reason, and a fight asks for the turn', () => {
  const s = game({ fight: true });
  const [r] = rows(s);
  assert.equal(r.why, ''); assert.equal(r.keep, true);
  s.encounter.budget.move = 0;
  assert.match(rows(s)[0].why, /movement left/);
  const other = rows(s, 'rogue');
  assert.deepEqual(other, []);
  s.entities.rogue.pos = { q: -3, r: 2, z: 0 };
  assert.ok(rows(s, 'rogue')[0].why, 'not its turn: greyed with the engine\'s reason');
});

test('the row is among the Move rows, the Move group and the explore tiles; a map without a ladder has none', () => {
  const s = game();
  const f = s.entities.fighter;
  assert.ok(moveRows(s, f).some((r) => r.id === 'climb:ladder'));
  assert.ok(groupRows(s, f, 'explore').some((r) => r.id === 'climb:ladder' && r.grid));
  const t = game({ fight: true });
  assert.ok(groupRows(t, t.entities.fighter, 'move').some((r) => r.id === 'climb:ladder'));
  const plain = newGame(12);
  plain.entities.fighter.pos = { q: 0, r: 0, z: 0 };
  assert.deepEqual(climbRows(plain, plain.entities.fighter), []);
  assert.ok(!moveRows(plain, plain.entities.fighter).some((r) => r.id.startsWith('climb:')));
});
