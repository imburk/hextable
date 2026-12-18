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
const { tileAlongRay, takeName, markBehind } = await import(pathToFileURL(join(tmp, 'tilepick.js')));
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
// creature a name took that is already marked is for the body under the finger.
const POS = { s1: { q: 2, r: 0, z: 0 }, s2: { q: 3, r: -1, z: 0 }, s3: { q: 2, r: -1, z: 0 }, s4: { q: 4, r: -1, z: 0 }, dead: { q: 5, r: 5, z: 0 } };
const posOf = (id) => POS[id] && id !== 'dead' ? POS[id] : null;
// the ray met sword 1's body (far 30); sword 3's name, nearer (far 20), is under the finger
const onS1 = (extra = {}) => ({ id: 's1', hex: POS.s1, far: 30, along: ['s1'], under: ['s1'], named: [{ id: 's3', far: 20, exact: true }], ...extra });
const mark = (raw0, marked, opts = {}) => markBehind(raw0, takeName(raw0, posOf, opts.names ?? {}), { marked, posOf, ...opts });

test('#1929: a first tap on a body under a nearer name still marks the name\'s creature (#1881)', () => {
  const raw0 = onS1(), t = takeName(raw0, posOf);
  assert.equal(t.id, 's3'); assert.equal(t.byName, true);
  assert.equal(markBehind(raw0, t, { marked: [], posOf }), null);
  assert.equal(markBehind(raw0, t, { marked: undefined, posOf }), null);
  assert.equal(markBehind(raw0, t, { marked: ['s2'], posOf }), null, 'another creature is marked, not the one the name took');
});

test('#1929: the second tap, with the name\'s creature already marked, marks the body the ray met', () => {
  const raw0 = onS1(), got = mark(raw0, ['s3']);
  assert.equal(got.id, 's1'); assert.deepEqual(got.hex, POS.s1); assert.equal(got.byName, undefined);
  assert.equal(got, raw0, 'the renderer\'s own hit, no name in the way');
});

test('#1929: a body the spell cannot be aimed at is not marked in place of the name\'s creature', () => {
  assert.equal(mark(onS1(), ['s3'], { may: (id) => id !== 's1' }), null);
  assert.equal(mark(onS1({ id: 's1', under: ['s1'] }), ['s3'], { may: (id) => id === 's3' }), null);
});

test('#1929: with no other body under the finger nothing changes', () => {
  const raw0 = { id: null, hex: POS.s3, far: null, under: [], named: [{ id: 's3', far: 20, exact: true }] };
  assert.equal(takeName(raw0, posOf).byName, true);
  assert.equal(mark(raw0, ['s3']), null);
  const own = { id: 's3', hex: POS.s3, far: 20, under: ['s3'], named: [{ id: 's3', far: 20, exact: true }] };
  assert.equal(markBehind(own, takeName(own, posOf), { marked: ['s3'], posOf }), null, 'the body of the very creature is its own');
});

test('#1929: the nearest other body under the finger is taken where the ray went by it', () => {
  const raw0 = { id: null, hex: POS.s3, far: null, under: ['s3', 's1', 's2'], named: [{ id: 's3', far: 20, exact: true }] };
  const got = mark(raw0, ['s3']);
  assert.equal(got.id, 's1'); assert.deepEqual(got.hex, POS.s1); assert.deepEqual(got.along, ['s1']); assert.deepEqual(got.under, ['s3', 's2']);
  assert.equal(got.byName, undefined);
  const skip = mark(raw0, ['s3'], { may: (id) => id !== 's1' });
  assert.equal(skip.id, 's2', 'a body the spell cannot take is passed over for the next');
  assert.equal(mark({ ...raw0, under: ['s3', 'dead'] }, ['s3']), null, 'a creature that is not on the map is not taken');
});

test('#1929: a tap that is not a name\'s, or is on a fly column or a plane, is left alone', () => {
  const plain = { id: 's1', hex: POS.s1, far: 30, under: ['s1'], named: [] };
  assert.equal(markBehind(plain, plain, { marked: ['s1', 's3'], posOf }), null);
  assert.equal(markBehind(onS1({ block: 1 }), { ...takeName(onS1(), posOf) }, { marked: ['s3'], posOf }), null);
  assert.equal(markBehind(onS1({ plane: true }), { ...takeName(onS1(), posOf) }, { marked: ['s3'], posOf }), null);
  assert.equal(markBehind(null, null, { marked: ['s3'], posOf }), null);
});

test('#1929: the same spot tapped again and again reaches each creature in turn, so every sword is markable within two taps', () => {
  const picked = []; let hits = 0;
  const tap = (raw0) => { const t = takeName(raw0, posOf), raw = markBehind(raw0, t, { marked: picked, posOf }) ?? t; picked.splice(0, picked.length, raw.id); hits++; return raw.id; };
  assert.equal(tap(onS1()), 's3');
  assert.equal(tap(onS1()), 's1');
  assert.equal(hits, 2);
  assert.equal(tap(onS1()), 's3', 'the choice goes back to the name\'s creature: a third tap is a first tap again');
});
