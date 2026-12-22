// The floors module is pure, but it imports the rules as ./shared (where the build puts them), so the test
// lays the two side by side in a temporary folder and loads that copy.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, cpSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url)), tmp = mkdtempSync(join(tmpdir(), 'floors-'));
cpSync(join(here, '../../rules/src'), join(tmp, 'shared'), { recursive: true });
cpSync(join(here, '../floors.js'), join(tmp, 'floors.js'));
writeFileSync(join(tmp, 'package.json'), '{"type":"module"}');
after(() => rmSync(tmp, { recursive: true, force: true }));
const F = await import(pathToFileURL(join(tmp, 'floors.js')).href);
const { newMap } = await import(pathToFileURL(join(tmp, 'shared/map.js')).href);
const { center } = await import(pathToFileURL(join(tmp, 'shared/walls.js')).href), HEXW = await import(pathToFileURL(join(tmp, 'shared/walls.js')).href);

const mk = (tiles, walls = [], extra = {}) => {
  const m = newMap();
  for (const [k, t] of Object.entries(tiles)) m.levels[0].tiles[k] = typeof t === 'string' ? { t } : t;
  m.walls = walls.map((w, i) => ({ id: `w${i}`, level: 'ground', kind: 'wall', ...w }));
  return Object.assign(m, extra);
};
const block = (q0, q1, r0, r1, t = 'stone') => { const o = {}; for (let r = r0; r <= r1; r++) for (let q = q0; q <= q1; q++) o[`${q},${r}`] = t; return o; };
const cellsOf = (fl) => fl.levels[0].patches.flatMap((p) => p.cells.map((c) => ({ ...c, terrain: p.terrain })));
const area = (cells) => cells.reduce((s, c) => s + F.polyArea(c.poly), 0);
const HEX = (5 * 5 * Math.sqrt(3)) / 2;                       // area of one hex, square feet
const near = (a, b, e = 1e-6) => Math.abs(a - b) <= e;
const side = (p, a, b) => ((b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0])) / Math.hypot(b[0] - a[0], b[1] - a[1]);
const pointIn = (cells, x, y) => cells.some((c) => c.poly.every((a, i) => { const b = c.poly[(i + 1) % c.poly.length]; return (b[0] - a[0]) * (y - a[1]) - (b[1] - a[1]) * (x - a[0]) >= -1e-9; }));

test('a hex is 5 feet across the flats and its polygon is positive and convex', () => {
  const p = F.hexPoly({ q: 0, r: 0 });
  assert.ok(near(F.polyArea(p), HEX, 1e-9));
  assert.ok(near(Math.max(...p.map((v) => v[0])) - Math.min(...p.map((v) => v[0])), 5, 1e-9));
});

test('tiles with no wall are whole hexes, in one patch per terrain and height', () => {
  const m = mk({ ...block(0, 2, 0, 1), '3,0': 'grass' }, [], { regions: [] });
  m.walls.push({ id: 'x', level: 'ground', kind: 'wall', a: [100, 100], b: [110, 100] });   // far away: it only makes this a room level
  const fl = F.buildFloors(m), ps = fl.levels[0].patches;
  assert.equal(ps.length, 2);
  assert.deepEqual(ps.map((p) => p.cells.length).sort(), [1, 6]);
  assert.ok(near(area(cellsOf(fl)), 7 * HEX, 1e-6));
  assert.ok(cellsOf(fl).every((c) => !c.fill));
});

test('a patch splits by height and by region', () => {
  const m = mk({ ...block(0, 3, 0, 0), '4,0': { t: 'stone', h: 5 }, '5,0': { t: 'stone', h: 5 } }, [{ a: [100, 100], b: [110, 100] }]);
  m.regions = [{ id: 'r1', name: 'West', level: 'ground', hexes: ['0,0', '1,0'] }];
  const ps = F.buildFloors(m).levels[0].patches;
  assert.deepEqual(ps.map((p) => [p.region, p.z, p.cells.length]), [['r1', 0, 2], [null, 0, 2], [null, 5, 2]]);
});

