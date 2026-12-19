// #1881: a drawn name, bar or mark counts as part of its creature for a tap (survey of 16 Dec, KT19 finding 3, KT20 finding 4). The choice is pure (tilepick.js `namesUnder`, `nameOrBody`, `takeName`); the wiring is read as text,
// and the browser pass (scripts/smoke/nametap.mjs) taps a foe's name with a bow armed at 390x844 with touch and 1280x800, and the ground under a name with nothing armed.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { namesUnder, nameOrBody, takeName, nameMay, NAME_PAD } from '../tilepick.js';
import { foeUnderFinger } from '../tilepick.js';
import { sideFirst } from '../pickui.js';

const box = (x, y, w = 60, h = 14) => ({ x, y, w, h });
const heap = [
  { id: 'ogre', far: 22, boxes: [box(100, 100), box(118, 116, 44, 6)] },       // name, then bar
  { id: 'gnoll', far: 18, boxes: [box(130, 104)] },                              // nearer, its name overlaps the ogre's
  { id: 'far', far: 40, boxes: [box(300, 50)] },
];

test('a tap inside a drawn name, or its bar, is on that label; a tap beside it is on none', () => {
  assert.deepEqual(namesUnder([105, 107], heap), [{ id: 'ogre', far: 22, exact: true }]);
  assert.deepEqual(namesUnder([121, 121], heap), [{ id: 'ogre', far: 22, exact: true }]);       // the bar
  assert.deepEqual(namesUnder([105, 200], heap), []);
  assert.deepEqual(namesUnder([5, 5], heap), []);
});
test('where labels overlap, the creature nearer the eye comes first', () => {
  assert.deepEqual(namesUnder([150, 110], heap).map((n) => n.id), ['gnoll', 'ogre']);
});
test('a finger is not a point: a few pixels outside a box still count, no more than the pad', () => {
  assert.equal(namesUnder([100 - NAME_PAD, 107], heap).length, 1);
  assert.equal(namesUnder([100 - NAME_PAD - 1, 107], heap).length, 0);
  assert.equal(namesUnder([100 - 10, 107], heap, 12).length, 1);
});
test('a label with no drawn box (a name that gave way, a hidden creature) counts for nothing', () => {
  assert.deepEqual(namesUnder([105, 107], [{ id: 'ogre', far: 22, boxes: [] }]), []);
  assert.deepEqual(namesUnder([105, 107], [{ id: 'ogre', far: 22 }]), []);
  assert.deepEqual(namesUnder([105, 107], [{ id: 'ogre', far: 22, boxes: [null, box(100, 100, 0, 14)] }]), []);
  assert.deepEqual(namesUnder(undefined, heap), []);
  assert.deepEqual(namesUnder([NaN, 1], heap), []);
  assert.deepEqual(namesUnder([105, 107], null), []);
});

test('a name over no body is its creature', () => {
  assert.equal(nameOrBody({ bodyId: null, named: [{ id: 'ogre', far: 22, exact: true }] }), 'ogre');
});
test('a name with another creature\'s body under it goes to whichever stands nearer the eye', () => {
  assert.equal(nameOrBody({ bodyId: 'gnoll', bodyFar: 30, named: [{ id: 'ogre', far: 22, exact: true }] }), 'ogre');       // the name is nearer: its creature
  assert.equal(nameOrBody({ bodyId: 'gnoll', bodyFar: 15, named: [{ id: 'ogre', far: 22, exact: true }] }), null);        // the body is nearer: nothing changes
  assert.equal(nameOrBody({ bodyId: 'gnoll', bodyFar: 22, named: [{ id: 'ogre', far: 22, exact: true }] }), null);        // a tie keeps the body
});
test('with a body under the tap only the label itself takes it, not the margin around it; with none the margin counts', () => {
  assert.equal(nameOrBody({ bodyId: 'gnoll', bodyFar: 30, named: [{ id: 'ogre', far: 22, exact: false }] }), null);
  assert.equal(nameOrBody({ bodyId: null, named: [{ id: 'ogre', far: 22, exact: false }] }), 'ogre');
  assert.equal(nameOrBody({ bodyId: 'gnoll', bodyFar: 30, named: [{ id: 'wolf', far: 20, exact: false }, { id: 'ogre', far: 22, exact: true }] }), 'ogre');
  const l = namesUnder([100 - 2, 107], heap); assert.deepEqual(l, [{ id: 'ogre', far: 22, exact: false }]);
});
test('a name of the creature whose body was met is the body\'s own; with no names nothing changes; a body that cannot be compared wins', () => {
  assert.equal(nameOrBody({ bodyId: 'ogre', bodyFar: 22, named: [{ id: 'ogre', far: 22, exact: true }] }), null);
  assert.equal(nameOrBody({ bodyId: 'ogre', named: [] }), null);
  assert.equal(nameOrBody({ bodyId: 'ogre' }), null);
  assert.equal(nameOrBody({}), null);
  assert.equal(nameOrBody({ bodyId: 'gnoll', named: [{ id: 'ogre', far: 1, exact: true }] }), null);
});

