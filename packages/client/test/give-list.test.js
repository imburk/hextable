// #2098 (KT54 small things). 1: the potion's "Give it to" list named two Animated Flying Swords beside the drinker's friends: only allies that can take a thing are offered.
// 4: the damage number and the "Prone" badge of a faller were drawn on each other (labels.js `floatY`).
// The client imports the rules as ./shared, so the test lays the two side by side in a temporary folder, as actionpanel.test.js does.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, cpSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url)), tmp = mkdtempSync(join(tmpdir(), 'give-list-'));
cpSync(join(here, '../../rules/src'), join(tmp, 'shared'), { recursive: true });
cpSync(join(here, '..'), tmp, { recursive: true, filter: (p) => !/[\\/](vendor|test)$/.test(p) });
after(() => rmSync(tmp, { recursive: true, force: true }));
const { potionTargets } = await import(pathToFileURL(join(tmp, 'actionpanel.js')));
const { floatY, FLOAT_RISE, FLOAT_MIN } = await import(pathToFileURL(join(tmp, 'labels.js')));
const { newGame } = await import(pathToFileURL(join(tmp, 'shared/scenario.js')));

test('a potion is offered to allies beside the drinker: not to a foe, a flying sword of its own side, or a thing that is no creature', () => {
  const s = newGame(7), me = s.entities.fighter, at = (dq, dr) => ({ q: me.pos.q + dq, r: me.pos.r + dr, z: me.pos.z });
  for (const id of Object.keys(s.entities)) if (!['fighter', 'rogue'].includes(id)) delete s.entities[id];
  s.entities.rogue.pos = at(1, 0);
  const other = (id, extra, pos) => { s.entities[id] = { ...structuredClone(s.entities.rogue), id, name: id, kind: 'npc', tpl: undefined, pos, ...extra }; };
  other('foe', { side: 'foe' }, at(-1, 0));
  other('sword', { side: 'foe', tpl: 'animated-flying-sword' }, at(0, 1));
  other('mysword', { tpl: 'animated-flying-sword' }, at(0, -1));
  other('hand', { bond: { to: 'fighter', thing: true } }, at(1, -1));
  other('thing', { object: true }, at(-1, 1));
  other('hound', { tpl: 'mastiff' }, at(1, 0));
  assert.deepEqual(potionTargets(s, me, 5).map((t) => t.id).sort(), ['hound', 'rogue']);
  // a foe that drinks is offered its own side
  assert.deepEqual(potionTargets(s, s.entities.foe, 10).map((t) => t.id), []);
  s.entities.sword.side = 'foe'; s.entities.foe.tpl = 'goblin-warrior';
  s.entities.goblin2 = { ...structuredClone(s.entities.foe), id: 'goblin2', name: 'goblin2', pos: at(-2, 0) };
  assert.deepEqual(potionTargets(s, s.entities.foe, 5).map((t) => t.id), ['goblin2']);
});

test('a damage number stands above a label with a badge, not on it, and never leaves the screen', () => {
  assert.equal(floatY(300, null, 0.5), 300, 'no badge: where it was');
  assert.equal(floatY(300, 250, 0), 248, 'just above the label');
  assert.equal(floatY(300, 250, 1), 248 - FLOAT_RISE, 'and it still rises');
  assert.equal(floatY(100, 250, 0), 100, 'already above it: where it was');
  assert.equal(floatY(300, 10, 0), FLOAT_MIN);
});