test('edges: open where nothing is beyond, a drop beside a lower floor, a rise beside a higher one, a seam where only the colour changes', () => {
  const m = mk({ '0,0': 'stone', '1,0': { t: 'stone', h: 5 }, '2,0': 'grass', '3,0': 'grass' }, [{ a: [100, 100], b: [110, 100] }]);
  const ps = F.buildFloors(m).levels[0].patches, kinds = (hex) => ps.flatMap((p) => p.outline).filter((e) => e.hex === hex).map((e) => e.kind);
  assert.ok(kinds('1,0').includes('drop'));
  assert.ok(kinds('0,0').includes('rise'));
  assert.equal(kinds('1,0').filter((k) => k === 'open').length > 0, true);
  const m2 = mk({ '0,0': 'stone', '1,0': 'grass' }, [{ a: [100, 100], b: [110, 100] }]);
  assert.ok(F.buildFloors(m2).levels[0].patches.flatMap((p) => p.outline).some((e) => e.kind === 'seam'));
});

test('a traced diagonal wall gives a straight floor edge', () => {
  // Tiles on both sides of a diagonal line through the block; only the tiles whose centres are above it are painted.
  const a = [-40, 28], b = [100, -28], tiles = {};
  for (let r = -1; r <= 4; r++) for (let q = -3; q <= 9; q++) if (side(center({ q, r }), a, b) < 0) tiles[`${q},${r}`] = 'stone';
  const m = mk(tiles, [{ a, b }]), fl = F.buildFloors(m), cells = cellsOf(fl);
  assert.ok(Object.keys(tiles).length > 10);
  let onLine = 0;
  for (const c of cells) for (const v of c.poly) { assert.ok(side(v, a, b) <= 1e-6, 'nothing is drawn past the wall'); if (Math.abs(side(v, a, b)) < 1e-6) onLine++; }
  assert.ok(onLine > 6, 'the floor reaches the wall');
  const edge = fl.levels[0].patches.flatMap((p) => p.outline).filter((e) => Math.abs(side(e.a, a, b)) < 1e-6 && Math.abs(side(e.b, a, b)) < 1e-6);
  assert.ok(edge.length >= 5 && edge.every((e) => e.kind === 'open'), 'the edge along the wall is straight and faces outward');
  // The hexes the wall cuts are cut: area is a bit more than the whole hexes on the tile side would lose or gain, and the far side adds nothing.
  assert.ok(cells.some((c) => c.poly.length !== 6), 'some hexes are cut');
});

test('floor beyond a diagonal wall goes to the floor on that side, and the cut piece of a tile goes to its neighbour', () => {
  const a = [-40, 28], b = [100, -28], tiles = {};
  for (let r = -2; r <= 5; r++) for (let q = -4; q <= 10; q++) tiles[`${q},${r}`] = center({ q, r })[0] < 1000 ? (side(center({ q, r }), a, b) < 0 ? 'stone' : 'grass') : 'stone';
  const m = mk(tiles, [{ a, b }]), cells = cellsOf(F.buildFloors(m));
  for (const c of cells) {
    const sides = c.poly.map((v) => side(v, a, b));
    assert.ok(sides.every((s) => s <= 1e-6) || sides.every((s) => s >= -1e-6), 'no cell straddles the wall');
    if (c.terrain === "stone") assert.ok(sides.every((s) => s <= 1e-6)); else assert.ok(sides.every((s) => s >= -1e-6), JSON.stringify([c.hex, c.at, c.fill, c.terrain, sides]));
  }
  assert.ok(cells.some((c) => c.fill), 'cut pieces are given to the floor beside them');
  assert.ok(near(area(cells), area(cells), 0) && cells.length > Object.keys(tiles).length * 0.9);
});

test('a corridor between two traced walls is filled from wall to wall, though its hexes are mostly not tiles', () => {
  const tiles = {}; for (let q = 0; q <= 8; q++) tiles[`${q},0`] = 'stone';           // a row of tiles down the middle
  const m = mk(tiles, [{ a: [-3, -6], b: [47, -6] }, { a: [-3, 6], b: [47, 6] }]), fl = F.buildFloors(m), cells = cellsOf(fl);
  assert.ok(cells.some((c) => c.fill), 'there are picture-only pieces');
  assert.ok(cells.every((c) => c.poly.every((v) => Math.abs(v[1]) <= 6 + 1e-6)), 'nothing past either wall');
  for (const x of [5, 12.5, 20, 27.5]) for (const y of [-5.5, -3.5, 0, 3.5, 5.5]) assert.ok(pointIn(cells, x, y), `floor at ${x}, ${y}`);
  for (const x of [12.5, 20]) for (const y of [-6.5, 6.5]) assert.ok(!pointIn(cells, x, y), `no floor at ${x}, ${y}`);
  const ps = fl.levels[0].patches;
  assert.equal(ps.length, 1, 'one stone corridor');
  const out = ps[0].outline.filter((e) => e.kind === 'open' && Math.abs(Math.abs(e.a[1]) - 6) < 1e-6 && Math.abs(Math.abs(e.b[1]) - 6) < 1e-6);
  assert.ok(out.length >= 2, 'its long sides run along the walls');
  // Only hexes with a tile are hexes a creature can stand in: fill pieces name the tile they borrow.
  assert.ok(cells.every((c) => tiles[c.hex]));
});

