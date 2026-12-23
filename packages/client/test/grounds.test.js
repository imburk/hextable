// The grounds round a map (grounds.js; docs/specs/buildings-look.md, Decision 3, B6): what is built from a backdrop, where the cliff stands, and when the scenery moves.
// grounds.js imports the rules as ./shared (where the build puts them), so the test copies them beside it, as floors.test.js does.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, cpSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url)), tmp = mkdtempSync(join(tmpdir(), 'grounds-'));
cpSync(join(here, '../../rules/src'), join(tmp, 'shared'), { recursive: true });
for (const f of ['floors.js', 'grounds.js']) cpSync(join(here, '..', f), join(tmp, f));
writeFileSync(join(tmp, 'package.json'), '{"type":"module"}');
after(() => rmSync(tmp, { recursive: true, force: true }));
const Gd = await import(pathToFileURL(join(tmp, 'grounds.js')).href);
const H = await import(pathToFileURL(join(tmp, 'shared/hex.js')).href);
const { newMap, lintMap } = await import(pathToFileURL(join(tmp, 'shared/map.js')).href);

const tiles = (n = 6) => Object.fromEntries(H.range({ q: 0, r: 0 }, n).map((h) => [H.key(h), { t: 'grass' }]));
const field = (backdrop) => newMap({ id: 'f', levels: [{ id: 'ground', name: 'Ground', z: 0, tiles: tiles() }], ...(backdrop && { backdrop }) });
const CLIFF = { land: { z: 0, kind: 'grass' }, drop: { to: -100, face: 'cliff', open: ['n', 'ne', 'e'] }, water: { z: -95, kind: 'sea' }, sky: 'clock' };

test('a map with no backdrop builds nothing; the backdrop of the issue lints and builds land, cliff, sea and sky', () => {
  assert.equal(Gd.buildGrounds(field()), null);
  assert.equal(Gd.groundsSig(field()), '');
  const m = field(CLIFF);
  assert.deepEqual(lintMap(m), []);
  const g = Gd.buildGrounds(m);
  assert.ok(g.land.length > 0 && g.cliff.length > 0 && g.sea);
  assert.equal(g.sea.pos.length, Gd.SEA_N * Gd.SEA_N * 3);
  assert.equal(g.land.length % 27, 0); assert.equal(g.cliff.length % 27, 0);
  // the phone budget of the spec: land, cliff and sea well under 20,000 triangles, built once
  assert.ok(g.tris < 20000, `${g.tris} triangles`);
  for (const v of g.land) assert.ok(Number.isFinite(v));
  for (const v of g.cliff) assert.ok(Number.isFinite(v));
});

test('the cliff stands only on the open sides: none to the south of a map open to the north and east', () => {
  const g = Gd.buildGrounds(field(CLIFF));
  let north = 0, south = 0;
  for (let i = 0; i < g.cliff.length; i += 9) { const dx = g.cliff[i] - g.centre[0], dz = g.cliff[i + 2] - g.centre[1]; if (dz < -3) north++; if (dz > 8 && Math.abs(dx) < dz * 0.4) south++; }
  assert.ok(north > 0); assert.equal(south, 0);
  assert.ok(g.seaward && g.seaward[1] < 0, 'the mainland lies south-west; the sea is to the north-east');
  const all = Gd.buildGrounds(field({ ...CLIFF, drop: { to: -100, face: 'cliff' } }));
  assert.equal(all.seaward, null, 'with no sides named the drop goes all round: no mainland');
  const quads = new Set();
  for (let i = 0; i < all.cliff.length; i += 9) quads.add(`${all.cliff[i] >= all.centre[0]},${all.cliff[i + 2] >= all.centre[1]}`);
  assert.equal(quads.size, 4);
  // the cliff goes down to the drop's height
  let low = Infinity; for (let i = 1; i < all.cliff.length; i += 9) low = Math.min(low, all.cliff[i]);
  assert.ok(Math.abs(low - (-100 * Gd.UNIT + 0.6)) < 1, `${low}`);
});

