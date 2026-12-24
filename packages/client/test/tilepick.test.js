// The editor's tile picking (#738): the tile whose drawn top the pointer's ray meets first, not the cell on the base plane.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, cpSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url)), tmp = mkdtempSync(join(tmpdir(), 'tilepick-'));
cpSync(join(here, '../../rules/src'), join(tmp, 'shared'), { recursive: true });
cpSync(join(here, '../tilepick.js'), join(tmp, 'tilepick.js'));
after(() => rmSync(tmp, { recursive: true, force: true }));
const { tileAlongRay, takeName, markBehind, markUnder, bodyBehind, objectUnderFinger, objectWhy, OBJECT_NEAR_PX, pastOpenWay, pastWays, PAST_NEAR_PX, pastEdge, PAST_EDGE_WORDS, marginTap, walkSpot } = await import(pathToFileURL(join(tmp, 'tilepick.js')));
const { HEX } = await import(pathToFileURL(join(tmp, 'shared/grid.js')));

const UNIT = Math.sqrt(3) / 5, topOf = (t) => (t.h ?? 0) * UNIT + 0.6, planeAt = 0.6 + 0.035;
const norm = (v) => { const l = Math.hypot(...v); return v.map((a) => a / l); };
// A ray from `eye` through the point `to`.
const through = (eye, to) => norm(to.map((a, i) => a - eye[i]));
const world = (h) => { const w = HEX.toWorld(h); return [w.x, w.z]; };
const col = HEX.col;

test('a raised tile is picked where it is drawn, not the tile behind it', () => {
  const front = { q: 0, r: 0 }, back = { q: 0, r: -1 };
  const level = { z: 0, tiles: { [col(front)]: { t: 'stone', h: 15 }, [col(back)]: { t: 'forest', h: -2.5 } } };
  const [fx, fz] = world(front), eye = [fx, 8, fz + 6];
  // Aim at the middle of the raised tile's top.
  const dir = through(eye, [fx, topOf(level.tiles[col(front)]), fz]);
  const hit = tileAlongRay({ eye, dir, level, G: HEX, topOf, planeAt });
  assert.deepEqual(hit.hex, front);
  // The old pick: the base plane under the same ray lands behind the raised tile.
  const t = (planeAt - eye[1]) / dir[1], plane = HEX.fromWorld(eye[0] + dir[0] * t, eye[2] + dir[2] * t);
  assert.notDeepEqual({ q: plane.q, r: plane.r }, front);
});

test('a ray that meets no tile falls back to the base plane, so empty ground can be painted', () => {
  const level = { z: 0, tiles: {} };
  const target = { q: 1, r: 1 }, [x, z] = world(target), eye = [x, 8, z + 6];
  const hit = tileAlongRay({ eye, dir: through(eye, [x, planeAt, z]), level, G: HEX, topOf, planeAt });
  assert.deepEqual(hit.hex, target); assert.equal(hit.tile, null);
});

test('a sunken tile is picked on its own top', () => {
  const at = { q: 0, r: 0 }, level = { z: 0, tiles: { [col(at)]: { t: 'water', h: -5 } } };
  const [x, z] = world(at), eye = [x, 8, z + 6];
  const hit = tileAlongRay({ eye, dir: through(eye, [x, topOf(level.tiles[col(at)]), z]), level, G: HEX, topOf, planeAt });
  assert.deepEqual(hit.hex, at);
});

// #1929: a spell's marking, second tap. Four swords: sword 3 is nearer the eye and its name is drawn over sword 1's body, so a tap on sword 1's body is taken for sword 3 (#1881's first-tap rule); the tap on the
// creature a name took that is already marked is for the body under the finger. `takeName` asks `markBehind` where it is given `marked` (the creatures marked so far: the app gives it for a spell only).
const POS = { s1: { q: 2, r: 0, z: 0 }, s2: { q: 3, r: -1, z: 0 }, s3: { q: 2, r: -1, z: 0 }, s4: { q: 4, r: -1, z: 0 }, dead: { q: 5, r: 5, z: 0 } };
const posOf = (id) => POS[id] && id !== 'dead' ? POS[id] : null;
// the ray met sword 1's body (far 30); sword 3's name, nearer (far 20), is under the finger
const onS1 = (extra = {}) => ({ id: 's1', hex: POS.s1, far: 30, along: ['s1'], under: ['s1'], named: [{ id: 's3', far: 20, exact: true }], ...extra });
const tapped = (raw0, marked, opts = {}) => takeName(raw0, posOf, { marked, ...opts });

