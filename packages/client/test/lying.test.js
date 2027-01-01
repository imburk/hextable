// #2416: a Medium or smaller creature that lies down stays inside its own space: pawns, shapes and models (three-build.js `laidIn`, models.js `Puppet.points`).
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, cpSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url)), client = join(here, '..'), tmp = mkdtempSync(join(tmpdir(), 'lying-'));
cpSync(client, tmp, { recursive: true, filter: (s) => !s.includes(join(client, 'test')) });
cpSync(join(client, '../rules/src'), join(tmp, 'shared'), { recursive: true });
writeFileSync(join(tmp, 'package.json'), '{"type":"module"}');
after(() => rmSync(tmp, { recursive: true, force: true }));
const load = (f) => import(pathToFileURL(join(tmp, f)).href);
const TB = await load('three-build.js'), FG = await load('figures.js'), { THEMES } = await load('themes.js'), { HEX, gridOf } = await load('shared/grid.js');
const SQUARE = gridOf({ grid: 'square' }), th = THEMES.classic;

// The shape as drawn: its points through the matrix, as offsets from the cell's middle at (3, 4).
const drawn = (m, pts) => { const out = []; for (let i = 0; i < pts.length; i += 3) out.push([m[0] * pts[i] + m[4] * pts[i + 1] + m[8] * pts[i + 2] + m[12] - 3, m[2] * pts[i] + m[6] * pts[i + 1] + m[10] * pts[i + 2] + m[14] - 4]); return out; };
// How far the furthest point is past the cell's own edges (0 or less: inside).
const past = (G, pts2) => { const c = G.corners({ q: 0, r: 0 }).map(([x, y]) => [x * TB.UNIT, y * TB.UNIT]); return Math.max(...c.map((a, i) => { const b = c[(i + 1) % c.length], mx = (a[0] + b[0]) / 2, mz = (a[1] + b[1]) / 2, d = Math.hypot(mx, mz); return Math.max(...pts2.map(([x, z]) => (x * mx + z * mz) / d - d)); })); };
const middle = (pts2) => [0, 1].map((k) => (Math.max(...pts2.map((p) => p[k])) + Math.min(...pts2.map((p) => p[k]))) / 2);

