// #2351: the see-through opening round a selected hero that something solid hides. One pure rule (three-build.js `openedAt`, the shader's words beside it) says what is not drawn and what a tap passes through.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, cpSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url)), client = join(here, '..'), tmp = mkdtempSync(join(tmpdir(), 'seethrough-2351-'));
cpSync(join(here, '../../rules/src'), join(tmp, 'shared'), { recursive: true });
for (const f of ['floors.js', 'three-build.js']) cpSync(join(client, f), join(tmp, f));
writeFileSync(join(tmp, 'package.json'), '{"type":"module"}');
after(() => rmSync(tmp, { recursive: true, force: true }));
const load = (f) => import(pathToFileURL(join(tmp, f)).href);
const B = await load('three-build.js'), { newMap } = await load('shared/map.js'), { gridOf } = await load('shared/grid.js');

// The eye up and to the south, the hero at the origin with his chest 0.9 over his feet.
const O = { eye: [0, 11, 10], to: [0, 0.9, 0], r: 3, foot: 0, steps: [] };
const on = (k, side = 0, o = O) => [o.eye[0] + (o.to[0] - o.eye[0]) * k + side, o.eye[1] + (o.to[1] - o.eye[1]) * k, o.eye[2] + (o.to[2] - o.eye[2]) * k];

test('what is between the eye and him, inside the cone, is opened; nothing as far as he is, nothing outside, nothing with the radius 0', () => {
  assert.equal(B.openedAt(O, ...on(0.6)), true);
  for (const k of [0.2, 0.6, 0.9]) {                                             // `r` wide at him, narrower in proportion toward the eye: one size on the screen
    assert.equal(B.openedAt(O, ...on(k, 3 * k - 0.05)), true, `inside at ${k}`);
    assert.equal(B.openedAt(O, ...on(k, 3 * k + 0.05)), false, `outside at ${k}`);
  }
  assert.equal(B.openedAt(O, ...on(1)), false, 'where he is');
  assert.equal(B.openedAt(O, ...on(1.3)), false, 'beyond him');
  assert.equal(B.openedAt({ ...O, r: 0 }, ...on(0.6)), false);
  assert.equal(B.openedAt(null, ...on(0.6)), false);
});

test('the ground at or below his feet is never opened, however near the eye', () => {
  const low = { ...O, foot: 5, to: [0, 5.9, 0] };
  assert.equal(B.openedAt(low, ...on(0.9, 0, low)), true);
  const [x, , z] = on(0.9, 0, low);
  assert.equal(B.openedAt(low, x, 5, z), false);
  assert.equal(B.openedAt(low, x, 5 + B.OPEN.lift / 2, z), false);
});

test('a step up from him stays drawn, but for the small window where it is over him', () => {
  const [x, y, z] = on(0.75), stair = { ...O, steps: [{ x, y: y + 0.05, z }] };
  assert.equal(B.openedAt(stair, x, y, z), true, 'on the line itself: the window');
  assert.equal(B.openedAt(stair, x + B.OPEN.window * 0.75 + 0.05, y, z), false, 'the window narrows toward the eye too');
  assert.equal(B.openedAt(stair, x + 0.9, y, z), false, 'the rest of the tread stays, and can be tapped');
  assert.equal(B.openedAt(O, x + 0.9, y, z), true, 'where it is no step, it is opened');
  assert.equal(B.openedAt(stair, x + 0.9, y + 0.5, z), true, 'what stands above the tread is no part of it');
});

test('the steps left drawn are his own and the stair tiles up from him, not the floor the stair comes out on', () => {
  const m = newMap({});
  const row = Object.fromEntries(Array.from({ length: 6 }, (_, q) => [`${q},0`, { t: 'stone', ...(q > 0 && { h: q * -5 }) }]));
  m.levels = [{ id: 'g', name: 'G', z: -100, tiles: row }];
  const G = gridOf(m), at = (q) => ({ x: G.toWorld({ q, r: 0 }).x, y: B.surfY(-100 - q * 5) });
  const steps = B.openSteps(m, { q: 4, r: 0, z: -120 });
  assert.deepEqual(steps.map((s) => [+s.x.toFixed(3), +s.y.toFixed(3)]), [4, 3, 2, 1].map((q) => [+at(q).x.toFixed(3), +at(q).y.toFixed(3)]));
});

// A wall across the line, 3 units high at z = 3, facing the eye; and the same wall behind him.
const wall = (z) => { const v = [[-2, 0, z], [2, 0, z], [2, 6, z], [-2, 0, z], [2, 6, z], [-2, 6, z]]; return v.flat(); };
test('a tap passes through exactly what is opened, and the hero is hidden only by what would be opened', () => {
  const eye = [0, 5, 10], o = { eye, to: [0, 0.9, 0], r: 5, foot: 0, steps: [] };
  const dir = (p) => { const d = p.map((v, i) => v - eye[i]), l = Math.hypot(...d); return d.map((v) => v / l); };
  const near = wall(3), d = dir(o.to);
  assert.equal(B.meetsKept(null, eye, d, near, 6, 3), true);
  assert.equal(B.meetsKept(o, eye, d, near, 6, 3), false, 'the opened part of the wall is not there for a tap');
  assert.equal(B.meetsKept(o, eye, dir([0, 0, 2]), near, 6, 3), false);
  assert.equal(B.meetsKept({ ...o, foot: 5.9 }, eye, d, near, 6, 3), true, 'below his feet it stays');
  const samples = [o.to, [0, 0.3, 0], [0, 1.6, 0]];
  assert.equal(B.hiddenCount(o, samples, [{ arr: near, n: 6, stride: 3 }]), 3);
  assert.equal(B.hiddenCount(o, samples, [{ arr: wall(-3), n: 6, stride: 3 }]), 0, 'a wall behind him hides nothing');
  assert.equal(B.hiddenCount({ ...o, foot: 7 }, samples, [{ arr: near, n: 6, stride: 3 }]), 0);
});

test('the shader reads the same numbers as the tap', () => {
  const g = B.OPEN_GLSL;
  for (const v of [B.OPEN.window, B.OPEN.near, B.OPEN.lift, B.OPEN.step * B.OPEN.step, B.OPEN.band]) assert.ok(g.includes(String(v)), `${v} in the shader`);
  assert.ok(g.includes(`uOpenStep[${B.OPEN.steps}]`));
});