test('#1929: a first tap on a body under a nearer name still marks the name\'s creature (#1881)', () => {
  for (const marked of [undefined, null, [], ['s2'], ['s1']]) {
    const t = tapped(onS1(), marked);
    assert.equal(t.id, 's3', JSON.stringify(marked)); assert.equal(t.byName, true);
  }
});

test('#1929: the second tap, with the name\'s creature already marked, marks the body the ray met', () => {
  const got = tapped(onS1(), ['s3']);
  assert.equal(got.id, 's1'); assert.deepEqual(got.hex, POS.s1); assert.equal(got.byName, undefined);
  assert.deepEqual(got.named, [], 'no name is left to take it again');
  assert.equal(markBehind(onS1(), 's3', { marked: ['s3'], posOf }).id, 's1');
  assert.equal(markBehind(onS1(), 's3', { marked: [], posOf }), null);
});

test('#1929: a body the spell cannot be aimed at is not marked in place of the name\'s creature', () => {
  assert.deepEqual(tapped(onS1(), ['s3'], { may: (id) => id !== 's1' }), takeName(onS1(), posOf, { may: (id) => id !== 's1' }), 'as a first tap');
  assert.equal(tapped(onS1(), ['s3'], { may: (id) => id !== 's1' }).id, 's3');
  assert.equal(markBehind(onS1(), 's3', { marked: ['s3'], may: (id) => id !== 's1', posOf }), null);
});

test('#1929: with no other body under the finger nothing changes', () => {
  const raw0 = { id: null, hex: POS.s3, far: null, under: [], named: [{ id: 's3', far: 20, exact: true }] };
  assert.equal(tapped(raw0, ['s3']).byName, true); assert.equal(tapped(raw0, ['s3']).id, 's3');
  const own = { id: 's3', hex: POS.s3, far: 20, under: ['s3'], named: [{ id: 's3', far: 20, exact: true }] };
  assert.equal(markBehind(own, 's3', { marked: ['s3'], posOf }), null, 'the body of the very creature is its own');
  assert.equal(tapped(own, ['s3']), own, 'its own name over its own body is the body\'s tap, as before');
});

test('#1929: the nearest other body under the finger is taken where the ray went by it', () => {
  const raw0 = { id: null, hex: POS.s3, far: null, under: ['s3', 's1', 's2'], named: [{ id: 's3', far: 20, exact: true }] };
  const got = tapped(raw0, ['s3']);
  assert.equal(got.id, 's1'); assert.deepEqual(got.hex, POS.s1); assert.deepEqual(got.along, ['s1']); assert.deepEqual(got.under, ['s3', 's2']);
  assert.equal(got.byName, undefined);
  assert.equal(tapped(raw0, ['s3'], { may: (id) => id !== 's1' }).id, 's2', 'a body the spell cannot take is passed over for the next');
  assert.equal(tapped({ ...raw0, under: ['s3', 'dead'] }, ['s3']).id, 's3', 'a creature that is not on the map is not taken');
});

test('#1929: a fly column or a plane is left alone', () => {
  assert.equal(markBehind(onS1({ block: 1 }), 's3', { marked: ['s3'], posOf }), null);
  assert.equal(markBehind(onS1({ plane: true }), 's3', { marked: ['s3'], posOf }), null);
  assert.equal(markBehind(null, 's3', { marked: ['s3'], posOf }), null);
  assert.equal(markBehind(onS1(), null, { marked: ['s3'], posOf }), null);
});

test('#1929: the same spot tapped again reaches each creature in turn, so every sword is markable within two taps', () => {
  const picked = []; const tap = (raw0) => { const raw = takeName(raw0, posOf, { marked: picked }); picked.splice(0, picked.length, raw.id); return raw.id; };
  assert.equal(tap(onS1()), 's3');
  assert.equal(tap(onS1()), 's1');
  assert.equal(tap(onS1()), 's3', 'a third tap is a first tap again');
});

