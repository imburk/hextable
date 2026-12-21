// The desk's question for foes left out of a fight (#2024; adventurepanel.js `foesOut`, `outLine`, `bringSteps`, and the two buttons of the "Foes still stand" card in todo.js). Pure parts, with the rules
// beside them as ./shared (as adventurepanel.test.js does): the groups are what the engine holds a fight open for, and the one step each sends is one the engine takes.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, cpSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url)), tmp = mkdtempSync(join(tmpdir(), 'leftout-'));
cpSync(join(here, '../../rules/src'), join(tmp, 'shared'), { recursive: true });
cpSync(join(here, '..'), tmp, { recursive: true, filter: (p) => !/[\\/]test$/.test(p) });
after(() => rmSync(tmp, { recursive: true, force: true }));
const P = await import(pathToFileURL(join(tmp, 'adventurepanel.js')));
const { apply } = await import(pathToFileURL(join(tmp, 'shared/engine.js')));
const { newGame } = await import(pathToFileURL(join(tmp, 'shared/scenario.js')));
const DM = { role: 'dm', userId: 'dm' };
const must = (s, a) => { const r = apply(s, a, DM); assert.ok(r.ok, `${a.type}: ${r.error}`); return r; };
const byName = (s, n) => Object.values(s.entities).find((e) => e.name === n);

function table() {
  const s = newGame(5);
  for (const id of Object.keys(s.entities)) if (s.entities[id].side !== 'party') delete s.entities[id];
  const lv = s.map.levels[0];
  for (const k of Object.keys(lv.tiles)) lv.tiles[k] = { t: 'grass' };
  s.map.walls = []; s.map.objects = [];
  s.map.regions.push({ id: 'yard', name: 'Yard', level: lv.id, hexes: ['-6,0', '-5,0', '-5,1', '-4,0', '-4,1', '-3,0', '-3,1', '-2,0', '-2,1', '-1,0', '-1,1', '0,0', '0,1', '1,0', '1,1', '2,0', '3,0', '4,0'], revealed: true });
  s.map.regions.push({ id: 'barracks', name: 'Barracks', level: lv.id, hexes: ['5,0', '6,0', '5,1', '6,-1'], revealed: false });
  must(s, { type: 'setting', key: 'autoEngage', value: false });
  for (const [id, to] of [['wizard', { q: 0, r: 0 }], ['fighter', { q: -1, r: 1 }], ['rogue', { q: -2, r: 0 }], ['cleric', { q: -3, r: 1 }]]) must(s, { type: 'place', actor: id, to });
  must(s, { type: 'spawn', monster: 'goblin-warrior', at: { q: 4, r: 0 }, name: 'Near' });
  [['5', '0'], ['6', '0'], ['5', '1']].forEach(([q, r], i) => { must(s, { type: 'spawn', monster: 'goblin-warrior', at: { q: +q, r: +r }, name: `Skeleton ${i + 5}`, hidden: true }); byName(s, `Skeleton ${i + 5}`).enc = 'cliff/E1'; });
  return s;
}

test('no fight, nobody out: nothing to ask', () => {
  const s = table();
  assert.deepEqual(P.foesOut(s), []);
  must(s, { type: 'startEncounter', center: { q: 2, r: 0 }, radius: 8 });
  assert.equal(P.foesOut(s).length, 1);
  assert.deepEqual(P.foesOut({ ...s, encounter: null }), []);
  assert.equal(P.outLine([]), '');
});

test('a fight called with a staged room unshown: one group, the room named, the hidden counted, one line', () => {
  const s = table();
  must(s, { type: 'startEncounter', center: { q: 2, r: 0 }, radius: 8 });
  const [g, ...rest] = P.foesOut(s);
  assert.equal(rest.length, 0);
  assert.equal(g.place, 'Barracks');
  assert.equal(g.shown, false);
  assert.equal(g.ids.length, 3);
  assert.deepEqual(g.hidden.sort(), g.ids.slice().sort(), 'all three are hidden by the module');
  assert.equal(P.outLine([g]), `3 wait unseen in Barracks. They join when you show that room`, 'the words of the module card, which the adventure smoke pass reads');
  assert.equal(P.outLine([g, { ...g, place: 'Yard', shown: true, ids: ['a'] }]), '4 foes stand outside the fight: 3 in Barracks (not shown), 1 in Yard');
  assert.ok(P.outLine([g]).length < 120, 'one line');
});

test('Bring them in is one joinFight the engine takes: the room is shown, they are in the order, and the question is gone', () => {
  const s = table();
  must(s, { type: 'startEncounter', center: { q: 2, r: 0 }, radius: 8 });
  const [g] = P.foesOut(s);
  const steps = P.bringSteps(g);
  assert.equal(steps.length, 1);
  assert.equal(steps[0].type, 'joinFight');
  must(s, steps[0]);
  assert.deepEqual(P.foesOut(s), []);
  assert.equal(s.map.regions.find((x) => x.id === 'barracks').revealed, true);
  for (const id of g.ids) assert.ok(s.encounter.order.some((o) => o.id === id));
});

test('foes in a shown room outside the order are asked about too, without "not shown"; a dead one, a far one and the DM\'s own hidden one are not', () => {
  const s = table();
  must(s, { type: 'revealRegion', region: 'barracks' });
  must(s, { type: 'startEncounter', center: { q: 2, r: 0 }, radius: 8 });
  assert.deepEqual(P.foesOut(s), [], 'shown, so they joined');
  const t = table();
  delete byName(t, 'Skeleton 5').enc; // the DM's own hidden creature
  Object.assign(byName(t, 'Skeleton 6'), { hp: 0, dead: true });
  must(t, { type: 'startEncounter', center: { q: 2, r: 0 }, radius: 8 });
  const [g] = P.foesOut(t);
  assert.equal(g.ids.length, 1, 'only the staged, living one');
  assert.equal(P.outLine([g]), '1 waits unseen in Barracks. It joins when you show that room');
});

test('a region with no `revealed` at all is not shown (a module\'s rooms carry none until they are shown)', () => {
  const s = table();
  delete s.map.regions.find((x) => x.id === 'barracks').revealed;
  must(s, { type: 'startEncounter', center: { q: 2, r: 0 }, radius: 8 });
  assert.equal(P.foesOut(s)[0].shown, false);
});
