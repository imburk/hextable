// #2032: a building with a roof and upper storeys is drawn closed until a creature of the party stands under its roof; the cut-away opens it; a part
// of it the viewer has not explored is drawn as grey mist. Pure parts: floors.js `buildings`, `covered`, three-build.js `keepOf`, `exploredAt`, `cutSetFor`,
// `buildTerrain`'s `mist`. The renderer is checked in a browser by `SMOKE_ONLY=three`.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, cpSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url)), client = join(here, '..'), tmp = mkdtempSync(join(tmpdir(), 'closedkeep-'));
cpSync(join(here, '../../rules/src'), join(tmp, 'shared'), { recursive: true });
for (const f of ['floors.js', 'three-build.js', 'tilepick.js']) cpSync(join(client, f), join(tmp, f));
writeFileSync(join(tmp, 'package.json'), '{"type":"module"}');
after(() => rmSync(tmp, { recursive: true, force: true }));
const load = (f) => import(pathToFileURL(join(tmp, f)).href);
const F = await load('floors.js'), B = await load('three-build.js'), { pickCut } = await load('tilepick.js');
const { newMap } = await load('shared/map.js');
const theme = (await import(pathToFileURL(join(client, 'themes.js')).href)).THEMES.classic;

// A test keep: lawn on the west; a ground floor of two rooms (q 0..3 is the hall, q 4..6 a room nobody has seen), a storey at 20 ft and a roof at 40 ft over both;
// a wall round the footprint at ground level and on the storey.
const block = (q0, q1, r0, r1, t = 'stone') => { const o = {}; for (let r = r0; r <= r1; r++) for (let q = q0; q <= q1; q++) o[`${q},${r}`] = { t }; return o; };
const keep = (revealedEast = false) => {
  const m = newMap();
  m.id = 'closedkeep';
  m.levels = [
    { id: 'g', name: 'Ground', z: 0, tiles: { ...block(-4, -1, 0, 3, 'grass'), ...block(0, 6, 0, 3) } },
    { id: 'u', name: 'Upper', z: 20, tiles: block(0, 6, 0, 3) },
    { id: 'r', name: 'Roof', z: 40, tiles: block(0, 6, 0, 3) },
  ];
  const W = (level, a, b, kind = 'wall') => ({ id: `${level}${m.walls.length}`, level, kind, a, b });
  const pts = Object.keys(block(0, 6, 0, 3)).flatMap((k) => F.hexPoly({ q: +k.split(',')[0], r: +k.split(',')[1] })), xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]);
  const x0 = Math.min(...xs) - 0.1, x1 = Math.max(...xs) + 0.1, y0 = Math.min(...ys) - 0.1, y1 = Math.max(...ys) + 0.1;
  for (const lv of ['g', 'u']) for (const [a, b] of [[[x0, y0], [x1, y0]], [[x1, y0], [x1, y1]], [[x1, y1], [x0, y1]], [[x0, y1], [x0, y0]]]) m.walls.push(W(lv, a, b));
  const mid = F.hexPoly({ q: 4, r: 0 }), xm = Math.min(...mid.map((p) => p[0])) - 0.1;
  m.walls.push(W('g', [xm, y0], [xm, y1]));
  m.regions = [
    { id: 'hall', name: 'Hall', level: 'g', hexes: Object.keys(block(0, 3, 0, 3)), revealed: true },
    { id: 'stair', name: 'Stair room', level: 'g', hexes: Object.keys(block(4, 6, 0, 3)), revealed: revealedEast },
  ];
  return m;
};
const party = (q, r, z) => ({ id: 'hero', side: 'party', pos: { q, r, z }, hp: 10 });
const game = (m, ents = {}, extra = {}) => ({ map: m, entities: ents, settings: {}, ...extra });
const colours = (b) => { const out = []; for (let i = 0; i < b.d.length; i += 10) out.push(b.d.slice(i + 6, i + 9)); return out; };
const isMist = (c) => B.MIST.every((v, i) => Math.abs(v - c[i]) < 1e-6);