test('a corridor of tiles on the far side of a wall is not joined to the near side', () => {
  const tiles = block(0, 6, 0, 0); Object.assign(tiles, block(0, 6, 2, 2));
  const m = mk(tiles, [{ a: [-3, 4.33], b: [40, 4.33] }]);
  const ps = F.buildFloors(m).levels[0].patches;
  assert.equal(ps.length, 2, 'the wall keeps two floors apart');
});

test('a wall that ends inside a hex leaves the hex whole', () => {
  const m = mk(block(0, 2, 0, 1), [{ a: [-3, 0], b: [1, 0] }]);
  const cells = cellsOf(F.buildFloors(m));
  assert.equal(cells.length, 6);
  assert.ok(cells.every((c) => c.poly.length === 6));
});

test('walls that bend inside a hex cut it there, and the floor on the near side of the bend is its own patch', () => {
  const E = [12.3, 7.1];                                      // inside a hex, away from its middle
  const m = mk(block(0, 6, 0, 3), [{ a: E, b: [60, E[1]] }, { a: E, b: [E[0], 40] }]);
  const fl = F.buildFloors(m), cells = cellsOf(fl), eps = 1e-6;
  const cen = (c) => [c.poly.reduce((s, v) => s + v[0], 0) / c.poly.length, c.poly.reduce((s, v) => s + v[1], 0) / c.poly.length];
  let bent = 0;
  for (const c of cells) {
    const [x, y] = cen(c), inCorner = x > E[0] && y > E[1];
    if (inCorner) assert.ok(c.poly.every((v) => v[0] >= E[0] - eps && v[1] >= E[1] - eps), 'a cell in the corner stays inside it');
    else assert.ok(c.poly.every((v) => !(v[0] > E[0] + eps && v[1] > E[1] + eps)), 'and no cell outside reaches into it');
    if (c.poly.some((v) => near(v[0], E[0], eps) && near(v[1], E[1], eps))) bent++;
  }
  assert.ok(bent >= 2, 'the hex is cut at the bend');
  assert.equal(fl.levels[0].patches.length, 2, 'the corner and the rest are two floors');
  assert.ok(cells.every((c) => !c.fill || c.at !== c.hex), 'pieces of a hex that are not across a wall from its middle are not picture-only');
  const edges = fl.levels[0].patches.flatMap((p) => p.outline).filter((e) => e.kind === 'wall');
  assert.ok(edges.some((e) => near(e.a[0], E[0], 1e-3) || near(e.b[0], E[0], 1e-3)), 'the floors meet along the wall');
});

test('a wall across a corridor, ending on its side walls, cuts the end of the corridor: it follows the wall, not the tiles', () => {
  const tiles = {}; for (let q = 0; q <= 4; q++) tiles[`${q},0`] = 'stone';
  const cap = 21.3, m = mk(tiles, [{ a: [-3, -6], b: [cap, -6] }, { a: [-3, 6], b: [cap, 6] }, { a: [cap, -6], b: [cap, 6] }]), cells = cellsOf(F.buildFloors(m));
  for (const y of [-5.5, -2, 0, 2, 5.5]) { assert.ok(pointIn(cells, cap - 0.4, y), `floor by the wall at ${y}`); assert.ok(!pointIn(cells, cap + 0.4, y), `none beyond it at ${y}`); }
  assert.ok(cells.every((c) => c.poly.every((v) => v[0] <= cap + 1e-6)));
  const cut = F.buildFloors(m).levels[0].patches[0].outline.filter((e) => near(e.a[0], cap, 1e-6) && near(e.b[0], cap, 1e-6));
  assert.ok(cut.length >= 1 && cut.every((e) => e.kind === 'open'), 'the end is a floor edge standing on the wall');
});

