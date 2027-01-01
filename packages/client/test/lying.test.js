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
