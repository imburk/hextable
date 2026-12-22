// The grounds round a map (grounds.js, docs/specs/buildings-look.md B6). The module is pure, but it imports the rules as ./shared (where the
// build puts them), so the test lays the client and the rules side by side in a temporary folder and loads that copy.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, cpSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url)), tmp = mkdtempSync(join(tmpdir(), 'grounds-'));
cpSync(join(here, '../../rules/src'), join(tmp, 'shared'), { recursive: true });
for (const f of ['grounds.js', 'floors.js', 'three-build.js', 'themes.js']) cpSync(join(here, '..', f), join(tmp, f));
writeFileSync(join(tmp, 'package.json'), '{"type":"module"}');
after(() => rmSync(tmp, { recursive: true, force: true }));
const load = (f) => import(pathToFileURL(join(tmp, f)).href);
const { triangulate, area2, roughCoast, groundsOf, groundCut, groundsSig, buildGrounds, outlinesOf, grow, refine, seedOf, swellAt, GROUND_DROP, COAST_ROUGH } = await load('grounds.js');
const { THEMES } = await load('themes.js');
const { UNIT } = await load('three-build.js');
const { newMap, lintMap } = await load('shared/map.js');
const { gridOf } = await load('shared/grid.js');
const theme = Object.values(THEMES)[0];

// A small keep on a headland: a ground level, a cellar under it with a stair of three cells going down, and a backdrop with a coast.
function headland() {
  const map = newMap({ id: 'headland', name: 'Headland' });
  const tiles = (cells, t = 'stone') => Object.fromEntries(cells.map(([q, r, h]) => [`${q},${r}`, h === undefined ? { t } : { t, h }]));
  const block = []; for (let q = 0; q < 6; q++) for (let r = 0; r < 5; r++) block.push([q, r]);
  map.levels = [{ id: 'ground', name: 'Ground', z: 0, tiles: tiles(block, 'grass') }, { id: 'cellar', name: 'Cellar', z: -30, tiles: tiles([...block.slice(0, 12), [7, 0, -5], [8, 0, -10], [9, 0, -15]]) }];
  map.backdrop = { land: { z: 0, kind: 'grass' }, drop: { to: -80, face: 'cliff' }, water: { z: -70, kind: 'sea' }, sky: 'clock', coast: [[-60, -60], [120, -70], [140, 40], [300, 300], [-300, 300], [-80, 50]] };
  return map;
}
const area = (tris) => tris.reduce((s, t) => s + area2(t) / 2, 0);
const tris3 = (b) => { const out = []; for (let i = 0; i < b.d.length; i += 30) out.push([0, 10, 20].map((o) => b.d.slice(i + o, i + o + 10))); return out; };

