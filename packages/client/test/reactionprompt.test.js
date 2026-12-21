// #1996: which form the DM's desk gets for a question: a bar for a player who is connected and answering, the card otherwise.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, cpSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url)), tmp = mkdtempSync(join(tmpdir(), 'reactionprompt-'));
cpSync(join(here, '../../rules/src'), join(tmp, 'shared'), { recursive: true });
cpSync(join(here, '..'), tmp, { recursive: true, filter: (p) => !/[\\/](vendor|test)$/.test(p) });
after(() => rmSync(tmp, { recursive: true, force: true }));
const { deskForm, deskLine } = await import(pathToFileURL(join(tmp, 'reactionprompt.js')));
const L = new Map([['u1', { state: 'good' }], ['u2', { state: 'lost' }]]);
const q = { n: 3, trigger: 'hit', options: [{ reaction: 'shield', name: 'Shield' }] };

test('the desk gets a bar for a question a connected player answers, until the DM opens it', () => {
  assert.equal(deskForm(q, true, false, 'u1', L), 'bar');
  assert.equal(deskForm(q, true, true, 'u1', L), 'card', 'Answer for them opens the card');
});
test('the card stays where nobody is heard answering: a player who is lost, one not heard from, a solo table, a creature of nobody', () => {
  assert.equal(deskForm(q, true, false, 'u2', L), 'card');
  assert.equal(deskForm(q, true, false, 'u3', L), 'card');
  assert.equal(deskForm(q, true, false, 'local', undefined), 'card', 'solo has no links');
  assert.equal(deskForm(q, true, false, null, L), 'card');
  assert.equal(deskForm({ ...q, n: -1 }, true, false, 'u1', L), 'card', 'no player is asked (n < 0)');
});
test('a player always has the card, and a waiting notice is not a question', () => {
  assert.equal(deskForm(q, false, false, 'u1', L), 'card');
  assert.equal(deskForm({ waiting: true }, true, false, 'u1', L), 'card');
  assert.equal(deskForm(null, true, false, 'u1', L), 'card');
});
test('the bar says who is choosing and what', () => {
  assert.equal(deskLine({ trigger: 'hit', options: [{ name: 'Shield' }] }, 'Ventus'), 'Ventus is choosing: use Shield?');
  assert.equal(deskLine({ trigger: 'ownHit' }, 'Ventus'), 'Ventus is choosing: add a smite?');
});

test('#2001: a question is up for a player while their prompt is a question, and not once it is cleared or only a waiting notice', async () => {
  const { questionUp } = await import(pathToFileURL(join(tmp, 'reactionprompt.js')));
  assert.equal(questionUp({ prompt: { n: 1, trigger: 'ownHit', options: [] } }, false), true);
  assert.equal(questionUp({ prompt: null }, false), false, 'the desk answered: the card must close');
  assert.equal(questionUp({}, false), false);
  assert.equal(questionUp({ prompt: { waiting: true } }, false), false);
  assert.equal(questionUp({ pending: { n: 1 } }, true), true);
  assert.equal(questionUp({ pending: null }, true), false);
});

// #2026: the desk's bar carries Undo (the one control the DM has while a question waits), and its click sends the DM's Undo and answers nothing.
test('#2026: the desk bar has an "Undo the move" button that undoes and answers nothing; the card has none; a player cannot press one', async () => {
  const { initReactionPrompt, undoWords } = await import(pathToFileURL(join(tmp, 'reactionprompt.js')));
  assert.equal(undoWords({ type: 'move' }), 'Undo the move');
  assert.equal(undoWords({ type: 'act' }), 'Undo this');
  const el = () => { const e = { hidden: false, innerHTML: '', textContent: '', dataset: {}, listeners: {}, classList: new Set(), setAttribute() {}, addEventListener(t, f) { this.listeners[t] = f; }, querySelector: () => null }; e.classList.toggle = (c, on) => { on ? e.classList.add(c) : e.classList.delete(c); }; e.classList.remove = (c) => e.classList.delete(c); e.classList.contains = (c) => e.classList.has(c); return e; };
  const made = [];
  globalThis.document = { createElement: () => { const e = el(); made.push(e); return e; }, body: { append() {}, classList: { toggle() {}, remove() {}, add() {} } }, activeElement: null };
  globalThis.window = { hextable: { links: new Map([['u1', { state: 'good' }]]) } };
  const st = { entities: { z: { id: 'z', name: 'Zaarth', owner: 'u1', kind: 'pc', side: 'party' } }, pending: { n: 3, action: { type: 'move' }, ask: { reactor: 'z', trigger: 'fall', options: [{ reaction: 'feather-fall', name: 'Feather Fall' }] } } };
  const sent = [], undone = [];
  let dm = true;
  const RP = initReactionPrompt({ act: (a) => sent.push(a), state: () => st, isDM: () => dm, undo: () => undone.push(1) });
  RP.refresh();
  const modal = made[0];
  assert.match(modal.innerHTML, /data-undo="1">Undo the move</, 'the bar carries Undo, named for the move');
  assert.match(modal.innerHTML, /Zaarth is choosing/);
  const press = (data) => modal.listeners.click({ target: { closest: () => ({ dataset: data, disabled: false }) } });
  await new Promise((r) => setTimeout(r, 650));      // past the arming of an answer: Undo is not held by it
  press({ undo: '1' });
  assert.equal(undone.length, 1, 'Undo is sent');
  assert.deepEqual(sent, [], 'and no answer is');
  dm = false;
  press({ undo: '1' });
  assert.equal(undone.length, 1, 'a player pressing it (it is never drawn for one) sends nothing');
  dm = true; st.pending = null;
  press({ undo: '1' });
  assert.equal(undone.length, 1, 'with no question waiting it does nothing');
  delete globalThis.document; delete globalThis.window;
});
