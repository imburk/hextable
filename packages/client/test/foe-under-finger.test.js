// #1823 (finding 3 of the Warden replay, 15 Dec): with an attack armed, a tap where a foe's picture and a friend's overlap is the foe's. The rule is pure (tilepick.js `foeUnderFinger`);
// the app's wiring is read as text, and the browser pass (scripts/smoke/nexttarget.mjs) taps it on a screen of 390x844 with touch and one of 1280x800.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { foeUnderFinger, markUnder } from '../tilepick.js';
import { sideFirst } from '../pickui.js';

const foes = new Set(['gob', 'wolf']), lit = new Set(['gob', 'wolf', 'pip']);       // the action may take Pip too (a friend in reach), and the foes
const rule = { valid: (id) => lit.has(id), want: (id) => foes.has(id) };

test('the ray met a friend, a lit foe\'s body is under the same finger: the foe is meant', () => {
  assert.equal(foeUnderFinger('pip', { ...rule, under: ['pip', 'gob'] }), 'gob');
});
test('the nearest foe under the finger is the one, and a friend further back is passed over', () => {
  assert.equal(foeUnderFinger('pip', { ...rule, under: ['pip', 'wolf', 'ven', 'gob'] }), 'wolf');
});
test('a tap on the friend alone stays the friend, so it still asks (#1659)', () => {
  assert.equal(foeUnderFinger('pip', { ...rule, under: ['pip'] }), 'pip');
  assert.equal(foeUnderFinger('pip', { ...rule, under: [] }), 'pip');
  assert.equal(foeUnderFinger('pip', { ...rule }), 'pip');
  assert.equal(foeUnderFinger('pip', { ...rule, under: null }), 'pip');
});
test('a foe the action may not take (a wall between, out of reach) under the finger is named, so the engine says why: no confirm for the friend in front (#1842, was: the friend)', () => {
  assert.equal(foeUnderFinger('pip', { valid: (id) => id === 'pip', want: (id) => foes.has(id), under: ['pip', 'gob'] }), 'gob');
});
test('#1842: a lit foe under the finger is still preferred to one the action may not take, and a tap on the friend alone still asks', () => {
  assert.equal(foeUnderFinger('pip', { valid: (id) => id !== 'gob', want: (id) => foes.has(id), under: ['pip', 'gob', 'wolf'] }), 'wolf');
  assert.equal(foeUnderFinger('pip', { valid: (id) => id === 'pip', want: (id) => foes.has(id), under: ['pip'] }), 'pip');
});
test('#1842: a foe picked that the action may not take keeps its own reason, whatever is under the finger', () => {
  assert.equal(foeUnderFinger('gob', { valid: () => false, want: (id) => foes.has(id), under: ['gob', 'wolf'] }), 'gob');
});
test('a foe already picked stays picked, whatever is under the finger', () => {
  assert.equal(foeUnderFinger('wolf', { ...rule, under: ['gob', 'wolf'] }), 'wolf');
  assert.equal(foeUnderFinger(null, { ...rule, under: ['gob'] }), null, 'no creature met at all: this rule has no say');
});
test('the walk along the ray still comes first: a foe the ray passes through is chosen before the bodies are asked', () => {
  const first = sideFirst(['pip', 'wolf'], 'pip', rule);
  assert.equal(first, 'wolf');
  assert.equal(foeUnderFinger(first, { ...rule, under: ['pip', 'gob'] }), 'wolf');
});

