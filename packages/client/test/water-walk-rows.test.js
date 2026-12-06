// "Go under" and "Surface" (DEBT T155 (2), docs/specs/fly-swim-control.md, "Build notes (Water Walk's Bonus Action, #1150)"): the Move rows of a Water Walker, read from the
// state and `moveOptions` only. The client imports the rules as ./shared, so the test lays the two side by side in a temporary folder, as actionpanel.test.js does.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, cpSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url)), tmp = mkdtempSync(join(tmpdir(), 'wwrows-'));
cpSync(join(here, '../../rules/src'), join(tmp, 'shared'), { recursive: true });
cpSync(join(here, '..'), tmp, { recursive: true, filter: (p) => !/[\\/](vendor|test)$/.test(p) });
after(() => rmSync(tmp, { recursive: true, force: true }));
const { waterWalkRows, moveRows, groupRows, offered } = await import(pathToFileURL(join(tmp, 'actionpanel.js')));
const { apply, current } = await import(pathToFileURL(join(tmp, 'shared/engine.js')));
const { newGame } = await import(pathToFileURL(join(tmp, 'shared/scenario.js')));

const DM = { role: 'dm', userId: 'dm' };
const ok = (r) => { assert.ok(r.ok, r.error); return r; };

function walker({ fight = false } = {}) {
  const s = newGame(7);
  for (const id of Object.keys(s.entities)) if (id !== 'fighter' && id !== 'wizard') delete s.entities[id];
  const tiles = s.map.levels[0].tiles;
  for (const t of Object.values(tiles)) { t.t = 'grass'; delete t.depth; }
  for (let q = 1; q <= 4; q++) for (let r = -4; r <= 4; r++) if (tiles[`${q},${r}`]) tiles[`${q},${r}`] = { t: 'water', depth: 20 };
  s.settings.autoEngage = false;
  Object.assign(s.entities.wizard, { pos: { q: -3, r: 0, z: 0 }, hp: 500, maxHp: 500, slots: { 3: 3 }, slotsMax: { 3: 3 } }); s.entities.wizard.spells.push('water-walk');
  Object.assign(s.entities.fighter, { pos: { q: 2, r: 0, z: 0 }, hp: 500, maxHp: 500, speed: 30 });
  if (fight) { const g = ok(apply(s, { type: 'spawn', monster: 'goblin-warrior', at: { q: -8, r: 0 } }, DM)).events.find((e) => e.type === 'spawned').id; Object.assign(s.entities[g], { hp: 500, maxHp: 500 }); }
  ok(apply(s, { type: 'cast', actor: 'wizard', spell: 'water-walk', targets: ['fighter'], slot: 3 }, DM));
  if (fight) { ok(apply(s, { type: 'startEncounter', center: { q: 0, r: 0 }, radius: 8 }, DM)); for (let i = 0; i < 20 && current(s) !== 'fighter'; i++) ok(apply(s, { type: 'endTurn', actor: current(s) }, DM)); }
  return s;
}
const one = (s, id = 'fighter') => waterWalkRows(s, s.entities[id]);

test('on the surface a Water Walker is offered Go under, one step down; under it, Surface, up to the surface', () => {
  const s = walker();
  let [r] = one(s);
  assert.equal(r.id, 'dive'); assert.equal(r.label, 'Go under'); assert.equal(r.why, '');
  assert.deepEqual(r.send, { type: 'move', actor: 'fighter', to: { q: 2, r: 0, z: -5 } });
  assert.match(r.sub, /Bonus Action/);
  ok(apply(s, r.send, DM));
  s.entities.fighter.pos.z = -15;
  [r] = one(s);
  assert.equal(r.id, 'surface'); assert.equal(r.why, '');
  assert.deepEqual(r.send.to, { q: 2, r: 0, z: 0 });
  ok(apply(s, r.send, DM));
  assert.equal(s.entities.fighter.pos.z, 0);
});

test('a creature that does not walk on water, or is on dry land, has neither row', () => {
  const s = walker();
  assert.deepEqual(one(s, 'wizard'), []);
  s.entities.fighter.pos = { q: 0, r: 0, z: 0 };
  assert.deepEqual(one(s), []);
  const t = newGame(7); t.entities.fighter.pos = { q: 2, r: 0, z: 0 };
  assert.deepEqual(waterWalkRows(t, t.entities.fighter), []);
});

test('in a fight the row takes the Bonus Action and is greyed with the engine\'s reason once it is spent; the row is in the Move group', () => {
  const s = walker({ fight: true });
  const [r] = one(s);
  assert.equal(r.time, 'bonus'); assert.equal(r.chip, 'Bonus'); assert.equal(r.why, '');
  assert.ok(groupRows(s, s.entities.fighter, 'move').some((x) => x.id === 'dive'));
  ok(apply(s, r.send, DM));
  assert.equal(s.encounter.budget.bonus, 0);
  const [up] = one(s);
  assert.equal(up.id, 'surface'); assert.match(up.why, /Bonus Action/); assert.ok(offered(up), 'stays on the screen in a fight, greyed');
  const refused = apply(s, up.send, DM);
  assert.equal(refused.ok, false); assert.match(refused.error, /Bonus Action/);
});

test('it is greyed on another creature\'s turn', () => {
  const s = walker({ fight: true });
  ok(apply(s, { type: 'endTurn', actor: 'fighter' }, DM));
  assert.notEqual(current(s), 'fighter');
  assert.match(one(s)[0].why, /turn/);
});

test('out of a fight it is not greyed and costs no turn budget', () => {
  const s = walker();
  const [r] = one(s);
  assert.equal(r.time, null); assert.equal(r.why, '');
  assert.ok(moveRows(s, s.entities.fighter).some((x) => x.id === 'dive'));
});
