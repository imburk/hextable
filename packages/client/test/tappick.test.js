// #1387: which creature a tap picks when its ray meets a friend and a foe. An attack or a hostile spell aimed at one creature takes the foe; a friend stays pickable on purpose.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { foeFirst } from '../pickui.js';

const foes = new Set(['orc', 'imp']), ok = { valid: () => true, foe: (x) => foes.has(x) };

test('a friend drawn in front of a foe does not take the tap: the foe behind it is picked', () => {
  assert.equal(foeFirst(['cleric', 'orc'], 'cleric', ok), 'orc');
});
test('a friend with no foe behind it along the ray is picked, as the player aimed at it', () => {
  assert.equal(foeFirst(['cleric'], 'cleric', ok), 'cleric');
  assert.equal(foeFirst(['cleric', 'rogue'], 'cleric', ok), 'cleric');
});
test('a foe met first stays picked, and the first of two foes wins', () => {
  assert.equal(foeFirst(['orc', 'cleric'], 'orc', ok), 'orc');
  assert.equal(foeFirst(['cleric', 'imp', 'orc'], 'cleric', ok), 'imp');
});
test('a foe the action cannot target is passed over', () => {
  assert.equal(foeFirst(['cleric', 'orc', 'imp'], 'cleric', { ...ok, valid: (x) => x !== 'orc' }), 'imp');
  assert.equal(foeFirst(['cleric', 'orc'], 'cleric', { ...ok, valid: (x) => x !== 'orc' }), 'cleric');
});
test('with no list along the ray the tapped creature stands, and no creature stays none', () => {
  assert.equal(foeFirst(undefined, 'cleric', ok), 'cleric');
  assert.equal(foeFirst([], null, ok), null);
  assert.equal(foeFirst(['orc'], null, ok), 'orc');
});

test('the renderer sends the creatures a ray meets, and the app asks foeFirst for attacks and harmful spells', () => {
  const r = readFileSync(new URL('../render-three.js', import.meta.url), 'utf8'), a = readFileSync(new URL('../app.js', import.meta.url), 'utf8');
  assert.match(r, /return first \? \{ id: first, hex: this\.state\.entities\[first\]\.pos, along \}/);
  assert.match(a, /foeFirst\(hit\.along, hit\.id/);
  assert.match(a, /\(a friend\)/);
});
