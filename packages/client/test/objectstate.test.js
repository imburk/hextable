// The DM's object states (issue #1221): the rows and buttons offered, a tap's meaning, the action sent, and the words a hero is told at a closed way.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, cpSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url)), tmp = mkdtempSync(join(tmpdir(), 'objectstate-'));
cpSync(join(here, '../../rules/src'), join(tmp, 'shared'), { recursive: true });
cpSync(join(here, '..'), tmp, { recursive: true, filter: (p) => !/[\\/](vendor|test)$/.test(p) });
after(() => rmSync(tmp, { recursive: true, force: true }));
const imp = (f) => import(pathToFileURL(join(tmp, f)));
const { objectRows, stateAction, objectTapped, blockerFor, blockerWords, useChecks } = await imp('objectstate.js');
const { newGame } = await imp('shared/scenario.js');
const { apply, usesFor } = await imp('shared/engine.js');
const DM = { role: 'dm' };

// A hero with a lowered portcullis on the edge between its hex and the one east of it, a door and a pile elsewhere.
function world() {
  const s = newGame(7), e = Object.values(s.entities).find((x) => x.kind === 'pc'), level = s.map.levels[0];
  const east = { q: e.pos.q + 1, r: e.pos.r };
  level.tiles[`${east.q},${east.r}`] ??= { t: 'grass', h: 0 };
  s.map.objects = [
    { id: 'gate', def: 'portcullis', level: level.id, at: { q: e.pos.q, r: e.pos.r }, edge: 0, state: 'lowered', name: 'Barracks gate' },
    { id: 'heap', def: 'pile', level: level.id, at: { q: e.pos.q, r: e.pos.r + 3 }, state: 'open' },
    { id: 'door', def: 'door-wooden', level: level.id, at: { q: e.pos.q, r: e.pos.r + 2 }, edge: 1, state: 'closed' },
  ];
  return { s, e, east };
}

test('each object is a row with exactly the states its definition has, in its own words; a heap of items has none', () => {
  const { s } = world(), rows = objectRows(s);
  assert.deepEqual(rows.map((r) => r.id), ['gate', 'door']);
  const gate = rows[0];
  assert.equal(gate.name, 'Barracks gate');
  assert.equal(gate.stateName, 'lowered');
  assert.deepEqual(gate.states, [{ id: 'lowered', name: 'lowered', current: true }, { id: 'raised', name: 'raised', current: false }]);
  assert.deepEqual(rows[1].states.map((x) => x.id), ['closed', 'open', 'locked', 'broken']);
  assert.equal(rows[1].states.find((x) => x.id === 'broken').name, 'broken open');
});

test('a button sends setObject for a state the object has and is not in; the engine takes it for the DM and refuses a player', () => {
  const { s } = world();
  assert.equal(stateAction(s, 'gate', 'lowered'), null);
  assert.equal(stateAction(s, 'gate', 'sprung'), null);
  assert.equal(stateAction(s, 'nothing', 'open'), null);
  const a = stateAction(s, 'gate', 'raised');
  assert.deepEqual(a, { type: 'setObject', object: 'gate', state: 'raised' });
  assert.match(apply(s, a, { role: 'player', userId: 'p' }).error, /Only the DM/);
  assert.equal(s.map.objects[0].state, 'lowered');
  assert.ok(apply(s, a, DM).ok);
  assert.equal(s.map.objects[0].state, 'raised');
});

test('a tap picks the object on the hex, or the nearest within a hex; a tap far from any picks none', () => {
  const { s, e } = world();
  assert.equal(objectTapped(s, { q: e.pos.q, r: e.pos.r }), 'gate');
  assert.equal(objectTapped(s, { q: e.pos.q + 1, r: e.pos.r }), 'gate');
  assert.equal(objectTapped(s, { q: e.pos.q + 15, r: e.pos.r + 15 }), null);
});

test('a hero\'s refused walk past a lowered gate is told what stands there and what to do; a raised gate is no blocker', () => {
  const { s, e, east } = world();
  const b = blockerFor(s, e, east);
  assert.equal(b.id, 'gate');
  assert.deepEqual(b.verbs, [{ id: 'lift', name: 'Lift' }]);
  const near = usesFor(s, e).some((u) => u.object === 'gate');
  assert.equal(blockerWords(b, near), near ? 'The barracks gate is lowered. Use it: lift, from the Use list. Or ask the DM.' : 'The barracks gate is lowered. Go next to it to lift it, or ask the DM.');
  assert.ok(!/DC|\d/.test(blockerWords(b, true)));
  s.map.objects[0].state = 'raised';
  assert.equal(blockerFor(s, e, east), null);
});

test('an object with no way to use it says only the DM can change it', () => {
  assert.equal(blockerWords({ name: 'Statue', stateName: 'standing', verbs: [] }, false), 'The statue is standing. Only the DM can change that.');
  assert.equal(blockerWords(null, true), '');
});

test('a use with a check rolls dice (the definition\'s use list); one without does not', () => {
  const { s } = world();
  assert.equal(useChecks(s, { type: 'use', object: 'gate', verb: 'lift' }), true);
  assert.equal(useChecks(s, { type: 'use', object: 'door', verb: 'open' }), false);
  assert.equal(useChecks(s, { type: 'use', object: 'nothing', verb: 'open' }), false);
});
