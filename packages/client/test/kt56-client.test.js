import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { ofThisFight } from '../hints.js';

const app = readFileSync(new URL('../app.js', import.meta.url), 'utf8');

// #2108 (KT56 minor 4): the turn's hint suggests no creature that stands apart from the fight.
test('a creature left out of the order is not one the hint may suggest', () => {
  const S = { encounter: { order: [{ id: 'hero' }, { id: 'gargoyle' }], apart: ['armor'] } };
  assert.equal(ofThisFight(S, 'gargoyle'), true);
  assert.equal(ofThisFight(S, 'armor'), false);
  assert.equal(ofThisFight({ encounter: { order: S.encounter.order } }, 'armor'), false, 'a player is not sent `apart`: the order says it');
  assert.equal(ofThisFight({}, 'armor'), true, 'no fight');
  assert.ok(app.includes('if (!tapsAt(e, f) || !ofThisFight(S, f.id)) continue;'));
});

// #2108 (KT56 minor 1): past an open way the words are "Step closer to see past it", held 3 s, and the tap walks up where there is a seen cell to walk to.
test('past an open way: the words, and the walk from the player\'s own state', async () => {
  const { STEP_CLOSER_WORDS } = await import('../tilepick.js');
  assert.equal(STEP_CLOSER_WORDS, 'Step closer to see past it.');
  assert.ok(app.includes('way !== PAST_FAR_WORDS ? STEP_CLOSER_WORDS : way'));
  assert.ok(app.includes('else toast(past, true, 3200);'));
  assert.ok(app.includes('moveOptions(previewState(S, e), e).values()'), 'the cells are the preview of the player\'s own state');
});
