// #2033: windows that read as windows, and a door that is easy to open on your turn. Pure parts only: what three-build.js draws for a window, and what the action panel offers beside, in sight of, and in the way of a closed door.
// Like the other client tests it lays the client and the rules side by side in a temporary folder. The browser check is the smoke pass and a screenshot at 390x844.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, cpSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url)), tmp = mkdtempSync(join(tmpdir(), 'dooropen-'));
cpSync(join(here, '../../rules/src'), join(tmp, 'shared'), { recursive: true });
cpSync(join(here, '..'), tmp, { recursive: true, filter: (p) => !/[\\/](vendor|test)$/.test(p) });
cpSync(join(here, '../vendor'), join(tmp, 'vendor'), { recursive: true });
writeFileSync(join(tmp, 'package.json'), '{"type":"module"}');
after(() => rmSync(tmp, { recursive: true, force: true }));
const load = (f) => import(pathToFileURL(join(tmp, f)).href);
const B = await load('three-build.js');
const { THEMES } = await load('themes.js');
const { farDoorRows, blockedDoor, groupsFor, panelContext, rankExplore } = await load('actionpanel.js');
const { apply, current, usesFor } = await load('shared/engine.js');
const { newGame } = await load('shared/scenario.js');

const DM = { role: 'dm', userId: 'dm' };
const ok = (r) => { assert.ok(r.ok, r.error); return r; };

// ---------- windows ----------
const wallMap = (kind) => ({ levels: [{ id: 'ground', name: 'Ground', z: 0, tiles: { '0,0': { t: 'stone', h: 0 } } }], walls: [{ id: 'w1', level: 'ground', a: [0, 0], b: [2.5, 1.44], kind }], objects: [], grid: 'hex' });
const draw = (kind, theme) => B.buildWalls({ map: wallMap(kind), theme, ceiling: Infinity, floorData: [], cut: null, doors: new Map() }).b;
const colours = (b) => { const m = new Map(); for (let i = 0; i < b.d.length; i += 10) { const k = [b.d[i + 6], b.d[i + 7], b.d[i + 8]].map((v) => v.toFixed(2)).join(','); m.set(k, (m.get(k) ?? 0) + 1); } return m; };
const top = (b) => { let m = 0; for (let i = 0; i < b.d.length; i += 10) m = Math.max(m, b.d[i + 1]); return m; };
const near = (c, want) => [...colours(c).keys()].some((k) => k.split(',').every((v, i) => Math.abs(+v - want[i]) < 0.12));

test('a window is a frame in a wall of the wall\'s height, with wall above and below its glass: not a blue half wall', () => {
  const theme = THEMES.classic, win = draw('window', theme), wall = draw('wall', theme);
  assert.ok(Math.abs(top(win) - top(wall)) < 1e-9, `a window stands as high as the wall beside it (${top(win)} against ${top(wall)})`);
  assert.ok(win.count > wall.count * 5, 'it is built of a frame, bars, a pane and wall round them, not of one slab');
  assert.ok(near(win, theme.wall) && near(win, theme.wallWindow) && near(win, theme.windowFrame), 'wall, glass and frame colours are all in it');
  const glass = [...colours(win)].filter(([k]) => k.split(',').every((v, i) => Math.abs(+v - theme.wallWindow[i]) < 0.12)).reduce((a, [, n]) => a + n, 0);
  assert.ok(glass < win.count * 10 * 0.35, 'the glass is a part of it, not all of it');
});

test('every theme names its frame, and a theme of shutters draws leaves in the door\'s colour at the sides', () => {
  for (const [id, t] of Object.entries(THEMES)) assert.ok(Array.isArray(t.windowFrame) && ['glass', 'shutters'].includes(t.windowStyle), `${id} says how its windows look`);
  const t = THEMES.pocket, plain = draw('window', { ...t, windowStyle: 'glass' }), shut = draw('window', { ...t, windowStyle: 'shutters' });
  assert.equal(t.windowStyle, 'shutters');
  assert.ok(shut.count > plain.count && near(shut, t.door) && !near(plain, t.door), 'the leaves are extra slabs in the door colour');
});

test('a window does not draw as a different thing in the cut-away: the same frame under a cut wall, and the full height on a tall wall', () => {
  const theme = THEMES.classic, map = wallMap('window'), floorData = [{ id: 'ground', posts: [], tiles: [] }];
  const tall = B.buildWalls({ map, theme, ceiling: Infinity, floorData, cut: new Set(), doors: new Map() }).b;
  assert.ok(Math.abs(top(tall) - 10 * B.UNIT - 0.55) < 0.01, 'on a tall wall it reaches the wall\'s top');
  const cut = B.buildWalls({ map, theme, ceiling: Infinity, floorData, cut: new Set(['w:w1']), doors: new Map() }).b;
  assert.ok(near(cut, theme.windowFrame) && cut.count > draw('wall', theme).count * 5, 'and cut down it is still a window');
});