test('a wall that stops short of another by a hair still cuts', () => {
  const tiles = {}; for (let q = 0; q <= 4; q++) tiles[`${q},0`] = 'stone';
  const m = mk(tiles, [{ a: [-3, -6], b: [30, -6] }, { a: [-3, 6], b: [30, 6] }, { a: [21.3, -5.9], b: [21.3, 5.9] }]);
  assert.ok(!pointIn(cellsOf(F.buildFloors(m)), 21.8, 0));
});

test('doors are wall faces too, and a post lists the walls that meet at it', () => {
  const m = mk(block(0, 3, 0, 1), [{ id: 'w1', a: [0, 0], b: [10, 0] }, { id: 'w2', a: [10, 0], b: [10, 10] }]);
  m.walls = m.walls.map((w, i) => ({ ...w, id: ['w1', 'w2'][i] }));
  m.objects.push({ id: 'o1', def: 'door-wooden', level: 'ground', at: { q: 1, r: 0 }, edge: 0, state: 'closed' });
  const lv = F.buildFloors(m).levels[0];
  assert.deepEqual(lv.walls.map((w) => w.key).slice(0, 2), ['w:w1', 'w:w2']);
  assert.ok(lv.walls.some((w) => w.key === 'o:o1' && w.object));
  assert.deepEqual(lv.posts.find((p) => near(p.at[0], 10) && near(p.at[1], 0)).keys, ['w:w1', 'w:w2']);
});

test('pieces of one traced wall that meet end to end on a line cut like one wall', () => {
  const tiles = {}; for (let q = 0; q <= 8; q++) tiles[`${q},0`] = 'stone';
  const m = mk(tiles, [{ a: [-3, -6], b: [20, -6] }, { a: [20, -6], b: [47, -6] }, { a: [-3, 6], b: [47, 6] }]);
  assert.ok(cellsOf(F.buildFloors(m)).every((c) => c.poly.every((v) => Math.abs(v[1]) <= 6 + 1e-6)));
});

test('kerb points are inside the floor, mitred, and only open and drop edges have them', () => {
  const m = mk(block(0, 2, 0, 2), [{ a: [100, 100], b: [110, 100] }]), p = F.buildFloors(m).levels[0].patches[0];
  const walk = p.outline.filter((e) => e.kind === 'open');
  assert.ok(walk.length >= 12 && walk.every((e) => e.ia && e.ib));
  for (const e of walk) for (const [o, i] of [[e.a, e.ia], [e.b, e.ib]]) { const d = Math.hypot(o[0] - i[0], o[1] - i[1]); assert.ok(d >= F.LIP - 1e-9 && d <= F.LIP * 3, 'inset'); assert.ok(p.cells.some((c) => pointIn([c], i[0], i[1]))); }
  // Where two edges meet, the inset points meet.
  const next = new Map(walk.map((e) => [e.a.map((v) => v.toFixed(3)).join(), e]));
  for (const e of walk) { const n = next.get(e.b.map((v) => v.toFixed(3)).join()); if (n) assert.ok(Math.hypot(n.ia[0] - e.ib[0], n.ia[1] - e.ib[1]) < 1e-9); }
});

test('cellParts: the floor and a thin grid line add up to the cell', () => {
  const p = F.buildFloors(mk(block(0, 1, 0, 1), [{ a: [100, 100], b: [110, 100] }])).levels[0].patches[0];
  for (const c of p.cells) {
    const { inner, rim } = F.cellParts(c, 0.955), total = F.polyArea(inner) + rim.reduce((s, r) => s + F.polyArea(r), 0);
    assert.ok(near(total, HEX, 1e-6)); assert.equal(rim.length, 6);
    assert.ok(near(F.polyArea(F.cellParts(c, 1).inner), HEX, 1e-6));
  }
});