// #1935 (KT39): the body path, where no name took the tap: Healing Word marked Gargoyle 1, the next tap is on its body with Sword 3 only under the finger (`under`). `markUnder` is what the app asks after `foeUnderTap`'s own choice.
test('#1935: the same spot tapped again, on a body, reaches each creature in turn', () => {
  const may = (id) => ['garg', 'sw3'].includes(id), marked = [];
  const tap = () => { const id = markUnder('garg', { marked, under: ['garg', 'sw3'], valid: may }); marked.splice(0, marked.length, id); return id; };
  assert.equal(tap(), 'garg', 'a first tap marks the creature the ray met');
  assert.equal(tap(), 'sw3', 'the second is for the body under the finger');
  assert.equal(tap(), 'garg', 'a third is a first tap again');
});
test('#1935: where a name took the tap, markBehind and markUnder agree on the next creature', () => {
  const raw = { id: 's1', far: 5, under: ['s1', 's3'], named: [{ id: 's3', far: 4, exact: true }] };
  assert.equal(markBehind(raw, 's3', { marked: ['s3'], posOf }).id, 's1');
  assert.equal(markUnder('s3', { marked: ['s3'], under: ['s3', 's1'] }), 's1');
});

// #1938 (KT40, probe PICK4): a spell aimed at one creature (`bodyWins`): a nearer name drawn over another creature's body no longer takes a FIRST tap from that body.
const wins = (raw0, opts = {}) => takeName(raw0, posOf, { marked: [], bodyWins: true, ...opts });
test('#1938: a name over another valid body: the body the ray met wins, on a first tap', () => {
  const t = wins(onS1());
  assert.equal(t.id, 's1'); assert.deepEqual(t.hex, POS.s1); assert.equal(t.byName, undefined); assert.deepEqual(t.named, []);
  assert.equal(takeName(onS1(), posOf, { marked: [] }).id, 's3', 'without bodyWins (an attack, a feature, a multi-target spell) the name still wins');
  assert.equal(wins(onS1(), { marked: ['s3'] }).id, 's1', 'and a second tap is the same');
});
test('#1938: a body the spell cannot take does not beat the name', () => {
  assert.equal(wins(onS1(), { may: (id) => id !== 's1' }).id, 's3');
  assert.equal(wins(onS1(), { may: (id) => id !== 's1' }).byName, true);
});
test('#1938: no body met: the nearest other valid body under the finger wins, unless the name\'s own creature is under it', () => {
  const raw0 = (under) => ({ id: null, hex: POS.s3, far: null, under, named: [{ id: 's3', far: 20, exact: true }] });
  const t = wins(raw0(['s1', 's2']));
  assert.equal(t.id, 's1'); assert.deepEqual(t.along, ['s1']); assert.deepEqual(t.under, ['s2']);
  assert.equal(wins(raw0(['s3', 's1'])).id, 's3', 'its label over its own body');
  assert.equal(wins(raw0(['s3', 's1'])).byName, true);
  assert.equal(wins(raw0([])).id, 's3', 'nothing under the finger: the name');
  assert.equal(wins(raw0(['dead'])).id, 's3', 'a creature that is not on the map is not taken');
});
test('#1938: its own name over its own body, a fly column and a plane are left as they were', () => {
  const own = { id: 's3', hex: POS.s3, far: 20, under: ['s3'], named: [{ id: 's3', far: 20, exact: true }] };
  assert.equal(wins(own), own);
  assert.equal(wins(onS1({ block: 1 })).block, 1);
  assert.equal(bodyBehind(onS1({ plane: true }), 's3', { posOf }), null);
});

