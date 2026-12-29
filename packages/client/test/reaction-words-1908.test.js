// #1908 parts 2 and 3 (replay KT28, 17 Dec): the question before a fall says what happens, every trigger the engine asks about has its words, and a card that knows no option can turn a critical hit leads with "Do not react".
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, cpSync, rmSync, readFileSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url)), tmp = mkdtempSync(join(tmpdir(), 'rxwords-'));
cpSync(join(here, '../../rules/src'), join(tmp, 'shared'), { recursive: true });
cpSync(join(here, '..'), tmp, { recursive: true, filter: (p) => !/[\\/](vendor|test)$/.test(p) });
after(() => rmSync(tmp, { recursive: true, force: true }));
const { triggerText, lightText, critNote, critCard, critWords } = await import(pathToFileURL(join(tmp, 'reactionprompt.js')));
const { REACTION_TRIGGERS } = await import(pathToFileURL(join(tmp, 'shared/content/schema.js')));
const PLAIN = 'Something has happened that a reaction answers.', names = { zaarth: 'Zaarth', gob: 'Goblin' }, nameOf = (id) => names[id];

test('a fall is said: who falls, and the feet where the question carries them', () => {
  assert.equal(triggerText({ trigger: 'fall', reactor: 'zaarth' }, null, nameOf), 'Zaarth is falling.');
  assert.equal(triggerText({ trigger: 'fall', reactor: 'zaarth', by: 'gob' }, null, nameOf), 'Goblin is falling.', 'another creature the asker sees');
  assert.equal(triggerText({ trigger: 'fall', reactor: 'zaarth', by: 'zz' }, null, nameOf), 'A creature is falling.', 'one the view has no name for');
  assert.equal(triggerText({ trigger: 'fall', reactor: 'zaarth', feet: 30 }, null, nameOf), 'Zaarth is falling 30 feet.');
  assert.equal(triggerText({ trigger: 'fall', reactor: 'zaarth' }, 'Zaarth', nameOf), 'Zaarth is falling.', "the DM's form");
  assert.equal(triggerText({ trigger: 'fall' }), 'A creature is falling.', 'no name at all');
});

// Every trigger the engine can ask a question for: `ask(`/`askDM(` in packages/rules/src (grepped below), and what draws each. Those that have a card of their own (save, reroll, light) say their words there.
const OWN_CARD = { save: 'lrCard', reroll: 'rerollCard', light: 'lightCard', leap: 'leapCard' };
test('every trigger the engine asks about has its words: in triggerText, or on a card of its own', () => {
  const asked = new Set();
  const walk = (d) => { for (const f of readdirSync(d, { withFileTypes: true })) { const p = join(d, f.name); if (f.isDirectory()) { if (f.name !== 'content') walk(p); } else if (f.name.endsWith('.js')) for (const m of readFileSync(p, 'utf8').matchAll(/\bask(?:DM)?\([^\n]*?\{ trigger: '([a-zA-Z]+)'/g)) asked.add(m[1]); } };
  walk(join(tmp, 'shared'));
  for (const t of ['hit', 'cast']) asked.add(t);        // resolve.js `reactAgainst` asks `{ trigger: on }` for these two; reroll's question is built in a variable (rolls.js)
  for (const t of REACTION_TRIGGERS) asked.add(t);
  asked.add('reroll');
  const src = readFileSync(new URL('../reactionprompt.js', import.meta.url), 'utf8');
  for (const t of asked) {
    if (OWN_CARD[t]) { assert.ok(src.includes(`function ${OWN_CARD[t]}(`), `${t} has its own card`); continue; }
    assert.notEqual(triggerText({ trigger: t, reactor: 'zaarth', by: 'gob' }, null, nameOf), PLAIN, `${t} has words`);
  }
  assert.ok(asked.has('fall') && asked.has('leave') && asked.has('attacks') && asked.has('targeted') && asked.has('familiarDamaged') && asked.has('ownHit'), `the list found: ${[...asked]}`);
  assert.equal(triggerText({ trigger: 'something-new' }), PLAIN, 'the plain line stays only as the last resort');
  assert.equal(typeof lightText, 'function');
});

const shield = { reaction: 'shield', name: 'Shield', ac: 5, slots: [1, 2, 3] };
test('the card knows when no option can turn the hit: a critical hit and only Armor Class added', () => {
  const crit = { trigger: 'hit', crit: true, options: [shield] };
  assert.equal(critCard(crit), true);
  assert.match(critWords(crit), /^Shield will not turn this hit: it is a critical hit/);
  assert.match(critWords(crit), /What it adds still lasts as long as it says\.$/);
  assert.equal(critCard({ trigger: 'hit', options: [shield] }), false, 'an ordinary hit');
  assert.equal(critCard({ trigger: 'hit', crit: true, options: [shield, { reaction: 'parry', name: 'Parry' }] }), false, 'one option that is not Armor Class alone: the card knows nothing');
  assert.equal(critCard({ trigger: 'ownHit', crit: true, options: [shield] }), false);
  assert.equal(critCard({ trigger: 'hit', crit: true, options: [] }), false);
  assert.equal(critWords({ trigger: 'hit', options: [shield] }), '');
  assert.ok(critNote(shield, crit));
});
test('the card draws it: the reason above the buttons, "Do not react" the main one, "Use Shield anyway" the plain one', () => {
  const src = readFileSync(new URL('../reactionprompt.js', import.meta.url), 'utf8'), css = readFileSync(new URL('../reactionprompt.css', import.meta.url), 'utf8');
  assert.match(src, /\$\{critCard\(q\) \? `<p class="rp-turn">\$\{esc\(critWords\(q\)\)\}<\/p>` : ''\}/);
  assert.match(src, /class="rp-no\$\{critCard\(q\) \? ' rp-main' : ''\}"/);
  assert.match(src, /class="rp-take\$\{critNote\(o, q\) \? ' rp-plain' : ''\}"/);
  assert.match(src, /Use \$\{esc\(o\.name\)\}\$\{critNote\(o, q\) \? ' anyway' : ''\}/);
  assert.match(src, /critNote\(o, q\) && !critCard\(q\) \? `, but/, 'the small print no longer carries the reason when the card says it above');
  assert.match(css, /\.rp-card \.rp-no\.rp-main \{[^}]*background: var\(--accent\)/);
  assert.match(css, /\.rp-card \.rp-take\.rp-plain \{[^}]*background: transparent/);
});