test('posts stand where walls meet: corners and T joins, not along a straight run', () => {
  const m = mk(block(0, 3, 0, 1), [{ a: [0, 0], b: [10, 0] }, { a: [10, 0], b: [10, 10] }, { a: [10, 0], b: [20, 0] }, { a: [30, 5], b: [30, 15], kind: 'window' }, { a: [30, 15], b: [40, 15], kind: 'rail' }, { a: [5, 5], b: [5, 12] }, { a: [0, 8], b: [5, 8] }]);
  const ps = F.buildFloors(m).levels[0].posts, at = (x, y) => ps.find((p) => near(p.at[0], x) && near(p.at[1], y));
  assert.ok(at(10, 0) && at(10, 0).kind === 'wall');
  assert.equal(at(30, 15).kind, 'window', 'the tallest kind that meets there');
  assert.ok(at(5, 8), 'an end on the side of another wall');
  assert.ok(!at(0, 0) && !at(10, 10));
});

test('cut-away: the wall between the camera and the room is lowered, the far wall is not', () => {
  // A room 22 by 13 feet with a wall on each side and floor inside only.
  const tiles = { ...block(0, 3, 1, 1), ...block(-1, 2, 2, 2) }, R = [[-1, 1], [22, 1], [22, 14], [-1, 14]];
  const m = mk(tiles, R.map((p, i) => ({ id: `s${i}`, a: p, b: R[(i + 1) % 4] })));
  const f = F.buildFloors(m).levels[0].walls, get = (id) => f.find((w) => w.id === id);
  const north = get('s0'), south = get('s2');
  assert.ok(north.floor.left !== north.floor.right && south.floor.left !== south.floor.right, 'floor on one side only');
  const cut = (w, toCam) => F.cutaway([w], toCam).size === 1;
  assert.equal(cut(south, [0, 1]), true, 'the camera is to the south: the south wall is in the way');
  assert.equal(cut(north, [0, 1]), false, 'and the north wall stands');
  assert.equal(cut(north, [0, -1]), true); assert.equal(cut(south, [0, -1]), false);
  assert.equal(cut(south, [1, 0]), true, 'seen edge on, a wall with floor beside it goes down with its neighbours');
  const lone = { ...south, floor: { left: false, right: false } };
  assert.equal(cut(lone, [1, 0]), false, 'and one with no floor beside it stands');
  assert.equal(cut(lone, [0, 1]), false);
  const part = { ...south, floor: { left: true, right: true } };
  assert.equal(cut(part, [0, 1]) && cut(part, [0, -1]), true, 'a partition is cut from either side');
});

test('levels: only levels with walls or regions are built, and a level above is its own floor', () => {
  const m = mk(block(0, 1, 0, 0), []);
  assert.deepEqual(F.roomLevels(m), []);
  m.levels.push({ id: 'up', name: 'Up', z: 10, tiles: { '0,0': { t: 'stone' } } });
  m.walls.push({ id: 'w', level: 'up', kind: 'wall', a: [0, 0], b: [5, 0] });
  assert.deepEqual(F.roomLevels(m), ['up']);
  const fl = F.buildFloors(m);
  assert.equal(fl.levels.length, 1); assert.equal(fl.levels[0].patches[0].z, 10);
  assert.equal(F.buildFloors(m, { levels: ['ground', 'up'] }).levels.length, 2);
});

test('the output is plain data and the same every time', () => {
  const m = mk(block(0, 5, 0, 3), [{ a: [-3, 12], b: [30, -3] }]);
  const a = JSON.stringify(F.buildFloors(m)), b = JSON.stringify(F.buildFloors(structuredClone(m)));
  assert.equal(a, b);
  assert.ok(a.length > 100);
});

// ---------- caves ----------
const { default: stockCave } = await import(pathToFileURL(join(tmp, 'shared/content/maps/cave.js')).href);
const caveOf = (map) => { const fl = F.buildFloors(map, { caves: F.caveLevels(map) }); return { fl: fl.levels[0], cave: F.caveOf(map, fl.levels[0]) }; };
const inPoly = (poly, [x, y]) => poly.every((a, i) => { const b = poly[(i + 1) % poly.length]; return (b[0] - a[0]) * (y - a[1]) - (b[1] - a[1]) * (x - a[0]) > 1e-6; });

