// #1910 (#1750's last open wish): the strike beside an armed cantrip follows what the hero holds now. The pure part is `strikeFollows` (hints.js); the page's use of it is read from app.js's own source.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { strikeFollows } from '../hints.js';

const app = readFileSync(new URL('../app.js', import.meta.url), 'utf8');
const was = { foe: 'goblin', attack: 'unarmed-strike', name: 'Unarmed Strike' };

test('the strike is the weapon the plan finds now: the same one stays as it was, another is named, none puts it away', () => {
  assert.equal(strikeFollows(was, { id: 'unarmed-strike', name: 'Unarmed Strike' }), was);
  assert.deepEqual(strikeFollows(was, { id: 'quarterstaff', name: 'Quarterstaff' }), { foe: 'goblin', attack: 'quarterstaff', name: 'Quarterstaff' });
  assert.deepEqual(strikeFollows(was, { id: 'unarmed-strike', name: 'Unarmed Strike (Shillelagh)' }), { foe: 'goblin', attack: 'unarmed-strike', name: 'Unarmed Strike (Shillelagh)' }, 'the same id with another name is said by the name it has now');
  assert.equal(strikeFollows(was, null), null);
  assert.equal(strikeFollows(was, {}), null);
  assert.equal(strikeFollows(null, { id: 'dagger', name: 'Dagger' }), null);
  assert.equal(was.name, 'Unarmed Strike', 'the old strike is not changed in place');
});

test('the chip and its tap read the strike afresh, not the one the cantrip was armed with', () => {
  assert.match(app, /sk = liveStrike\(S\.entities\[selId\]\)/, 'the chip is drawn from the live strike');
  assert.match(app, /const k = liveStrike\(e\); if \(skipping\(\) \|\| !k\) return;\s*setMode\(MOVE\); return act\(\{ type: 'attack', actor: e\.id, target: k\.foe, attack: k\.attack \}\);/, 'and a tap on it sends the live one');
  assert.match(app, /strikeFollows\(k, tapPlan\(S, e, gap\(S, e\.pos, f\.pos\) \* FT, f\)\.weapon\)/, 'the live one is the tap plan\'s weapon now');
});
