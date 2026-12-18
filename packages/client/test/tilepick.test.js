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
const { tileAlongRay, takeName, markBehind, markUnder, bodyBehind } = await import(pathToFileURL(join(tmp, 'tilepick.js')));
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
