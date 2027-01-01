// #1913 (replays KT28 and KT30, 17 Dec): a tap on the hex in front of the selected hero was taken for his body, drawn over it. The rule is pure (tilepick.js `headOverFloor`); the numbers below are the phone's own
// at camera 22 away, tilt 0.95 (measured on the flat valley: the hero's foot at (195, 383), his head 52 px above it, a finger 24 px). The app's wiring is read as text, as taps1820.test.js does.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { alongBody, headOverFloor, floorOfFriend, SELF_CORE } from '../tilepick.js';

const body = { x: 195, y: 383, head: { x: 195, y: 331 }, r: 24 };
const src = (f) => readFileSync(new URL(`../${f}`, import.meta.url), 'utf8');

test('where a tap falls along the body: 0 at the foot, 1 at the head, clamped beyond them', () => {
  assert.equal(alongBody([195, 383], body), 0);
  assert.equal(alongBody([195, 331], body), 1);
  assert.ok(Math.abs(alongBody([195 + 20, 357], body) - 0.5) < 1e-9);       // beside the middle: the nearest point of the segment
  assert.equal(alongBody([195, 500], body), 0);
  assert.equal(alongBody([195, 100], body), 1);
  assert.equal(alongBody([NaN, 5], body), null);
  assert.equal(alongBody([195, 383], null), null);
  assert.equal(alongBody([195, 383], { x: 195, y: 383, head: { x: 195, y: 383 } }), 0);       // a body with no height: the foot
});
test('the feet and the trunk stay the hero\'s; the head and shoulders give way to the floor behind them', () => {
  assert.equal(SELF_CORE, 0.5);
  for (const y of [395, 383, 370, 357]) assert.equal(headOverFloor([195, y], body), false, `y ${y}`);       // below and at the waist
  for (const y of [350, 340, 331, 310]) assert.equal(headOverFloor([195, y], body), true, `y ${y}`);          // above it, and the cap over the head
  assert.equal(headOverFloor([180, 345], body), true);       // a finger wide either side
});
test('his drawn name stays his; another creature\'s name does not; the margin of a name is no name', () => {
  assert.equal(headOverFloor([195, 335], body, [{ id: 'hero', exact: true }], 'hero'), false);
  assert.equal(headOverFloor([195, 335], body, [{ id: 'hero', exact: false }], 'hero'), true);
  assert.equal(headOverFloor([195, 335], body, [{ id: 'other', exact: true }], 'hero'), true);
});
test('with no geometry the hero is the tap (nothing moves on a guess)', () => {
  assert.equal(headOverFloor(undefined, body), false);
  assert.equal(headOverFloor([195, 335], undefined), false);
  assert.equal(headOverFloor([195, 335], { x: 195, y: 383 }), false);
});
test('the floor behind the head is the tap\'s only where it is empty and in reach; his own hex, or one he cannot stop on, keeps the hero', () => {
  const ahead = { q: -5, r: 1, z: 0 }, probe = (o = {}) => ({ own: () => false, filled: () => false, canStop: () => true, ...o });
  assert.deepEqual(floorOfFriend(ahead, probe()), ahead);
  assert.equal(floorOfFriend(ahead, probe({ own: (h) => h.q === -5 })), null);
  assert.equal(floorOfFriend(ahead, probe({ filled: () => true })), null);       // a creature stands there: the tap is on the hero
  assert.equal(floorOfFriend(ahead, probe({ canStop: () => false })), null);     // out of reach, or not his turn
});
test('the app asks only for a selected hero in the move mode, and the stray test it feeds is the one of #1820', () => {
  const a = src('app.js');
  assert.match(a, /headOverFloor/);
  assert.match(a, /import \{ nameDoubt, tagDoubt, labelBehind, headOverFloor \} from '\.\/tilepick\.js';/);
  assert.match(a, /if \(tapped\?\.id === selId && !\(mode\.kind === 'move' && !S\.encounter && headOverFloor\(hit\.at, R\.bodyOf\(selId\), raw0\.named, selId\)\)\) hit\.ground = null;/);
  assert.match(a, /const stray = tapped && tapped\.side === 'party' && mode\.kind === 'move' && e && mine\(e\) && hit\.ground && !tapped\.melded && !aloft\(S, tapped\) \? floorOfFriend\(hit\.ground, floorProbe\(e, tapped\)\) : null;/);
});