test('the land starts under the map: no land vertex is far inside the ground, and the sea is marked under the land', () => {
  const m = field({ ...CLIFF, drop: { to: -100, face: 'cliff' } }), fp = Gd.footprint(m, 0), g = Gd.buildGrounds(m);
  let inside = 0;
  for (let i = 0; i < g.land.length; i += 9) { const d = Math.hypot(g.land[i] - fp.centre[0], g.land[i + 2] - fp.centre[1]); if (d < 9) inside++; }
  assert.equal(inside, 0);
  const mid = (Gd.SEA_N / 2) * Gd.SEA_N + Gd.SEA_N / 2;
  assert.ok(g.sea.shore[mid] < -2, 'the middle of the sea is under the map');
});

test('a hole in the ground (a stair well) is not filled with land', () => {
  const m = field(CLIFF); delete m.levels[0].tiles['0,0']; delete m.levels[0].tiles['1,0'];
  const fp = Gd.footprint(m, 0);
  assert.ok(fp.filled.has('0,0') && !fp.cells.has('0,0'));
  const g = Gd.buildGrounds(m);
  for (let i = 0; i < g.fill.length; i += 9) assert.ok(Math.hypot(g.fill[i] - 0, g.fill[i + 2] - 0) > 5);
});

test('openness: each named side covers its eighth, eased at the ends', () => {
  const o = Gd.openness(['e'], 8);
  assert.equal(o[0], 1);                                      // spoke 0 points east (more x)
  assert.ok(o[4] < 0.01);                                      // west
  assert.ok(Gd.openness(null, 8).every((v) => v === 1));
});

test('the scenery moves under auto except at the governor\'s last step or with reduced motion; on and off are kept; the address wins', () => {
  assert.equal(Gd.sceneryMoves('auto', { ratio: 2 }), true);
  assert.equal(Gd.sceneryMoves('auto', { ratio: 1, half: true }), false);
  assert.equal(Gd.sceneryMoves('auto', { ratio: 2 }, true), false);
  assert.equal(Gd.sceneryMoves('on', { ratio: 1, half: true }, true), true);
  assert.equal(Gd.sceneryMoves('off', { ratio: 2 }), false);
  assert.equal(Gd.sceneryMode('', 'off'), 'off');
  assert.equal(Gd.sceneryMode('?scenery=on', 'off'), 'on');
  assert.equal(Gd.sceneryMode('', 'bogus'), 'auto');
});

test('the sky follows the clock, or stays day', () => {
  const night = { light: [0.56, 0.63, 0.86], sky: 0.34 };
  const a = Gd.skyColours(night, 'clock'), b = Gd.skyColours(night, 'day');
  assert.ok(a.horizon[0] < b.horizon[0] && a.zenith[2] < b.zenith[2]);
});

test('a level under the land past the ground is inside the cliff and moves nothing; one above it holds the cliff out, and is built again when it is sent (lead ruling V133)', () => {
  const m = field({ ...CLIFF, drop: { to: -100, face: 'cliff' } }), bare = Gd.buildGrounds(m);
  const cellar = { ...m, levels: [...m.levels, { id: 'cellar', name: 'Cellar', z: -30, tiles: { '12,0': { t: 'stone' } } }] };
  assert.ok(String(Gd.buildGrounds(cellar).cliff) === String(bare.cliff), 'the same cliff with the cellar as without');      // not deepEqual: its diff of two such arrays runs out of memory
  assert.equal(Gd.groundsSig(cellar).replace(/,+$/, ''), Gd.groundsSig(m));
  const upper = { ...m, levels: [...m.levels, { id: 'upper', name: 'Upper', z: 10, tiles: { '12,0': { t: 'wood' } } }] };
  const g = Gd.buildGrounds(upper), x = Math.sqrt(3) * 12;
  let nearest = Infinity;
  for (let i = 0; i < g.cliff.length; i += 9) if (Math.abs(g.cliff[i + 2]) < 2 && g.cliff[i] > 0) nearest = Math.min(nearest, g.cliff[i]);
  assert.ok(nearest > x + 0.9, `cliff at ${nearest}, the upper tile at ${x}`);
  assert.notEqual(Gd.groundsSig(upper).replace(/,+$/, ''), Gd.groundsSig(m));
});

