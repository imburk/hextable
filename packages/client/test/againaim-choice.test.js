// #1052: a spell's later action that takes its own choice (Eyebite: Asleep, Panicked or Sickened for each new target).
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, cpSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url)), tmp = mkdtempSync(join(tmpdir(), 'againaim-choice-'));
cpSync(join(here, '../../rules/src'), join(tmp, 'shared'), { recursive: true });
cpSync(join(here, '..'), tmp, { recursive: true, filter: (p) => !/[\\/](vendor|test)$/.test(p) });
after(() => rmSync(tmp, { recursive: true, force: true }));
const imp = (f) => import(pathToFileURL(join(tmp, f)));
const { againAct, againChoice, againChoiceWhy, againMode, againAim } = await imp('againaim.js');
const { SPELLS } = await imp('shared/content/index.js');

test('Eyebite asks for its choice again, from the cast\'s own list', () => {
  const sp = SPELLS.eyebite;
  assert.deepEqual(againChoice(sp), ['unconscious', 'frightened', 'poisoned']);
  assert.equal(againAim(sp), 'new');
  assert.equal(againMode({ effect: 'fx1', spell: 'eyebite' }, sp).choice, null);
});

test('a later action is refused until a choice from the list is made, then sends it', () => {
  const sp = SPELLS.eyebite;
  assert.match(againChoiceWhy(sp, null), /Choose an option for Eyebite/);
  assert.match(againChoiceWhy(sp, 'blinded'), /Choose/);
  assert.equal(againChoiceWhy(sp, 'poisoned'), '');
  assert.deepEqual(againAct('a', 'fx1', { target: 'g2', choice: 'unconscious' }, true), { type: 'again', actor: 'a', effect: 'fx1', target: 'g2', choice: 'unconscious' });
  assert.deepEqual(againAct('a', 'fx1', { target: 'g2', choice: null }, true), { type: 'again', actor: 'a', effect: 'fx1', target: 'g2' });
});

test('a choice is left out unless the spell asks for one', () => {
  assert.deepEqual(againAct('a', 'fx1', { target: 'g2', choice: 'unconscious' }), { type: 'again', actor: 'a', effect: 'fx1', target: 'g2' });
});

test('a spell with no choice, or a later action with steps of its own, asks for none', () => {
  assert.equal(againChoice(SPELLS['call-lightning']), null);
  assert.equal(againChoiceWhy(SPELLS['call-lightning'], undefined), '');
  assert.equal(againChoice(SPELLS['heat-metal']), null);
});

test('Hex and Hunter\'s Mark move to a new creature at one tap on it: Hex keeps its ability and asks for no choice (#1173)', () => {
  for (const id of ['hex', 'hunters-mark']) { assert.equal(againChoice(SPELLS[id]), null); assert.equal(againAim(SPELLS[id]), 'new'); assert.equal(againChoiceWhy(SPELLS[id], null), ''); }
});