const pos = { ogre: { q: 1, r: 2, z: 0 }, gnoll: { q: 3, r: 2, z: 0 } };
const posOf = (id) => pos[id] ?? null;
test('takeName: a name that hit no body becomes a hit on its creature, the ground it fell on kept as the ground', () => {
  const raw = { hex: { q: 5, r: 0, z: 0 }, id: null, along: [], named: [{ id: 'ogre', far: 22, exact: true }], pointer: 'touch', at: [105, 107] };
  assert.deepEqual(takeName(raw, posOf), { hex: pos.ogre, id: 'ogre', along: ['ogre'], under: [], ground: { q: 5, r: 0, z: 0 }, pointer: 'touch', at: [105, 107], byName: true });
});
test('takeName: a tap that met nothing at all (past the map) but is on a name is its creature, with no ground', () => {
  const raw = { none: true, hex: null, id: null, along: [], named: [{ id: 'ogre', far: 22, exact: true }], pointer: 'mouse', at: [1, 1] };
  const got = takeName(raw, posOf);
  assert.equal(got.id, 'ogre'); assert.equal(got.none, undefined); assert.equal(got.ground, null);
});
test('takeName: a name nearer than the body behind it takes the tap, and says it met only that creature', () => {
  const raw = { id: 'gnoll', hex: pos.gnoll, along: ['gnoll'], under: ['gnoll'], far: 30, named: [{ id: 'ogre', far: 22, exact: true }], ground: { q: 9, r: 9, z: 0 } };
  const got = takeName(raw, posOf);
  assert.equal(got.id, 'ogre'); assert.deepEqual(got.along, ['ogre']); assert.deepEqual(got.ground, { q: 9, r: 9, z: 0 });
  assert.deepEqual(got.under, ['gnoll']);       // the body that is under the finger is still said (#1823)
});
test('takeName: where the body is nearer, or no label is under the tap, the hit is the one the renderer made', () => {
  const near = { id: 'gnoll', hex: pos.gnoll, along: ['gnoll'], far: 15, named: [{ id: 'ogre', far: 22, exact: true }] };
  assert.equal(takeName(near, posOf), near);
  const bare = { id: 'gnoll', hex: pos.gnoll, along: ['gnoll'] };
  assert.equal(takeName(bare, posOf), bare);
  assert.equal(takeName(null, posOf), null);
});
test('takeName: a creature that is not on the map is never taken, and a fly column is left as it was', () => {
  const raw = { hex: { q: 5, r: 0, z: 0 }, id: null, along: [], named: [{ id: 'ghost', far: 22, exact: true }] };
  assert.equal(takeName(raw, posOf), raw);
  const col = { block: 3, hex: { q: 1, r: 1, z: 3 }, id: null, named: [{ id: 'ogre', far: 22, exact: true }] };
  assert.equal(takeName(col, posOf), col);
  const plane = { plane: true, hex: { q: 1, r: 1, z: 3 }, id: null, named: [{ id: 'ogre', far: 22, exact: true }] };
  assert.equal(takeName(plane, posOf), plane);
});
test('a name taken goes through the foe-first rules as a body does: a foe\'s name with a bow armed is that foe; a friend\'s name still asks (#1659)', () => {
  const foes = new Set(['ogre']), valid = (id) => ['ogre', 'pip'].includes(id), want = (id) => foes.has(id);
  const on = (id) => { const h = takeName({ hex: { q: 5, r: 0, z: 0 }, id: null, along: [], named: [{ id, far: 20 }] }, (x) => ({ q: 1, r: 1, z: 0 })); return foeUnderFinger(sideFirst(h.along, h.id, { valid, want }), { under: h.under, valid, want }); };
  assert.equal(on('ogre'), 'ogre');
  assert.equal(on('pip'), 'pip');
});