// #1992 (dress rehearsal, finding 3): a tap that met no tile, on the slab of an object drawn beside revealed ground, is for that object (its card says what it is) and no longer "Nothing there".
test('#1992: a tap that met no tile is for the object drawn under the finger', () => {
  const gate = { id: 'gate', mid: { x: 200, y: 300 } }, lever = { id: 'lever', mid: { x: 400, y: 300 } };
  assert.equal(objectUnderFinger([gate, lever], { at: [215, 310] }), 'gate');
  assert.equal(objectUnderFinger([gate, lever], { at: [390, 290] }), 'lever');
  assert.equal(objectUnderFinger([gate, lever], { at: [200 + OBJECT_NEAR_PX, 300] }), 'gate', 'at the edge of the finger');
  assert.equal(objectUnderFinger([gate, lever], { at: [200 + OBJECT_NEAR_PX + 1, 300] }), null, 'past it: the tap met nothing, as before');
  assert.equal(objectUnderFinger([gate, lever], { at: [300, 300] }), null, 'between two, near neither');
});
test('#1992: the nearest object under the finger wins, and a tie goes by id', () => {
  const a = { id: 'a', mid: { x: 100, y: 100 } }, b = { id: 'b', mid: { x: 120, y: 100 } };
  assert.equal(objectUnderFinger([a, b], { at: [112, 100] }), 'b');
  assert.equal(objectUnderFinger([b, a], { at: [110, 100] }), 'a');
});
test('#1992: a tap that met a hex is never taken for an object here (a tap beside a gate is a step towards it)', () => {
  assert.equal(objectUnderFinger([{ id: 'gate', mid: { x: 200, y: 300 } }], { hex: { q: 0, r: 28, z: 0 }, at: [200, 300] }), null);
});
test('#1992: no finger point, no objects, or a candidate with no place on the screen: nothing', () => {
  assert.equal(objectUnderFinger([{ id: 'gate', mid: { x: 1, y: 1 } }], {}), null);
  assert.equal(objectUnderFinger([{ id: 'gate', mid: { x: 1, y: 1 } }], { at: [1, NaN] }), null);
  assert.equal(objectUnderFinger([], { at: [1, 1] }), null);
  assert.equal(objectUnderFinger(undefined, { at: [1, 1] }), null);
  assert.equal(objectUnderFinger([{ id: 'gate', mid: null }, { id: 'x' }, null], { at: [1, 1] }), null);
});
test('#1992: the line under an object that offers nothing from here', () => {
  assert.equal(objectWhy({ door: true, blocks: true }), 'It bars the way. It is worked from elsewhere.');
  assert.equal(objectWhy({ door: true }), 'It is worked from elsewhere.');
  assert.equal(objectWhy({}), 'There is nothing to do with it from here.');
  assert.equal(objectWhy(), 'There is nothing to do with it from here.');
});

// #2009: a tap past an open way, into ground no tile was sent for, is told why.
test('a tap near an open way whose far side is unsent finds that way: the nearest spot, within reach; none with no point or none near', () => {
  const ways = [{ id: 'gate', name: 'Outer portcullis', spots: [{ x: 100, y: 100 }, { x: 100, y: 40 }] }, { id: 'door', name: 'Side door', spots: [{ x: 400, y: 300 }] }];
  assert.deepEqual(pastOpenWay(ways, { at: [105, 20] }), { id: 'gate', name: 'Outer portcullis' }, 'beyond the gate, in the room');
  assert.deepEqual(pastOpenWay(ways, { at: [390, 310] }), { id: 'door', name: 'Side door' });
  assert.deepEqual(pastOpenWay(ways, { at: [230, 180] }), { id: 'gate', name: 'Outer portcullis' }, 'between: the nearer');
  assert.equal(pastOpenWay(ways, { at: [100, 100 + PAST_NEAR_PX + 5] }), null, 'too far from every way');
  assert.equal(pastOpenWay(ways, { at: null }), null);
  assert.equal(pastOpenWay(ways, { at: [NaN, 3] }), null);
  assert.equal(pastOpenWay([], { at: [1, 1] }), null);
  assert.equal(pastOpenWay([{ id: 'x', name: 'X', spots: [null, { x: NaN, y: 1 }] }], { at: [1, 1] }), null, 'a way whose spots are off screen is not found');
  assert.equal(pastOpenWay([{ id: 'b', name: 'B', spots: [{ x: 10, y: 0 }] }, { id: 'a', name: 'A', spots: [{ x: -10, y: 0 }] }], { at: [0, 0] }).id, 'a', 'a tie goes to the lower id');
});

test('the words say what was not seen and who can change it, by the way\'s own name', () => {
  assert.equal(pastWays({ name: 'Outer portcullis' }), 'You have not seen past the outer portcullis. Ask the DM.');
  assert.equal(pastWays({ name: 'Gate' }), 'You have not seen past the gate. Ask the DM.');
  assert.equal(pastWays(null), 'You have not seen past the way. Ask the DM.');
});

test('#2035: a tap near the hexes no tile was sent for is told they are not shown, in the same words wherever it lands; a far tap or none says nothing', () => {
  const spots = [{ x: 200, y: 200 }, { x: 240, y: 200 }];
  assert.equal(PAST_EDGE_WORDS, 'The DM has not shown that yet.');
  assert.equal(pastEdge(spots, { at: [230, 120] }), PAST_EDGE_WORDS, 'into the unseen yard');
  assert.equal(pastEdge(spots, { at: [200, 200 + PAST_NEAR_PX - 1] }), PAST_EDGE_WORDS);
  assert.equal(pastEdge(spots, { at: [200, 200 + PAST_NEAR_PX + 5] }), '', 'too far from the edge');
  assert.equal(pastEdge([], { at: [200, 200] }), '', 'nothing unsent beside the shown floor');
  assert.equal(pastEdge(spots, { at: null }), '');
  assert.equal(pastEdge([{ x: NaN, y: 1 }, null], { at: [1, 1] }), '', 'a spot off screen is not one');
  assert.ok(!/nothing|rock|room|wall|empty/i.test(PAST_EDGE_WORDS), 'the words say nothing of what lies there');
});

