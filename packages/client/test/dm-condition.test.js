// Condition in the DM override box (#1995): a picker beside Damage, Heal and Full HP that puts a condition on the selected creature or takes it off,
// with the engine's existing `condition` action. The Creatures screen's picker has its own heading. No engine change.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { apply } from '../../rules/src/engine.js';
import { newGame } from '../../rules/src/scenario.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '../../..');
const read = (p) => readFileSync(join(root, p), 'utf8');
const html = read('packages/client/index.html'), app = read('packages/client/app.js');
const DM = { role: 'dm', userId: 'dm' };

test('the override box holds a condition picker with Apply and Remove, and the Creatures picker has a heading', () => {
  const box = html.slice(html.indexOf('id="dm-override"'), html.indexOf('<div id="dm-table">'));
  for (const id of ['dmo-cond', 'dmo-cond-set', 'dmo-cond-clear']) assert.equal(box.split(`id="${id}"`).length, 2, `${id} once in the box`);
  assert.ok(/<h4 class="cond-h">Condition on the selected creature<\/h4>\s*<div class="row cond-row"><select id="dm-cond"/.test(html));
  assert.ok(app.includes("$('dmo-cond-set').onclick = () => condSet("), 'wired to the shared setter');
  assert.ok(app.includes("$('dmo-cond-clear').onclick = () => condClear("));
  assert.ok(app.includes("$('dmo-cond').innerHTML = $('dm-cond').innerHTML"), 'the same list of conditions');
});

test('what it sends: Prone goes on and comes off through the DM `condition` action', () => {
  const s = newGame(5);
  const e = () => s.entities.fighter;
  assert.ok(!e().cond.prone);
  assert.ok(apply(s, { type: 'condition', actor: 'fighter', condition: 'prone', on: true }, DM).ok);
  assert.ok(e().cond.prone, 'Prone applied');
  assert.ok(apply(s, { type: 'condition', actor: 'fighter', condition: 'prone', on: false }, DM).ok);
  assert.ok(!e().cond.prone, 'Prone removed');
});
