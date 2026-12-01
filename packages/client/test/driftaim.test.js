// Making a cloud's drift (issue #1103): which clouds have a drift to make, and the spaces the engine would accept.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, cpSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url)), tmp = mkdtempSync(join(tmpdir(), 'driftaim-'));
cpSync(join(here, '../../rules/src'), join(tmp, 'shared'), { recursive: true });
cpSync(join(here, '..'), tmp, { recursive: true, filter: (p) => !/[\\/](vendor|test)$/.test(p) });
after(() => rmSync(tmp, { recursive: true, force: true }));
const imp = (f) => import(pathToFileURL(join(tmp, f)));
const { drifters, driftMode, driftAct, driftWords, driftCells } = await imp('driftaim.js');
const { gridOf, key } = await imp('shared/grid.js');
const { newGame } = await imp('shared/scenario.js');

const S = newGame(7), G = gridOf(S.map);
const caster = { id: 'c1', pos: { q: 0, r: 0, z: 0 } };
const cloud = (o = {}) => ({ id: 'fx1', name: 'Incendiary Cloud', source: 'c1', zone: { origin: { q: 3, r: 0, z: 0 }, drift: { feet: 10, choose: true }, due: true, ...o } });

test('a cloud is offered only to its caster, while a chosen drift is due', () => {
  S.effects = [cloud(), cloud({ due: undefined }), { ...cloud(), id: 'fx3', source: 'c2' }, { ...cloud(), id: 'fx4', zone: { origin: { q: 3, r: 0, z: 0 }, drift: { feet: 10 }, due: true } }];
  assert.deepEqual(drifters(S, caster), [{ id: 'fx1', name: 'Incendiary Cloud', feet: 10 }]);
  assert.deepEqual(drifters(S, { id: 'nobody' }), []);
  assert.deepEqual(drifters(S, undefined), []);
});

test('the lit spaces are exactly the drift away and none nearer the caster', () => {
  S.effects = [cloud()];
  const cells = driftCells(S, caster, driftMode(drifters(S, caster)[0]), G);
  assert.ok(cells.length > 0);
  const o = S.effects[0].zone.origin;
  for (const k of cells) {
    const [q, r] = k.split(',').map(Number);
    assert.equal(G.dist(o, { q, r }), 2, k);
    assert.ok(G.dist({ q, r }, caster.pos) >= G.dist(o, caster.pos), k);
  }
  assert.ok(cells.includes(key({ q: 5, r: 0 })), 'straight away from the caster');
  assert.ok(!cells.includes(key({ q: 1, r: 0 })), 'not toward the caster');
  assert.deepEqual(driftCells(S, caster, driftMode(drifters(S, caster)[0]), G, () => false), []);
  assert.deepEqual(driftCells(S, caster, { effect: 'gone' }, G), []);
});

test('the action and the words', () => {
  const m = driftMode({ id: 'fx1', name: 'Incendiary Cloud', feet: 10 });
  assert.deepEqual(driftAct('c1', m, { q: 5, r: 0, z: 0 }), { type: 'moveZone', actor: 'c1', effect: 'fx1', to: { q: 5, r: 0 }, drift: true });
  assert.match(driftWords('Incendiary Cloud', 10), /10 ft/);
});

// #1125 (DEBT T143, 8): what a player is actually sent (the rules' own view) offers the caster's player the drift, as the DM is offered it.
const { apply, current } = await imp('shared/engine.js');
const { view } = await imp('shared/view.js');
const DM = { role: 'dm', userId: 'dm' };
const must = (r) => { assert.ok(r.ok, r.error); return r; };
function playerViewOfCloud() {
  const s = newGame(5);
  for (const id of Object.keys(s.entities)) if (s.entities[id].side !== 'party') delete s.entities[id];
  for (const k of Object.keys(s.map.levels[0].tiles)) s.map.levels[0].tiles[k] = { t: 'grass' };
  s.settings.autoEngage = false;
  for (const [id, q, r] of [['wizard', 0, 0], ['fighter', -3, 0]]) must(apply(s, { type: 'place', actor: id, to: { q, r } }, DM));
  Object.assign(s.entities.wizard, { slots: { 8: 2 }, slotsMax: { 8: 2 } });
  s.entities.wizard.spells.push('incendiary-cloud');
  for (const e of Object.values(s.entities)) e.hp = e.maxHp = 300;
  const g = s.entities[must(apply(s, { type: 'spawn', monster: 'goblin-warrior', at: { q: 11, r: 0 } }, DM)).events[0].id]; g.hp = g.maxHp = 300;
  must(apply(s, { type: 'startEncounter', center: { q: 0, r: 0 }, radius: 14 }, DM));
  const turnOf = (id) => { for (let i = 0; i < 40 && current(s) !== id; i++) must(apply(s, { type: 'endTurn', actor: current(s) }, DM)); };
  turnOf('wizard');
  must(apply(s, { type: 'cast', actor: 'wizard', spell: 'incendiary-cloud', slot: 8, hex: { q: 5, r: 0 } }, DM));
  must(apply(s, { type: 'endTurn', actor: 'wizard' }, DM)); turnOf('wizard');
  return { s, v: view(s, { role: 'player', userId: 'p1' }) };
}
test('a player is offered the drift of its own caster\'s cloud, from the view the server sends', () => {
  const { s, v } = playerViewOfCloud();
  const wiz = v.entities.wizard;
  assert.deepEqual(drifters(v, wiz), [{ id: s.effects[0].id, name: 'Incendiary Cloud', feet: 10 }], 'the cloud\'s own id and its caster are sent');
  const cells = driftCells(v, wiz, driftMode(drifters(v, wiz)[0]), gridOf(v.map));
  assert.ok(cells.includes(key({ q: 7, r: 0 })), 'the spaces are lit');
  assert.deepEqual(drifters(v, v.entities.fighter), [], 'not offered for another creature');
  assert.equal(driftAct('wizard', driftMode(drifters(v, wiz)[0]), { q: 7, r: 0 }).effect, s.effects[0].id, 'the action names the effect by the id the engine knows');
});
test('a cloud whose centre the party has not seen is not offered (no place to aim from)', () => {
  const { v } = playerViewOfCloud();
  v.effects[0].zone.origin = { z: 0 };
  assert.deepEqual(drifters(v, v.entities.wizard), []);
  assert.deepEqual(driftCells(v, v.entities.wizard, { effect: v.effects[0].id }, gridOf(v.map)), []);
});
