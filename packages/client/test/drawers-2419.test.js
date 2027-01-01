// #2419: what there is to work out in the phone's drawers: whom the DM override opens on, and "Give to" a hero by name.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, cpSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

// The client imports the rules as ./shared, so the test lays the two side by side, as givepanel.test.js does.
const here = dirname(fileURLToPath(import.meta.url)), tmp = mkdtempSync(join(tmpdir(), 'drawers-'));
cpSync(join(here, '../../rules/src'), join(tmp, 'shared'), { recursive: true });
cpSync(join(here, '..'), tmp, { recursive: true, filter: (p) => !/[\\/](vendor|test)$/.test(p) });
after(() => rmSync(tmp, { recursive: true, force: true }));
const imp = (f) => import(pathToFileURL(join(tmp, f)));
const { blank, build, words, giveOptions } = await imp('givepanel.js');
const { overrideStandIn } = await imp('menuplan.js');

const ent = (id, o = {}) => ({ id, name: id, kind: 'pc', side: 'party', hp: 5, maxHp: 10, pos: { q: 0, r: 0 }, ...o });
const state = (...list) => ({ entities: Object.fromEntries(list.map((e) => [e.id, e])), settings: {} });
const dead = ent('goblin', { side: 'foe', kind: 'monster', hp: 0, dead: true });

test('the DM override keeps a living selection, and stands someone else in for a dead one', () => {
  const S = state(dead, ent('ann'), ent('pip', { hp: 0 }), ent('wolf', { side: 'foe', kind: 'monster' }));
  assert.equal(overrideStandIn(S, 'ann'), null);
  assert.equal(overrideStandIn(S, null), null);
  assert.equal(overrideStandIn(S, 'goblin', 'wolf'), 'wolf', 'whose turn it is');
  assert.equal(overrideStandIn(S, 'goblin'), 'pip', 'else a hero who is down');
  assert.equal(overrideStandIn(state(dead, ent('ann')), 'goblin', 'goblin'), 'ann');
  assert.equal(overrideStandIn(state(dead), 'goblin'), null, 'nobody lives: the dead one stays');
});

test('"Give to" lists the heroes by name, and gives to the one named whoever is selected', () => {
  const S = state(ent('ann'), ent('bo'), ent('wolf', { side: 'foe', kind: 'monster' }));
  assert.deepEqual(giveOptions(S, 'wolf').map((o) => o[1]), ['The selected creature: wolf', 'ann', 'bo', 'Each hero, the whole amount', 'The heroes, split evenly']);
  const f = { ...blank('wolf'), to: 'hero:bo', q: 'Rope' };
  assert.deepEqual(build(f, S).actions, [{ type: 'give', actor: 'bo', item: 'Rope' }]);
  assert.match(words(f, S), /^Give bo /);
  assert.deepEqual(build({ ...f, who: null, mode: 'coins', coins: { gp: '3' } }, S).actions, [{ type: 'give', actor: 'bo', coins: { gp: 3 } }]);
});
