// KT55 dress rehearsal, the client's parts of #2102. Knock's list (objectaim.js `objectsWhere`, minor 5): an object on the floor above, behind the floor between, is not offered, and
// distance counts height, as the engine's `aimObject` judges a cast. The log's line of an object (logview.js `objectLogWords`, small thing 1): a proper map name is not lowercased.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, cpSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url)), tmp = mkdtempSync(join(tmpdir(), 'kt55-engine-'));
cpSync(join(here, '../../rules/src'), join(tmp, 'shared'), { recursive: true });
cpSync(join(here, '..'), tmp, { recursive: true, filter: (p) => !/[\\/](vendor|test)$/.test(p) });
after(() => rmSync(tmp, { recursive: true, force: true }));
const imp = (f) => import(pathToFileURL(join(tmp, f)));
const { objectsFor } = await imp('objectaim.js');
const { objectLogWords } = await imp('logview.js');
const { SPELLS } = await imp('shared/content/index.js');
const { apply } = await imp('shared/engine.js');
const { newMap } = await imp('shared/map.js');
const { newGame } = await imp('shared/scenario.js');

const DM = { role: 'dm', userId: 'dm' };
// Two whole floors, the cellar 30 ft under the ground; a locked door on each, 15 ft across on the cellar and 25 ft across on the ground.
function cellars() {
  const ground = {}, cellar = {};
  for (let q = -6; q <= 6; q++) for (let r = -4; r <= 4; r++) { ground[`${q},${r}`] = { t: 'stone' }; cellar[`${q},${r}`] = { t: 'stone' }; }
  const s = newGame(4);
  const r = apply(s, { type: 'loadMap', map: newMap({ id: 'c', name: 'Cellars', starts: [{ q: 0, r: 2 }],
    levels: [{ id: 'ground', name: 'Ground', z: 0, tiles: ground }, { id: 'cellar', name: 'Cellar', z: -30, tiles: cellar }],
    objects: [
      { id: 'iron', def: 'door-wooden', level: 'cellar', at: { q: 3, r: 0 }, edge: 0, state: 'locked' },
      { id: 'case', def: 'door-wooden', level: 'ground', at: { q: 5, r: 0 }, edge: 0, state: 'locked' },
    ] }) }, DM);
  assert.ok(r.ok, r.error);
  const e = s.entities.wizard;
  e.pos = { q: 0, r: 0, z: -30 };
  return { s, e };
}

test('Knock\'s list leaves out a locked thing on the floor above, and gives the distance with height', () => {
  const { s, e } = cellars();
  assert.deepEqual(objectsFor(s, e, SPELLS.knock).map((o) => [o.id, o.feet]), [['iron', 15]], 'only the door on the caster\'s own floor');
  // In the open air, no floor between: the thing above is offered, at its distance counting height.
  for (const k of Object.keys(s.map.levels[0].tiles)) delete s.map.levels[0].tiles[k];
  s.map.levels[0].tiles['5,0'] = { t: 'stone' }; s.map.levels[0].tiles['6,0'] = { t: 'stone' };
  assert.equal(objectsFor(s, e, SPELLS.knock).find((o) => o.id === 'case'), undefined, 'with no floor sent between, a thing on another level 30 ft up is still left out: the player\'s map may lack the floor (review of #2102, 4)');
  // A thing on another level within a step of the caster's height (a ground-floor door at a stair head, 2.5 ft up) is offered, at its distance counting height.
  e.pos = { q: 4, r: 0, z: -2.5 };
  s.map.levels[1].tiles['4,0'] = { t: 'stone', h: 27.5 };
  const got = objectsFor(s, e, SPELLS.knock).find((o) => o.id === 'case');
  assert.ok(got, 'the door a step up is offered');
  assert.equal(got.feet, 5);
});

test('the log keeps a proper map name as written and lowercases a common one', () => {
  const n = (id) => id;
  assert.equal(objectLogWords({ name: 'Cell door 2', state: 'broken', stateName: 'broken open', actor: 'jed' }, n), 'jed: Cell door 2 is now broken open.');
  assert.equal(objectLogWords({ name: 'Cell door 2', state: 'broken', stateName: 'broken open' }, n), 'Cell door 2 is now broken open.');
  assert.equal(objectLogWords({ name: 'Iron door', state: 'open', stateName: 'open', actor: 'jed' }, n), 'jed: the iron door is now open.');
});