// #2090 (dress rehearsal KT53, item 2): a finger's margin beside a hero's figure took a tap meant for the gate passage behind it. A figure 60 px tall on a phone, with the renderer's 22 px either side.
const fig = { x: 200, y: 400, head: { x: 200, y: 340 }, r: 22 };
const tap = (at, more = {}) => ({ id: 'z', hex: { q: 0, r: 0, z: 0 }, ground: { q: 2, r: -1, z: 0 }, at, pointer: 'touch', ...more });
const opts = { party: true, body: fig, own: (h) => h.q === 0 && h.r === 0 };

test('marginTap: a finger past the drawn figure is in the margin; the figure, a mouse and the hero\'s own name are not', () => {
  const who = { id: 'z', pointer: 'touch' };
  assert.equal(marginTap([210, 385], fig, who), false, 'on the figure');
  assert.equal(marginTap([220, 385], fig, who), true, 'beside it, within the finger\'s width');
  assert.equal(marginTap([220, 385], fig, { id: 'z', pointer: 'mouse' }), false);
  assert.equal(marginTap([220, 385], fig, { ...who, named: [{ id: 'z', exact: true }] }), false);
  assert.equal(marginTap([220, 385], fig, { ...who, named: [{ id: 'z', exact: false }] }), true);
  assert.equal(marginTap([209, 398], { ...fig, head: { x: 200, y: 396 } }, who), false, 'seen from above: never under FIGURE_MIN_PX');
  assert.equal(marginTap([210, 398], { ...fig, head: { x: 200, y: 340 }, r: 8 }, who), true, 'never past the body\'s own width');
  assert.equal(marginTap([220, 385], null, who), false);
});

test('walkSpot: the Party walk goes to the floor under a finger beside a figure or over its head, and to the figure\'s space on the figure itself', () => {
  assert.deepEqual(walkSpot(tap([220, 385]), opts), { q: 2, r: -1, z: 0 }, 'beside');
  assert.deepEqual(walkSpot(tap([200, 350]), opts), { q: 2, r: -1, z: 0 }, 'the upper body, over the floor behind');
  assert.deepEqual(walkSpot(tap([200, 390]), opts), { q: 0, r: 0, z: 0 }, 'the figure itself');
  assert.deepEqual(walkSpot(tap([220, 385], { ground: { q: 0, r: 0, z: 0 } }), opts), { q: 0, r: 0, z: 0 }, 'its own space');
  assert.equal(walkSpot(tap([220, 385], { ground: undefined }), opts), null, 'beside it over the black: no floor to walk to');
  assert.deepEqual(walkSpot(tap([200, 390], { ground: undefined }), opts), { q: 0, r: 0, z: 0 });
  assert.deepEqual(walkSpot(tap([220, 385]), { ...opts, party: false }), { q: 0, r: 0, z: 0 }, 'a creature not of the party: as it was');
  assert.deepEqual(walkSpot({ id: null, hex: { q: 5, r: 5 } }, opts), { q: 5, r: 5 }, 'a floor tap');
});

// #2108 (KT56 minor 1): a tap past an open way walks to the seen cell nearest the tapped spot on the straight way, and only nearer than where the creature stands.
test('wayStep: the furthest seen cell towards the tapped spot, else none', async () => {
  const { wayStep } = await import(pathToFileURL(join(tmp, 'tilepick.js')));
  const G = { center: (h) => [h.q, h.r], cornerReach: 0.6 }, at = (q, r = 0, z = 0) => ({ q, r, z });
  assert.deepEqual(wayStep(G, at(0), at(9), [at(1), at(3), at(2), at(4, 3)]), at(3), 'the nearest to the spot, on the way');
  assert.equal(wayStep(G, at(3), at(9), [at(1), at(2), at(4, 3)]), null, 'nothing nearer on the way');
  assert.equal(wayStep(G, at(0), at(9), [at(5, 0, 20)]), null, 'another floor');
  assert.equal(wayStep(G, at(0), null, [at(1)]), null);
});
