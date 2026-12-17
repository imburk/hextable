// The DM's placing tap while the last turn plays (#1902): out of a fight it skips the beats and is then done, in one tap; in a fight's turn the two taps stay.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { placingSkips, settle } from '../timeline.js';

const here = dirname(fileURLToPath(import.meta.url));

test('a DM placing a monster or a creature out of a fight: the tap skips and goes through', () => {
  assert.equal(placingSkips({}, true, 'spawn'), true);
  assert.equal(placingSkips({ encounter: null }, true, 'place'), true);
});

test('not in a fight\'s turn, not for a player, not for any other mode', () => {
  assert.equal(placingSkips({ encounter: { round: 1 } }, true, 'spawn'), false, 'a skip in a fight hurries the foes\' turns: two taps stay');
  assert.equal(placingSkips({}, false, 'spawn'), false);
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
