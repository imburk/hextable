// #1765: which lit creatures are off the visible map, which one "Next target" brings, and the control's own behaviour. No rules needed: pure and a stub button.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { visibleRect, inView, outOfView, nextOffscreen, nextWords, initNextTarget, bodyBox, bodyInView, fitCamera, ZOOM, zoomedBy, ownZoom } from '../nexttarget.js';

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

// ---------- #1823: a creature is a body, not a point ----------
// A body: the foot, the head and how wide a finger is. A token cut by the edge is off the map even where part of it shows; one wholly under a bar cannot take a tap.
const body = (x, y, up = 60, r = 22) => ({ x, y, head: { x, y: y - up }, r });
test('a body whole on the map is in view; a token cut by the edge, the hint bar or the strip is not, though its foot is', () => {
  const r = visibleRect({ ...PHONE, covers: [hint, menu] });       // { left: 6, top: 96, right: 384, bottom: 764 }
  assert.equal(inView(body(200, 400), r), true);
  assert.equal(inView(body(380, 400), r), false, 'its foot is on the map, a finger-wide body is cut by the right edge');
  assert.equal(inView({ x: 380, y: 400 }, r), true, 'a bare point (no body to measure) is judged as it was');
  assert.equal(inView(body(10, 400), r), false, 'cut by the left edge');
  assert.equal(inView(body(200, 110), r), false, 'its head is under the hint bar');
  assert.equal(inView(body(200, 770, 10), r), false, 'its foot is under the strip');
  assert.equal(inView(body(200, 400, 60, 22), r), true);
});
test('a body wholly under a solid box cannot take a tap; one only partly under it can, as a point of it is free', () => {
  const desk = { vw: 1280, vh: 800 }, bar = { top: 20, bottom: 90, left: 262, right: 1018, solid: true };
  const r = visibleRect({ ...desk, covers: [bar] });
  assert.equal(inView(body(640, 75, 20, 10), r), false, 'foot, head and every point between are under the bar');
  assert.equal(inView(body(640, 140, 100, 10), r), true, 'its head is under the bar and its foot is not: a finger can take it at the foot');
  assert.equal(inView(body(640, 300, 100, 10), r), true);
  const mid = { ...visibleRect({ ...desk, covers: [] }), holes: [{ left: 600, top: 365, right: 680, bottom: 385 }] };
  assert.equal(inView(body(640, 400, 50, 10), mid), true, 'a hole over its middle leaves its head and foot free');
  assert.equal(inView(body(640, 380, 4, 3), mid), false, 'a body that is all under the hole is off the map');
});
test('a body larger than the map in a direction is judged by its points there, and does not stay "off the map" for ever', () => {
  const r = { left: 6, top: 6, right: 100, bottom: 400 };
  assert.equal(inView(body(50, 380, 500, 30), r), true, 'taller than the map: cut at the top by nature, its foot can be tapped');
  assert.equal(inView(body(50, 800, 500, 30), r), true, 'a point of it is on the map');
  assert.equal(inView(body(50, 900, 100, 30), r), false);
  assert.deepEqual(bodyBox(body(50, 100, 40, 10)), { left: 40, right: 60, top: 60, bottom: 100 }, 'a finger wide each side, as tall as it is drawn');
});
test('Next target counts three foes cut by the edge, which the point at their feet did not, and a tap brings one to where it is whole', () => {
  const where = { a: body(200, 400), b: body(378, 300), c: body(380, 340), d: body(383, 380) };
  const button = { hidden: true, textContent: '', setAttribute() {} }, asked = [];
  const nt = initNextTarget({ button, lit: () => ['a', 'b', 'c', 'd'], screenOf: (id) => where[id], size: () => PHONE, covers: () => [hint, menu], focus: (id, rect) => asked.push([id, rect]), setTimer: () => 1, clearTimer: () => {} });
  assert.deepEqual(nt.sync(), ['b', 'c', 'd']);
  assert.equal(button.textContent, 'Next target (3 off the map)');
  button.onclick();
  assert.equal(asked[0][0], 'b');
  assert.deepEqual(asked[0][1], visibleRect({ ...PHONE, covers: [hint, menu] }), 'the page is told the part of the map that shows, to bring it to the middle of');
});