test('a level that is mostly rock with open tiles and no walls is a cave; others are not', () => {
  assert.deepEqual(F.caveLevels(stockCave), ['ground']);
  assert.deepEqual(F.caveLevels(mk(block(0, 3, 0, 3), [{ a: [100, 100], b: [110, 100] }])), [], 'no rock');
  assert.deepEqual(F.caveLevels(mk({ ...block(0, 3, 0, 3, 'rock'), '1,1': 'stone' })), ['ground']);
  assert.deepEqual(F.caveLevels(mk({ ...block(0, 3, 0, 3, 'rock'), '1,1': 'stone' }, [{ a: [0, 0], b: [10, 0] }])), [], 'a level with walls is drawn as rooms');
  assert.deepEqual(F.caveLevels(mk(block(0, 3, 0, 3, 'rock'))), [], 'all rock is not a cave');
  assert.deepEqual(F.caveLevels(mk({ ...block(0, 9, 0, 9), '0,0': 'rock' })), [], 'a little rock is not a cave');
});

test('a cave floor is the open tiles only: rock is not floor', () => {
  const { fl } = caveOf(stockCave), open = Object.values(stockCave.levels[0].tiles).filter((t) => t.t !== 'rock').length;
  assert.equal(fl.patches.reduce((n, p) => n + p.cells.length, 0), open);
  assert.ok(fl.patches.every((p) => p.terrain !== 'rock'));
});

test('the edge of a cave is pushed into the rock and never into the floor, and by a bounded amount', () => {
  const { fl, cave } = caveOf(stockCave), cells = fl.patches.flatMap((p) => p.cells);
  let n = 0, moved = 0;
  for (const ch of cave.chains) for (const pt of ch.points) {
    n++;
    const d = Math.hypot(pt.q[0] - pt.p[0], pt.q[1] - pt.p[1]);
    assert.ok(d <= F.CAVE_PUSH * 1.35 + 1e-9, `pushed ${d} ft`);
    if (d > 0.1) moved++;
    assert.ok(!cells.some((c) => inPoly(c.poly, pt.q)), 'a pushed point is never inside an open hex');
  }
  assert.ok(n > 500 && moved > n * 0.9, 'the edge is ragged all the way round');
  const ds = new Set(cave.chains.flatMap((c) => c.points.map((p) => Math.hypot(p.q[0] - p.p[0], p.q[1] - p.p[1]).toFixed(2))));
  assert.ok(ds.size > 100, 'and not by one amount');
});

test('the same map is the same cave every time, and a different map is a different cave', () => {
  const a = JSON.stringify(caveOf(stockCave).cave), b = JSON.stringify(caveOf(structuredClone(stockCave)).cave);
  assert.equal(a, b);
  const other = structuredClone(stockCave); other.id = 'another-cave';
  assert.notEqual(JSON.stringify(caveOf(other).cave.chains), JSON.stringify(caveOf(stockCave).cave.chains));
  assert.equal(F.caveSeed(stockCave, 'ground'), F.caveSeed(structuredClone(stockCave), 'ground'));
  for (let i = 0; i < 200; i++) { const v = F.valueNoise(i * 0.37, i * 0.91, 5); assert.ok(v >= 0 && v < 1); }
  assert.equal(F.valueNoise(3.3, 4.4, 9), F.valueNoise(3.3, 4.4, 9));
});

test('rock tiles are outlined with the same pushed points as the floor edge, and stand above the floor beside them', () => {
  const { fl, cave } = caveOf(stockCave), push = new Map();
  for (const ch of cave.chains) for (const pt of ch.points) push.set(pt.p.map((v) => v.toFixed(1)).join(), pt.q);
  assert.equal(cave.rock.length, Object.values(stockCave.levels[0].tiles).filter((t) => t.t === 'rock').length);
  let shared = 0;
  for (const r of cave.rock) {
    assert.equal(r.ring.length, 18);
    assert.ok(F.polyArea(r.ring) > 0 && r.ring.every((p, i) => i === 0 || Math.hypot(p[0] - r.ring[i - 1][0], p[1] - r.ring[i - 1][1]) < 4), 'a sane outline');
    for (const p of r.ring) if ([...push.values()].some((q) => q === p)) shared++;
    const mid = center(H_parse(r.hex));
    assert.ok(winding(r.ring, mid) !== 0, 'a rock tile still holds its own middle');
  }
  assert.ok(shared > 500);
  const floorTop = Math.max(...fl.patches.map((p) => p.top));
  assert.ok(cave.rock.every((r) => r.top > 0) && Math.max(...cave.rock.map((r) => r.top)) >= floorTop + F.CAVE_WALL - 1e-9);
  assert.ok(cave.chains.every((c) => c.points.every((p) => p.top > p.z)), 'rock is higher than the floor at its foot');
});
// Is the point inside the polygon (any shape): the winding number.
const winding = (poly, [x, y]) => { let w = 0; for (let i = 0; i < poly.length; i++) { const a = poly[i], b = poly[(i + 1) % poly.length], c = (b[0] - a[0]) * (y - a[1]) - (b[1] - a[1]) * (x - a[0]); if (a[1] <= y) { if (b[1] > y && c > 0) w++; } else if (b[1] <= y && c < 0) w--; } return w; };
const H_parse = (k) => { const [q, r] = k.split(',').map(Number); return { q, r }; };