test('a building is the run of columns with a roof over a floor; the lawn and the roof are not inside it', () => {
  const m = keep(), bl = F.buildings(m);
  assert.equal(bl.count, 1);
  assert.equal(bl.at('1,1'), 0);
  assert.equal(bl.at('-2,1'), null, 'the lawn is no part of it');
  assert.equal(F.insideOf(m, bl, { q: 1, r: 1, z: 0 }), 0, 'on the ground floor: inside');
  assert.equal(F.insideOf(m, bl, { q: 1, r: 1, z: 20 }), 0, 'on the storey: inside');
  assert.equal(F.insideOf(m, bl, { q: 1, r: 1, z: 40 }), null, 'on the roof: under no roof');
  assert.equal(F.insideOf(m, bl, { q: -2, r: 1, z: 0 }), null);
  const none = newMap(); none.levels[0].tiles['0,0'] = { t: 'stone' }; none.levels[0].tiles['1,0'] = { t: 'stone', h: 5 };
  assert.equal(F.buildings(none).count, 0, 'a step of 5 ft is a step, not a roof');
});

test('nobody inside: every level is drawn, closed; a hero under the roof opens it and the app\'s ceiling lifts what is above him', () => {
  const m = keep(), bl = F.buildings(m);
  const outside = B.keepOf({ state: game(m, { hero: party(-2, 1, 0) }), bl, appCeiling: 9 });
  assert.equal(outside.ceiling, Infinity, 'the app asked for 9 ft: a closed building keeps its upper storeys and roof');
  assert.equal(outside.open.size, 0);
  const inside = B.keepOf({ state: game(m, { hero: party(1, 1, 0) }), bl, appCeiling: 9 });
  assert.equal(inside.ceiling, 9);
  assert.deepEqual([...inside.open], [0]);
  assert.equal(B.keepOf({ state: game(m, { hero: party(1, 1, 20) }), bl }).ceiling, 29, 'nothing selected: 9 ft over the highest inside');
  const foe = { id: 'foe', side: 'foe', pos: { q: 1, r: 1, z: 0 } };
  assert.equal(B.keepOf({ state: game(m, { hero: party(-2, 1, 0), foe }), bl }).open.size, 0, 'a foe inside does not open it');
  const placing = B.keepOf({ state: game(m, { hero: party(-2, 1, 0) }), bl, appCeiling: 29, cut: true });       // #2198: placing from outside: opened, and cut at the floor named
  assert.equal(placing.ceiling, 29); assert.equal(placing.open.size, bl.count); assert.equal(B.keepOf({ state: game(m, { hero: party(-2, 1, 0) }), bl, appCeiling: 29 }).ceiling, Infinity, 'not placing: a building nobody is in stays closed');
  assert.equal(B.keepOf({ state: game(m, { hero: party(-2, 1, 0), foe }), bl, selected: 'foe' }).open.size, 1, 'the one the DM looks at does');
  assert.equal(B.keepOf({ state: game(m, { hero: { ...party(1, 1, 0), dead: true } }), bl }).open.size, 0, 'the dead open nothing');
  const two = keep(); for (const l of two.levels) for (const k of Object.keys(l.tiles)) if (!k.startsWith('-')) l.tiles[`${+k.split(',')[0] + 20},${k.split(',')[1]}`] = { ...l.tiles[k] };
  const bl2 = F.buildings(two), here = B.keepOf({ state: game(two, { hero: party(1, 1, 0) }), bl: bl2 });
  assert.equal(bl2.count, 2);
  assert.deepEqual([...here.open].sort(), [0], 'only the building a creature is in opens (buildings-look.md, B4); the other stays closed');
  const tB = B.buildTerrain({ map: two, enc: null, sight: null, theme, ceiling: here.ceiling }), tShut = B.buildTerrain({ map: two, enc: null, sight: null, theme, ceiling: here.ceiling, closed: (k) => bl2.at(k) === 1 });
  assert.ok(tShut.terrain.count > tB.terrain.count, 'and the closed one keeps a lid where the ceiling lifts its floor above away');
  const valley = newMap(); valley.levels[0].tiles['0,0'] = { t: 'grass' };
  assert.equal(B.keepOf({ state: game(valley, {}), bl: F.buildings(valley), appCeiling: 9 }).ceiling, 9, 'a map with no building is drawn as before');
});

test('#2248: while the DM picks a thing on the map from outside, the building is opened and cut at the floor in view, so no roof covers a pit\'s ring', () => {
  const m = keep(), bl = F.buildings(m), outside = game(m, { hero: party(-2, 1, 0) });
  assert.equal(B.keepOf({ state: outside, bl, appCeiling: 9 }).open.size, 0, 'not picking: closed');
  for (const top of [pickCut({ q: -2, r: 1, z: 0 }, null), pickCut(undefined, m.levels[0])]) {       // a creature selected, or none
    const k = B.keepOf({ state: outside, bl, appCeiling: top, cut: top !== null });
    assert.equal(k.ceiling, 9);
    assert.equal(k.open.size, bl.count);
  }
  assert.equal(pickCut(undefined, undefined), null, 'no floor known: nothing is cut');
});