// The wiring, read as text.
const app = readFileSync(new URL('../app.js', import.meta.url), 'utf8'), rend = readFileSync(new URL('../render-three.js', import.meta.url), 'utf8'), css = readFileSync(new URL('../style.css', import.meta.url), 'utf8');
test('the renderer reports the labels under a tap, after the names were judged, and none for a creature the viewer is not shown', () => {
  assert.match(rend, /a\.boxes = it \? \[\.\.\.\(nameless \? \[\] : \[it\.name\]\), \.\.\.it\.parts, \.\.\.it\.bars\]\.filter\(Boolean\) : null/, 'a name that gave way has no box');
  assert.match(rend, /if \(!a\.at\) \{ a\.boxes = null; continue; \}/, 'a label that is not drawn has no box');
  const f = rend.slice(rend.indexOf('#namesAt(px, py) {'), rend.indexOf('#pick(px, py) {'));
  for (const w of ['e.dead', 'e.melded', 'a.above', 'a.unseen', 'a.fade < 1']) assert.ok(f.includes(w), `#namesAt leaves out ${w}`);
  assert.match(rend, /#tapped\(p, e\.pointerType\)/, 'the real tap');
  assert.match(rend, /tapAt\(cx, cy, pointer = 'touch'\) \{[\s\S]*?this\.#tapped\(p, pointer\)/s, 'the menu\'s tap on the dimmed map goes the same way');
});
test('the labels still take no pointer events: a drag or a pinch that starts on a name reaches the map', () => {
  assert.match(css, /#labels \{[^}]*pointer-events: none/);
  assert.doesNotMatch(css.replace(/\.label \.alt \{[^}]*\}/, ''), /\.label[^{]*\{[^}]*pointer-events: auto/);
});
test('the app takes a name only where an action is aimed at one creature (or a follow), and before the tap is read', () => {
  const f = app.slice(app.indexOf('function namesWanted(raw0) {'), app.indexOf('R.onTap = (raw0)'));
  assert.match(f, /mode\.kind === 'follow'/);
  assert.match(f, /\['attack', 'action', 'spell', 'feature'\]\.includes\(mode\.kind\)/);
  for (const w of ['tapSide(', '!sp.area', 'unaimed(sp)', 'askNow(', 'isWallAim', 'isObjectAim', 'dirAgain()', '!mode.area']) assert.ok(f.includes(w), `namesWanted checks ${w}`);
  assert.doesNotMatch(f, /kind === 'move'/, 'a move is never caught by a name');
  assert.match(app, /const names = raw0\.named\?\.length \? namesWanted\(raw0\) : null, raw = names \? takeName\(raw0,/);
  for (const w of ['nameMay(id, { self: selId }', 'foe: (x) => hostile(S.entities[x], e)', 'ids })', 'wallTapped(S, walls, raw0.hex']) assert.ok(f.includes(w), `namesWanted: ${w}`);
});

test('with no body under the tap the label it is inside of comes before a nearer creature\'s margin', () => {
  const bars = [{ id: 'foe', far: 10, boxes: [box(100, 100, 44, 6)] }, { id: 'friend', far: 14, boxes: [box(100, 109, 44, 6)] }];
  const named = namesUnder([110, 110], bars);       // inside the friend's bar, 4 px under the foe's
  assert.deepEqual(named.map((n) => [n.id, n.exact]), [['foe', false], ['friend', true]]);
  assert.equal(nameOrBody({ named }), 'friend');
  assert.equal(nameOrBody({ named: named.slice(0, 1) }), 'foe');       // the margin counts when it is all there is
});

// Which names count for the armed action (the stonewall smoke, 17 Dec: with the Longsword armed beside a lit wall, a tap on the floor next to the hero fell on the hero's own name, took the hex for the hero's, and struck no wall).
test('nameMay: the acting hero\'s own name never counts, for any action', () => {
  assert.equal(nameMay('me', { self: 'me' }), false);
  assert.equal(nameMay('me', { self: 'me', foe: () => true }), false);
  assert.equal(nameMay('me', { self: 'me', ids: ['me', 'ogre'] }), false);
  assert.equal(nameMay(null, {}), false);
});
test('nameMay: an attack or an action takes the names of its foes; a friend\'s name is left as ground', () => {
  const foe = (id) => id === 'ogre';
  assert.equal(nameMay('ogre', { self: 'me', foe }), true);
  assert.equal(nameMay('pip', { self: 'me', foe }), false);
});
test('nameMay: a spell or feature aimed at one creature takes the names of the creatures it can be aimed at; follow takes any other', () => {
  assert.equal(nameMay('pip', { self: 'me', ids: ['pip', 'ogre'] }), true);
  assert.equal(nameMay('far', { self: 'me', ids: ['pip', 'ogre'] }), false);
  assert.equal(nameMay('pip', { self: 'me' }), true);
});
test('takeName with `may`: the hero\'s own name over the ground beside a lit wall leaves the tap as the ground\'s', () => {
  const raw = { hex: { q: 5, r: 0, z: 0 }, id: null, along: [], named: [{ id: 'brann', far: 20, exact: true }], pointer: 'touch', at: [105, 107] };
  assert.equal(takeName(raw, () => ({ q: 1, r: 1, z: 0 })).id, 'brann', 'without the rule the hero\'s own name was taken');
  const got = takeName(raw, () => ({ q: 1, r: 1, z: 0 }), { may: (id) => nameMay(id, { self: 'brann', foe: () => true }) });
  assert.equal(got, raw);       // the same hit: the hex is the ground's, no creature
  const foe = { ...raw, named: [{ id: 'brann', far: 19, exact: true }, { id: 'gob', far: 20, exact: true }] };
  assert.equal(takeName(foe, () => ({ q: 2, r: 2, z: 0 }), { may: (id) => nameMay(id, { self: 'brann', foe: (x) => x === 'gob' }) }).id, 'gob');       // the nearer label is the hero's own: the foe's is still taken
  assert.equal(takeName(foe, () => ({ q: 2, r: 2, z: 0 })).id, 'brann', 'without the rule the hero\'s own name was taken');
});
test('a foe\'s name beside a lit wall, with no body under the tap, wins only inside the label, not its margin', () => {
  const margin = { hex: { q: 5, r: 0, z: 0 }, id: null, along: [], named: [{ id: 'gob', far: 20, exact: false }] };
  assert.equal(takeName(margin, () => ({ q: 2, r: 2, z: 0 }), { margin: false }), margin, 'a tap in the margin is the wall\'s ground');
  assert.equal(takeName(margin, () => ({ q: 2, r: 2, z: 0 })).id, 'gob', 'off a wall the margin counts, as before');
  const inside = { ...margin, named: [{ id: 'gob', far: 20, exact: true }] };
  assert.equal(takeName(inside, () => ({ q: 2, r: 2, z: 0 }), { margin: false }).id, 'gob');
  assert.equal(nameOrBody({ named: [{ id: 'a', far: 1, exact: false }, { id: 'b', far: 2, exact: true }], margin: false }), 'b');
  assert.equal(nameOrBody({ bodyId: 'x', bodyFar: 30, named: [{ id: 'a', far: 1, exact: false }], margin: false }), null);
});
