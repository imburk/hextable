// #2324 (docs/specs/prompts.md, stage P2): the card of the one question at a roll, and the sheet's rows for its choices.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, cpSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url)), tmp = mkdtempSync(join(tmpdir(), 'promptcard-'));
cpSync(join(here, '../../rules/src'), join(tmp, 'shared'), { recursive: true });
cpSync(join(here, '..'), tmp, { recursive: true, filter: (p) => !/[\\/](vendor|test)$/.test(p) });
after(() => rmSync(tmp, { recursive: true, force: true }));
const { initReactionPrompt, optionWords } = await import(pathToFileURL(join(tmp, 'reactionprompt.js')));
const { reactionsHtml } = await import(pathToFileURL(join(tmp, 'reactionsheet.js')));
const { reactionState } = await import(pathToFileURL(join(tmp, 'actionpanel.js')));

test('an option\'s name splits into what it does and what it costs', () => {
  assert.deepEqual(optionWords('Reroll with Indomitable (+9): spends 1 of 1'), ['Reroll with Indomitable (+9)', 'Spends 1 of 1']);
  assert.deepEqual(optionWords('Roll the Bardic Inspiration die (1d8) and add it: the die is spent'), ['Roll the Bardic Inspiration die (1d8) and add it', 'The die is spent']);
  assert.deepEqual(optionWords('Reroll the 12 (the second d20, for Hex: it counts)'), ['Reroll the 12 (the second d20, for Hex: it counts)', '']);
});

function card(st, dm) {
  const el = () => ({ hidden: false, innerHTML: '', textContent: '', dataset: {}, classList: { toggle() {}, remove() {}, add() {} }, setAttribute() {}, addEventListener() {}, querySelector: () => null });
  const made = [];
  globalThis.document = { createElement: () => { const e = el(); made.push(e); return e; }, body: { append() {}, classList: { toggle() {}, remove() {}, add() {} } }, activeElement: null };
  globalThis.window = { hextable: {} };
  initReactionPrompt({ act() {}, state: () => st, isDM: () => dm }).refresh();
  return made[0].innerHTML;
}
const options = [{ reaction: 'indomitable', name: 'Reroll with Indomitable (+9): spends 1 of 1' }, { reaction: 'bardic-die', name: 'Roll the Bardic Inspiration die (1d8) and add it: the die is spent' }];
const ask = { reactor: 'f', trigger: 'reroll', roll: 'save', rolled: 4, total: 9, failed: true, options };
const f = { id: 'f', name: 'Brom', owner: 'u1', kind: 'pc', side: 'party', hp: 10 };

test('the card shows the roll, each option by name with its cost, and Let it stand', () => {
  const h = card({ entities: { f }, prompt: { n: 1, ...ask } }, false);
  assert.match(h, /You rolled 4 on the saving throw, a total of 9, and it fails\./);
  assert.match(h, /data-take="indomitable">Reroll with Indomitable \(\+9\)<small class="rp-spends">Spends 1 of 1<\/small>/);
  assert.match(h, /data-take="bardic-die"/);
  assert.match(h, /data-take="">Let it stand</);
  assert.doesNotMatch(h, /rp-dm note/);
});
test('a roll with no `failed` (a secret save) is not said to fail', () => {
  const { failed, ...secret } = ask;
  assert.doesNotMatch(card({ entities: { f }, prompt: { n: 1, ...secret } }, false), /fail/);
});
test('the DM\'s card names the creature and says who is asked', () => {
  const h = card({ entities: { f: { ...f, owner: undefined } }, pending: { n: -1, ask } }, true);
  assert.match(h, /Brom: the roll/);
  assert.match(h, /You are asked for Brom, whom no player controls\./);
});

const S = { entities: { f }, reactions: {}, effects: [{ id: 'x', parts: [{ target: 'f', modifier: { on: 'attack.roll', onFail: true } }] }] };
test('the sheet lists the die a creature holds, never / always / ask, and the tab counts it', () => {
  const h = reactionsHtml(S, f);
  assert.match(h, /data-rx-set="bardic-die"/);
  for (const o of ['never', 'always', 'ask']) assert.match(h, new RegExp(`<option value="${o}"`));
  assert.match(h, /when you fail an attack roll or a saving throw · You are asked when it applies/);
  assert.equal(reactionState(S, f).free, 1);
});
