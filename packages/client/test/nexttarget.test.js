// #1765: which lit creatures are off the visible map, which one "Next target" brings, and the control's own behaviour. No rules needed: pure and a stub button.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { visibleRect, inView, outOfView, nextOffscreen, nextWords, initNextTarget } from '../nexttarget.js';

const PHONE = { vw: 390, vh: 844 };
const hint = { top: 10, bottom: 90, left: 12, right: 378 }, menu = { top: 770, bottom: 844, left: 20, right: 140, edge: 'bottom' };

test('the map is the page less the hint bar above and the token strip below', () => {
  const r = visibleRect({ ...PHONE, covers: [hint, menu] });
  assert.deepEqual(r, { left: 6, top: 96, right: 384, bottom: 764 });
});
test('a drawer across the bottom of a phone, and a side panel on a desktop, are taken off too', () => {
  assert.equal(visibleRect({ ...PHONE, covers: [{ top: 400, bottom: 844, left: 0, right: 390 }] }).bottom, 394);
  const d = visibleRect({ vw: 1280, vh: 800, covers: [{ top: 0, bottom: 800, left: 900, right: 1280 }] });
  assert.equal(d.right, 894);
  assert.equal(d.left, 6);
});
test('a small control (a camera button) does not shrink the map', () => {
  assert.deepEqual(visibleRect({ ...PHONE, covers: [{ top: 300, bottom: 344, left: 330, right: 380 }] }), { left: 6, top: 6, right: 384, bottom: 838 });
});
test('a point under the hint bar, under the strip, past an edge or with no figure is out of view', () => {
  const r = visibleRect({ ...PHONE, covers: [hint, menu] });
  assert.equal(inView({ x: 200, y: 400 }, r), true);
  assert.equal(inView({ x: 200, y: 50 }, r), false);
  assert.equal(inView({ x: 60, y: 800 }, r), false);
  assert.equal(inView({ x: 395, y: 400 }, r), false);
  assert.equal(inView({ x: -3, y: 400 }, r), false);
  assert.equal(inView(null, r), false);
  assert.equal(inView({ x: NaN, y: 400 }, r), false);
});
test('outOfView keeps the order it was given', () => {
  const r = visibleRect({ ...PHONE, covers: [hint, menu] });
  assert.deepEqual(outOfView(['a', 'b', 'c', 'd'], { a: { x: 200, y: 400 }, b: { x: 200, y: 50 }, c: null, d: { x: 500, y: 400 } }, r), ['b', 'c', 'd']);
});

test('Next target goes round the lit creatures that are off the map, from where it last was', () => {
  const ids = ['a', 'b', 'c', 'd'], off = ['b', 'd'];
  assert.equal(nextOffscreen(ids, off, null), 'b');
  assert.equal(nextOffscreen(ids, off, 'b'), 'd');
  assert.equal(nextOffscreen(ids, off, 'd'), 'b');
  assert.equal(nextOffscreen(ids, off, 'a'), 'b');
  assert.equal(nextOffscreen(ids, off, 'c'), 'd');
  assert.equal(nextOffscreen(ids, ['c'], 'c'), 'c', 'the only one out of view is brought again if it was moved away');
  assert.equal(nextOffscreen(ids, [], 'a'), null);
  assert.equal(nextOffscreen(ids, off, 'gone'), 'b');
});

// A stub page: the creatures' screen points, the covers and a button that records.
function page(points, litIds) {
  const button = { hidden: true, textContent: '', attrs: {}, setAttribute(k, v) { this.attrs[k] = v; } };
  const timers = new Set(), focused = [];
  const world = { points, litIds, covers: [hint, menu] };
  const nt = initNextTarget({
    button, lit: () => world.litIds, screenOf: (id) => world.points[id] ?? null, size: () => PHONE, covers: () => world.covers,
    focus: (id) => { focused.push(id); world.points[id] = { x: 195, y: 420 }; },       // the camera brings it to the middle
    setTimer: (f) => { const t = { f }; timers.add(t); return t; }, clearTimer: (t) => timers.delete(t),
  });
  return { button, nt, world, timers, focused };
}