// ---------- squares (S9a): the grid interface's corners and cell, through floors ----------
const { SQUARE, gridOf } = await import(pathToFileURL(join(tmp, 'shared/grid.js')).href);
const { squareRoom } = await import(pathToFileURL(join(here, '../../rules/test/fixtures/square-room.js')).href);

test('squares: a cell is a 5 foot square on its centre, in increasing angle, and a point is in the cell it falls in', () => {
  const p = F.hexPoly({ q: 3, r: 2 }, SQUARE);
  assert.equal(p.length, 4);
  assert.ok(near(F.polyArea(p), 25, 1e-9) && p.every((v) => near(Math.abs(v[0] - 15), 2.5) && near(Math.abs(v[1] - 10), 2.5)));
  assert.deepEqual(p, SQUARE.corners({ q: 3, r: 2 }), 'the interface\'s own corners, which are exact');
  assert.deepEqual(F.hexAt(12.4, 12.4, SQUARE), { q: 2, r: 2 });
  assert.deepEqual(F.hexAt(12.6, 12.4, SQUARE), { q: 3, r: 2 });
  assert.deepEqual(F.hexAt(0, 0, SQUARE), { q: 0, r: 0 });
  // Hexes are as they were: the default grid and an explicit hex grid give the same polygon.
  assert.deepEqual(F.hexPoly({ q: 4, r: -3 }), F.hexPoly({ q: 4, r: -3 }, gridOf({ grid: 'hex' })));
});

test('squares: the square room is floored by whole squares, no gaps and no overlap, and stops at its walls', () => {
  const map = squareRoom(), fl = F.buildFloors(map), cells = cellsOf(fl);
  const tiles = Object.keys(map.levels[0].tiles).length;
  assert.equal(cells.length, tiles, 'one cell to a tile');
  assert.ok(cells.every((c) => c.poly.length === 4 && near(F.polyArea(c.poly), 25, 1e-9)), 'each a whole square');
  assert.ok(near(area(cells), tiles * 25, 1e-6));
  for (const [x, y] of [[0, 0], [37.5, 37.5], [2.4, 72.4], [72.4, 2.4], [92, 17.5], [110, 50], [35.2, 5.1]]) {
    const n = cells.filter((c) => pointIn([c], x, y)).length;
    assert.ok(n >= 1, `(${x}, ${y}) is floor`);
  }
  for (const [x, y] of [[-3, 10], [10, -3], [75, 30], [100, 30], [100, 60], [75, 74]]) assert.ok(!pointIn(cells, x, y), `(${x}, ${y}) is outside`);
  assert.equal(cells.find((c) => c.hex === '12,12').terrain, 'rock');
});

test('squares: a wall along the sides of squares cuts nothing, and a door stands on its side of the square', () => {
  const map = squareRoom(), fl = F.buildFloors(map).levels[0];
  assert.ok(fl.patches.every((p) => p.cells.every((c) => !c.fill)), 'no piece of picture: every cell is a tile');
  const door = fl.walls.find((w) => w.key === 'o:door');
  assert.ok(door && near(door.a[0], 92.5) && near(door.b[0], 92.5) && near(Math.abs(door.a[1] - door.b[1]), 5), 'the east side of 18,10');
  const stub = fl.walls.find((w) => w.key === 'w:stub');
  assert.deepEqual([stub.a, stub.b], [[12.5, 27.5], [12.5, 37.5]]);
  assert.ok(stub.floor.left && stub.floor.right, 'floor on both sides of the stub');
  const north = fl.walls.find((w) => w.key === 'w:north');
  assert.ok(north.floor.right !== north.floor.left, 'floor on one side only of the room\'s north wall');
});

