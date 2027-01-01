// "Change coins" (#2417; changecoins.js): the words before the button, the line's HTML, and the log's sentence, on what the engine makes.
import test from 'node:test';
import assert from 'node:assert/strict';
import { cpSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

// The client imports the rules as ./shared, as the build lays them out.
const here = dirname(fileURLToPath(import.meta.url)), tmp = mkdtempSync(join(tmpdir(), 'hx-coins-'));
cpSync(join(here, '..'), tmp, { recursive: true });
cpSync(join(here, '../../rules/src'), join(tmp, 'shared'), { recursive: true });
const load = (f) => import(pathToFileURL(join(tmp, f)));
const CC = await load('changecoins.js'), { kindOf } = await load('logview.js'), { apply } = await load('shared/engine.js'), { newGame } = await load('shared/scenario.js');

const says = (purse, typed) => CC.changeSays(purse, CC.changeForm(purse, typed));

test('the words say what becomes what, and what stays', () => {
  assert.deepEqual(says({ gp: 57 }, { to: 'pp' }), { words: '50 GP become 5 PP; 7 GP stay', ok: true });
  assert.deepEqual(says({ pp: 5 }, { n: '1' }), { words: '1 PP becomes 10 GP', ok: true });
  assert.deepEqual(says({ gp: 11 }, {}), { words: '10 GP become 1 PP; 1 GP stays', ok: true });
  assert.deepEqual(says({ gp: 9 }, {}), { words: 'It takes 10 GP to make 1 PP.', ok: false });
  assert.deepEqual(says({ gp: 9 }, { n: '' }), { words: 'Type how many.', ok: false });
  assert.deepEqual(says({}, {}), { words: 'No coins to change.', ok: false });
  assert.equal(CC.fewestSays({ gp: 57 }).words, 'Fewest coins would make 5 PP 7 GP.');
  assert.equal(CC.fewestSays({ pp: 5 }).words, 'These are already the fewest coins.');
});

test('the form: the kinds held, never into electrum, never into itself', () => {
  assert.deepEqual(CC.changeForm({ cp: 3, ep: 2, pp: 4 }), { froms: ['pp', 'ep', 'cp'], tos: ['gp', 'sp', 'cp'], from: 'pp', to: 'gp', n: '4' });
  assert.deepEqual(CC.changeForm({ gp: 2 }, { from: 'sp', to: 'ep', n: '1' }), { froms: ['gp'], tos: ['pp', 'sp', 'cp'], from: 'gp', to: 'pp', n: '1' });
});

test('the line: both buttons, grey with the table\'s own reason', () => {
  const html = CC.changeHtml('sh', { gp: 57 }, {});
  assert.match(html, /50 GP become 5 PP; 7 GP stay/);
  assert.doesNotMatch(html, /disabled/);
  assert.doesNotMatch(html, /value="ep"/);
  const no = CC.changeHtml('sh', { gp: 57 }, {}, { refused: 'Brenna is not at the Outfitter.', fewRefused: 'Brenna is not at the Outfitter.' });
  assert.equal(no.match(/not at the Outfitter/g).length, 1, 'said once');
  assert.equal(no.match(/disabled/g).length, 2);
});

test('an empty purse says so, whatever the table would answer (#2433)', () => {
  const html = CC.changeHtml('sh', {}, {}, { refused: 'Name the coins: cp, sp, ep, gp or pp.', fewRefused: 'Name the coins: cp, sp, ep, gp or pp.' });
  assert.match(html, /No coins to change\./);
  assert.doesNotMatch(html, /Name the coins/);
});

test('the log: "Brenna changes 50 GP into 5 PP."', () => {
  const s = newGame(5), DM = { role: 'dm', userId: 'dm' };
  apply(s, { type: 'give', actor: 'fighter', coins: { gp: 50 } }, DM);
  const r = apply(s, { type: 'exchange', actor: 'fighter', from: 'gp', n: 50, to: 'pp' }, DM);
  assert.ok(r.ok, r.error);
  const ev = r.events.find((e) => e.type === 'coins');
  assert.equal(CC.changedWords(ev, (id) => s.entities[id].name), 'Brenna changes 50 GP into 5 PP.');
  assert.equal(kindOf(ev), 'loot');
});
