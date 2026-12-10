// #1618: a drag on the handle sets `dragged` so the click that follows it is not a tap; a timer clears it after 60 ms. A tap that came sooner
// (the next press, a menu opened again at once) was dropped, and the menuclose smoke pass failed now and then. Each new press clears it itself.
// The wiring is covered by the smoke pass menuclose; this pins the source.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const drawer = readFileSync(new URL('../drawer.js', import.meta.url), 'utf8');

test('a new press on the handle or header clears the drag flag before anything else', () => {
  const m = drawer.match(/function start\(ev\) \{\s*dragged = false;/);
  assert.ok(m, 'start() must reset dragged first, so a tap soon after a drag is still a tap');
});
test('the click handler still ignores the click that ends a drag', () => {
  assert.match(drawer, /handle\.addEventListener\('click', \(\) => \{ if \(!dragged\) close\(\); \}\)/);
});
