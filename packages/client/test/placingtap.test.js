// The DM's placing tap while the last turn plays (#1902): it skips the beats and is then done, in one tap. #1915: in a fight too (a monster in hand places at once while a turn's beats play; the beats are hurried as a Skip hurries them).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { placingSkips, settle } from '../timeline.js';

const here = dirname(fileURLToPath(import.meta.url));

test('a DM placing a monster or a creature, in a fight or out of one: the tap skips and goes through', () => {
  assert.equal(placingSkips({}, true, 'spawn'), true);
  assert.equal(placingSkips({ encounter: null }, true, 'place'), true);
  for (const kind of ['spawn', 'place']) for (const S of [{ encounter: { round: 1, turn: 0 } }, { encounter: { round: 3, turn: 4 }, pending: null }]) assert.equal(placingSkips(S, true, kind), true, `${kind} in a fight (#1915): no "Tap again to skip"`);
});

test('not for a player, not for any other mode (those keep #1820: the first tap says, the next skips)', () => {
  assert.equal(placingSkips({ encounter: { round: 1 } }, false, 'spawn'), false, 'a player has no placing mode');
  assert.equal(placingSkips({}, false, 'spawn'), false);
  for (const kind of ['move', 'party', 'encounter', 'feature', 'spell', 'follow']) assert.equal(placingSkips({ encounter: { round: 1 } }, true, kind), false, `${kind} in a fight`);
  for (const kind of ['move', 'party', 'encounter', 'feature', 'spell', 'follow']) assert.equal(placingSkips({}, true, kind), false, kind);
  assert.equal(placingSkips(null, true, 'spawn'), true, 'no state yet is no fight');
});

test('the tap finishes the beats the way an action does (settle), then goes on to place', () => {
  let skipped = 0; const tl = { pace: 'wait', busy: () => true, skip: () => { skipped++; return true; } };
  assert.equal(settle(tl), true); assert.equal(skipped, 1);
  const src = readFileSync(join(here, '../app.js'), 'utf8'), at = src.indexOf('R.onTap = (raw0) =>');
  assert.ok(at > 0);
  const head = src.slice(at, at + 700);
  assert.match(head, /if \(placingSkips\(S, isDM\(\), mode\.kind\) && !askedWords\(\)\) skipping\(\);/, 'the placing tap skips and does not return');
  assert.match(head, /else if \(tapSkips\(\)\) return;/, 'every other tap is told as before');
});
