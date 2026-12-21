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
const { quickRows, quickPlan, doorRows, farDoorRows, blockedDoor, groupsFor, panelContext, rankExplore } = await load('actionpanel.js');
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

test('a closed door beside the hero on its turn is a tile of the turn line, "Open", and sends the engine\'s own use', () => {
  const { s, e } = atDoor();
  const G = turnGroups(s, e), rows = quickRows(G);
  const open = rows.find((r) => r.send?.verb === 'open');
  assert.ok(open, `the door is among the quick tiles: ${rows.map((r) => r.id)}`);
  assert.equal(open.label, 'Open door'); assert.match(open.sub, /door/i);
  assert.deepEqual(open.send, { type: 'use', actor: e.id, object: 'door', verb: 'open' });
  assert.ok(rows.length <= 3, 'the turn line holds no more tiles than before');
  assert.equal(rows.indexOf(open), rows.length - 1, 'it takes the last place; the attacks keep the first');
  ok(apply(s, open.send, DM));
  assert.equal(s.map.objects.find((o) => o.id === 'door').state, 'open');
});

test('the attack a door tile displaces is counted under "+N more", which opens the Attack group', () => {
  const { s, e } = atDoor();
  const G = turnGroups(s, e), without = quickPlan({ ...G, groups: G.groups.filter((g) => g.id !== 'use') }), withDoor = quickPlan(G);
  assert.equal(without.rows.length, 3);
  assert.equal(withDoor.rows.length, 3);
  assert.equal(withDoor.more, without.more + 1, 'one attack moved under more');
  assert.equal(withDoor.group, 'attacks');
});

test('no door tile when the door is open, when it is another creature\'s turn, or when the door is out of reach', () => {
  const a = atDoor('open'); assert.equal(doorRows(turnGroups(a.s, a.e)).length, 0, 'an open door offers Close, which is no tile');
  const b = atDoor(); b.s.encounter.turn = (b.s.encounter.turn + 1) % b.s.encounter.order.length;
  assert.notEqual(current(b.s), b.e.id);
  assert.deepEqual(quickRows(turnGroups(b.s, b.e)), [], 'no quick tiles on someone else\'s turn');
  const c = atDoor(); c.s.entities[c.e.id].pos = { ...c.e.pos, q: c.e.pos.q - 6 };
  assert.equal(doorRows(turnGroups(c.s, c.s.entities[c.e.id])).length, 0);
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