test('the sky warms in the late afternoon and not at noon', () => {
  const lt = { light: [1, 1, 1], sky: 1 };
  assert.equal(Gd.skyColours(lt, 'clock', 720).warm, 0);
  assert.ok(Gd.skyColours(lt, 'clock', 17 * 60).warm > 0.5);
  assert.equal(Gd.skyColours(lt, 'day', 17 * 60).warm, 0);
});

test('the waves keep time on every frame drawn, so continuous redraws do not freeze them (review of #2068)', () => {
  const idle = 1 / 15, t0 = 100;
  assert.equal(Gd.sceneryClock({ moving: false, now: 105, drawnAt: 104, t0, idle }), null, 'still scenery keeps no time');
  // Something else redraws every 1/60 s: each frame is drawn less than `idle` after the last, and the waves' clock still moves with it.
  let drawnAt = 104, times = [];
  for (let i = 1; i <= 30; i++) {
    const now = 104 + i / 60, tick = Gd.sceneryClock({ moving: true, now, drawnAt, t0, idle });
    assert.equal(tick.redraw, false, 'the scenery itself does not ask for these frames');
    times.push(tick.time); drawnAt = now;
  }
  assert.ok(times.every((t, i) => !i || t > times[i - 1]), 'the clock moves on every frame');
  assert.ok(Math.abs(times.at(-1) - 4.5) < 1e-9);
  // The table at rest: the scenery asks for a frame once `idle` has passed.
  assert.equal(Gd.sceneryClock({ moving: true, now: 110, drawnAt: 110 - 2 * idle, t0, idle }).redraw, true);
});

test('the coast is drawn from the backdrop\'s own outline when it has one, so it does not move as tiles are revealed (review of #2068, lead ruling V133)', async () => {
  const { landOutline } = await import(pathToFileURL(join(tmp, 'shared/map.js')).href);
  const whole = field({ ...CLIFF, drop: { to: -100, face: 'cliff' } });
  // What a player is sent before the east of the map is revealed: its west half.
  const part = (m) => ({ ...m, levels: m.levels.map((l) => ({ ...l, tiles: Object.fromEntries(Object.entries(l.tiles).filter(([k]) => Number(k.split(',')[0]) + Number(k.split(',')[1]) / 2 <= 0)) })) });
  const before = Gd.buildGrounds(part(whole)), after = Gd.buildGrounds(whole);
  assert.ok(Math.abs(before.centre[0] - after.centre[0]) > 1, 'without an outline the coast follows the tiles sent (docs/DEBT.md)');
  const outlined = { ...whole, backdrop: { ...whole.backdrop, outline: landOutline(whole) } };
  assert.deepEqual(lintMap(outlined), []);
  const shown = Gd.buildGrounds(part(outlined)), full = Gd.buildGrounds(outlined);
  assert.ok(Gd.footprint(part(outlined), 0).stored && !Gd.footprint(part(whole), 0).stored);
  assert.deepEqual(shown.centre, full.centre, 'the same middle');
  assert.deepEqual([...shown.rIn], [...full.rIn], 'the same coast on every spoke');
  assert.deepEqual([...shown.cliff], [...full.cliff], 'the same cliff');
  for (let i = 0; i < full.rIn.length; i++) assert.ok(Math.abs(full.rIn[i] - after.rIn[i]) < 0.02, `spoke ${i}: the stored outline draws the whole map's coast`);
});