test('a closed building is not cut; an open one is cut as before', () => {
  const m = keep(), bl = F.buildings(m), t = B.buildTerrain({ map: m, enc: null, sight: null, theme, ceiling: Infinity });
  F.markBuildings(t.floorData, bl);
  const odd = t.floorData.flatMap((fl) => fl.walls.filter((f) => f.building !== 0).map((f) => [fl.id, f.key, f.mid, f.building])); assert.deepEqual(odd, [], 'every wall face is the building\'s');
  const asBefore = B.cutSetFor(theme, t.floorData, 0.5), closed = B.cutSetFor(theme, t.floorData, 0.5, (f) => f.building === null || new Set().has(f.building)), open = B.cutSetFor(theme, t.floorData, 0.5, (f) => f.building === null || new Set([0]).has(f.building));
  assert.ok(asBefore.size > 0, 'the camera would open this keep');
  assert.equal(closed.size, 0, 'closed: no wall is lowered');
  assert.deepEqual([...open].sort(), [...asBefore].sort());
  const walls = (cut) => B.buildWalls({ map: m, theme, ceiling: Infinity, floorData: t.floorData, cut, doors: new Map() }).b;
  const top = (b) => { let y = 0; for (let i = 0; i < b.d.length; i += 10) y = Math.max(y, b.d[i + 1]); return y; };
  const w0 = m.walls.find((w) => w.level === 'g'), mid0 = [(w0.a[0] + w0.b[0]) / 2, (w0.a[1] + w0.b[1]) / 2];
  assert.equal(F.riseOf(m, bl, new Set(), 'g', mid0), 20, 'a closed building\'s ground wall stands to the floor above (20 ft), not a bare 10');
  assert.equal(F.riseOf(m, bl, new Set(), 'u', [w0.a[0], w0.a[1]]), 20);
  assert.equal(F.riseOf(m, bl, new Set([0]), 'g', mid0), null, 'an open one keeps its own height');
  assert.equal(F.riseOf(m, bl, new Set(), 'r', mid0), null, 'nothing over the roof');
  const high = (rise) => { const b = B.buildWalls({ map: m, theme, ceiling: Infinity, floorData: t.floorData, cut: closed, doors: new Map(), rise }).b; let y = 0; for (let i = 0; i < b.d.length; i += 10) y = Math.max(y, b.d[i + 1]); return y; };
  assert.ok(high((lv, pt) => F.riseOf(m, bl, new Set(), lv, pt)) > high(null) + 9 * B.UNIT, 'the walls reach the next floor');
  assert.ok(walls(closed).count > 0);
  assert.ok(top(walls(closed)) > 20 * B.UNIT + 0.5 + 9 * B.UNIT, 'closed: the walls of the upper storey stand at full height too');
});

test('what the viewer has explored: a region revealed, and under the light rule one the party remembers', () => {
  const m = keep(), S = game(m);
  assert.equal(B.exploredAt(S, 'g', '1,1'), true);
  assert.equal(B.exploredAt(S, 'g', '5,1'), false, 'a region not revealed');
  assert.equal(B.exploredAt(S, 'g', '-2,1'), true, 'a tile in no region');
  assert.equal(B.exploredAt(game(keep(true)), 'g', '5,1'), true);
  const light = game(keep(true), {}, { settings: { sight: 'light' } });
  assert.equal(B.exploredAt(light, 'g', '5,1'), true, 'a map with no memory kept (a player\'s) is taken as explored');
  light.map.seen = { tiles: { g: ['1,1'] }, objects: {}, at: {} };
  assert.equal(B.exploredAt(light, 'g', '1,1'), true);
  assert.equal(B.exploredAt(light, 'g', '5,1'), false, 'revealed but never made out');
});

