// #2354 (DEBT T538): the to-do card of an assist spell's standing note says the part that is the DM's, by the same rule as the log (rules/src/todo.js `dmSentences`), and the badge counts it
// only when the DM has something to do now.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, cpSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url)), tmp = mkdtempSync(join(tmpdir(), 'todo-dmpart-'));
cpSync(join(here, '../../rules/src'), join(tmp, 'shared'), { recursive: true });
cpSync(join(here, '..'), tmp, { recursive: true, filter: (p) => !/[\\/](vendor|test)$/.test(p) });
after(() => rmSync(tmp, { recursive: true, force: true }));
const imp = (f) => import(pathToFileURL(join(tmp, f)));
const { initTodo, leftLine, nothingLeft, DM_NOW } = await imp('todo.js');
const { cardFacts, dmSentences } = await imp('shared/todo.js');
const { manualLine } = await imp('logview.js');
const { CONTENT } = await imp('shared/content/index.js');

const card = (id, n = 1) => ({ n, kind: 'manual', actor: null, name: CONTENT.spells[id].name, text: CONTENT.spells[id].text, ids: [] });
const line = (id) => leftLine(card(id), cardFacts(card(id), { entities: {} })).line;

test('Spirit Guardians, Slow and Fireball: the card says the part that is the DM\'s, the same words as the log', () => {
  for (const id of ['spirit-guardians', 'slow', 'fireball', 'thunderwave']) {
    const sp = CONTENT.spells[id];
    assert.doesNotMatch(line(id), /Nothing to do/, id);
    assert.equal(`${sp.name}: ${line(id)}`, manualLine({ name: sp.name, text: sp.text, standing: 'assist', spell: id }), id);
    assert.equal(leftLine(card(id), cardFacts(card(id), { entities: {} })).more, sp.text);
  }
  assert.equal(line('spirit-guardians'), 'The engine runs the zone; the DM halves the Speed of creatures in the emanation that the caster did not spare.');
});

test('a moving area says the move and the DM\'s part', () => {
  assert.equal(line('moonbeam'), 'Move the column up to 60 feet if the caster asks. The DM reverts shape-shifters.');
});

test('"Nothing to do" is only for a spell with no part for the DM; a homebrew one is said whole, as in the log', () => {
  const sp = CONTENT.spells.fireball, text = sp.text;
  try {
    sp.text = 'Each creature makes a Dexterity saving throw.';
    assert.equal(line('fireball'), 'Nothing to do: the game rolled the saves and the damage.');
  } finally { sp.text = text; }
  assert.equal(dmSentences('hb-x', 'A. The DM does B.'), null);
  assert.equal(dmSentences('x', 'A. The DM does B.'), 'The DM does B.');
  assert.equal(dmSentences('x', 'A.'), '');
});

test('the badge counts a DM part that is due at once, not one that waits for something to come up', () => {
  for (const id of ['spirit-guardians', 'slow']) assert.equal(nothingLeft(card(id)), false, id);
  for (const id of ['fireball', 'thunderwave']) assert.equal(nothingLeft(card(id)), true, id);
  for (const id of DM_NOW) { const sp = CONTENT.spells[id]; assert.equal(sp?.tier, 'assist', id); assert.ok(dmSentences(id, sp.text), id); }
  globalThis.document ??= { body: { classList: { contains: () => true } }, getElementById: () => null };
  const mount = { hidden: true, innerHTML: '', addEventListener() {}, contains: () => true, querySelector: () => null };
  const s = { entities: {}, encounter: null, todo: { cards: [card('slow', 1), card('fireball', 2)] } };
  const TD = initTodo({ mount, state: () => s, isDM: () => true, act() {}, toast() {}, place() {} });
  TD.sync();
  assert.equal(TD.due(), 1); assert.equal(TD.count(), 2);
  assert.match(mount.innerHTML, /Only if it comes up \(1\): Fireball/, 'a folded card that has a part for later is not called "Nothing to do"');
});