test('under a backdrop sky that keeps the clock, the sun stands low and warm late in the day, and upright faces take the sky\'s light (#2068 look pass)', () => {
  assert.equal(Gd.sunAt(16 * 60, 'day'), null, "under sky: 'day' the renderer keeps its own sun");
  const noon = Gd.sunAt(12 * 60), four = Gd.sunAt(16 * 60), night = Gd.sunAt(1 * 60);
  for (const s of [noon, four, night]) assert.ok(Math.abs(Math.hypot(...s) - 1) < 1e-9, 'a unit vector');
  assert.ok(noon[1] > 0.8 && noon[2] > 0.5, 'high in the south at noon');
  assert.ok(four[1] < 0.55 && four[0] < -0.4, 'low in the west at four in the afternoon');
  assert.ok(night[1] >= Math.sin(0.3) - 1e-9, 'never lower than about 17 degrees');
  const day = { light: [1, 1, 1], sky: 1 }, late = Gd.skyColours(day, 'clock', 17 * 60), mid = Gd.skyColours(day, 'clock', 12 * 60);
  assert.deepEqual(mid.grade, [1, 1, 1], 'no warmth at noon');
  assert.ok(late.grade[0] > 1.05 && late.grade[2] < 0.9, 'the low sun warms everything drawn');
  assert.ok(late.fill.every((v) => v > 0.1) && late.fill[2] > late.fill[0], 'a cool light of the sky on upright faces');
  const dusk = { light: [0.56, 0.63, 0.86], sky: 0.34 };
  assert.deepEqual(Gd.skyColours(dusk, 'day', 2 * 60).grade, dusk.light, "under sky: 'day' the grade is the hour's light, as before");
});

// Look pass 2 of #2068.
const inTri = (p, a, b, c) => { const s = (p1, p2, p3) => (p1[0] - p3[0]) * (p2[1] - p3[1]) - (p2[0] - p3[0]) * (p1[1] - p3[1]); const d1 = s(p, a, b), d2 = s(p, b, c), d3 = s(p, c, a); return !((d1 < 0 || d2 < 0 || d3 < 0) && (d1 > 0 || d2 > 0 || d3 > 0)); };
const covers = (arr, p) => { for (let i = 0; i < arr.length; i += 27) if (inTri(p, [arr[i], arr[i + 2]], [arr[i + 9], arr[i + 11]], [arr[i + 18], arr[i + 20]])) return true; return false; };

test('no face of the mainland\'s coast stands under the headland where the two meet: it showed through the grass as dark stubs (look pass 2 of #2068)', () => {
  // A long map running from the headland onto its mainland to the south (as Cliff Keep's gate and the lawn before it do).
  const strip = {}; for (let r = -14; r <= 14; r++) for (let q = -4 - Math.floor(r / 2); q <= 4 - Math.floor(r / 2); q++) strip[`${q},${r}`] = { t: 'grass' };
  const m = newMap({ id: 'k', levels: [{ id: 'ground', name: 'Ground', z: 0, tiles: strip }], backdrop: { ...CLIFF, drop: { to: -150, face: 'cliff', open: ['sw', 'w', 'nw', 'n', 'ne', 'e', 'se'] } } });
  assert.deepEqual(lintMap(m), []);
  const g = Gd.buildGrounds(m), n = g.joined.length, TAU = Math.PI * 2;
  assert.ok(g.seaward && g.joined.some((j) => j), 'a headland joined to its mainland');
  let under = 0;
  for (let i = 0; i < g.cliff.length; i += 9) {
    const dx = g.cliff[i] - g.centre[0], dz = g.cliff[i + 2] - g.centre[1], s = ((Math.round((Math.atan2(dz, dx) / TAU) * n) % n) + n) % n;
    if (g.joined[s] && Math.hypot(dx, dz) < g.edge[s] - 0.6) under++;
  }
  assert.equal(under, 0, `${under} cliff vertices under the joined headland's land`);
});