test('a polygon is cut into triangles that cover it exactly, whichever way round it was given', () => {
  const sq = [[0, 0], [10, 0], [10, 10], [0, 10]], el = [[0, 0], [30, 0], [30, 10], [10, 10], [10, 30], [0, 30]];
  for (const p of [sq, sq.slice().reverse(), el, el.slice().reverse()]) {
    const t = triangulate(p);
    assert.ok(t.every((x) => area2(x) > 0), 'every triangle is anticlockwise');
    assert.ok(Math.abs(area(t) - Math.abs(area2(p)) / 2) < 1e-6);
  }
});
test('holes are left out: the triangles cover the polygon less its holes', () => {
  const outer = [[0, 0], [100, 0], [100, 100], [0, 100]], h1 = [[20, 20], [40, 20], [40, 40], [20, 40]], h2 = [[60, 55], [85, 55], [85, 80], [60, 80]];
  const t = triangulate(outer, [h1, h2]);
  assert.ok(Math.abs(area(t) - (10000 - 400 - 625)) < 1e-6);
  const mid = (x) => [(x[0][0] + x[1][0] + x[2][0]) / 3, (x[0][1] + x[1][1] + x[2][1]) / 3];
  assert.ok(!t.some((x) => { const [mx, my] = mid(x); return (mx > 20 && mx < 40 && my > 20 && my < 40) || (mx > 60 && mx < 85 && my > 55 && my < 80); }), 'no triangle lies in a hole');
});
test('the drawn coast is the same on every screen, keeps the points the author gave, and strays no further than COAST_ROUGH', () => {
  const map = headland(), a = roughCoast(map.backdrop.coast, seedOf(map)), b = roughCoast(map.backdrop.coast.slice().reverse(), seedOf(map));
  assert.deepEqual(a, roughCoast(map.backdrop.coast, seedOf(map)));
  assert.ok(area2(a) > 0 && area2(b) > 0, 'it runs one way whichever way it was given');
  for (const p of map.backdrop.coast) assert.ok(a.some((q) => q[0] === p[0] && q[1] === p[1]));
  const c = map.backdrop.coast, near = (p) => Math.min(...c.map((s, i) => { const e = c[(i + 1) % c.length], d = [e[0] - s[0], e[1] - s[1]], t = Math.max(0, Math.min(1, ((p[0] - s[0]) * d[0] + (p[1] - s[1]) * d[1]) / (d[0] * d[0] + d[1] * d[1]))); return Math.hypot(p[0] - s[0] - d[0] * t, p[1] - s[1] - d[1] * t); }));
  assert.ok(a.every((p) => near(p) <= COAST_ROUGH + 1e-9));
  assert.ok(Math.abs(area(triangulate(a)) - area2(a) / 2) < 1e-3, 'and it is still a polygon that triangles cover');
});
test('a map with no backdrop, or none with land, has no grounds and builds nothing', () => {
  const map = headland(); delete map.backdrop;
  assert.equal(groundsOf(map), null); assert.equal(groundCut(map, Infinity), null); assert.equal(groundsSig(map, Infinity), '');
  const g = buildGrounds({ map, theme });
  assert.equal(g.land.count + g.sea.count + g.swell.count, 0); assert.equal(g.sky, null);
  map.backdrop = { water: { z: -10, kind: 'lake' } };
  assert.equal(groundsOf(map), null);
});
test('the land is whole while the ground is in view, and cut at the floor of the level in view under it', () => {
  const map = headland();
  assert.deepEqual({ ...groundCut(map, Infinity), holes: 0 }, { top: 0, under: false, level: 'ground', holes: 0 });
  assert.equal(groundCut(map, 9).top, 0);
  const c = groundCut(map, -21);
  assert.equal(c.top, -30); assert.equal(c.under, true); assert.equal(c.level, 'cellar');
  assert.equal(c.holes.length, 1, 'the stair going down is one hole');
  assert.notEqual(groundsSig(map, Infinity), groundsSig(map, -21));
  assert.equal(groundsSig(map, -21), groundsSig(map, -25), 'the same cut is the same grounds: nothing is built again');
});
test('the outline of some cells runs round them once, and growing it makes it larger', () => {
  const G = gridOf(headland()), loops = outlinesOf(['0,0', '1,0', '2,0'], G);
  assert.equal(loops.length, 1); assert.equal(loops[0].length, 14);
  const a0 = Math.abs(area2(loops[0])) / 2, cell = (Math.sqrt(3) / 2) * 25;
  assert.ok(Math.abs(a0 - 3 * cell) < 1e-6, 'three cells of 5 feet across');
  assert.ok(Math.abs(area2(grow(loops[0], 1.5))) / 2 > a0 + 30);
  assert.equal(outlinesOf(['0,0', '5,5'], G).length, 2);
});
test('the land lies just under the floors of the level in view, never through them, and the cut land leaves a lowered stair open', () => {
  const map = headland(), top = (b) => tris3(b).filter((t) => t.every((v) => v[4] > 0.99));
  const g = buildGrounds({ map, theme }), y0 = 0.6 - GROUND_DROP;
  assert.ok(top(g.land).length > 10);
  assert.ok(top(g.land).every((t) => t.every((v) => Math.abs(v[1] - y0) < 1e-6)), 'the turf is one flat sheet a hair under the floor');
  const u = buildGrounds({ map, theme, ceiling: -21 }), yu = -30 * UNIT + 0.6 - GROUND_DROP, G = gridOf(map), stair = G.center({ q: 8, r: 0 });
  const tu = top(u.land);
  assert.ok(tu.every((t) => t.every((v) => Math.abs(v[1] - yu) < 1e-6)));
  const over = (t, p) => { const s = (a, b) => (b[0] - a[0]) * (p[1] * UNIT - a[2]) - (b[2] - a[2]) * (p[0] * UNIT - a[0]); const d = [s(t[0], t[1]), s(t[1], t[2]), s(t[2], t[0])]; return d.every((x) => x >= 0) || d.every((x) => x <= 0); };
  assert.ok(!tu.some((t) => over(t, stair)), 'no land over the stair');
  assert.ok(tu.some((t) => over(t, G.center({ q: 2, r: 12 }))), 'land beside the rooms');
  assert.ok(u.sky.every((v, i) => v < g.sky[i]), 'the sky is dimmer over a cut');
});
test('the cliff faces outward and reaches from the land to under the water; the water lies under the land', () => {
  const map = headland(), g = buildGrounds({ map, theme }), faces = tris3(g.land).filter((t) => Math.abs(t[0][4]) < 0.95);
  assert.ok(faces.length > 100);
  const ys = faces.flatMap((t) => t.map((v) => v[1]));
  assert.ok(Math.max(...ys) <= 0.6 && Math.min(...ys) < -70 * UNIT, 'from the turf to below the water');
  const mid = [40, 40], outward = faces.filter((t) => { const c = [(t[0][0] + t[1][0] + t[2][0]) / 3 / UNIT - mid[0], (t[0][2] + t[1][2] + t[2][2]) / 3 / UNIT - mid[1]]; return c[0] * t[0][3] + c[1] * t[0][5] > 0; });
  assert.ok(outward.length > faces.length * 0.9, `${outward.length} of ${faces.length} faces turn away from the land`);
  assert.ok(tris3(g.sea).every((t) => t.every((v) => v[1] < -70 * UNIT + 0.6 && v[4] > 0.99)));
});
test('the grounds stay inside what a phone can draw, and the swell moves a little and slowly', () => {
  const g = buildGrounds({ map: headland(), theme });
  assert.ok(g.land.count / 3 < 9000 && g.sea.count / 3 < 4500 && g.swell.count / 3 < 300, `${g.land.count / 3} land, ${g.sea.count / 3} sea, ${g.swell.count / 3} swell`);
  assert.ok(refine(triangulate([[0, 0], [4000, 0], [4000, 4000], [0, 4000]]), [2000, 2000]).length <= 6002, 'the cut of a huge land is capped');
  for (const t of [0, 3, 11, 60]) { const s = swellAt(t); assert.ok(Math.hypot(s.dx, s.dz) < 6 * UNIT * 5 && s.a >= 0.1 && s.a <= 1); }
});
test('a backdrop with a coast lints; a coast that is no list of points is refused with a sentence', () => {
  const map = headland();
  assert.deepEqual(lintMap(map), []);
  for (const coast of [[[0, 0], [1, 1]], 'north', [[0, 0], [1, 1], [2, 'x']], [[0, 0], [1, 1], [2, 2, 2]]]) {
    const bad = lintMap({ ...map, backdrop: { ...map.backdrop, coast } });
    assert.equal(bad.length, 1); assert.match(bad[0], /^The backdrop's coast is a list of 3 to 256 points/);
  }
});