test('the DM\'s desk sees everything; a player\'s eyes turn the unexplored part of an open building to grey mist, and a creature there is shut out', () => {
  const m = keep(), bl = F.buildings(m), ents = { hero: party(1, 1, 0), lurker: { id: 'lurker', side: 'foe', pos: { q: 5, r: 1, z: 0 } } };
  const dm = B.keepOf({ state: game(m, ents), bl, appCeiling: 9, eyes: false });
  assert.equal(dm.grey, null, 'the DM\'s own look: no mist');
  const eyes = B.keepOf({ state: game(m, ents), bl, appCeiling: 9, eyes: true });
  assert.equal(eyes.grey('g', '5,1'), true);
  assert.equal(eyes.grey('g', '1,1'), false, 'the hall is explored');
  assert.equal(eyes.grey('g', '-2,1'), false, 'the lawn is no part of the building');
  assert.equal(B.shutIn(game(m, ents), bl, eyes, ents.lurker), true);
  assert.equal(B.shutIn(game(m, ents), bl, dm, ents.lurker), false, 'the DM sees it');
  assert.equal(B.shutIn(game(m, ents), bl, eyes, ents.hero), false);
  const closed = B.keepOf({ state: game(m, { lurker: ents.lurker }), bl, eyes: false });
  assert.equal(B.shutIn(game(m, ents), bl, closed, ents.lurker), true, 'a creature inside a closed building is not drawn');
  const plain = B.buildTerrain({ map: m, enc: null, sight: null, theme, ceiling: 9 }), grey = B.buildTerrain({ map: m, enc: null, sight: null, theme, ceiling: 9, mist: eyes.grey });
  assert.equal(colours(plain.terrain).filter(isMist).length, 0);
  assert.ok(colours(grey.terrain).filter(isMist).length > 0, 'mist is drawn');
  assert.ok(grey.terrain.count > 0 && grey.terrain.count !== plain.terrain.count);
  const peak = (b) => { let y = 0; for (let i = 0; i < b.d.length; i += 10) if (isMist(b.d.slice(i + 6, i + 9))) y = Math.max(y, b.d[i + 1]); return y; };
  assert.ok(Math.abs(peak(grey.terrain) - (0.6 + B.MIST_H)) < 0.01, 'a block as high as a cut wall (#2034: it was a full wall, 10 ft, and hid what stood behind it), never to the roof');
  const wallsOf = (mist) => B.buildWalls({ map: m, theme, ceiling: 9, floorData: grey.floorData, cut: new Set(), doors: new Map(), mist });
  assert.ok(wallsOf(eyes.grey).b.count < wallsOf(null).b.count, 'the walls inside the unexplored part are not drawn');
  assert.ok(wallsOf(eyes.grey).b.count > 0);
});

// Review of #2066 (B3): walls drawn as runs. A room traced along hex sides, its sides zigzags; a rail runs off one corner.
const tracedRoom = ({ rail = false } = {}) => {
  const m = newMap();
  m.id = 'traced';
  const tiles = block(0, 5, 0, 2);
  m.levels = [{ id: 'g', name: 'Ground', z: 0, tiles: { ...block(-3, 8, -3, 5, 'grass'), ...tiles } }];
  const dirs = [[1, 0], [1, -1], [0, -1], [-1, 0], [-1, 1], [0, 1]], seen = new Set();
  for (const k of Object.keys(tiles)) {
    const [q, r] = k.split(',').map(Number);
    dirs.forEach(([dq, dr], d) => {
      const nk = `${q + dq},${r + dr}`, id = [k, nk].sort().join('|');
      if (tiles[nk] || seen.has(id)) return;
      seen.add(id);
      const [a, b] = HEXW.edgeSegment({ q, r }, d);
      m.walls.push({ id: `w${m.walls.length}`, level: 'g', kind: 'wall', a, b });
    });
  }
  if (rail) { const p = m.walls[0].a; m.walls.push({ id: 'rail', level: 'g', kind: 'rail', a: p, b: [p[0] + 6, p[1] - 9] }); }
  return m;
};
const HEXW = await load('shared/walls.js');
const tallest = (b) => { let y = -Infinity; for (let i = 0; i < b.d.length; i += 10) y = Math.max(y, b.d[i + 1]); return y; };