test('every point inside the land\'s inner edge that the map has no tile at is land, where the edge steps out from one spoke to the next (look pass 2 of #2068)', async () => {
  const n = 144, reach = Array.from({ length: n }, (_, i) => (i >= 10 && i <= 16 ? 70 : 22)), m = field({ ...CLIFF, outline: { centre: [0, 0], reach, under: reach } });
  m.levels[0].tiles = tiles(1);
  assert.deepEqual(lintMap(m), []);
  // Points along rays between each pair of spokes, out to where the rings start (the line between the two spokes' inner edge points), short of it by a little.
  const g = Gd.buildGrounds(m), TAU = Math.PI * 2, at = (i) => { const a = (i / n) * TAU; return [g.centre[0] + Math.cos(a) * g.rIn[i % n], g.centre[1] + Math.sin(a) * g.rIn[i % n]]; };
  let holes = 0, looked = 0;
  for (let i = 0; i < n; i++) for (const f of [0.2, 0.5, 0.8]) {
    const a = ((i + f) / n) * TAU, u = [Math.cos(a), Math.sin(a)], P = at(i), Q = at(i + 1), e = [Q[0] - P[0], Q[1] - P[1]], o = [P[0] - g.centre[0], P[1] - g.centre[1]];
    const den = u[0] * e[1] - u[1] * e[0], t = (o[0] * e[1] - o[1] * e[0]) / den;       // where the ray meets the line from P to Q
    for (let r = 4; r < t - 0.3; r += 0.5) { looked++; const p = [g.centre[0] + u[0] * r, g.centre[1] + u[1] * r]; if (!covers(g.fill, p) && !covers(g.land, p)) holes++; }
  }
  assert.ok(looked > 200, `${looked} points looked at`);
  assert.equal(holes, 0, `${holes} of ${looked} points with no land`);
});

test('a shallow view over a backdrop slides its picture down so the horizon is in it; a view looking down is as it was (look pass 2 of #2068)', () => {
  const half = 0.375, horizon = (p) => Math.tan(p) / Math.tan(half) + Gd.lensShift(p);       // where the horizon stands, -1 the bottom of the picture, 1 the top
  assert.ok(Math.tan(0.47) / Math.tan(half) > 1, 'with no shift the horizon of the first view is over the top of the picture');
  assert.ok(horizon(0.47) < 0.85 && horizon(0.45) < 0.85, 'with it the horizon and a band of sky are in view');
  assert.ok(Gd.lensShift(0.47) >= -Gd.LENS_MAX && Gd.lensShift(0.47) < 0, 'slid down, never by more than LENS_MAX');
  assert.equal(Gd.lensShift(1.0), 0); assert.equal(Gd.lensShift(1.45), 0);
  for (let p = 0.45; p < 1.2; p += 0.05) assert.ok(Number.isFinite(Gd.lensShift(p)) && Gd.lensShift(p) <= 0);
});

test('the first view of a backdrop stands behind the party, looking over it at the headland, turned a little toward the sun (look pass 2 of #2068)', () => {
  const data = { centre: [0, 0], seaward: [0, -1] }, west = [-0.8, 0.5, 0.3], east = [0.8, 0.5, 0.3];
  for (const sun of [west, east]) {
    const y = Gd.firstYaw(data, [0, 30], sun), eye = [Math.sin(y), Math.cos(y)], look = [-eye[0], -eye[1]];
    assert.ok(eye[1] > 0.9, 'the eye is on the mainland side of the party, away from the headland');
    assert.ok(Math.sign(look[0]) === Math.sign(sun[0]), 'the turn is to the sun\'s side');
  }
  const mid = Gd.firstYaw(data, [0.5, 0.5], west);
  assert.ok(Math.cos(mid) > 0.9, 'a party at the middle is looked at from the mainland\'s side');
});
