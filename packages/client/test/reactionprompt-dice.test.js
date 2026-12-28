// #2233 (outside dice, stage O1a): a question for dice is not the reaction card's. Its own card is stage O3's; until then the reaction card draws nothing for it, for the asked player and on
// the DM's desk, where before it crashed on the question's missing options (`q.options.map`). A reaction question after it is drawn as ever.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, cpSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url)), tmp = mkdtempSync(join(tmpdir(), 'reactionprompt-dice-'));
cpSync(join(here, '../../rules/src'), join(tmp, 'shared'), { recursive: true });
cpSync(join(here, '..'), tmp, { recursive: true, filter: (p) => !/[\\/](vendor|test)$/.test(p) });
after(() => rmSync(tmp, { recursive: true, force: true }));
const { initReactionPrompt, diceQuestion } = await import(pathToFileURL(join(tmp, 'reactionprompt.js')));

const DICE = { n: 4, kind: 'dice', roller: 'j', rollKind: 'damage', label: 'Longsword damage', parts: [{ n: 1, sides: 8 }], bonus: 3, keep: null, crit: false, against: 'g', sofar: [] };
const REACT = { n: 5, reactor: 'j', trigger: 'hit', total: 15, ac: 12, options: [{ reaction: 'shield', name: 'Shield', ac: 5 }] };

function desk(dm) {
  const el = () => ({ hidden: false, innerHTML: '', textContent: '', dataset: {}, listeners: {}, classList: { toggle() {}, add() {}, remove() {} }, setAttribute() {}, addEventListener(t, f) { this.listeners[t] = f; }, querySelector: () => null });
  const made = [];
  globalThis.document = { createElement: () => { const e = el(); made.push(e); return e; }, body: { append() {}, classList: { toggle() {}, remove() {}, add() {} } }, activeElement: null };
  globalThis.window = { hextable: {} };
  const st = { entities: { j: { id: 'j', name: 'Jed', owner: 'u1', kind: 'pc', side: 'party' }, g: { id: 'g', name: 'Goblin', pos: { q: 1, r: 0 } } } };
  const RP = initReactionPrompt({ act: () => {}, state: () => st, isDM: () => dm });
  return { st, RP, modal: made[0], bar: made[1] };
}

test('which question is one for dice', () => {
  assert.equal(diceQuestion(DICE), true);
  assert.equal(diceQuestion(REACT), false);
  assert.equal(diceQuestion({ waiting: true, on: 'j' }), false, 'the notice others get is a notice');
  assert.equal(diceQuestion(null), false);
});

test('the asked player: a question for dice draws nothing and does not throw; a reaction question after it is drawn', () => {
  const { st, RP, modal } = desk(false);
  st.prompt = structuredClone(DICE);
  assert.doesNotThrow(() => RP.refresh());
  assert.equal(modal.hidden, true);
  assert.equal(modal.innerHTML, '', 'nothing of the reaction card');
  st.prompt = structuredClone(REACT);
  RP.refresh();
  assert.ok(!modal.hidden);
  assert.match(modal.innerHTML, /Shield/);
  st.prompt = structuredClone(DICE);
  assert.doesNotThrow(() => RP.refresh());
  assert.equal(modal.hidden, true, 'the card of the reaction is taken away when the question for dice comes');
  delete globalThis.document; delete globalThis.window;
});

test('the DM\'s desk: the same, read from the pending record', () => {
  const { st, RP, modal } = desk(true);
  const { n, ...ask } = DICE;
  st.pending = { n, action: { type: 'attack', actor: 'j', target: 'g' }, ctx: { role: 'player', userId: 'u1' }, answers: [], ask: { ...ask, to: 'u1' } };
  assert.doesNotThrow(() => RP.refresh());
  assert.equal(modal.hidden, true);
  const { n: m, ...react } = REACT;
  st.pending = { n: m, action: { type: 'act', actor: 'g' }, ctx: { role: 'dm' }, answers: [], ask: react };
  RP.refresh();
  assert.ok(!modal.hidden);
  delete globalThis.document; delete globalThis.window;
});

test('another player is told the table waits, as for any question', () => {
  const { st, RP, modal, bar } = desk(false);
  st.prompt = { waiting: true, on: 'j' };
  assert.doesNotThrow(() => RP.refresh());
  assert.equal(modal.hidden, true);
  assert.ok(!bar.hidden);
  delete globalThis.document; delete globalThis.window;
});
