// #2358: the button back to your hero (homeback.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { homeHero, onScreen, freeSpot } from '../homeback.js';

const hero = (id, x = {}) => ({ id, kind: 'pc', pos: { q: 0, r: 0 }, ...x });

test('the button goes to the selected hero of mine, else to one of mine on their feet, never to another\'s', () => {
  const all = { a: hero('a', { dead: true }), b: hero('b'), c: hero('c'), w: hero('w', { kind: 'monster' }) };
  assert.equal(homeHero(all, () => true, 'c').id, 'c');
  assert.equal(homeHero(all, () => true, 'w').id, 'b', 'a foe selected: the first hero on their feet');
  assert.equal(homeHero(all, (e) => e.id === 'a', 'c').id, 'a', 'my only hero, though dead');
  assert.equal(homeHero(all, () => false, 'c'), null);
});
test('a hero shows while any part of the figure is on the screen', () => {
  assert.equal(onScreen({ left: -20, right: 5, top: 10, bottom: 60 }, 390, 844), true);
  assert.equal(onScreen({ left: 400, right: 430, top: 10, bottom: 60 }, 390, 844), false);
  assert.equal(onScreen(null, 390, 844), false);
});
test('the button stands on no figure or name; where every spot has one, on the fewest', () => {
  const box = (left, top) => ({ left, top, right: left + 100, bottom: top + 48 });
  assert.deepEqual(freeSpot([box(0, 0), box(0, 100)], [box(50, 20)]), box(0, 100));
  assert.deepEqual(freeSpot([box(0, 0), box(0, 100)], [box(50, 20), box(20, 10), box(50, 120)]), box(0, 100));
});
test('a corpse of mine, even selected, gives way to my living hero (#2367)', () => {
  assert.equal(homeHero({ a: hero('a', { dead: true }), b: hero('b') }, () => true, 'a').id, 'b');
});
