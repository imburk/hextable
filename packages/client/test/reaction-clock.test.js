// #2326: the time left of a question's wait on the reaction card, from the server's frame (`clock`): drawn for the question it names, and nowhere else.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, cpSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url)), tmp = mkdtempSync(join(tmpdir(), 'reaction-clock-'));
cpSync(join(here, '../../rules/src'), join(tmp, 'shared'), { recursive: true });
cpSync(join(here, '..'), tmp, { recursive: true, filter: (p) => !/[\\/](vendor|test)$/.test(p) });
after(() => rmSync(tmp, { recursive: true, force: true }));
const { initReactionPrompt } = await import(pathToFileURL(join(tmp, 'reactionprompt.js')));

test('the card says the time left of its own question, and nothing with no frame, another question\'s frame or no limit', () => {
  const made = [];
  const el = () => { const e = { hidden: false, innerHTML: '', textContent: '', dataset: {}, listeners: {}, classList: new Set(), setAttribute() {}, addEventListener() {}, querySelector: () => null }; e.classList.toggle = (c, on) => { on ? e.classList.add(c) : e.classList.delete(c); }; e.classList.remove = (c) => e.classList.delete(c); return e; };
  globalThis.document = { createElement: () => { const e = el(); made.push(e); return e; }, body: { append() {}, classList: { toggle() {}, remove() {}, add() {} } }, activeElement: null };
  globalThis.window = {};
  const st = { entities: { z: { id: 'z', name: 'Zaarth', owner: 'u1' } }, settings: {}, prompt: { n: 3, reactor: 'z', trigger: 'reroll', roll: 'save', rolled: 4, total: 6, failed: true, options: [{ reaction: 'indomitable', name: 'Reroll' }] } };
  const RP = initReactionPrompt({ act: () => true, state: () => st, isDM: () => false });
  const modal = made[0], time = () => /<span class="rp-time" role="timer">([^<]*)<\/span>/.exec(modal.innerHTML)?.[1];
  RP.refresh();
  assert.equal(time(), '', 'a solo table is sent no frame');
  const span = { textContent: '' };
  modal.querySelector = (s) => (s === '.rp-time' ? span : null);
  RP.clock({ t: 'diceClock', n: 3, left: 60, wait: 60 });
  assert.equal(span.textContent, '1:00 left');
  RP.clock({ t: 'diceClock', n: 2, left: 60, wait: 60 });
  assert.equal(span.textContent, '', 'another question\'s');
  RP.clock({ t: 'diceClock', n: 3, left: 42, wait: 60 });
  st.settings.askWait = 0; st.prompt = { ...st.prompt, total: 7 };
  RP.refresh();
  assert.equal(time(), '');
  RP.fresh();
});

test('the DM\'s control: askWait in words, 60 when absent, and a change is told', async () => {
  const { askWaitRule, settingChangeWords } = await import(pathToFileURL(join(tmp, 'tablecontrols.js')));
  assert.equal(askWaitRule({}).value, '60');
  assert.equal(askWaitRule({ askWait: 0 }).value, '0');
  assert.equal(settingChangeWords({}, { askWait: 120 }), 'The DM set how long a question to a player waits: 2 minutes');
});
