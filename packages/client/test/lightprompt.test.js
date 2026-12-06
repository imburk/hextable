// The words of the light question (#1395; rules: zones.js `lightFor`, `trigger: 'light'`, Conjure Celestial): reactionprompt.js `lightText`. Whom the spell can bathe is named only as far as the
// question and the asker's own view name it: "you" for the caster itself, the name the view has, or "a creature"; the DM's form is headed by the caster.
// The client imports the rules as ./shared, so the test lays the two side by side in a temporary folder, as allowance.test.js does.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, cpSync, rmSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url)), tmp = mkdtempSync(join(tmpdir(), 'lightprompt-'));
cpSync(join(here, '../../rules/src'), join(tmp, 'shared'), { recursive: true });
cpSync(join(here, '..'), tmp, { recursive: true, filter: (p) => !/[\\/](vendor|test)$/.test(p) });
after(() => rmSync(tmp, { recursive: true, force: true }));
const { lightText, triggerText } = await import(pathToFileURL(join(tmp, 'reactionprompt.js')));

const names = { gob: 'Goblin Warrior', cleric: 'Odessa' }, nameOf = (id) => names[id];
const q = (extra = {}) => ({ n: 3, reactor: 'cleric', trigger: 'light', spell: 'conjure-celestial', options: [{ reaction: 'healing', name: 'Healing Light' }, { reaction: 'searing', name: 'Searing Light' }], ...extra });

test('the light question, to the caster\'s player: "you" for the caster itself, the name the view has, "a creature" where there is none', () => {
  assert.equal(typeof lightText, 'function');
  assert.equal(lightText(q({ target: 'cleric' }), null, nameOf), 'Conjure Celestial can bathe you in one of its lights.');
  assert.equal(lightText(q({ target: 'gob' }), null, nameOf), 'Conjure Celestial can bathe Goblin Warrior in one of its lights.');
  assert.equal(lightText(q(), null, nameOf), 'Conjure Celestial can bathe a creature in one of its lights.', 'the question names nobody (a creature the party does not know of)');
  assert.equal(lightText(q({ target: 'm99' }), null, nameOf), 'Conjure Celestial can bathe a creature in one of its lights.', 'an id the view has no name for');
  assert.equal(lightText(q({ target: 'gob' })), 'Conjure Celestial can bathe a creature in one of its lights.', 'no names at all');
  assert.equal(lightText({ ...q({ target: 'gob' }), spell: undefined }, null, nameOf), 'The spell can bathe Goblin Warrior in one of its lights.');
});

test('the light question, to the DM: headed by the caster, who is named and never "you"', () => {
  assert.equal(lightText(q({ target: 'gob' }), 'Odessa', nameOf), "Odessa's Conjure Celestial can bathe Goblin Warrior in one of its lights.");
  assert.equal(lightText(q({ target: 'cleric' }), 'Odessa', nameOf), "Odessa's Conjure Celestial can bathe Odessa in one of its lights.");
  assert.equal(lightText(q(), 'Odessa', nameOf), "Odessa's Conjure Celestial can bathe a creature in one of its lights.");
});

test('the light question has a card of its own: no Reaction cost, a Neither button, and none of the reaction card\'s words', () => {
  const src = readFileSync(join(here, '../reactionprompt.js'), 'utf8'), from = src.indexOf('function lightCard'), to = src.indexOf('// The sheet that asks.');
  assert.ok(from > 0 && to > from, 'reactionprompt.js has a lightCard');
  const card = src.slice(from, to);
  assert.ok(src.includes("if (q.trigger === 'light') return lightCard(q, who, dm);"), 'the light question is drawn by its own card');
  assert.ok(card.includes('Choosing costs no action and no Reaction.'));
  assert.ok(card.includes('>Neither</button>'));
  assert.doesNotMatch(card, /Uses your Reaction|Use a reaction|Do not react|cost\(o\)/);
  assert.equal(triggerText(q({ target: 'gob' })), 'Something has happened that a reaction answers.', 'the reaction card has no words for it: it is never drawn there');
});
