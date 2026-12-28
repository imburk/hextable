// The Three.js renderer (docs/specs/renderer.md, R11). The renderer itself needs a browser (the smoke pass `SMOKE_ONLY=three-parity` runs it);
// what is checked here is what is pure: the chooser and the stand-in in renderer.js, the shapes three-build.js makes, and that the class has
// every member of the interface. Like the other client tests it lays the files and the rules side by side as the build does.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, cpSync, writeFileSync, rmSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url)), client = join(here, '..'), tmp = mkdtempSync(join(tmpdir(), 'render-three-'));
cpSync(join(here, '../../rules/src'), join(tmp, 'shared'), { recursive: true });
for (const f of ['renderer.js', 'render-three.js', 'three-build.js', 'tilepick.js', 'nexttarget.js', 'floors.js', 'governor.js', 'models.js', 'breath.js', 'labels.js', 'uiscale.js', 'fromabove.js', 'symbols.js', 'objectmodels.js']) cpSync(join(client, f), join(tmp, f));
cpSync(join(client, 'vendor'), join(tmp, 'vendor'), { recursive: true });
writeFileSync(join(tmp, 'package.json'), '{"type":"module"}');
after(() => rmSync(tmp, { recursive: true, force: true }));
const load = (f) => import(pathToFileURL(join(tmp, f)).href);
const { METHODS, PROPS, KINDS, LazyThree, createRenderer, rendererKind } = await load('renderer.js');
const B = await load('three-build.js');
const { ThreeRenderer, levelChanged, newLevel, belowLand, walkEnd, restOf, underCover, keepMiddle, shellMistBase, firstSeenStep, shadowMode, lightsMode, isPhone, shadowBox, stepCamera, panBy, SHADOW_MODES, standsFar } = await load('render-three.js');
const { createGovernor, shadowLevels, chooseLights, fadeStep, lightCap, LIGHT_CAP } = await load('governor.js');
const { newGame } = await load('shared/scenario.js');
const { STOCK_MAPS } = await load('shared/content/maps/index.js');

// The theme the table uses, without the page (themes.js reads `location` only inside try).
const theme = (await import(pathToFileURL(join(client, 'themes.js')).href)).THEMES.classic;

test('three is a kind, chosen by the address then the preference', () => {
  assert.ok(KINDS.includes('three'));
  assert.equal(rendererKind('?renderer=three', undefined), 'three');
  assert.equal(rendererKind('', 'three'), 'three');
  assert.ok(!KINDS.includes('gl'), 'the hand-written renderer is gone (R14 step 2, #355)');
  assert.equal(rendererKind('?renderer=gl', 'three'), 'three');
  assert.equal(rendererKind('', undefined), 'three');        // the default since R14 step 1 (#348)
  assert.equal(rendererKind('', 'gl'), 'three');
});
test('the stand-in reads the Three.js renderer\'s insides through, for the smoke script, and shows a loading state', async () => {
  const shown = [], el = (id) => ({ hidden: true, classList: { toggle() {} }, querySelector: () => ({ textContent: '', hidden: true }) });
  globalThis.document = { createElement: () => ({ getContext: () => ({}) }), getElementById: (id) => { const e = el(id); shown.push(e); return e; } };
  try {
    const r = createRenderer('three', {}, {}, theme);
    assert.equal(shown[0].hidden, false, 'a loading message is up from the first frame');
    r.dispose(); await r.ready;
    r.inner = { cam: { dist: 3 }, G: 'grid', stats: () => 'inner' };
    assert.equal(r.cam.dist, 3); assert.equal(r.G, 'grid'); assert.equal(typeof r.screenOf, 'function');
    r.onTap = () => 1; assert.equal(typeof r.inner.onTap, 'function');
  } finally { delete globalThis.document; }
});
test('a device with no WebGL 2 is told so in place of the picture, and the table is not blocked (R14 step 2, #355)', async () => {
  const els = {}, el = (id) => (els[id] ??= { hidden: true, textContent: '', cls: new Set(), classList: { toggle(c, on) { on ? els[id].cls.add(c) : els[id].cls.delete(c); } }, querySelector: (q) => el(q) });
  globalThis.document = { createElement: () => ({ getContext: () => null }), getElementById: (id) => el(id) };
  const warn = console.warn; console.warn = () => {};
  try {
    const r = createRenderer('three', {}, {}, theme);
    await r.ready;
    assert.equal(els['gl-status'].hidden, false); assert.ok(els['gl-status'].cls.has('failed'));
    assert.match(els['#gl-status-text'].textContent, /WebGL 2/);
    assert.equal(r.kind, null, 'no renderer took the canvas');
    r.setState({ entities: {} }, []); r.focus('x', true); assert.equal(r.screenOf({ q: 0, r: 0 }), null);      // calls still answer
    assert.equal(els['#gl-status-classic'], undefined, 'there is no classic renderer to offer');
  } finally { console.warn = warn; delete globalThis.document; }
});
test('the Three.js renderer and its stand-in have every member of the interface', () => {
  for (const m of METHODS) { assert.equal(typeof ThreeRenderer.prototype[m], 'function', `ThreeRenderer.${m}`); assert.equal(typeof LazyThree.prototype[m], 'function', `LazyThree.${m}`); }
  for (const p of PROPS) assert.ok(Object.getOwnPropertyDescriptor(LazyThree.prototype, p)?.set, `LazyThree.${p}`);
});
test('the stand-in answers "nowhere" before the renderer has loaded, and keeps what it was told', () => {
  const r = Object.create(LazyThree.prototype);
  Object.assign(r, { inner: null, kept: {}, moves: [], props: { inset: 0 } });
  assert.equal(r.screenOf({ q: 0, r: 0 }), null); assert.equal(r.planeHex(1, 1), null); assert.deepEqual(r.zonesAt({ q: 0, r: 0 }), []);
  assert.deepEqual(Object.keys(r.stats()).sort(), ['drawCalls', 'frameMs', 'pixelRatio', 'quality']);
  r.setCeiling(10); r.setCeiling(20); r.setState({ a: 1 }, []); r.setState({ a: 2 }, []); r.focus('x', true); r.zoom(2); r.inset = 40;
  assert.deepEqual(r.kept.setCeiling, [20]); assert.deepEqual(r.kept.setState[0], { a: 2 });
  assert.deepEqual(r.moves, [['focus', ['x', true]], ['zoom', [2]]]); assert.equal(r.inset, 40);
  assert.equal(typeof createRenderer, 'function');
});

