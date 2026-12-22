import test from 'node:test';
import assert from 'node:assert/strict';
import { notePlace } from '../linkdot.js';

// F1 of docs/specs/menu.md (#2062): the connection note stays on the screen.
const btn = (top, h = 44) => ({ top, bottom: top + h });

test('with room below, the note opens under its button', () => {
  assert.equal(notePlace({ btn: btn(10), noteH: 64, viewH: 800 }), 60);
});

test('with no room below (beside the die), it opens above, and is whole on the screen', () => {
  const top = notePlace({ btn: btn(730), noteH: 64, viewH: 800 });
  assert.equal(top, 660);
  assert.ok(top >= 0 && top + 64 <= 730);
});

test('Large text: the answer is in the zoomed note\'s own pixels', () => {
  assert.equal(notePlace({ btn: btn(700, 55), noteH: 80, viewH: 800, k: 1.25 }) * 1.25, 614);
});

test('a notch: the bottom inset counts as no room, and the note never goes past the top one', () => {
  const edge = { t: 47, r: 0, b: 34, l: 0 };
  assert.equal(notePlace({ btn: btn(670), noteH: 64, viewH: 800, edge }), 600);       // under would end at 784, inside the bottom inset
  assert.equal(notePlace({ btn: btn(90), noteH: 700, viewH: 800, edge }), 55);
});