const hero = { side: 'party', size: 'medium', look: {} };
test('a downed or dead pawn is centred on its cell and inside it, whatever it faces, on hexes and on squares', () => {
  for (const G of [HEX, SQUARE]) {
    const pts = TB.pointsOf(TB.makePawn(hero, th, G).d);
    for (const tilt of [1.2, 1.45]) for (let i = 0; i < 12; i++) {
      const raw = TB.model(3, 0, 4, (i * Math.PI) / 6, tilt), m = TB.laidIn(raw, pts, 3, 4, 1, G);
      assert.ok(past(G, drawn(raw, pts)) > 0.4, 'before, it lay across the next cell');
      assert.ok(past(G, drawn(m, pts)) < 0.16, `${G.kind} ${tilt} ${i}: ${past(G, drawn(m, pts))}`);
      assert.ok(Math.hypot(...middle(drawn(m, pts))) < 0.3 && Math.hypot(...middle(drawn(raw, pts))) > 0.5, 'centred: before, its middle was far from the cell\'s');
      assert.equal(m[13], raw[13], 'its height is its own');
      assert.ok(Math.hypot(m[0], m[1], m[2]) > 0.9, 'shrunk no more than a little');
    }
  }
});
test('a standing pawn is not moved, and the way down is smooth', () => {
  const pts = TB.pointsOf(TB.makePawn(hero, th).d), up = TB.model(3, 0, 4, 1, 0);
  assert.equal(TB.laidIn(up, pts, 3, 4, 0), up);
  let was = null;
  for (let t = 0.05; t <= 1.2; t += 0.05) {
    const m = TB.laidIn(TB.model(3, 0, 4, 0, t), pts, 3, 4, Math.min(1, t / 0.9)), c = middle(drawn(m, pts));
    if (was) assert.ok(Math.hypot(c[0] - was[0], c[1] - was[1]) < 0.15 && Math.abs(Math.atan2(m[2], m[0]) - was[2]) < 0.4, `a jump at ${t}`);
    was = [...c, Math.atan2(m[2], m[0])];
  }
});
test('a figure that falls on its back or its side stays in its space too', () => {
  for (const spec of [{ plan: 'humanoid', kind: 'goblin' }, { plan: 'beast', kind: 'wolf' }]) {
    if (!FG.drawn(spec)) continue;
    const pts = TB.pointsOf(FG.makeFigure(spec, hero, th).d), fall = FG.fallOf(spec);
    for (let i = 0; i < 6; i++) {
      const at = [3, 0, 4, (i * Math.PI) / 3, 1.45], m = TB.laidIn(fall ? TB.lay(fall, ...at, 1) : TB.model(...at), pts, 3, 4, 1);
      assert.ok(past(HEX, drawn(m, pts)) < 0.2, `${spec.plan} ${i}: ${past(HEX, drawn(m, pts))}`);
      assert.ok(Math.hypot(...middle(drawn(m, pts))) < 0.3);
    }
  }
});
// The turn a fall adds, read from the matrix's own x axis, before and after (it stays along the floor's heading while a body goes over).
const turned = (raw, m) => { const d = Math.atan2(m[2], m[0]) - Math.atan2(raw[2], raw[0]); return Math.atan2(Math.sin(d), Math.cos(d)) * 180 / Math.PI; };
test('the turn goes one way through a fall and a getting up, with no jump, and it ends inside the space', () => {
  const yaws = (G) => [...Array.from({ length: G === HEX ? 6 : 4 }, (_, i) => (i * 2 * Math.PI) / (G === HEX ? 6 : 4)), ...[247.5, 7.5, 101, 322].map((d) => (d * Math.PI) / 180)];
  const bad = [];
  for (const G of [HEX, SQUARE]) for (const spec of [null, { plan: 'humanoid', kind: 'goblin' }, { plan: 'humanoid', kind: 'bandit' }, { plan: 'beast', kind: 'wolf' }]) {
    if (spec && !FG.drawn(spec)) continue;
    const pts = TB.pointsOf((spec ? FG.makeFigure(spec, hero, th, G) : TB.makePawn(hero, th, G)).d), fall = spec && FG.fallOf(spec), name = spec?.kind ?? 'pawn';
    const pose = (at) => (fall && at[4] ? TB.lay(fall, ...at, 1) : TB.model(...at));
    for (const yaw of yaws(G)) {
      const lie = TB.lieOf?.(pose([0, 0, 0, yaw, 1.45]), pts, G), where = `${G.kind} ${name} ${Math.round((yaw * 180) / Math.PI)}`;
      const at = (tilt) => { const raw = pose([3, 0, 4, yaw, tilt]); return [raw, TB.laidIn(raw, pts, 3, 4, Math.min(1, tilt / 0.9), G, lie)]; };
      const way = Array.from({ length: 73 }, (_, i) => i * 0.02), full = turned(...at(1.45));
      let was = 0;
      for (const tilt of [...way, ...way.slice().reverse()]) {
        const t = turned(...at(tilt));
        if (Math.abs(t - was) > 4) bad.push(`${where}: a step of ${Math.round(t - was)} deg at tilt ${tilt.toFixed(2)}`);
        if (t * full < -1e-6 || Math.abs(t) > Math.abs(full) + 1e-6) bad.push(`${where}: back and forth at ${tilt.toFixed(2)}`);
        was = t;
      }
      for (const tilt of [0.9, 1.2, 1.45]) { const out = past(G, drawn(at(tilt)[1], pts)); if (out >= 0.2) bad.push(`${where}: ${out.toFixed(2)} outside at ${tilt}`); }
      // What the renderer draws (the piece, its see-through copy, its ghost, a tap on it) is this same matrix.
      if (TB.downed) for (const tilt of [0.5, 1.45]) assert.deepEqual(TB.downed(fall, [3, 0, 4, yaw, tilt], 1, pts, G), at(tilt)[1], where);
    }
  }
  assert.equal(bad.length, 0, `${bad.length}, first: ${bad.slice(0, 6).join('; ')}`);
});
test('a model is turned by the pose it lies in, and reading that pose leaves its own alone', async () => {
  const THREE = await load('vendor/three/three.module.js'), SU = await load('vendor/three/SkeletonUtils.js'), { Puppet } = await load('models.js');
  const scene = new THREE.Group(), body = new THREE.Mesh(new THREE.BoxGeometry(0.4, 1.8, 0.4), new THREE.MeshStandardMaterial());
  body.name = 'body'; body.position.y = 0.9; scene.add(body);
  const flat = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), Math.PI / 2);
  const die = new THREE.AnimationClip('die', 1, [new THREE.QuaternionKeyframeTrack('body.quaternion', [0, 1], [0, 0, 0, 1, ...flat.toArray()])]);
  const u = { light: {}, grade: {}, fog: {}, sky: {} }, pup = new Puppet(THREE, { SkeletonUtils: SU }, { scene, foot: 0, clips: new Map([['die', die]]), users: 0 }, u, {}, { clips: { die: 'die' } });
  const span = (pts, k) => Math.max(...pts.filter((_, i) => i % 3 === k)) - Math.min(...pts.filter((_, i) => i % 3 === k));
  const before = pup.points(), lying = pup.restPoints(true);
  assert.ok(Math.abs(span(lying, 2) - 1.8) < 1e-5 && Math.abs(span(lying, 1) - 0.4) < 1e-5, 'flat, as at the end of its fall');
  assert.deepEqual(pup.points(), before, 'and it stands as it did');
  assert.equal(pup.restPoints(true), lying, 'read once');
});

test('Large and larger creatures are left as they were', () => {
  assert.deepEqual(['tiny', 'small', 'medium', undefined, 'large', 'huge', 'gargantuan'].map(TB.liesInSpace), [true, true, true, true, false, false, false]);
});

test('a model says where its body is as posed, in its own space, wherever it is drawn', async () => {
  const THREE = await load('vendor/three/three.module.js'), SU = await load('vendor/three/SkeletonUtils.js'), { Puppet } = await load('models.js');
  const scene = new THREE.Group(), body = new THREE.Mesh(new THREE.BoxGeometry(0.4, 1.8, 0.4), new THREE.MeshStandardMaterial());
  body.position.y = 0.9; scene.add(body);
  const u = { light: {}, grade: {}, fog: {}, sky: {} }, pup = new Puppet(THREE, { SkeletonUtils: SU }, { scene, foot: 0, clips: new Map(), users: 0 }, u, {}, { clips: {} });
  pup.scale = 2;
  pup.place(TB.model(7, 1, -3, 0.7, 0, 2));
  const pts = pup.points(), span = (k) => Math.max(...pts.filter((_, i) => i % 3 === k)) - Math.min(...pts.filter((_, i) => i % 3 === k));
  assert.ok(Math.abs(span(1) - 1.8) < 1e-5 && Math.abs(span(0) - 0.4) < 1e-5);
});
