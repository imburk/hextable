// The standing answers on the question after a hit (#1850): only instructions the engine already has for that reaction (`miss` and `never`, rules reactions.js), only where the creature's own list allows them,
// and a hit answered the way the engine would answer it. The client imports the rules as ./shared, so the test lays the two side by side in a temporary folder, as reactioncard.test.js does.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, cpSync, rmSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url)), tmp = mkdtempSync(join(tmpdir(), 'standing-'));
cpSync(join(here, '../../rules/src'), join(tmp, 'shared'), { recursive: true });
cpSync(join(here, '..'), tmp, { recursive: true, filter: (p) => !/[\\/](vendor|test)$/.test(p) });
after(() => rmSync(tmp, { recursive: true, force: true }));
const { standingAnswers } = await import(pathToFileURL(join(tmp, 'reactionprompt.js')));
const { derive } = await import(pathToFileURL(join(tmp, 'shared/derive.js')));
const { reactionsOf } = await import(pathToFileURL(join(tmp, 'shared/reactions.js')));

const wizard = { ...derive({ name: 'Wren', class: 'wizard', level: 5, abilities: { str: 8, dex: 14, con: 14, int: 16, wis: 12, cha: 10 }, skills: ['arcana', 'history'], spells: ['shield'] }).record, id: 'w', kind: 'pc' };
const shield = { reaction: 'shield', name: 'Shield', slots: [1, 2, 3], ac: 5, kind: 'spell' };
const hit = (o = {}) => ({ n: 1, trigger: 'hit', reactor: 'w', options: [shield], total: 14, ac: 12, ...o });

test('Shield: the instruction the engine has for it, `miss`, and `never`, in that order', () => {
  assert.deepEqual(reactionsOf(wizard).find((r) => r.id === 'shield').options, ['never', 'miss', 'always', 'ask'], 'the engine\'s own list: the test follows it');
  const a = standingAnswers(hit(), wizard);
  assert.deepEqual(a.map((x) => x.key), ['miss', 'never']);
  assert.deepEqual(a[0].set, { shield: 'miss' });
  assert.deepEqual(a[1].set, { shield: 'never' });
  assert.equal(a[0].label, 'Use it by itself when it turns a hit (lowest slot)', 'the lowest slot, which is the one the engine spends');
  assert.equal(a[1].label, 'Never use Shield');
});

test('`miss` answers this hit as the engine would: Shield if it turns it (total below Armor Class plus 5), the lowest slot; never on a critical hit', () => {
  const take = (o) => standingAnswers(hit(o), wizard)[0];
  assert.equal(take({ total: 14, ac: 12 }).take, 'shield');
  assert.equal(take({ total: 14, ac: 12 }).slot, 1);
  assert.equal(take({ total: 16, ac: 12 }).take, 'shield', 'the last total it turns');
  assert.equal(take({ total: 17, ac: 12 }).take, null, 'it would hit anyway');
  assert.equal(take({ total: 25, ac: 12, crit: true }).take, null);
  assert.equal(take({ total: 14, ac: 12, crit: true }).take, null, 'a critical hit is not turned');
  assert.equal(take({ total: undefined }).take, null, 'no roll to judge it by: not taken');
  assert.equal(standingAnswers(hit({ total: 14 }), wizard)[1].take, null, '`never` lets this hit pass');
});

test('only the answers the creature\'s own list allows, and only for one reaction at a time', () => {
  const monk = { ...derive({ name: 'Mo', class: 'monk', level: 3, abilities: { str: 10, dex: 16, con: 14, int: 10, wis: 14, cha: 8 }, skills: ['acrobatics', 'insight'] }).record, id: 'm', kind: 'pc' };
  const deflect = reactionsOf(monk).find((r) => r.id === 'deflect-attacks');
  assert.ok(deflect && !deflect.options.includes('miss'), 'Deflect Attacks has no `miss` in the engine');
  assert.deepEqual(standingAnswers(hit({ reactor: 'm', options: [{ reaction: 'deflect-attacks', name: 'Deflect Attacks' }] }), monk).map((x) => x.key), ['never']);
  // A reaction the creature does not have, an option that adds nothing to Armor Class, two options at once, a question about something else, and no creature: no answers.
  assert.deepEqual(standingAnswers(hit({ options: [{ reaction: 'parry', name: 'Parry', ac: 2 }] }), wizard), []);
  assert.deepEqual(standingAnswers(hit({ options: [{ ...shield, ac: undefined }] }), wizard).map((x) => x.key), ['never']);
  assert.deepEqual(standingAnswers(hit({ options: [shield, { reaction: 'deflect-attacks', name: 'Deflect Attacks' }] }), wizard), []);
  assert.deepEqual(standingAnswers(hit({ trigger: 'cast' }), wizard), []);
  assert.deepEqual(standingAnswers(hit({ trigger: 'ownHit' }), wizard), []);
  assert.deepEqual(standingAnswers(hit(), null), []);
  assert.deepEqual(standingAnswers(null, wizard), []);
});