test('the smite card gives the weapon\'s damage and each other part by its dice and type (#2102, 3)', async () => {
  const { dealtText } = await imp('reactionprompt.js');
  assert.equal(dealtText({ total: 7, dtype: 'bludgeoning' }), ' So far it deals 7 bludgeoning damage; a smite adds to that.');
  assert.equal(dealtText({ total: 7, dtype: 'bludgeoning', more: [{ dice: '1d4', dtype: 'radiant' }] }), ' So far it deals 7 bludgeoning damage with the weapon, and 1d4 radiant more is still to roll; a smite adds to that.');
  assert.equal(dealtText({ total: 7, dtype: 'slashing', more: [{ dice: '1d4', dtype: 'radiant' }, { dice: '2d6', dtype: 'fire', from: 'Flame Blade' }] }), ' So far it deals 7 slashing damage with the weapon, and 1d4 radiant and 2d6 fire (Flame Blade) more is still to roll; a smite adds to that.');
  assert.equal(dealtText({}), '');
});

test('a staged fight on the ground level takes a hero at the stair head a step below it, and not one down in the cellar (#2102, 2)', async () => {
  const { fightPlan } = await imp('adventurepanel.js');
  const ground = {}, cellar = {};
  for (let q = -4; q <= 4; q++) for (let r = -4; r <= 4; r++) {
    const k = `${q},${r}`;
    if (r === 0 && q <= 0) cellar[k] = { t: 'stone', h: 27.5 + q * 5 };      // a stair rising to -2.5 ft at 0,0
    else ground[k] = { t: 'stone' };
  }
  const s = newGame(4);
  assert.ok(apply(s, { type: 'loadMap', map: newMap({ id: 'k', name: 'Keep', starts: [{ q: 2, r: 2 }], levels: [{ id: 'ground', name: 'Ground', z: 0, tiles: ground }, { id: 'cellar', name: 'Cellar', z: -30, tiles: cellar }] }) }, DM).ok);
  for (const e of Object.values(s.entities)) if (e.side !== 'party') delete s.entities[e.id];
  const [hero, foe, ...rest] = Object.values(s.entities);
  for (const e of rest) delete s.entities[e.id];
  foe.side = 'foe';                     // a stand-in foe: the plan reads only where it stands
  foe.pos = { q: 2, r: 0, z: 0 };
  hero.pos = { q: 0, r: 0, z: -2.5 };
  assert.ok(fightPlan(s, [foe.id], [], { levels: ['ground'] }).party.includes(hero.id), 'the hero at the stair head is taken');
  hero.pos = { q: -4, r: 0, z: -12.5 };
  assert.ok(!(fightPlan(s, [foe.id], [], { levels: ['ground'] })?.party ?? []).includes(hero.id), 'a hero down the stair is not');
});

test('the smite card against a foe immune to the weapon says the weapon deals nothing (#2102, review 3)', async () => {
  const { dealtText } = await imp('reactionprompt.js');
  assert.equal(dealtText({ total: 0, dtype: 'slashing', more: [{ dice: '1d4', dtype: 'radiant' }] }), ' So far the weapon deals no damage (no slashing gets through), and 1d4 radiant more is still to roll; a smite adds to that.');
  assert.equal(dealtText({ total: 0, dtype: 'slashing' }), '');
});

test('a note for the DM whose text opens with its source\'s name says the name once (#2102, 5)', async () => {
  const { manualLine } = await imp('logview.js');
  assert.equal(manualLine({ name: 'Knock', text: 'Knock: the engine unlocked the object.' }), 'Knock: the engine unlocked the object.');
  assert.equal(manualLine({ name: 'Feather Fall', text: 'the DM lands the creature.' }), 'Feather Fall: the DM lands the creature.');
  assert.equal(manualLine({ name: 'Brutal Strike', text: 'Forceful Blow: the move is the DM\'s.' }), 'Brutal Strike: Forceful Blow: the move is the DM\'s.');
});
