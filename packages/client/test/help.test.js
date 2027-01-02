// The Help rows (#2445): one per enemy within 5 feet, and "Help with a check" with the allies and the helper's skills. The client imports the rules as ./shared, so the test lays the two side by side, as actionpanel.test.js does.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, cpSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url)), tmp = mkdtempSync(join(tmpdir(), 'helprows-'));
cpSync(join(here, '../../rules/src'), join(tmp, 'shared'), { recursive: true });
cpSync(join(here, '..'), tmp, { recursive: true, filter: (p) => !/[\\/](vendor|test)$/.test(p) });
after(() => rmSync(tmp, { recursive: true, force: true }));
const imp = (f) => import(pathToFileURL(join(tmp, f)));
const { helpRows, groupsFor, panelContext } = await imp('actionpanel.js');
const { helpLine } = await imp('logview.js');
const { apply, current } = await imp('shared/engine.js');
const { newGame } = await imp('shared/scenario.js');

const DM = { role: 'dm', userId: 'dm' };
const ok = (r) => { assert.ok(r.ok, r.error); return r; };
const beside = (e) => ({ q: e.pos.q + 1, r: e.pos.r, z: e.pos.z });
const groupIds = (s, e, id) => groupsFor(s, e, panelContext(s, e, { mine: true }), {}).groups.find((g) => g.id === id).offered.map((r) => r.id).filter((x) => x.startsWith('help:'));

test('out of a fight: one row for a check, with the allies and the skills the helper has; no distraction', () => {
  const s = newGame(7), e = s.entities.fighter, rows = helpRows(s, e);
  assert.deepEqual(rows.map((r) => r.id), ['help:check']);
  assert.equal(rows[0].why, '');
  assert.equal(rows[0].chip, '', 'free');
  assert.deepEqual(rows[0].allies.map((a) => a.id).sort(), ['cleric', 'rogue', 'wizard']);
  assert.ok(rows[0].skills.length > 0);
  assert.deepEqual(groupIds(s, e, 'explore'), ['help:check']);
  ok(apply(s, { ...rows[0].send, target: 'rogue', skill: rows[0].skills[0].id }, DM));
});

test('in a fight: a row for each enemy within 5 feet, and a greyed one that says why when there is none', () => {
  const s = newGame(7), e = s.entities.fighter;
  for (const id of Object.keys(s.entities)) if (s.entities[id].side !== 'party') delete s.entities[id];
  const far = ok(apply(s, { type: 'spawn', monster: 'goblin-warrior', at: { q: e.pos.q + 6, r: e.pos.r } }, DM)).events[0].id;
  ok(apply(s, { type: 'startEncounter', center: e.pos, radius: 40 }, DM));
  for (let i = 0; i < 20 && current(s) !== 'fighter'; i++) ok(apply(s, { type: 'endTurn', actor: current(s) }, DM));
  let rows = helpRows(s, s.entities.fighter);
  assert.deepEqual(rows.map((r) => r.id), ['help:distract', 'help:check']);
  assert.equal(rows[0].why, 'No enemy is within 5 feet.');
  assert.deepEqual(groupIds(s, s.entities.fighter, 'defend'), ['help:check'], 'a greyed row is not offered in a fight (R29)');
  ok(apply(s, { type: 'place', actor: far, to: beside(s.entities.fighter) }, DM));
  rows = helpRows(s, s.entities.fighter);
  assert.deepEqual(rows.map((r) => r.id), [`help:foe:${far}`, 'help:check']);
  assert.equal(rows[0].why, '');
  assert.equal(rows[0].time, 'action');
  ok(apply(s, rows[0].send, DM));
  assert.deepEqual(groupIds(s, s.entities.fighter, 'defend'), [], 'the Action is spent: not offered');
});

test('a companion is named as the log names it', () => {
  const s = newGame(7), e = s.entities.fighter;
  const owl = ok(apply(s, { type: 'spawn', monster: 'owl', at: { q: e.pos.q, r: e.pos.r + 2 }, name: 'Hoot' }, DM)).events[0].id;
  ok(apply(s, { type: 'bond', actor: owl, to: 'fighter', kind: 'familiar' }, DM));
  assert.equal(helpRows(s, e)[0].allies.find((a) => a.id === owl).name, `${e.name}'s Hoot`);
});

test('the log says it in plain words', () => {
  const n = (id) => ({ a: 'Tamsin', b: 'Bram', g: 'Goblin' })[id];
  assert.equal(helpLine({ id: 'a', target: 'g' }, n), 'Tamsin distracts Goblin (Help): the next attack on it by an ally of Tamsin has Advantage.');
  assert.equal(helpLine({ id: 'a', target: 'b', skill: 'sleight-of-hand' }, n), 'Tamsin helps Bram: Advantage on the next Sleight of Hand check.');
});