test('Parry (a pack monster\'s trait) has both, and a creature with Shield cast through a free use says "free use"', () => {
  const captain = { id: 'c', kind: 'monster', tpl: 'bandit-captain', name: 'Captain', feats: [], spells: [] };
  const a = standingAnswers(hit({ reactor: 'c', total: 13, ac: 12, options: [{ reaction: 'parry', name: 'Parry', ac: 2 }] }), captain);
  assert.deepEqual(a.map((x) => x.key), ['miss', 'never']);
  assert.equal(a[0].take, 'parry');
  assert.equal(a[0].label, 'Use it by itself when it turns a hit', 'no slot, nothing to say of one');
  assert.match(standingAnswers(hit({ options: [{ ...shield, slots: [0, 1] }] }), wizard)[0].label, /\(free use\)$/);
});

test('the card is built from them: one button each, sent as the `reactions` action, with where to change it', () => {
  const js = readFileSync(join(here, '../reactionprompt.js'), 'utf8');
  assert.match(js, /data-stand="\$\{a\.key\}"/);
  assert.match(js, /instr = \{ actor: full\.reactor, type: 'reactions', set: a\.set \}/);
  assert.match(js, /Change it on \$\{dm \? 'the character\\'s' : 'your'\} sheet, under Reactions\./);
  const css = readFileSync(join(here, '../reactionprompt.css'), 'utf8');
  assert.match(css, /#rp\.rp-low \.rp-stand \{[^}]*min-height: 44px/);
});

// ---- #1857: the question before a spell (Counterspell) ----
const counterer = { ...derive({ name: 'Ilsa', class: 'wizard', level: 5, abilities: { str: 8, dex: 14, con: 14, int: 16, wis: 12, cha: 10 }, skills: ['arcana', 'history'], spells: ['fire-bolt', 'counterspell'] }).record, id: 'i', kind: 'pc' };
const cast = (o = {}) => ({ n: 2, trigger: 'cast', reactor: 'i', by: 'x', options: [{ reaction: 'counterspell', name: 'Counterspell', slots: [3, 4] }], ...o });

test('Counterspell: the engine\'s own `leveled`, `always` and `never`, each in words that say what it will do, none naming the spell', () => {
  assert.deepEqual(reactionsOf(counterer).find((r) => r.id === 'counterspell').options, ['never', 'leveled', 'always', 'ask'], 'the engine\'s own list: the test follows it');
  const a = standingAnswers(cast(), counterer);
  assert.deepEqual(a.map((x) => x.key), ['leveled', 'always', 'never']);
  assert.deepEqual(a.map((x) => x.set), [{ counterspell: 'leveled' }, { counterspell: 'always' }, { counterspell: 'never' }]);
  assert.deepEqual(a.map((x) => x.label), ['Not this one. Counter spells of level 1 or higher by itself (lowest slot)', 'Counter every spell by itself, cantrips too (lowest slot)', 'Never use Counterspell']);
});

test('what each answers for this spell, whose level the question does not carry: `leveled` lets it go, `always` counters it with the lowest slot (the first the engine lists), `never` lets it go', () => {
  const [lv, al, nv] = standingAnswers(cast(), counterer);
  assert.deepEqual([lv.take, lv.slot], [null, undefined]);
  assert.deepEqual([al.take, al.slot], ['counterspell', 3]);
  assert.equal(nv.take, null);
  assert.equal(standingAnswers(cast({ options: [{ reaction: 'counterspell', name: 'Counterspell', slots: [0, 3] }] }), counterer)[1].label, 'Counter every spell by itself, cantrips too (free use)');
});

test('Counterspell: nothing without the creature, with two options or for a reaction the creature does not have; the question before a spell leaks nothing the card does not', () => {
  assert.deepEqual(standingAnswers(cast(), null), []);
  assert.deepEqual(standingAnswers(cast({ options: [...cast().options, { reaction: 'shield', name: 'Shield' }] }), counterer), []);
  assert.deepEqual(standingAnswers(cast({ options: [{ reaction: 'hellish-rebuke', name: 'Hellish Rebuke' }] }), counterer), []);
  const all = JSON.stringify(standingAnswers(cast({ spell: 'fireball' }), counterer));
  assert.doesNotMatch(all, /fireball|Fireball/);
  const js = readFileSync(join(here, '../reactionprompt.js'), 'utf8');
  assert.match(js, /every spell this could counter/);
});
