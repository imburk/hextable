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