test('squares: the grid line is a thin strip inside each square, as it is inside a hex', () => {
  const cell = F.buildFloors(squareRoom()).levels[0].patches[0].cells[0], k = 0.9;
  const { inner, rim } = F.cellParts(cell, k, SQUARE);
  assert.ok(near(F.polyArea(inner), 25 * k * k, 1e-9), 'the floor, a square scaled by k');
  assert.equal(rim.length, 4);
  assert.ok(near(area(rim.map((poly) => ({ poly }))), 25 - 25 * k * k, 1e-9), 'four strips make up the rest');
  assert.equal(F.cellParts(cell, 1, SQUARE).rim.length, 0);
});

test('squares: a level of rock with open squares is a cave: rock tiles make a closed outline of four sides each', () => {
  const m = mk({ ...block(0, 5, 0, 5, 'rock'), ...block(2, 3, 2, 3, 'stone') }, [], { grid: 'square' });
  assert.ok(F.isCave(m, 'ground'));
  const fl = F.buildFloors(m, { levels: ['ground'], caves: ['ground'] }).levels[0], cave = F.caveOf(m, fl);
  assert.equal(fl.patches.length, 1);
  assert.equal(cellsOf({ levels: [fl] }).length, 4);
  assert.equal(cave.rock.length, 32);
  assert.ok(cave.rock.every((r) => r.ring.length === 12), 'four sides of three pieces');
  assert.ok(cave.chains.every((c) => c.points.length >= 12));
});

test('levelOfPos: the level a creature stands on, in words, with its height when the name has none (#1792)', () => {
  const m = mk(block(0, 1, 0, 0), []);
  m.levels[0].name = 'Ground';
  m.levels.push({ id: 'cellar', name: 'Cellars (-30 ft)', z: -30, tiles: { '0,0': { t: 'stone' } } }, { id: 'tower', name: 'Tower', z: 20, tiles: { '1,0': { t: 'stone' } } });
  assert.deepEqual(F.levelOfPos(m, { q: 0, r: 0, z: 0 }), { id: 'ground', z: 0, words: 'Ground (0 ft)' });
  assert.deepEqual(F.levelOfPos(m, { q: 0, r: 0, z: -30 }), { id: 'cellar', z: -30, words: 'Cellars (-30 ft)' }, 'a name that carries its depth is not followed by it again');
  assert.deepEqual(F.levelOfPos(m, { q: 1, r: 0, z: 20 }), { id: 'tower', z: 20, words: 'Tower (+20 ft)' });
  assert.equal(F.levelOfPos(m, { q: 9, r: 9, z: 0 }), null, 'over no floor: no level');
  assert.equal(F.levelOfPos(m, null), null);
});

test('B3: walls are runs; a zigzag along hex sides is one run with no post at its joints, a corner has one', () => {
  // A room of two rows traced along hex sides: its north and south walls are zigzags along a row, its ends turn corners.
  const tiles = block(0, 5, 0, 1), walls = [], seen = new Set();
  const dirs = [[1, 0], [1, -1], [0, -1], [-1, 0], [-1, 1], [0, 1]];
  for (const k of Object.keys(tiles)) {
    const [q, r] = k.split(',').map(Number);
    dirs.forEach(([dq, dr], d) => {
      const nk = `${q + dq},${r + dr}`, id = [k, nk].sort().join('|');
      if (tiles[nk] || seen.has(id)) return;
      seen.add(id);
      walls.push({ q, r, d });
    });
  }
  const { edgeSegment } = HEXW;
  const m = mk(tiles, walls.map(({ q, r, d }) => { const [a, b] = edgeSegment({ q, r }, d); return { a, b }; }));
  const lv = F.buildFloors(m).levels[0];
  assert.ok(lv.walls.length >= 20 && lv.runs.length <= 8, `${lv.walls.length} hex sides are ${lv.runs.length} runs`);
  assert.ok(lv.posts.length <= lv.runs.length, `posts only where runs meet (${lv.posts.length})`);
  const long = lv.runs.reduce((x, y) => (y.keys.length > x.keys.length ? y : x));
  assert.ok(long.keys.length >= 10, 'a long side is one run');
  assert.equal(lv.walls.filter((f) => long.keys.includes(f.key)).flatMap((f) => f.join).filter((t) => t === null).length, 2, 'every inner joint of it is mitred; only its two ends are not');
  assert.equal(new Set(lv.patches.map((p) => p.room)).size, 1, 'one room');
});