// ---------- the camera that shows a hero and the foes near it ----------
// A flat stand-in for the renderer: the look-at point is at (195, 420) and the board is seen from the south, the screen's y rising with z, a height lifting a point up the screen. 600 / dist pixels a unit.
const project = (c, x, y, z) => { const s = 600 / c.dist; return { x: 195 + (x - c.x) * s, y: 420 + ((z - c.z) * 0.6 - (y - c.y) * 0.8) * s }; };
const rect = visibleRect({ ...PHONE, covers: [{ top: 0, bottom: 90, left: 0, right: 390 }, { top: 700, bottom: 844, left: 0, right: 390 }] });       // 96..694 clear
const fig = (x, z, y = 0) => ({ x, y, z, up: 1.7, pad: 22 });
const view = (c, b) => { const f = project(c, b.x, b.y, b.z), h = project(c, b.x, b.y + b.up, b.z); return { x: f.x, y: f.y, head: h, r: b.pad }; };
const allWhole = (c, bs) => bs.every((b) => bodyInView(view(c, b), rect));
const hero = fig(0, 0), start = { x: 0, y: 0, z: 0, dist: 30 };

test('the hero and the foes already in view: nothing to do (the caller looks at the hero as before)', () => {
  assert.equal(fitCamera({ project, cam: start, bodies: [hero, fig(3, 2), fig(-4, -3)], rect }), null);
});
test('foes off the edge: the middle goes towards them and the camera pulls back until the hero and they are whole on the map', () => {
  const bodies = [hero, fig(9, 1), fig(11, 3)];
  assert.equal(allWhole(start, bodies), false, 'at the hero alone the foes are cut by the right edge');
  const got = fitCamera({ project, cam: start, bodies, rect });
  assert.ok(got, 'a camera was found'); assert.equal(got.kept, 3);
  assert.ok(got.cam.x > 0, 'the middle moved towards the foes'); assert.equal(got.cam.dist, start.dist, 'a slide was enough: no pull back'); assert.equal(allWhole(got.cam, bodies), true, 'all three are whole in the clear part, none under a bar');
  const wide = [hero, fig(-9, 2), fig(10, -3)];
  const back = fitCamera({ project, cam: start, bodies: wide, rect });
  assert.ok(back && back.kept === 3 && back.cam.dist > start.dist && back.cam.dist <= ZOOM.max, `pulled back as far as it takes: ${back?.cam.dist}`);
  assert.equal(allWhole(back.cam, wide), true);
});
test('the camera never comes in: a player who has zoomed out stays out, and the middle is still moved', () => {
  const far = { ...start, dist: 44 }, bodies = [hero, fig(24, 0)];
  assert.equal(allWhole(far, bodies), false);
  const got = fitCamera({ project, cam: far, bodies, rect });
  assert.ok(got && got.cam.dist >= 44, `pulled back, not in: ${got?.cam.dist}`);
  assert.equal(allWhole(got.cam, bodies), true);
  assert.equal(fitCamera({ project, cam: far, bodies: [hero, fig(2, 1)], rect }), null, 'and with all in view already, even a far camera is left alone');
});
test('a turn\'s start on a phone (#2198): a camera that stood far off comes in as near as keeps every one whole with room for its name, and no nearer than the ordinary look', () => {
  const far = { ...start, dist: 80 }, close = [hero, fig(3, 2), fig(-3, -2)];
  const got = fitCamera({ project, cam: far, bodies: close, rect, near: 30 });
  assert.ok(got && got.kept === 3); assert.equal(got.cam.dist, 30, 'a tight group: the ordinary look, not nearer');
  assert.equal(allWhole(got.cam, close), true);
  const wide = [hero, fig(10, 1), fig(-10, -1)], held = fitCamera({ project, cam: far, bodies: wide, rect, near: 30 });
  assert.ok(held && held.kept === 3 && held.cam.dist > 30 && held.cam.dist < 60, `a wider group: as near as holds them: ${held?.cam.dist}`);
  assert.equal(allWhole(held.cam, wide), true);
  for (const b of wide) assert.ok(view(held.cam, b).head.y >= rect.top + 28, 'with room for its name');
  assert.equal(allWhole({ ...held.cam, dist: held.cam.dist * 0.85 }, wide), false, 'and nearer it would not hold them');
  assert.equal(held.cam.y, far.y, 'the look-at point stays on the hero\'s own floor');
});
test('coming in (#2198) leaves a near camera alone, and where the foes are spread today\'s look stands', () => {
  const close = [hero, fig(3, 2)];
  assert.equal(fitCamera({ project, cam: start, bodies: close, rect, near: 30 }), null, 'already at the ordinary look, all in view');
  assert.equal(fitCamera({ project, cam: { ...start, dist: 20 }, bodies: close, rect, near: 30 }), null, 'and nearer than it');
  const spread = [hero, fig(6, 0), fig(90, 0)];
  assert.deepEqual(fitCamera({ project, cam: start, bodies: spread, rect, near: 30 }), fitCamera({ project, cam: start, bodies: spread, rect }), 'the farthest let go: not zoomed in further');
});
test('a zoom of the player\'s own in the fight that is on is remembered; one out of a fight, in another fight or a twist\'s hair is not (#2198)', () => {
  assert.equal(ownZoom(zoomedBy(undefined, 3, 0.8), 3), true);
  assert.equal(ownZoom(zoomedBy(undefined, 3, 1.25), 4), false, 'another fight');
  assert.equal(zoomedBy(undefined, undefined, 0.5), undefined, 'out of a fight');
  assert.equal(ownZoom(undefined, 3), false);
  assert.equal(ownZoom(zoomedBy(zoomedBy(undefined, 3, 1.02), 3, 0.99), 3), false, 'a hair');
  assert.equal(ownZoom([1.04, 1.04, 1.04].reduce((z, f) => zoomedBy(z, 3, f), undefined), 3), true, 'a slow pinch adds up');
});
test('the farthest foe is let go when the zoom cannot hold them all, the hero and the nearest are kept; where not even one foe can be held there is no framing', () => {
  const bodies = [hero, fig(6, 0), fig(90, 0)];
  const got = fitCamera({ project, cam: start, bodies, rect });
  assert.ok(got); assert.equal(got.kept, 2, 'the one 90 units off is left out');
  assert.equal(allWhole(got.cam, bodies.slice(0, 2)), true); assert.ok(got.cam.dist <= ZOOM.max);
  assert.equal(fitCamera({ project, cam: start, bodies: [hero, fig(200, 0)], rect }), null);
  assert.equal(fitCamera({ project, cam: start, bodies: [hero], rect }), null, 'a hero alone is for the plain look');
});
test('the hero is in the clear part of the map: never under a bar', () => {
  const bodies = [hero, fig(-12, 8), fig(10, -9)];
  const got = fitCamera({ project, cam: start, bodies, rect });
  assert.ok(got);
  const h = view(got.cam, hero);
  assert.equal(inView(h, rect), true);
  assert.ok(h.y > rect.top && h.y < rect.bottom);
});
test('centre: one creature is brought to the middle of the clear part with the zoom as it is, even where it is in view', () => {
  const got = fitCamera({ project, cam: { ...start, x: 40, z: 5 }, bodies: [hero], rect, centre: true, zoom: false });
  assert.ok(got); assert.equal(got.cam.dist, 30, 'no zoom');
  const v = view(got.cam, hero), mid = { x: (rect.left + rect.right) / 2, y: (rect.top + rect.bottom) / 2 }, box = bodyBox(v);
  assert.ok(Math.abs((box.left + box.right) / 2 - mid.x) < 1.5 && Math.abs((box.top + box.bottom) / 2 - mid.y) < 1.5, 'the middle of its body is the middle of the map that shows');
  assert.equal(bodyInView(v, rect), true, 'clear of the bars');
});
test('behind the eye is no framing', () => {
  assert.equal(fitCamera({ project: () => null, cam: start, bodies: [hero, fig(9, 1)], rect }), null);
  assert.equal(fitCamera({ project, cam: start, bodies: [], rect }), null);
});

// #2108 (KT56 minor 2): with a camera, a creature with no screen point is behind the eye, so every lit one being so still offers the button.
test('Next target is offered when every lit creature is behind the eye, and not while there is no camera', () => {
  const button = { hidden: true, textContent: '', setAttribute() {} }, brought = [];
  let camera = false;
  const nt = initNextTarget({ button, lit: () => ['a', 'b'], screenOf: () => null, drawn: () => camera, size: () => ({ vw: 390, vh: 844 }), covers: () => [], focus: (id) => brought.push(id), setTimer: () => 1, clearTimer: () => {} });
  nt.sync();
  assert.equal(button.hidden, true, 'no camera yet');
  camera = true; nt.sync();
  assert.equal(button.hidden, false);
  assert.equal(button.textContent, 'Next target (2 off the map)');
  button.onclick();
  assert.deepEqual(brought, ['a']);
});
