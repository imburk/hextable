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

test('what lies under the land (a cellar past the ground) is inside the cliff', () => {
  const m = field({ ...CLIFF, drop: { to: -100, face: 'cliff' } });
  m.levels.push({ id: 'cellar', name: 'Cellar', z: -30, tiles: { '12,0': { t: 'stone' } } });
  const g = Gd.buildGrounds(m), w = { x: Math.sqrt(3) * 12, z: 0 };
  let nearest = Infinity;
  for (let i = 0; i < g.cliff.length; i += 9) if (Math.abs(g.cliff[i + 2] - w.z) < 2 && g.cliff[i] > 0) nearest = Math.min(nearest, g.cliff[i]);
  assert.ok(nearest > w.x + 0.9, `cliff at ${nearest}, cellar at ${w.x}`);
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