test('B3: a lowered (cut) wall is mitred along its run like a standing one: no end face at a joint inside the run (review of #2066)', () => {
  const m = tracedRoom(), t = B.buildTerrain({ map: m, enc: null, sight: null, theme, ceiling: Infinity });
  const faces = t.floorData.flatMap((fl) => fl.walls), runs = t.floorData.flatMap((fl) => fl.runs);
  assert.ok(faces.length >= 20 && runs.length <= 8, `${faces.length} sides in ${runs.length} runs`);
  const cut = new Set(faces.map((f) => f.key)), b = B.buildWalls({ map: m, theme, ceiling: Infinity, floorData: t.floorData, cut, doors: new Map() }).b;
  assert.ok(tallest(b) < 0.55 + 1.15 + 0.05, 'every wall is cut down');
  // An end face is shaded 0.7 of the wall's colour; a wall piece draws one only at the end of its run, a post (a slab) four triangles a side.
  const end = B.shade(theme.wall, 0.7), near = (i) => [0, 1, 2].every((k) => Math.abs(b.d[i + 6 + k] - end[k]) < 1e-9);
  let ends = 0;
  for (let i = 0; i < b.d.length; i += 10) if (near(i)) ends++;
  const posts = t.floorData.reduce((n, fl) => n + fl.posts.length, 0), most = (posts * 8 + runs.length * 2 * 2) * 3;
  assert.ok(ends <= most, `${ends / 3} end triangles for ${faces.length} sides, ${runs.length} runs and ${posts} posts (at most ${most / 3})`);
  assert.ok(faces.length * 8 * 3 > most, 'a slab at every side would draw more');
});

test('B3: a post where a rail meets cut walls stands as low as the walls, not to the full height (review of #2066)', () => {
  const m = tracedRoom({ rail: true }), t = B.buildTerrain({ map: m, enc: null, sight: null, theme, ceiling: Infinity });
  const faces = t.floorData.flatMap((fl) => fl.walls), post = t.floorData.flatMap((fl) => fl.posts).find((p) => p.keys.includes('w:rail'));
  assert.ok(post && post.keys.some((k) => k !== 'w:rail'), 'the rail meets the walls at a post');
  const cut = new Set(faces.filter((f) => f.kind !== 'rail').map((f) => f.key));
  assert.ok(!cut.has('w:rail'), 'a rail is never cut');
  const b = B.buildWalls({ map: m, theme, ceiling: Infinity, floorData: t.floorData, cut, doors: new Map() }).b;
  assert.ok(tallest(b) < 0.55 + 1.15 + 0.05, `nothing stands taller than a cut wall (${tallest(b).toFixed(2)})`);
  const up = B.buildWalls({ map: m, theme, ceiling: Infinity, floorData: t.floorData, cut: new Set(), doors: new Map() }).b;
  assert.ok(tallest(up) > 3, 'uncut, the walls and the post stand full height');
});

test("the closed keep's shell walls are the building's outside stone, faced outward, with coping and battlements; a cut one stands low and bare (#2068 look pass)", () => {
  const w = { a: [0, 0], b: [30, 0], z0: 0, z1: 40, kind: 'wall' }, stone = B.outsideStone(theme);
  assert.ok(stone.reduce((s, v) => s + v, 0) > theme.wall.reduce((s, v) => s + v, 0) + 0.3, 'the outside stone is lighter than the indoor wall colour');
  const build = (opt) => { const b = new B.Builder(); B.shellWall(b, w, theme, opt); return b; };
  const full = build(), low = build({ low: true, lowH: 1.15 });
  const top = (b) => { let y = -Infinity; for (let i = 1; i < b.d.length; i += 10) y = Math.max(y, b.d[i]); return y; };
  const wallTop = w.z1 * B.UNIT + 0.55;
  assert.ok(top(full) > wallTop + B.MERLON_H * 0.9, 'merlons stand over the wall top');
  assert.ok(Math.abs(top(low) - 1.7) < 0.01, 'a cut wall stands at the cut height, with nothing on it');
  assert.equal(low.count, 30, 'one box with its two ends: five faces');
  // Every upright face of the wall body faces away from the wall's middle line (no inward copy to fight with it), and is drawn in the stone, shaded.
  let outward = 0;
  for (let i = 0; i < low.d.length; i += 30) {
    const nz = low.d[i + 5], z = (low.d[i + 2] + low.d[i + 12] + low.d[i + 22]) / 3;
    if (Math.abs(nz) > 0.9) { assert.ok(Math.sign(nz) === Math.sign(z), 'a long face points outward'); outward++; }
  }
  assert.equal(outward, 4, 'two long faces, two triangles each');
  const noBattlements = new B.Builder(); B.shellWall(noBattlements, w, { ...theme, battlements: false });
  assert.ok(noBattlements.count < full.count && top(noBattlements) < wallTop + 0.1, 'a theme without battlements has none');
});