test('the app applies it only to an aim that prefers foes, and lets one finger on a friend through when no foe is under it', () => {
  const a = readFileSync(new URL('../app.js', import.meta.url), 'utf8');
  assert.match(a, /import \{ floorOfFriend, foeUnderFinger, markUnder, nameMay, takeName \} from '\.\/tilepick\.js'/);
  assert.match(a, /const picked = side === 'foe' \? foeUnderFinger\(first, \{ under: hit\.under, valid, want \}\) : first;/, 'a spell that heals (side friend) takes the friend as it did');
  assert.match(a, /return mode\.kind === 'spell' && spellMost\(e, SPELLS\[mode\.id\]\) <= 1 \? markUnder\(picked, \{ marked: mode\.picked \?\? \[\], under: hit\.under, valid, want \}\) : picked;/, '#1935: only a spell that marks one creature asks what is under the finger of a creature already marked');
  assert.match(a, /\(hit\.along\?\.length \?\? 0\) < 2 && !hit\.under\?\.length/, 'a lone friend with no foe body under the finger is returned as before');
  const r = readFileSync(new URL('../render-three.js', import.meta.url), 'utf8');
  assert.match(r, /if \(hit\?\.id && !hit\.hidden\) \{ const under = this\.#bodiesUnder\(px, py\); if \(under\.length\) hit\.under = under; \}/);
});

// #1935 (playtest KT39): Healing Word marked Gargoyle 1; a second tap meant for Sword 3, drawn behind it, met Gargoyle's own body with Sword 3 only in `under`. The rule is pure (tilepick.js `markUnder`).
const may = (id) => ['garg', 'sw3', 'sw4'].includes(id);
test('#1935: a second tap on the creature already marked, another under the finger: the nearest other one is marked', () => {
  assert.equal(markUnder('garg', { marked: ['garg'], under: ['garg', 'sw3', 'sw4'], valid: may }), 'sw3');
  assert.equal(markUnder('garg', { marked: ['garg'], under: ['sw4', 'garg', 'sw3'], valid: may }), 'sw4', 'nearest the eye first, as the renderer lists them');
});
test('#1935: a first tap, a creature not marked, or no other lit creature under the finger stays as it was', () => {
  assert.equal(markUnder('garg', { marked: [], under: ['garg', 'sw3'], valid: may }), 'garg', 'a first tap');
  assert.equal(markUnder('garg', { marked: ['sw3'], under: ['garg', 'sw3'], valid: may }), 'garg', 'another is marked, this one is not');
  assert.equal(markUnder('garg', { marked: ['garg'], under: ['garg'], valid: may }), 'garg');
  assert.equal(markUnder('garg', { marked: ['garg'], under: [], valid: may }), 'garg');
  assert.equal(markUnder('garg', { marked: ['garg'], valid: may }), 'garg');
  assert.equal(markUnder('garg', { marked: ['garg'], under: null, valid: may }), 'garg');
  assert.equal(markUnder('garg', { marked: ['garg'], under: ['garg', 'ogre'], valid: may }), 'garg', 'a creature the spell cannot be aimed at is passed over');
  assert.equal(markUnder('garg', { marked: ['garg'], under: ['ogre', 'sw3'], valid: may }), 'sw3');
  assert.equal(markUnder(null, { marked: ['garg'], under: ['sw3'], valid: may }), null, 'no creature met at all: this rule has no say');
});

// #1938 (KT40): markUnder moves the mark only to a creature on the side the spell wants.
test('#1938: a second tap on a marked friend with a foe behind it stays on the friend (Healing Word), and goes on to a friend behind', () => {
  const friends = new Set(['garg', 'sw3']), all = (id) => ['garg', 'sw3', 'ogre'].includes(id), want = (id) => friends.has(id);
  assert.equal(markUnder('garg', { marked: ['garg'], under: ['garg', 'ogre'], valid: all, want }), 'garg', 'the foe behind is not the one a healing spell wants');
  assert.equal(markUnder('garg', { marked: ['garg'], under: ['garg', 'ogre', 'sw3'], valid: all, want }), 'sw3', 'the foe is passed over for the friend behind it');
  assert.equal(markUnder('ogre', { marked: ['ogre'], under: ['ogre', 'garg'], valid: all, want: (id) => !friends.has(id) }), 'ogre', 'and the mirror: a harmful spell does not move on to a friend');
  assert.equal(markUnder('garg', { marked: ['garg'], under: ['garg', 'ogre'], valid: all }), 'ogre', 'no side given: as before (#1935)');
});
test('#1938: the app gives markUnder the side and lets the body beat a name for a spell aimed at one creature', () => {
  const a = readFileSync(new URL('../app.js', import.meta.url), 'utf8');
  assert.match(a, /markUnder\(picked, \{[^}]*\bwant \}\)/);
  assert.match(a, /marked: mode\.picked \?\? \[\], bodyWins: spellMost\(e, SPELLS\[mode\.id\]\) <= 1/, 'only a spell that marks one creature; a multi-target spell and a feature keep the name');
});
