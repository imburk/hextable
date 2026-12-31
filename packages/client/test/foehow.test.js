// #2355: a player reads why a foe had Advantage where their own screen already shows the reason, and not where the reason is the monster's own.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { foeHow } from '../hints.js';

test('what the player cannot see and how their hero stands are said; a monster\'s own trait is not', () => {
  assert.equal(foeHow({ mode: 'adv', why: ['attacker in darkness'] }), ' with Advantage (attacker in darkness)');
  assert.equal(foeHow({ mode: 'adv', why: ['target prone', 'Pack Tactics'] }), ' with Advantage (target prone)');
  assert.equal(foeHow({ mode: 'adv', why: ['Pack Tactics'] }), ' with Advantage');
  assert.equal(foeHow({ mode: 'normal', why: ['target prone'] }), '');
});