test('the button shows only while a lit creature is off the map, and says how many', () => {
  const p = page({ a: { x: 200, y: 400 }, b: { x: 200, y: 50 }, c: { x: 200, y: 810 } }, ['a', 'b', 'c']);
  p.nt.sync();
  assert.equal(p.button.hidden, false);
  assert.equal(p.button.textContent, nextWords(2));
  assert.match(p.button.attrs['aria-label'], /Next target \(2 off the map\)/);
  p.world.points.b = { x: 100, y: 300 }; p.world.points.c = { x: 100, y: 500 };
  p.nt.sync();
  assert.equal(p.button.hidden, true);
  assert.equal(p.button.textContent, '');
});
test('nothing lit: no button, and the timer is not kept', () => {
  const p = page({ a: { x: 200, y: 400 } }, []);
  p.nt.sync();
  assert.equal(p.button.hidden, true);
  assert.equal(p.timers.size, 0);
  p.world.litIds = ['a']; p.nt.sync();
  assert.equal(p.timers.size, 1, 'the camera moves with no refresh, so a timer watches while something is lit');
  p.world.litIds = []; p.nt.sync();
  assert.equal(p.timers.size, 0);
});
test('a tap brings the next one, and the next tap the one after', async () => {
  const p = page({ a: { x: 200, y: 400 }, b: { x: 200, y: 50 }, c: { x: 200, y: 810 } }, ['a', 'b', 'c']);
  p.nt.sync();
  p.button.onclick(); await new Promise((r) => setTimeout(r, 5));
  assert.deepEqual(p.focused, ['b']);
  assert.equal(p.button.textContent, nextWords(1), 'b is on the map now, c is still off it');
  p.button.onclick(); await new Promise((r) => setTimeout(r, 5));
  assert.deepEqual(p.focused, ['b', 'c']);
  assert.equal(p.button.hidden, true);
  p.button.onclick();
  assert.deepEqual(p.focused, ['b', 'c'], 'nobody is off the map: a stale tap does nothing');
});
test('a renderer that cannot place anyone says nothing (no camera yet)', () => {
  const p = page({}, ['a', 'b']);
  p.nt.sync();
  assert.equal(p.button.hidden, true);
});
test('a creature behind the eye (no screen point) among others that are placed is off the map', () => {
  const p = page({ a: { x: 200, y: 400 }, b: null }, ['a', 'b']);
  p.nt.sync();
  assert.equal(p.button.textContent, nextWords(1));
});

// #1799: on a desk the hint bar and the action row are narrower than the screen, so neither is a band; a creature drawn under one is still out of reach of a tap.
test('a solid box that is no band is a hole in the map: a creature under it is out of view, one beside it is not', () => {
  const desk = { vw: 1280, vh: 800 }, bar = { top: 20, bottom: 90, left: 262, right: 1018, solid: true }, row = { top: 597, bottom: 700, left: 430, right: 850, solid: true };
  const r = visibleRect({ ...desk, covers: [bar, row] });
  assert.equal(r.top, 6);
  assert.equal(r.bottom, 794);
  assert.equal(inView({ x: 600, y: 50 }, r), false);
  assert.equal(inView({ x: 640, y: 650 }, r), false);
  assert.equal(inView({ x: 100, y: 50 }, r), true);
  assert.equal(inView({ x: 100, y: 650 }, r), true);
  assert.equal(inView({ x: 640, y: 400 }, r), true);
});
test('a solid box across the page is a band as before, and a box that is not solid still leaves the map as it is', () => {
  assert.deepEqual(visibleRect({ ...PHONE, covers: [{ ...hint, solid: true }] }), { left: 6, top: 96, right: 384, bottom: 838 });
  assert.deepEqual(visibleRect({ ...PHONE, covers: [{ top: 300, bottom: 344, left: 330, right: 380 }] }), { left: 6, top: 6, right: 384, bottom: 838 });
});
test('Next target offers a creature under the action row on a desk, and brings it', () => {
  const where = { a: { x: 640, y: 650 }, b: { x: 100, y: 400 } };
  const button = { hidden: true, textContent: '', setAttribute() {} }, brought = [];
  const nt = initNextTarget({ button, lit: () => ['a', 'b'], screenOf: (id) => where[id], size: () => ({ vw: 1280, vh: 800 }), covers: () => [{ top: 597, bottom: 700, left: 430, right: 850, solid: true }], focus: (id) => brought.push(id), setTimer: () => 1, clearTimer: () => {} });
  assert.deepEqual(nt.sync(), ['a']);
  assert.equal(button.hidden, false);
  assert.equal(button.textContent, 'Next target (1 off the map)');
  button.onclick();
  assert.deepEqual(brought, ['a']);
});