// ---------- the shapes ----------
const finite = (b) => b.d.every(Number.isFinite);
test('a Builder makes 10 floats a vertex, and a quad is two triangles', () => {
  const b = new B.Builder();
  b.quad([0, 0, 0], [1, 0, 0], [1, 0, 1], [0, 0, 1], [1, 0, 0, 1]);
  assert.equal(b.count, 6); assert.equal(b.d.length, 60);
  assert.ok(Math.abs(Math.abs(b.d[4]) - 1) < 1e-9, 'a flat quad faces up or down');
});
test('model(): the identity at the origin, and a move is in the last column', () => {
  assert.deepEqual(B.model(0, 0, 0, 0, 0).map((v) => v + 0), [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
  const m = B.model(2, 3, 4, 0, 0, 1.5); assert.deepEqual(m.slice(12), [2, 3, 4, 1]); assert.equal(m[0], 1.5);
});
test('a pawn is a lathe in the theme\'s profile, larger for a larger creature', () => {
  const small = B.makePawn({ side: 'party', size: 'medium' }, theme), big = B.makePawn({ side: 'foe', size: 'large' }, theme);
  assert.ok(small.count > 0 && small.count === big.count && finite(big));
  const top = (b) => { let m = 0; for (let i = 0; i < b.d.length; i += 10) m = Math.max(m, b.d[i + 1]); return m; };
  assert.ok(Math.abs(top(big) / top(small) - B.GIRTH.large) < 1e-9);
  assert.deepEqual(B.makePawn({ side: 'foe', size: 'medium', dead: true }, theme).d.slice(6 + 10 * 400, 9 + 10 * 400), [0.4, 0.4, 0.4], 'a dead one is grey');
});
const world = (mapId) => {
  const S = newGame(7);
  if (mapId) { const m = STOCK_MAPS.find((x) => x.id === mapId); S.map = structuredClone(m.map); }
  return S;
};
test('terrain of the valley and of the stock maps is built, finite, and hidden above the ceiling', () => {
  for (const id of [null, ...STOCK_MAPS.map((m) => m.id)]) {
    const S = world(id), t = B.buildTerrain({ map: S.map, enc: null, sight: null, theme, ceiling: Infinity });
    assert.ok(t.terrain.count > 0 && finite(t.terrain) && finite(t.grid) && finite(t.shadows), `terrain of ${id ?? 'the valley'}`);
    const lo = B.buildTerrain({ map: S.map, enc: null, sight: null, theme, ceiling: -1000 });
    assert.equal(lo.terrain.count, 0, `a ceiling under every level draws nothing of ${id ?? 'the valley'}`);
    const w = B.buildWalls({ map: S.map, theme, ceiling: Infinity, floorData: t.floorData, cut: B.cutSetFor(theme, t.floorData, 0.5), doors: new Map() });
    assert.ok(finite(w.b));
  }
});
test('the stock dungeon has rooms with walls, and the cut-away lowers some of them', () => {
  const S = world('dungeon'), t = B.buildTerrain({ map: S.map, enc: null, sight: null, theme, ceiling: Infinity });
  assert.ok(t.floorData.length > 0 && S.map.walls.length > 0);
  const cut = B.cutSetFor(theme, t.floorData, 0.5);
  assert.ok(cut instanceof Set && cut.size > 0);
  const tall = (c) => B.buildWalls({ map: S.map, theme, ceiling: Infinity, floorData: t.floorData, cut: c, doors: new Map() }).b;
  const top = (b) => { let m = 0; for (let i = 0; i < b.d.length; i += 10) m = Math.max(m, b.d[i + 1]); return m; };
  assert.ok(top(tall(cut)) > 9 * B.UNIT * 0.99, 'walls on the far side stand at full height');
  assert.ok(top(tall(null)) < 2, 'with no cut-away every wall is low (1.15 units over a 0.55 base)');
  assert.equal(B.cutSetFor({ ...theme, cutaway: false }, t.floorData, 0.5), null);
});
test('the arena curtain and the overlay are built, finite, and empty with nothing to show', () => {
  const S = world(null), ents = Object.values(S.entities), c = ents[0].pos;
  const arena = {}; for (const h of [c, { q: c.q + 1, r: c.r }, { q: c.q, r: c.r + 1 }]) arena[`${h.q},${h.r}`] = true;
  const enc = { id: 1, arena }, e = B.buildEdge({ map: S.map, enc, theme: { ...theme, arenaEdge: 'edge' }, ceiling: Infinity });      // the curtain is the 'edge' look (the default is 'dim')
  assert.ok(e.b.count > 0 && finite(e.b) && Number.isFinite(e.base));
  assert.equal(B.buildEdge({ map: S.map, enc: null, theme: { ...theme, arenaEdge: 'edge' }, ceiling: Infinity }).b.count, 0);
  const hl = { move: [`${c.q + 1},${c.r}`], area: [], targets: [ents[1].id], allies: [], selected: ents[0].id, turn: null };
  const o = B.buildOverlay({ state: S, hl, theme });
  assert.ok(o.count > 0 && finite(o));
  const none = { move: [], area: [], targets: [], allies: [], selected: null, turn: null };
  assert.ok(B.buildOverlay({ state: S, hl: none, theme }).count < o.count, 'highlights add shapes');
  const withPins = B.buildOverlay({ state: S, hl, theme, pins: [[0, 0], [10, 0]], bars: [[0, 0, 5, 0]] });
  assert.ok(withPins.count > o.count);
});
test('a door leaf swings about its first end and keeps its length shut to 80 % open', () => {
  const b = new B.Builder();
  B.swingDoor(b, { seg: [[0, 0], [10, 0]], y0: 0, h: 1, open: [1, 1, 1], shut: [0, 0, 0] }, 0);
  const far = (bb) => { let m = 0; for (let i = 0; i < bb.d.length; i += 10) m = Math.max(m, Math.hypot(bb.d[i], bb.d[i + 2])); return m; };
  const shut = far(b), o = new B.Builder();
  B.swingDoor(o, { seg: [[0, 0], [10, 0]], y0: 0, h: 1, open: [1, 1, 1], shut: [0, 0, 0] }, 1);
  assert.ok(Math.abs(far(o) / shut - 0.8) < 0.02, `${far(o) / shut}`);
});

// ---------- real shadows (R15) ----------
test('the shadow setting: the address, then the preference, else automatic; a phone is a small touch screen', () => {
  assert.deepEqual(SHADOW_MODES, ['auto', 'on', 'off']);
  assert.equal(shadowMode('', undefined), 'auto');
  assert.equal(shadowMode('?shadows=off', 'on'), 'off');
  assert.equal(shadowMode('', 'on'), 'on');
  assert.equal(shadowMode('?shadows=loud', 'off'), 'auto', 'an unknown word is automatic, as an unknown renderer is the default one');
  assert.equal(shadowMode('', 'loud'), 'auto');
  assert.ok(isPhone({ coarse: true, w: 390, h: 844 }));
  assert.ok(isPhone({ coarse: true, w: 844, h: 390 }), 'turned on its side it is still a phone');
  assert.ok(!isPhone({ coarse: true, w: 820, h: 1180 }), 'a tablet is not');
  assert.ok(!isPhone({ coarse: false, w: 500, h: 500 }), 'a narrow window with a mouse is not');
});
test('the governor gives up shadows before any pixel ratio, and a phone begins without them', () => {
  const lv = (dpr, o) => shadowLevels(dpr, o);
  assert.deepEqual(lv(2).levels.map((l) => [l.ratio, l.shadows]), [[2, true], [2, false], [1.5, false], [1, false]]);
  assert.equal(lv(2).start, 0);
  assert.equal(lv(2, { phone: true }).start, 1, 'a phone starts below its shadows');
  assert.deepEqual(lv(1).levels.map((l) => [l.ratio, l.shadows]), [[1, true], [1, false]], 'a screen of ratio 1 can still lose its shadows');
  assert.ok(lv(3, { shadows: 'on' }).levels.every((l) => l.shadows), 'On keeps them at every step');
  assert.ok(lv(3, { shadows: 'off', phone: true }).levels.every((l) => !l.shadows), 'Off never draws them');
  const { levels, start } = lv(2, { phone: true }), g = createGovernor(levels, { start });
  assert.equal(g.ratio, 2); assert.equal(g.level.shadows, false);
  // a screen that keeps up climbs to its shadows after ten seconds under the limit
  let t = 0, steps = [];
  while (t < 30) { t += 0.01; const to = g.sample(10, t); if (to !== null) steps.push([+t.toFixed(0), g.level.shadows]); }
  assert.deepEqual(steps.map((x) => x[1]), [true]);
  assert.ok(steps[0][0] >= 10);
  // and a slow one drops them first, then the pixel ratio
  const slow = createGovernor(lv(2).levels), seen = [];
  t = 0;
  while (t < 20) { t += 0.05; if (slow.sample(50, t) !== null) seen.push([slow.ratio, slow.level.shadows]); }
  assert.deepEqual(seen.slice(0, 3), [[2, false], [1.5, false], [1, false]]);
  // the plain list of pixel ratios (the default renderer's) still answers `ratio`
  assert.equal(createGovernor([2, 1.5, 1]).ratio, 2);
});
test('the sun\'s box covers a small board and follows the camera on a large one, in whole texels', () => {
  const light = norm3([0.45, 0.8, 0.35]);
  const small = shadowBox({ bounds: { x0: 0, x1: 12, z0: 0, z1: 10, y0: 0, y1: 4 }, focus: [3, 0.6, 3], dist: 22, size: 2048, light });
  assert.deepEqual([small.centre[0], small.centre[2]], [6, 5], 'a small board is covered whole, from its middle');
  assert.ok(small.half >= Math.hypot(12, 10) / 2);
  const big = { x0: 0, x1: 200, z0: 0, z1: 200, y0: 0, y1: 6 };
  const a = shadowBox({ bounds: big, focus: [50.0123, 0.6, 50.0456], dist: 22, size: 2048, light });
  assert.ok(a.half < 100 && a.half >= 14, `a large board gets a box of ${a.half}`);
  const r = norm3(cross([0, 1, 0], light.map((v) => -v))), u = cross(r, light.map((v) => -v)), dot = (p, q) => p[0] * q[0] + p[1] * q[1] + p[2] * q[2];
  for (const axis of [r, u]) { const k = dot(a.centre, axis) / a.texel; assert.ok(Math.abs(k - Math.round(k)) < 1e-6, `the box sits on whole texels (${k})`); }
  assert.ok(a.texel > 0 && a.far > a.near && a.back > 0);
  const zoomed = shadowBox({ bounds: big, focus: [50, 0.6, 50], dist: 48, size: 2048, light });
  assert.ok(zoomed.half > a.half, 'further away, wider');
});
test('the Three.js renderer\'s floors read the shadow map only when SHADOWS is defined, and the depth pass draws nothing but depth', async () => {
  const { readFileSync } = await import('node:fs');
  const src = readFileSync(join(client, 'render-three.js'), 'utf8');
  assert.ok(/#ifdef SHADOWS/.test(src) && /layers\.enable\(1\)/.test(src) && /overrideMaterial = sh\.mat/.test(src) && /colorWrite: false/.test(src));
  assert.ok(!/Math\.random/.test(src.replace(/\/\/.*$/gm, '')), 'the renderer draws no random shadows');
});
function cross(a, b) { return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]; }
function norm3(a) { const l = Math.hypot(...a); return a.map((v) => v / l); }

// ---------- the edge of a fight (#305) ----------
const R = B;                         // the helpers were render.js's until R14 step 2 (#355)
const arenaWorld = () => {
  const S = world(null), c = Object.values(S.entities)[0].pos, arena = {};
  for (const h of [c, { q: c.q + 1, r: c.r }, { q: c.q, r: c.r + 1 }, { q: c.q - 1, r: c.r + 1 }]) arena[`${h.q},${h.r}`] = true;
  return { S, c, enc: { id: 1, arena } };
};
test('the default look has no glowing edge; the edge look has it; the dim of the surroundings is in both', () => {
  const { S, enc } = arenaWorld(), off = { ...theme, arenaEdge: 'dim' }, on = { ...theme, arenaEdge: 'edge' };
  assert.equal(theme.arenaEdge, 'dim', 'every theme starts on the lighting change alone');
  assert.equal(R.edgeLook(off), false); assert.equal(R.edgeLook(on), true);
  const edge = (t) => B.buildEdge({ map: S.map, enc, theme: t, ceiling: Infinity });
  assert.equal(edge(off).b.count, 0, 'no light wall in the dim look');
  assert.ok(edge(on).b.count > 0);
  assert.equal(edge(off).base, edge(on).base, 'the height the edge sinks and rises from is found in both');
  const terrain = (t) => B.buildTerrain({ map: S.map, enc, sight: null, theme: t, ceiling: Infinity });
  const a = terrain(off), b = terrain(on);
  assert.deepEqual(a.terrain.d, b.terrain.d, 'the edge look leaves the cells alone: the arena takes the same rim and grid as any floor (#886)');
  const none = B.buildTerrain({ map: S.map, enc: null, sight: null, theme: off, ceiling: Infinity });
  assert.notDeepEqual(a.terrain.d, none.terrain.d, 'the dim outside is there in the dim look: a fight changes the floor');
});
test('a refused move flashes only the border cells nearest it, in either look', () => {
  const { S, c, enc } = arenaWorld(), far = { q: c.q + 6, r: c.r };
  const cols = R.arenaFlashCells(S.map, enc, far, Infinity);
  assert.ok(cols.length > 0 && cols.length <= 8 && cols.every((k) => enc.arena[k]));
  assert.ok(cols.includes(`${c.q + 1},${c.r}`), 'the cell nearest the hex aimed at is lit');
  assert.ok(!cols.includes(`${c.q - 1},${c.r + 1}`), 'the far side of the arena is not');
  assert.deepEqual(R.arenaFlashCells(S.map, null, far), []); assert.deepEqual(R.arenaFlashCells(S.map, enc, null), []);
  for (const look of ['dim', 'edge']) {
    const f = B.buildEdge({ map: S.map, enc, theme: { ...theme, arenaEdge: look }, ceiling: Infinity, only: new Set(cols), tall: 1.1 }).b;
    const all = B.buildEdge({ map: S.map, enc, theme: { ...theme, arenaEdge: 'edge' }, ceiling: Infinity }).b;
    assert.ok(f.count > 0 && f.count < all.count && finite(f), `${look}: the flash is a part of the curtain`);
  }
});
test('the arena edge is a device preference carried by every theme', async () => {
  const T = await import(pathToFileURL(join(client, 'themes.js')).href);
  assert.ok('arenaEdge' in T.LOOK);
  for (const t of Object.values(T.THEMES)) assert.equal(t.arenaEdge, T.LOOK.arenaEdge);
  assert.equal(T.setLook('arenaEdge', 'edge'), true);
  for (const t of Object.values(T.THEMES)) assert.equal(t.arenaEdge, 'edge');
  T.setLook('arenaEdge', 'dim');
});

// #1285: an outline a player is sent (`outlined.colour`) is drawn on the object: a point object gets a ring and halo, a door is wrapped, and the walls are rebuilt when it comes or goes.
test('an outlined object is drawn with its colour, and the outline is in the signature that rebuilds the walls', () => {
  const s = newGame(3), lv = s.map.levels[0];
  const at = Object.keys(lv.tiles)[0].split(',').map(Number);
  const mk = (extra = {}) => ({ id: 'cr', def: 'crate', level: lv.id, at: { q: at[0], r: at[1] }, state: 'standing', ...extra });
  const bytes = (o) => { s.map.objects = [o]; return B.buildWalls({ map: s.map, theme, ceiling: Infinity, floorData: [], cut: null, doors: new Map() }).b.d.length; };
  const plain = bytes(mk()), ringed = bytes(mk({ outlined: { colour: '#8844cc' } }));
  assert.ok(ringed > plain, 'the ring and halo add geometry');
  s.map.objects = [mk()]; const none = B.outlineSig(s.map);
  s.map.objects = [mk({ outlined: { colour: '#8844cc' } })];
  assert.notEqual(B.outlineSig(s.map), none);
  assert.deepEqual(B.outlineRgb('#ff0000'), [1, 0, 0]);
  assert.deepEqual(B.outlineRgb('nonsense'), B.outlineRgb('blue'), 'an unknown colour is the engine blue');
});

test('a creature first made with its own walk starts on the first step of the path (T262)', () => {
  const path = [{ q: 2, r: 0 }, { q: 3, r: 0 }, { q: 4, r: 0 }];
  assert.deepEqual(firstSeenStep([{ type: 'moved', id: 'a', path: [{ q: 9, r: 9 }] }, { type: 'moved', id: 'b', path }], 'b'), path[0]);
  assert.equal(firstSeenStep([{ type: 'moved', id: 'b', path }], 'a'), null, "another creature's walk is not its own");
  assert.equal(firstSeenStep([{ type: 'revealed', id: 'b' }, { type: 'moved', id: 'b', path: [] }], 'b'), null, 'no step, no walk');
  assert.equal(firstSeenStep([], 'b'), null);
});

test('the follow camera eases to the height of the place it was sent to, and a drag moves the view as far at any height (#1715)', () => {
  const at = (z) => B.surfY(z), c = { x: 0, y: 0.6, z: 0, yaw: 0.5, pitch: 0.95, dist: 22, goal: { x: 4, y: at(60), z: -3 } };
  assert.ok(at(60) > 20, 'a level at z60 is high above the ground the camera first looked at');
  let n = 0; while (stepCamera(c, 1 / 60) && n++ < 1000);
  assert.equal(c.goal, null, 'the goal is reached and dropped');
  assert.ok(Math.abs(c.y - at(60)) < 0.02 && Math.abs(c.x - 4) < 0.02 && Math.abs(c.z + 3) < 0.02, 'x, y and z all arrive');
  c.goal = { x: 4, y: at(-60), z: -3 }; n = 0; while (stepCamera(c, 1 / 60) && n++ < 1000);
  assert.ok(Math.abs(c.y - at(-60)) < 0.02, 'and down to a level below the ground');
  const s = { x: 1, y: 7, z: 2, goal: { x: 1, z: 2 }, dist: 22 };      // a goal with no height (a smoke script's) leaves the height alone
  stepCamera(s, 1 / 60); assert.equal(s.y, 7); assert.equal(s.goal, null);
  assert.equal(stepCamera(s, 1 / 60), false, 'nothing to do with no goal');
  const lo = { x: 0, y: 0.6, z: 0, yaw: 0.5, dist: 22, goal: { x: 9, z: 9 } }, hi = { ...lo, y: at(60), goal: { x: 9, z: 9 } };
  panBy(lo, 30, -12); panBy(hi, 30, -12);
  assert.deepEqual([lo.x, lo.z], [hi.x, hi.z], 'a drag moves the same at every height');
  assert.equal(hi.y, at(60), 'and does not change the height'); assert.equal(hi.goal, null, 'it cancels the follow');
});

// #1823: the framing of a turn pulls the camera back as well as along: `distGoal` eases like the look-at goal, and a player's own pan or zoom drops both.
test('the follow camera eases its distance to a distGoal with its goal, and a pan or a zoom of the player\'s drops it (#1823)', () => {
  const c = { x: 0, y: 0.6, z: 0, yaw: 0.5, pitch: 0.95, dist: 30, goal: { x: 4, z: -3 }, distGoal: 44 };
  let n = 0; while (stepCamera(c, 1 / 60) && n++ < 1000);
  assert.ok(n < 1000, 'it comes to rest');
  assert.equal(c.goal, null); assert.equal(c.distGoal, null);
  assert.equal(c.dist, 44, 'it ends exactly where it was sent');
  const only = { x: 1, y: 7, z: 2, dist: 30, goal: null, distGoal: 40 };       // a pull back with no slide
  assert.equal(stepCamera(only, 1 / 60), true, 'still moving');
  assert.ok(only.dist > 30 && only.dist < 40);
  const p = { x: 0, y: 0, z: 0, yaw: 0.5, dist: 22, goal: { x: 9, z: 9 }, distGoal: 44 };
  panBy(p, 30, -12);
  assert.equal(p.goal, null); assert.equal(p.distGoal, null, 'a drag stops the pull back too: the view is the player\'s');
  const r = Object.create(ThreeRenderer.prototype); r.cam = { dist: 30, distGoal: 44 };
  r.zoom(0.9); assert.equal(r.cam.distGoal, null, 'a pinch or the wheel drops it'); assert.ok(Math.abs(r.cam.dist - 27) < 1e-9);
  r.cam.dist = 47; r.zoom(1.5); assert.equal(r.cam.dist, 48, 'the zoom stops are the same as ever');
});
test('the renderer says where a body is drawn and frames a hero with foes, and the stand-ins answer nothing (#1823)', async () => {
  assert.ok(METHODS.includes('bodyOf') && METHODS.includes('frame'));
  const { EmptyRenderer } = await load('renderer.js'), empty = new EmptyRenderer({}, {}, {});
  assert.equal(empty.frame(['a'], {}), false); assert.equal(empty.bodyOf('a'), null);
  const lazy = Object.create(LazyThree.prototype); lazy.inner = null;
  assert.equal(lazy.frame(['a'], {}), false, 'before the renderer is loaded there is nothing to frame: the caller looks at the creature as before'); assert.equal(lazy.bodyOf('a'), null);
});

// ---------- light baked into the ground (S8a, #1986) ----------
const SIGHT = await load('shared/sight.js'), { gridOf } = await load('shared/grid.js');
// A dark cave: the valley's ground with its ambient light set to dark, a torch-bearer at the middle, and the sight the server would send under the rule `light` (the same `lightSources` and `lightAt`).
const cave = (grid = 'hex', reach = 9) => {
  const S = world(null), lv = S.map.levels[0];
  if (grid === 'square') S.map.grid = 'square';
  lv.light = 'dark';
  const me = Object.values(S.entities)[0];
  const at = { q: 0, r: 0, z: 0 };
  for (const e of Object.values(S.entities)) { e.light = undefined; e.pos = { q: 40, r: 40, z: 0 }; }
  me.pos = at; me.light = { bright: 20, dim: 20 };
  const near = Object.keys(lv.tiles).filter((k) => { const [q, r] = k.split(',').map(Number); return Math.max(Math.abs(q), Math.abs(r), Math.abs(q + r)) <= reach; });
  const now = { [lv.id]: near.slice().sort() }, light = { [lv.id]: {} }, src = SIGHT.lightSources(S, { party: true });
  for (const k of near) { const [q, r] = k.split(',').map(Number), l = SIGHT.lightAt(S, { q, r, z: 0 }, src); if (l !== 'bright') light[lv.id][k] = l; }
  return { S, lv, me, near, sight: { rule: 'light', now, light } };
};
const build = (c, extra = {}) => B.buildTerrain({ map: c.S.map, enc: null, sight: c.sight, entities: c.S.entities, theme, ceiling: Infinity, ...extra });
// The colour of the top of a tile's own centre: the first vertex of the first triangle with this tile's centre y that sits at its centre.
const centreOf = (t, S, key) => {
  const [q, r] = key.split(',').map(Number), w = gridOf(S.map).toWorld({ q, r }), y = B.surfY(0, S.map.levels[0].tiles[key]), d = t.terrain.d;
  for (let i = 0; i < d.length; i += 10) if (Math.abs(d[i] - w.x) < 1e-6 && Math.abs(d[i + 2] - w.z) < 1e-6 && Math.abs(d[i + 1] - y) < 1e-6) return d.slice(i + 6, i + 9);
  throw new Error(`no centre vertex for ${key}`);
};
const warmth = (c) => c[0] / Math.max(c[2], 1e-6);        // red over blue: a warm cast raises it
test('a torch in a dark cave: the bright ring is warm, the dim ring half as warm, past it nothing', () => {
  const c = cave(), tile = (n) => `${n},0`;
  assert.deepEqual(B.sentSources(c.S.map, c.sight, c.S.entities).map((s) => [s.bright, s.dim]), [[20, 20]], 'the torch is a source the view sends');
  const base = B.buildTerrain({ map: c.S.map, enc: null, sight: c.sight, entities: {}, theme, ceiling: Infinity });        // the same shade, no torch sent
  const lit = build(c);
  assert.ok(finite(lit.terrain));
  assert.equal(c.sight.light.ground[tile(2)], undefined, 'two hexes out is bright');
  assert.equal(c.sight.light.ground[tile(6)], 'dim', 'six hexes out is dim');
  assert.equal(c.sight.light.ground[tile(9)], 'dark', 'nine hexes out is dark');
  const w = (n) => warmth(centreOf(lit, c.S, tile(n))) / warmth(centreOf(base, c.S, tile(n)));
  assert.ok(w(2) > 1.2, 'the bright ring is warmer than the same tile without the torch');
  assert.ok(w(6) > 1.02 && w(6) < w(2), 'the dim ring is warm, but less');
  assert.ok(Math.abs(w(9) - 1) < 1e-9, 'past the torch there is no tint');
  const lum = (n) => centreOf(lit, c.S, tile(n)).reduce((a, v) => a + v, 0);
  assert.ok(lum(2) > lum(6) && lum(6) > lum(9), 'and the brightness is still the three steps: bright, dim, dark');
});
test('a tile seen only by Darkvision is drawn grey', () => {
  const c = cave(), k = '9,0', spread = (v) => Math.max(...v) - Math.min(...v) || 1e-9, tint = (sight) => centreOf(B.buildTerrain({ map: c.S.map, enc: null, sight, entities: c.S.entities, theme, ceiling: Infinity }), c.S, k);
  assert.equal(c.sight.light.ground[k], 'dark');
  const seen = tint(c.sight), asDim = structuredClone(c.sight); asDim.light.ground[k] = 'dim';
  const dim = tint(asDim).map((v) => v * 0.38 / 0.7);        // the same tile as a dim one, scaled to the dark step's shade
  assert.ok(spread(seen) < spread(dim) * 0.5, 'less colour than the same tile seen by ordinary light at that shade');
});
test('a source the view does not send adds no tint', () => {
  const c = cave();
  const lit = build(c), noEnts = B.buildTerrain({ map: c.S.map, enc: null, sight: c.sight, entities: {}, theme, ceiling: Infinity }), unsent = { ...c.sight, light: undefined };
  assert.deepEqual(B.sentSources(c.S.map, c.sight, {}), [], 'no creature sent, no source');
  assert.deepEqual(B.sentSources(c.S.map, unsent, c.S.entities), [], 'no sent light, no source');
  assert.notDeepEqual(lit.terrain.d, noEnts.terrain.d);
  // a bearer who is not in view now (a remembered one) lights nothing
  const away = structuredClone(c); away.S.entities[c.me.id].pos = { q: 12, r: 0, z: 0 };
  assert.deepEqual(B.sentSources(away.S.map, away.sight, away.S.entities), [], 'a torch in a tile not in view lights nothing');
  // a lit hall is not warmed by a torch: where the map's ambient is bright nothing is tinted
  const hall = cave(); hall.lv.light = 'bright'; hall.sight.light = {};
  assert.deepEqual(hall.sight.light, {});
  const a = build(hall), b = B.buildTerrain({ map: hall.S.map, enc: null, sight: hall.sight, entities: {}, theme, ceiling: Infinity });
  assert.deepEqual(a.terrain.d, b.terrain.d, 'a torch in a bright hall tints nothing');
});
test('the ground shades smoothly from corner to corner, and a remembered neighbour does not blend into a tile in view', () => {
  const c = cave(), d = build(c).terrain.d, colours = new Set();
  for (let i = 0; i < d.length; i += 10) colours.add(d.slice(i + 6, i + 9).map((v) => v.toFixed(4)).join());
  assert.ok(colours.size > 40, 'the colours differ from vertex to vertex');
  // On the rule `los` every tile in view is as bright as any other, so a tile in view keeps its colour all over its top, with a remembered neighbour beside it or not.
  const w = gridOf(c.S.map).toWorld({ q: 3, r: 0 }), R = Math.hypot(gridOf(c.S.map).toWorld({ q: 4, r: 0 }).x - w.x, 0) / Math.sqrt(3), full = { rule: 'los', now: c.sight.now }, cut = { rule: 'los', now: { ground: c.sight.now.ground.filter((x) => x !== '4,0') } };
  const top = (sight) => { const t = B.buildTerrain({ map: c.S.map, enc: null, sight, entities: {}, theme, ceiling: Infinity }).terrain.d, out = []; for (let i = 0; i < t.length; i += 10) if (Math.hypot(t[i] - w.x, t[i + 2] - w.z) < 0.87 * R) out.push(t.slice(i + 6, i + 9).join()); return out; };
  assert.ok(top(full).length > 0);
  assert.deepEqual(top(cut), top(full), 'the middle and the 0.86 ring of a tile in view are its own colour whatever lies beside it');
  const near = (sight) => { const t = B.buildTerrain({ map: c.S.map, enc: null, sight, entities: {}, theme, ceiling: Infinity }).terrain.d, e = gridOf(c.S.map).toWorld({ q: 4, r: 0 }), out = new Set(); for (let i = 0; i < t.length; i += 10) if (Math.hypot(t[i] - e.x, t[i + 2] - e.z) < 0.05) out.add(t.slice(i + 6, i + 9).join()); return out; };
  assert.ok([...near(cut)].every((col) => col.split(',').every((v) => Number(v) < 1)), 'the remembered tile itself is shaded as remembered (half)');
});
test('on squares the same torch warms a square', () => {
  const c = cave('square', 9), lit = build(c);
  assert.ok(finite(lit.terrain) && lit.terrain.count > 0);
  assert.ok(B.sentSources(c.S.map, c.sight, c.S.entities).length === 1);
  const base = B.buildTerrain({ map: c.S.map, enc: null, sight: { ...c.sight, light: undefined }, entities: c.S.entities, theme, ceiling: Infinity });
  assert.notDeepEqual(lit.terrain.d, base.terrain.d, 'squares are tinted too');
});
test('S8a draws the ground as before where there is no sight, and costs no extra triangles', () => {
  const c = cave(), a = build(c), none = B.buildTerrain({ map: c.S.map, enc: null, sight: null, entities: c.S.entities, theme, ceiling: Infinity });
  assert.equal(a.terrain.count, none.terrain.count, 'the same triangles: only the colours differ');
  assert.equal(B.sourceSig(c.S.map, null, c.S.entities), '');
  assert.ok(B.sourceSig(c.S.map, c.sight, c.S.entities).length > 0);
});

// ---------- a carried torch warms the floor the player is sent (KT45 finding 2, #2005) ----------
// What a player is sent is a map with no `light` on its levels or regions (view-map.js), so the client cannot read the ambient from it: it reads it from what the party is told of tiles no source reaches.
const viewed = (c) => { const m = structuredClone(c.S.map); for (const l of m.levels) delete l.light; for (const r of m.regions) delete r.light; return m; };
test('a torch warms the floor on the map a player is sent, which carries no ambient light', () => {
  const c = cave(), map = viewed(c), tile = (n) => `${n},0`;
  assert.equal(map.levels[0].light, undefined, 'the level carries no light, as the view sends it');
  const lit = B.buildTerrain({ map, enc: null, sight: c.sight, entities: c.S.entities, theme, ceiling: Infinity }), base = B.buildTerrain({ map, enc: null, sight: c.sight, entities: {}, theme, ceiling: Infinity });
  const w = (n) => warmth(centreOf(lit, c.S, tile(n))) / warmth(centreOf(base, c.S, tile(n)));
  assert.ok(w(0) > 1.2 && w(2) > 1.2, 'the floor at the torch and in its bright ring is warm');
  assert.ok(w(6) > 1.02 && w(6) < w(2), 'the dim ring less so');
  assert.deepEqual(lit.terrain.d, build(c).terrain.d, 'the same ground as when the map does say the level is dark');
});
test('a torch in a lit hall, on the map a player is sent, still warms nothing', () => {
  const hall = cave(); hall.lv.light = 'bright'; hall.sight.light = {};
  const map = viewed(hall), a = B.buildTerrain({ map, enc: null, sight: hall.sight, entities: hall.S.entities, theme, ceiling: Infinity }), b = B.buildTerrain({ map, enc: null, sight: hall.sight, entities: {}, theme, ceiling: Infinity });
  assert.deepEqual(a.terrain.d, b.terrain.d);
});
test('a dim level with a torch: the torch warms what it lights above the dim, not the dim beyond it', () => {
  const c = cave(); c.lv.light = 'dim';
  const src = SIGHT.lightSources(c.S, { party: true }), light = { [c.lv.id]: {} };
  for (const k of c.near) { const [q, r] = k.split(',').map(Number), l = SIGHT.lightAt(c.S, { q, r, z: 0 }, src); if (l !== 'bright') light[c.lv.id][k] = l; }
  const sight = { ...c.sight, light }, map = viewed(c);
  const lit = B.buildTerrain({ map, enc: null, sight, entities: c.S.entities, theme, ceiling: Infinity }), base = B.buildTerrain({ map, enc: null, sight, entities: {}, theme, ceiling: Infinity });
  const w = (n) => warmth(centreOf(lit, c.S, `${n},0`)) / warmth(centreOf(base, c.S, `${n},0`));
  assert.ok(w(2) > 1.2, 'the bright ring is warm');
  assert.ok(Math.abs(w(9) - 1) < 1e-9, 'past the torch the dim is the level\'s own');
});

// ---------- real lights (S8b, docs/specs/sight.md) ----------
test('the cap of real lights: 4 on a desktop or tablet, 2 on a phone, none at the last step and none when turned off', () => {
  assert.deepEqual({ ...LIGHT_CAP }, { phone: 2, desktop: 4 });
  const lv = shadowLevels(2, { phone: false, half: true }).levels, last = lv.at(-1);
  assert.ok(last.half, 'the ladder ends on the half step');
  assert.equal(lightCap(false, lv[0]), 4); assert.equal(lightCap(true, lv[0]), 2);
  assert.equal(lightCap(false, last), 0, 'the governor\'s last step has none, as it halves the model cap');
  assert.equal(lightCap(true, last), 0);
  assert.equal(lightCap(false, lv[0], false), 0, 'turned off');
  assert.equal(lightCap(true, lv[1], true), 2, 'a step with no shadows still has them: they go before any pixel ratio only at the last step');
  assert.equal(lightCap(false, undefined), 4, 'before the governor is made');
  // the governor reaches the half step only by being slow at every step before it, so the lights are the last real cost given up
  const g = createGovernor(shadowLevels(2, { half: true }).levels), at = []; let s = 0;
  while (s < 40) { s += 0.05; if (g.sample(50, s) !== null) at.push(lightCap(false, g.level)); }
  assert.deepEqual(at, [4, 4, 4, 0]);
});
test('the nearest lights win, a light that has a place leans to keep it, and a cap of none chooses none', () => {
  const items = [{ id: 'a', dist: 9 }, { id: 'b', dist: 3 }, { id: 'c', dist: 5 }, { id: 'd', dist: 1 }, { id: 'e', dist: 7 }];
  assert.deepEqual([...chooseLights(items, 4)].sort(), ['b', 'c', 'd', 'e']);
  assert.deepEqual([...chooseLights(items, 2)].sort(), ['b', 'd']);
  assert.equal(chooseLights(items, 0).size, 0, 'none at the half step or when turned off');
  assert.equal(chooseLights([], 0).size, 0);
  assert.deepEqual([...chooseLights(items.slice(0, 2), 4)].sort(), ['a', 'b'], 'fewer than the cap: all of them');
  const close = [{ id: 'x', dist: 5 }, { id: 'y', dist: 4.5 }, { id: 'z', dist: 1 }];
  assert.deepEqual([...chooseLights(close, 2)].sort(), ['y', 'z'], 'the nearer takes the place');
  assert.deepEqual([...chooseLights(close, 2, new Set(['x', 'z']))].sort(), ['x', 'z'], 'unless the one that has it is within 15 % of it');
  assert.equal(chooseLights(Array.from({ length: 30 }, (_, i) => ({ id: `l${i}`, dist: i })), 4).size, 4, 'never more than the cap');
});
test('a light fades in and out in about a quarter of a second, and never overshoots', () => {
  let v = 0, n = 0; while (v < 1 && n < 100) { v = fadeStep(v, 1, 1 / 60); n++; }
  assert.ok(n >= 14 && n <= 16, `about 0.25 s at 60 frames a second: ${n}`);
  assert.equal(fadeStep(0.9, 1, 1), 1); assert.equal(fadeStep(0.1, 0, 1), 0); assert.equal(fadeStep(0.5, 0.5, 1), 0.5);
  assert.ok(fadeStep(0, 1, 0.05) < 1, 'a slow frame does not skip the fade');
});
test('the lights setting: the address, then the device preference, else on', () => {
  assert.equal(lightsMode('', undefined), 'on'); assert.equal(lightsMode('?lights=off', 'on'), 'off');
  assert.equal(lightsMode('', 'off'), 'off'); assert.equal(lightsMode('?lights=on', 'off'), 'on'); assert.equal(lightsMode('?lights=banana', undefined), 'on');
});
test('the viewer\'s own torch is a point of light, in drawing units, with the radius of its bright and dim light', () => {
  const c = cave(), pts = B.lightPoints({ map: viewed(c), sight: c.sight, entities: c.S.entities, settings: { sight: 'light' } });
  assert.equal(pts.length, 1); assert.equal(pts[0].id, `e:${c.me.id}`);
  const G = gridOf(c.S.map), a = G.toWorld({ q: 0, r: 0 }), at = B.stand(c.S.map, { q: 0, r: 0, z: 0 });
  assert.ok(Math.abs(pts[0].x - a.x) < 1e-9 && Math.abs(pts[0].z - a.z) < 1e-9 && pts[0].y > at.y, 'at the bearer, above the floor');
  assert.ok(Math.abs(pts[0].r - 40 * B.UNIT) < 1e-9, '40 feet in drawing units');
  const sq = cave('square', 9), ps = B.lightPoints({ map: sq.S.map, sight: sq.sight, entities: sq.S.entities, settings: {} });
  assert.equal(ps.length, 1, 'on squares too'); assert.ok(ps[0].r > 0 && Number.isFinite(ps[0].r));
});
test('no point of light unless the table is on the rule light, none for a source not in view, none from a level the ceiling lifts away', () => {
  const c = cave();
  assert.deepEqual(B.lightPoints({ map: c.S.map, sight: null, entities: c.S.entities, settings: { sight: 'rooms' } }), [], 'the DM on rooms');
  assert.deepEqual(B.lightPoints({ map: c.S.map, sight: null, entities: c.S.entities, settings: {} }), [], 'no setting');
  assert.deepEqual(B.lightPoints({ map: c.S.map, sight: { rule: 'los', now: c.sight.now }, entities: c.S.entities, settings: { sight: 'los' } }), [], 'the rule los sends no light');
  const away = structuredClone(c); away.S.entities[c.me.id].pos = { q: 12, r: 0, z: 0 };
  assert.deepEqual(B.lightPoints({ map: away.S.map, sight: away.sight, entities: away.S.entities, settings: { sight: 'light' } }), [], 'a torch whose tile is not in view');
  assert.deepEqual(B.lightPoints({ map: c.S.map, sight: c.sight, entities: c.S.entities, settings: { sight: 'light' }, ceiling: -10 }), [], 'the level it stands on is lifted out of the drawing');
});
test('the DM, sent the whole state and no sight, has a point for every source on the rule light', () => {
  const c = cave(); c.S.map.objects.push({ id: 'br1', def: 'brazier', level: c.lv.id, at: { q: 4, r: 0 }, state: 'lit' }); c.S.map.objects.push({ id: 'br2', def: 'brazier', level: c.lv.id, at: { q: -4, r: 0 }, state: 'out' });
  const pts = B.lightPoints({ map: c.S.map, sight: null, entities: c.S.entities, settings: { sight: 'light' } });
  assert.deepEqual(pts.map((p) => p.id).sort(), [`e:${c.me.id}`, 'o:br1'].sort(), 'the lit brazier and the torch, not the one that is out');
  const hidden = structuredClone(c); const f = Object.values(hidden.S.entities).find((e) => e.id !== c.me.id); f.pos = { q: -2, r: 3, z: 0 }; f.light = { bright: 5, dim: 5 }; f.hidden = true;
  assert.equal(B.lightPoints({ map: hidden.S.map, sight: null, entities: hidden.S.entities, settings: { sight: 'light' } }).length, pts.length + 1, 'the DM sees a hidden creature\'s torch too');
});
test('a player is sent a lit brazier only as a point while it is in view now, but its flame is drawn as last seen', () => {
  const c = cave(); c.S.map.objects.push({ id: 'br1', def: 'brazier', level: c.lv.id, at: { q: 4, r: 0 }, state: 'lit' });
  const none = { ...c.sight, now: { [c.lv.id]: c.near.filter((k) => k !== '4,0') } };
  assert.ok(B.lightPoints({ map: c.S.map, sight: c.sight, entities: {}, settings: {} }).some((p) => p.id === 'o:br1'), 'in view: a point');
  assert.ok(!B.lightPoints({ map: c.S.map, sight: none, entities: {}, settings: {} }).some((p) => p.id === 'o:br1'), 'remembered: no point');
  const f = B.buildFlames({ map: c.S.map });
  assert.ok(f.count > 20 && finite({ d: f.d }), 'a flame is built on it');
  c.S.map.objects[c.S.map.objects.length - 1].state = 'out';
  assert.equal(B.buildFlames({ map: c.S.map }).count, 0, 'none on one that is out');
  c.S.map.objects[c.S.map.objects.length - 1].state = 'lit';
  assert.equal(B.buildFlames({ map: c.S.map, ceiling: -20 }).count, 0, 'none on a level the ceiling lifts away');
  assert.notEqual(B.flameSig(c.S.map), ''); c.S.map.objects[c.S.map.objects.length - 1].state = 'out'; assert.equal(B.flameSig(c.S.map), '');
});
test('the shader takes the real lights only in a program that defines LIGHTS, so a table not on light draws as before', async () => {
  const src = await (await import('node:fs/promises')).readFile(join(client, 'render-three.js'), 'utf8');
  assert.match(src, /#ifdef LIGHTS\nvarying vec3 vLp;/, 'the vertex shader');
  assert.match(src, /uniform vec4 uPts\[4\]/, 'a fixed array of four points');
  assert.ok(!/uPts\[[5-9]\]/.test(src));
  assert.match(src, /LIGHTS: ''/, 'the define is set only while a light is lit');
});
test('the renderer sets the waves\' clock on every frame, not only on frames the scenery asked for (review of #2068), and uses grounds.js for the scenery choice and the grounds\' signature', async () => {
  const { readFileSync } = await import('node:fs');
  const src = readFileSync(join(client, 'render-three.js'), 'utf8').replace(/\/\/.*$/gm, '');
  const step = src.slice(src.indexOf('#groundsStep(lt, c) {'), src.indexOf('#buildTerrain() {'));
  assert.ok(/GD\.sceneryClock\(/.test(step), 'the clock comes from grounds.js sceneryClock');
  assert.ok(!/drawnAt\s*>=\s*IDLE_MODEL_S\)\s*\{\s*u\.time/.test(step), 'the clock is not set only when the idle time has passed');
  assert.ok(!/const (groundsSig|sceneryMode)\s*=/.test(src), 'no copy of grounds.js groundsSig or sceneryMode');
  assert.ok(/GD\.groundsSig\(map\)/.test(src) && /GD\.sceneryMode\(/.test(src));
});
test('the sky\'s light on upright faces and the sun of the hour are only a backdrop\'s; a map without one keeps the fixed sun and no fill (#2068 look pass)', async () => {
  const { readFileSync } = await import('node:fs');
  const src = readFileSync(join(client, 'render-three.js'), 'utf8').replace(/\/\/.*$/gm, '');
  assert.match(src, /uFill \* \(uLit \* \(1\.0 - abs\(n\.y\)\)\)/, 'the fill lights an upright face, and nothing unlit');
  assert.match(src, /if \(!gs\) \{ this\.u\.light\.value\.set\(\.\.\.SUN\); this\.u\.fill\.value\.set\(0, 0, 0\); \}/, 'with no backdrop: the fixed sun, no fill');
  assert.match(src, /uFill: flat \? R\.u\.noFill : R\.u\.fill/, 'a flat piece takes no fill');
  const step = src.slice(src.indexOf('#groundsStep(lt, c) {'), src.indexOf('#buildTerrain() {'));
  assert.ok(/GD\.sunAt\(/.test(step) && /u\.fill\.value\.set\(\.\.\.col\.fill\)/.test(step), 'the backdrop sets the sun of the hour and the fill');
});

// #2072 (KT52 finding 2): the view follows the creature looked at to another level (a fall into the cellars), and a hero below the land cuts what is over him (the sea, the land, the shell's mist).
test('a change of level is 5 ft or more up or down; below the land is under the backdrop\'s land, else under z 0', () => {
  assert.equal(levelChanged({ q: 0, r: 0, z: 0 }, { q: 0, r: 1, z: -30 }), true, 'a fall through a pit');
  assert.equal(levelChanged({ q: 0, r: 0, z: -30 }, { q: 0, r: 1, z: -17.5 }), true, 'halfway up a stair');
  assert.equal(levelChanged({ q: 0, r: 0 }, { q: 1, r: 0, z: 2.5 }), false, 'a step onto a raised tile');
  assert.equal(levelChanged(undefined, { q: 0, r: 0, z: -30 }), false, 'a creature just placed has no level to change from');
  // #2247: a hosted table patches its state in place, so the state drawn before already holds the new place: the figure keeps the level it was drawn on.
  const state = { entities: { h: { pos: { q: 0, r: 0, z: 0 } } } }, figure = {};
  assert.equal(newLevel(figure, state.entities.h.pos), false, 'the first look is no climb');
  state.entities.h.pos = { q: -3, r: -7, z: -30 };
  assert.equal(newLevel(figure, state.entities.h.pos), true, 'a climb down, or a place in the cellars');
  assert.equal(newLevel(figure, state.entities.h.pos), false, 'told once');
  assert.equal(newLevel(figure, { q: 1, r: 0, z: -28 }), false, 'a step onto a raised tile');
  const drawn = readFileSync(join(here, '..', 'render-three.js'), 'utf8');
  assert.match(drawn, /if \(newLevel\(a, e\.pos\) && e\.id === this\.hl\?\.selected\) climbed = true;/);
  assert.match(drawn, /if \(climbed && [^\n]*this\.focus\(sel, this\.reduced \|\| snap\)\)/, 'the view goes to it');
  assert.match(readFileSync(join(here, '..', 'app.js'), 'utf8'), /else if \(\(T\.solo \|\| !isDM\(\)\) && events\?\.some\(\(ev\) => ev\.type === 'placed' && ev\.id === selId[^\n]*R\.focus\(selId\);/, 'a player\'s selected hero placed by the DM is looked at');
  assert.equal(belowLand({ q: 0, r: 0, z: -30 }, { backdrop: { land: { z: 0 } } }), true);
  assert.equal(belowLand({ q: 0, r: 0, z: -30 }, { backdrop: { land: { z: -40 } } }), false, 'land lower than the cellar');
  assert.equal(belowLand({ q: 0, r: 0, z: -10 }, {}), true, 'no backdrop: under z 0');
  assert.equal(belowLand({ q: 0, r: 0 }, {}), false);
});

// #2079 (KT53 finding 1): a walk that ends in a fall through a pit ends at the rim's height (its steps are drawn where they were taken); the figure is then put on the floor it fell to.
test('a walk that ends where the creature is needs nothing; one that ends above it is brought down there once it is done, and that is where it rests', () => {
  const rim = { x: 1, y: 0.6, z: 2 }, floor = { x: 1, y: -9.79, z: 2 };
  assert.equal(walkEnd(rim, { ...rim }), null, 'a plain walk ends where the creature stands');
  assert.equal(walkEnd(rim, { x: 1.005, y: 0.605, z: 2 }), null, 'a hair off is the same place');
  assert.equal(walkEnd(undefined, floor), null, 'no walk');
  assert.deepEqual(walkEnd(rim, floor), { ...floor, drop: true }, 'a fall through a pit to the cellar: down to its floor');
  assert.deepEqual(walkEnd(floor, rim), { ...rim, drop: false }, 'put up (a stair, a lift): no drop is played');
  assert.deepEqual(walkEnd(rim, { x: 2, y: -9.79, z: 2 }), { x: 2, y: -9.79, z: 2, drop: true }, 'nudged to a free space at the bottom');
  const a = { x: 0, y: 0.6, z: 0, way: [{ x: 0.5, y: 0.6, z: 1 }, rim] };
  assert.equal(restOf(a), rim, 'still walking, nowhere else to go: the last step');
  a.land = walkEnd(rim, floor);
  assert.equal(restOf(a).y, floor.y, 'what the camera looks at and where a tap finds it: the floor it fell to');
  assert.equal(restOf({ x: 3, y: 1, z: 4, way: [] }).x, 3, 'standing: where it is');
  const src = readFileSync(join(here, '..', 'render-three.js'), 'utf8');
  const frame = src.slice(src.indexOf('#frame(dt) {'), src.indexOf('this.#ride(dt);', src.indexOf('#frame(dt) {')));
  assert.ok(/if \(!a\.way\.length && a\.land\) \{[^\n]*a\.fall = \{ from: a\.y, to: l\.y[^\n]*else a\.y = l\.y; \}/.test(frame), 'the frame puts a figure whose walk is done where it landed, with the drop played for a fall');
  const set = src.slice(src.indexOf('setState(state, events'), src.indexOf('#syncTrace() {'));
  assert.ok(/if \(a\.way\.length\) \{ const land = walkEnd\(a\.way\[a\.way\.length - 1\], \{ x: w\.x, y: yy, z: w\.z \}\)/.test(set), 'every update says where a walking figure ends');
  assert.ok(/bodyOf\(id, C = this\.C\) \{\n[^\n]*\n\s*const end = restOf\(a\)/.test(src), 'bodyOf is where it rests');
});

// #2072 (KT52 finding 2), the cellar look: the grey floor of slabs round a hero in the cellars was the open shell's mist, stood on the ground view-map.js worked out from
// the cellar tiles sent (-30 ft); with a backdrop the shell is the buildings on the land, so its mist stands on the land and is cut with the levels over the hero.
test('an open shell\'s mist stands on the land of a backdrop, never under it; with no backdrop on the shell\'s own ground', () => {
  const land = { backdrop: { land: { z: 0 } } };
  assert.equal(shellMistBase({ base: -30 }, land), 0, 'a column whose ground came from the cellar sent');
  assert.equal(shellMistBase({ base: 20 }, land), 20);
  assert.equal(shellMistBase({ base: -30 }, { backdrop: { land: { z: -40 } } }), -30);
  assert.equal(shellMistBase({ base: -30 }, {}), -30, 'no backdrop: as before');
  assert.equal(shellMistBase({ base: -30 }, { backdrop: { sky: 'day' } }), -30, 'a backdrop with no land');
  const src = readFileSync(join(here, '..', 'render-three.js'), 'utf8'), parts = src.slice(src.indexOf('#shellParts() {'), src.indexOf('#shellCutStep() {'));
  assert.ok(/const base = shellMistBase\(t, s\.map\);[^\n]*base > this\.ceiling\) continue; const y = base \* UNIT/.test(parts), 'the open mist is drawn from that ground, and cut over the ceiling');
});
test('below the land the sky is not drawn, the clear and fog colour is the rock\'s dark, the sun is the fixed one, and the terrain carries the rock (#2072)', () => {
  const src = readFileSync(join(here, '..', 'render-three.js'), 'utf8'), step = src.slice(src.indexOf('#groundsStep(lt, c) {'), src.indexOf('#buildTerrain() {'));
  assert.ok(/col = show \? GD\.skyColours\(lt, d\.sky, clk\) : GD\.underColours\(\)/.test(step), 'the colours below the land');
  assert.ok(/\(show && GD\.sunAt\(clk, d\.sky\)\) \|\| SUN/.test(step), 'no sun of the hour inside the rock');
  assert.ok(/this\.gr\.sky\.visible !== show/.test(step), 'no sky inside the rock');
  assert.ok(/GD\.rockAround\(this\.state\.map, this\.ceiling\)/.test(src) && /rock: this\.#rock\(\)/.test(src), 'buildTerrain is given the rock');
  assert.ok(/:\$\{GD && state\.map\.backdrop \? 'rock' : ''\}`;/.test(src), 'the terrain is built again once grounds.js is loaded');
});

test('one cut-away rule: under cover is a floor or the shell\'s roof over the hero\'s own column, or the rock over him, under every sight rule (#2077)', () => {
  const lv = (id, z, keys) => ({ id, z, tiles: Object.fromEntries(keys.map((k) => [k, { t: 'stone' }])) });
  const map = { levels: [lv('ground', 0, ['0,0', '1,0', '2,0']), lv('upper', 20, ['1,0']), lv('cellar', -30, ['0,0', '5,0'])], shell: { tiles: [{ k: '2,0', base: 0, top: 30 }] } };
  assert.equal(underCover(map, { q: 0, r: 0, z: 0 }), false, 'in the open: nothing over his column');
  assert.equal(underCover(map, { q: 1, r: 0, z: 0 }), true, 'a floor 20 ft over his column');
  assert.equal(underCover(map, { q: 1, r: 0, z: 20 }), false, 'on that floor: nothing over it');
  assert.equal(underCover(map, { q: 1, r: 0, z: 17.5 }), false, 'a floor within 5 ft above is not cover (a step, a raised tile)');
  assert.equal(underCover(map, { q: 2, r: 0, z: 0 }), true, 'under the outer shell\'s roof (a player is sent no room of it)');
  assert.equal(underCover(map, { q: 0, r: 0, z: -30 }), true, 'in a cellar under the ground\'s floor');
  assert.equal(underCover(map, { q: 5, r: 0, z: -30 }), true, 'below z 0 with no backdrop and no floor sent over him: the rock over a cellar, whatever the sight rule');
  assert.equal(underCover({ ...map, backdrop: { land: { z: -40 } } }, { q: 5, r: 0, z: -30 }), false, 'over a backdrop\'s land that lies lower, nothing over him');
  assert.equal(underCover(map, null), false, 'nobody looked at');
  // The rule is the one test in #keep, with no sight rule or backdrop in it (#2058 had it only under Light, #2072 only on a backdrop map).
  const src = readFileSync(join(client, 'render-three.js'), 'utf8');
  assert.match(src, /const deep = top === null && this\.appCeiling !== Infinity && underCover\(/);
  assert.doesNotMatch(src.slice(src.indexOf('#keep() {'), src.indexOf('setHighlights(hl)')), /settings\?\.sight/);
});

test('zooming in from a first view farther back than the zoom goes is smooth, and zooming out never goes past it (#2077)', () => {
  const zoom = ThreeRenderer.prototype.zoom, r = { hand: 0, cam: { dist: 80, distGoal: null } };
  zoom.call(r, 1.2); assert.equal(r.cam.dist, 80, 'out from the first view: it stays');
  zoom.call(r, 0.9); assert.ok(Math.abs(r.cam.dist - 72) < 1e-9, 'in from it: a step, not a jump to the farthest zoom');
  r.cam.dist = 40; zoom.call(r, 2); assert.equal(r.cam.dist, 48, 'from a usual view the farthest zoom holds as before');
});

test('a phone\'s first view of a backdrop looks at the middle of the keep: the shell a player is sent, else the levels over the land (#2077)', () => {
  const lv = (id, z, keys) => ({ id, z, tiles: Object.fromEntries(keys.map((k) => [k, { t: 'stone' }])) });
  const map = { grid: 'hex', backdrop: { land: { z: 0 } }, levels: [lv('ground', 0, ['0,0', '1,0', '2,0', '3,0']), lv('upper', 20, ['2,0'])] };
  const dm = keepMiddle(map), pl = keepMiddle({ ...map, shell: { tiles: [{ k: '0,0' }, { k: '2,0' }] } });
  assert.ok(dm && pl, 'both found');
  assert.ok(pl[0] < dm[0], 'the shell\'s middle (between columns 0 and 2) lies west of the upper level\'s (column 2)');
  assert.equal(keepMiddle({ ...map, levels: [map.levels[0]] }), null, 'no keep: none');
});

// #2092 (look pass 4, item 3): a long wall rises to the floor over it piece by piece. On Cliff Keep a sea cave's wall 100 ft long had its middle under a wing of the keep, so all of it stood
// 140 ft tall, out past the cliff over the sea (the sloped wedge east of the wing); now only the stretch with a floor over it rises.
test('a long wall rises to the floor over it only where there is one; a short one or one that rises all along is one piece', () => {
  const half = (pt) => (pt[0] < 50 ? 140 : null);
  assert.deepEqual(B.risePieces([0, 0], [100, 0], half), [{ a: [0, 0], b: [50, 0], feet: 140 }, { a: [50, 0], b: [100, 0], feet: null }]);
  assert.deepEqual(B.risePieces([0, 0], [8, 0], half), [{ a: [0, 0], b: [8, 0], feet: 140 }], 'a wall of two steps or less is read at its middle, as before');
  assert.deepEqual(B.risePieces([0, 0], [100, 0], () => 20), [{ a: [0, 0], b: [100, 0], feet: 20 }]);
  assert.deepEqual(B.risePieces([0, 0], [100, 0], () => null), [{ a: [0, 0], b: [100, 0], feet: null }]);
  assert.deepEqual(B.risePieces([0, 0], [100, 0], (pt) => (pt[0] < 20 ? 20 : 60)), [{ a: [0, 0], b: [100, 0], feet: 60 }], 'floors at several heights over all of it: one piece, to the height at its middle, as before');
  assert.deepEqual(B.risePieces([0, 0], [100, 0], (pt) => (pt[0] < 20 ? 20 : pt[0] < 60 ? 60 : null)), [{ a: [0, 0], b: [60, 0], feet: 60 }, { a: [60, 0], b: [100, 0], feet: null }]);
  // Drawn: a wall along a row of tiles, with a floor 140 ft over its west half (the `rise` the renderer gives). East of the middle nothing stands higher than a bare wall.
  const tiles = {}; for (let q = -2; q <= 24; q++) tiles[`${q},0`] = { t: 'stone' };
  const m = { format: 1, id: 't', name: 't', grid: 'hex', cellFeet: 5, levels: [{ id: 'cave', name: 'Cave', z: 0, tiles }], walls: [{ id: 'w1', level: 'cave', kind: 'wall', a: [0, -4.33], b: [100, -4.33] }], objects: [], regions: [], starts: [] };
  const t = B.buildTerrain({ map: m, enc: null, sight: null, theme, ceiling: Infinity });
  const b = B.buildWalls({ map: m, theme, ceiling: Infinity, floorData: t.floorData, cut: new Set(), doors: new Map(), rise: (lv, pt) => half(pt) }).b;
  let west = 0, east = 0;
  for (let i = 0; i < b.d.length; i += 10) { const x = b.d[i], y = b.d[i + 1]; if (x < 45 * B.UNIT) west = Math.max(west, y); else if (x > 55 * B.UNIT) east = Math.max(east, y); }
  assert.ok(west > 130 * B.UNIT, `the west half stands to the floor over it (${(west / B.UNIT).toFixed(1)} ft)`);
  assert.ok(east < 12 * B.UNIT, `the east half is a bare wall (${(east / B.UNIT).toFixed(1)} ft)`);
});

// #2245. The renderer needs a browser to run, so this one is pinned by its text.
test('an update shown at once (an undo, an urgent one) leaves no number waiting for a blow', () => {
  const src = readFileSync(join(client, 'render-three.js'), 'utf8');
  assert.match(src, /if \(snap\) \{ this\.#finish\(false\); this\.unwait\(\); \}/);
});

// #2253 (item 6): a phone's first view of a sea map stands far back; a turn's look comes in from there, and from nowhere else.
test('a turn\'s look comes in from the first far view of a sea map on a narrow screen, and never over a zoom of the player\'s', () => {
  const at = { x: 3, y: 0.6, z: 4, way: [], land: null };
  const make = (aspect) => { const r = Object.create(ThreeRenderer.prototype); Object.assign(r, { actors: new Map([['m1', at]]), canvas: { clientWidth: 1000 * aspect, clientHeight: 1000 }, cam: { x: 0, y: 0.6, z: 0, yaw: 0.5, pitch: 0.47, dist: 80, goal: null }, firstFar: 80, hand: 0 }); return r; };
  let r = make(0.46);
  r.focus('m1'); assert.equal(r.cam.distGoal, undefined, 'the first look, and any that is no turn\'s, keeps the far view');
  r.focus('m1', false, true); assert.equal(r.cam.distGoal, 30, 'the turn\'s comes in to the ordinary distance'); assert.equal(r.cam.pitchGoal, 0.95);
  r = make(0.46); r.focus('m1', true, true); assert.equal(r.cam.dist, 30);
  r = make(0.46); r.zoom(0.9); r.focus('m1', false, true); assert.ok(r.cam.distGoal == null && Math.abs(r.cam.dist - 72) < 1e-9, 'a zoom the player chose stays');
  r = make(1.6); r.focus('m1', false, true); assert.equal(r.cam.distGoal, undefined, 'a wide screen is as before');
  assert.equal(standsFar({ dist: 40 }, 80, 0.46), false, 'a view that has moved since is left');
  assert.equal(standsFar({ dist: 80 }, undefined, 0.46), false, 'no sea map, no far view');
});