// ---------- a door on your turn ----------
function atDoor(state = 'closed') {
  const s = newGame(7), e = s.entities.fighter;
  s.map.objects.push({ id: 'door', def: 'door-wooden', level: s.map.levels[0].id, at: { q: e.pos.q, r: e.pos.r }, edge: 0, state });
  ok(apply(s, { type: 'spawn', monster: 'goblin-warrior', at: { q: e.pos.q + 3, r: e.pos.r } }, DM));
  ok(apply(s, { type: 'startEncounter', center: { q: e.pos.q, r: e.pos.r }, radius: 8 }, DM));
  for (let i = 0; i < 20 && current(s) !== e.id; i++) ok(apply(s, { type: 'endTurn', actor: current(s) }, DM));
  assert.equal(current(s), e.id);
  return { s, e: s.entities[e.id] };
}
const turnGroups = (s, e) => groupsFor(s, e, panelContext(s, e, { mine: true }), {});

// #2020 (T1b): the turn line's "Open door" tile is gone; the door is a row of the sheet's In reach (the `use` group), and its free object interaction is the engine's own use.
const openRows = (G) => (G.groups.find((g) => g.id === 'use' && g.shown)?.offered ?? []).filter((r) => r.send?.type === 'use' && r.send.verb === 'open' && !r.why);
test('a closed door beside the hero on its turn is a row of In reach, "Open", and sends the engine\'s own use', () => {
  const { s, e } = atDoor();
  const rows = openRows(turnGroups(s, e));
  assert.equal(rows.length, 1, `the door is an offered row: ${rows.map((r) => r.id)}`);
  const open = rows[0];
  assert.equal(open.label, 'Open', 'the row is the verb (the tile\'s "Open door" is gone with the turn line)'); assert.match(open.sub, /door/i, 'and its sub names the door');
  assert.deepEqual(open.send, { type: 'use', actor: e.id, object: 'door', verb: 'open' });
  ok(apply(s, open.send, DM));
  assert.equal(s.map.objects.find((o) => o.id === 'door').state, 'open');
});

test('no Open row when the door is open (it offers Close), when it is another creature\'s turn, or when the door is out of reach', () => {
  const a = atDoor('open'); assert.equal(openRows(turnGroups(a.s, a.e)).length, 0, 'an open door offers Close, which is no Open row');
  const b = atDoor(); b.s.encounter.turn = (b.s.encounter.turn + 1) % b.s.encounter.order.length;
  assert.notEqual(current(b.s), b.e.id);
  assert.equal(openRows(turnGroups(b.s, b.e)).length, 0, 'nothing to open on someone else\'s turn');
  const c = atDoor(); c.s.entities[c.e.id].pos = { ...c.e.pos, q: c.e.pos.q - 6 };
  assert.equal(openRows(turnGroups(c.s, c.s.entities[c.e.id])).length, 0);
});

test('out of a fight, a door in sight but out of reach is a tile of Explore that walks and opens; in reach it is the row that was there', () => {
  const s = newGame(7), e = s.entities.fighter, lv = s.map.levels[0];
  const at = { q: e.pos.q + 2, r: e.pos.r };
  lv.tiles[`${at.q},${at.r}`] ??= { t: 'grass', h: 0 };
  s.map.objects.push({ id: 'door', def: 'door-wooden', level: lv.id, at, edge: 0, state: 'closed' });
  const far = farDoorRows(s, e);
  assert.ok(!usesFor(s, e).some((u) => u.verb === 'open'), 'two hexes off is out of reach');
  assert.equal(far.length, 1); assert.equal(far[0].kind, 'walkuse'); assert.equal(far[0].grid, true); assert.deepEqual(far[0].walk, { object: 'door', verb: 'open' });
  assert.match(far[0].sub, /walk and open/i);
  e.pos = { ...e.pos, q: at.q }; e.pos.r = at.r;
  assert.deepEqual(farDoorRows(s, e), []);
  assert.ok(rankExplore(s, e).some((r) => r.id === 'use:door:open'), 'in reach, Explore has the ordinary Open row');
});

test('a walk refused because a door is in the way gives the door to open, where it is on screen; nothing usable gives none', () => {
  const s = newGame(7), e = s.entities.fighter, lv = s.map.levels[0], here = { q: e.pos.q, r: e.pos.r }, to = { q: e.pos.q + 1, r: e.pos.r };
  lv.tiles[`${to.q},${to.r}`] ??= { t: 'grass', h: 0 };
  s.map.objects.push({ id: 'door', def: 'door-wooden', level: lv.id, at: here, edge: 0, state: 'closed' });
  const screen = (h) => ({ x: 100 + h.q * 10, y: 200 + h.r * 10 });
  const hexes = []; for (let q = -2; q <= 2; q++) for (let r = -2; r <= 2; r++) hexes.push({ q: e.pos.q + q, r: e.pos.r + r, z: e.pos.z });
  const got = hexes.map((h) => blockedDoor(s, e, h, screen)).filter(Boolean);
  assert.ok(got.length > 0, 'some walk across the door is met by it');
  const d = got[0];
  assert.equal(d.id, 'door'); assert.match(d.words, /^The wooden door is closed\.$/); assert.ok(d.at.every(Number.isFinite));
  assert.ok(!/Use list/.test(d.words), 'the words no longer send the player to look in a list');
  s.map.objects[0].state = 'open';
  assert.ok(hexes.every((h) => blockedDoor(s, e, h, screen) === null), 'an open door blocks nothing');
});

// ---------- a portcullis stands in its frame (#2039, KT49 finding 6) ----------
const gateMap = (def, state) => ({ levels: [{ id: 'ground', name: 'Ground', z: 0, tiles: { '0,0': { t: 'stone', h: 0 }, '1,0': { t: 'stone', h: 0 } } }], walls: [], objects: [{ id: 'g', def, level: 'ground', at: { q: 0, r: 0 }, edge: 0, state }], grid: 'hex' });
const gate = (def, state, doors = new Map()) => B.buildWalls({ map: gateMap(def, state), theme: THEMES.classic, ceiling: Infinity, floorData: [], cut: null, doors }).b;
const reach = (b) => { let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity, y0 = Infinity, y1 = -Infinity; for (let i = 0; i < b.d.length; i += 10) { x0 = Math.min(x0, b.d[i]); x1 = Math.max(x1, b.d[i]); y0 = Math.min(y0, b.d[i + 1]); y1 = Math.max(y1, b.d[i + 1]); z0 = Math.min(z0, b.d[i + 2]); z1 = Math.max(z1, b.d[i + 2]); } return { x0, x1, y0, y1, z0, z1 }; };

test('a raised portcullis is a short grille at the top of its frame, in the line of the gate: it does not swing out like a door leaf', () => {
  const low = reach(gate('portcullis', 'lowered')), up = reach(gate('portcullis', 'raised'));
  const swung = reach(gate('door-wooden', 'open')), shut = reach(gate('door-wooden', 'closed'));
  assert.ok(swung.z1 - swung.z0 > (shut.z1 - shut.z0) + 0.3 || swung.x1 - swung.x0 > (shut.x1 - shut.x0) + 0.3, 'a door open is swung out across the ground: the stray board of the finding');
  for (const k of ['x0', 'x1', 'z0', 'z1']) assert.ok(Math.abs(up[k] - low[k]) < 0.08, `raised, the portcullis stays in the gate's line (${k}: ${up[k]} against ${low[k]})`);
  assert.ok(Math.abs(up.y1 - low.y1) < 1e-6, 'its top is where the lowered grille\'s top was: the top of the frame');
  assert.ok(up.y0 > low.y0 + 0.4, 'its foot is lifted clear of the ground');
  assert.ok(up.y1 - up.y0 <= B.RAISED_GRILLE + 1e-6, 'and only a hand of grille hangs there');
});

test('a portcullis that is rising or falling slides up and down in its frame (swingDoor), and only a portcullis does', () => {
  assert.deepEqual(B.riseOf(0, 1), { y: 0, h: 1 });
  const up = B.riseOf(1, 1); assert.ok(Math.abs(up.y + up.h - 1) < 1e-9 && up.h <= B.RAISED_GRILLE + 1e-9);
  const mid = B.riseOf(0.5, 1); assert.ok(Math.abs(mid.y + mid.h - 1) < 1e-9, 'the top never moves');
  const info = { seg: [[0, 0], [1, 0]], y0: 0, h: 1, open: [1, 0, 0], shut: [0, 0, 1], grille: true };
  const b = new B.Builder(); B.swingDoor(b, info, 1);
  const r = reach(b);
  assert.ok(r.z1 - r.z0 < 0.2 && r.y1 - r.y0 <= B.RAISED_GRILLE + 1e-6, 'drawn raised: in line with the gate, a hand high');
  assert.equal(B.isPortcullis({ def: 'portcullis' }), true); assert.equal(B.isPortcullis({ def: 'door-wooden' }), false);
});
