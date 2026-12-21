// #2023: things of the map name themselves under a pointer. Pure parts: what three-build.js marks as it draws, which mark a ray meets first, and the words, from the map a PLAYER is sent (an undiscovered door is
// a wall there, a hidden object is not there). The browser check (a mouse at 1280x800, a press at 390x844) is a screenshot.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, cpSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url)), tmp = mkdtempSync(join(tmpdir(), 'hoverthing-'));
cpSync(join(here, '../../rules/src'), join(tmp, 'shared'), { recursive: true });
cpSync(join(here, '..'), tmp, { recursive: true, filter: (p) => !/[\\/](vendor|test)$/.test(p) });
cpSync(join(here, '../vendor'), join(tmp, 'vendor'), { recursive: true });
writeFileSync(join(tmp, 'package.json'), '{"type":"module"}');
after(() => rmSync(tmp, { recursive: true, force: true }));
const load = (f) => import(pathToFileURL(join(tmp, f)).href);
const B = await load('three-build.js');
const { THEMES } = await load('themes.js');
const { thingName, thingInCell, nearestTag } = B;
const { apply } = await load('shared/engine.js');
const { newGame } = await load('shared/scenario.js');
const { newMap } = await load('shared/map.js');
const { view } = await load('shared/view.js');
const H = await load('shared/hex.js');
const { gridOf } = await load('shared/grid.js');

const DM = { role: 'dm', userId: 'dm' };
const PLAYER = { role: 'player', userId: 'pat' };
const ok = (r) => { assert.ok(r.ok, r.error); return r; };

function game() {
  const s = newGame(9), tiles = Object.fromEntries(H.range({ q: 0, r: 0 }, 5).map((h) => [H.col(h), { t: 'stone' }]));
  const map = newMap({ id: 'keep', name: 'Keep', starts: [{ q: -3, r: 0 }], levels: [{ id: 'ground', name: 'Ground', z: 0, tiles }],
    walls: [{ id: 'w1', level: 'ground', a: [0, 0], b: [5, 0], kind: 'wall' }, { id: 'w2', level: 'ground', a: [0, 10], b: [5, 10], kind: 'window' }],
    objects: [
      { id: 'door', def: 'door-wooden', level: 'ground', at: { q: 1, r: 0 }, edge: 0, state: 'closed' },
      { id: 'sd', def: 'secret-door', level: 'ground', at: { q: -1, r: 1 }, edge: 2, state: 'secret' },
      { id: 'lever', def: 'lever', level: 'ground', at: { q: 2, r: 2 }, state: 'up' },
      { id: 'pit', def: 'pit-trap', level: 'ground', at: { q: 3, r: -1 }, state: 'hidden' },
    ] });
  ok(apply(s, { type: 'loadMap', map }, DM));
  return s;
}

test('what a wall, a window, a door and a thing are called, from the map the viewer holds', () => {
  const s = game(), dm = s.map;
  assert.equal(thingName(dm, { k: 'wall', id: 'w1' }), 'Wall');
  assert.equal(thingName(dm, { k: 'wall', id: 'w2' }), 'Window');
  assert.equal(thingName(dm, { k: 'object', id: 'door' }), 'Wooden door (closed)');
  assert.equal(thingName(dm, { k: 'object', id: 'lever' }), 'Lever (up)');
  assert.equal(thingName(dm, { k: 'object', id: 'gone' }), null);
  assert.equal(thingName(dm, null), null);
  const named = structuredClone(dm); named.objects[0].name = 'Oak door';
  assert.equal(thingName(named, { k: 'object', id: 'door' }), 'Oak door (closed)');
});

test('a player is never told of a secret door or a hidden trap by hover: the door is a wall, the trap is not there', () => {
  const s = game(), dm = s.map, mine = view(s, PLAYER).map;
  const sd = dm.objects.find((o) => o.id === 'sd');
  assert.equal(thingName(dm, { k: 'object', id: 'sd' }), 'Secret door (undiscovered)', 'the DM holds the real thing');
  assert.equal(mine.objects.some((o) => o.id === 'sd' || o.id === 'pit'), false, 'neither object is sent');
  assert.equal(thingName(mine, { k: 'object', id: 'sd' }), null);
  assert.equal(thingName(mine, { k: 'object', id: 'pit' }), null);
  const G = gridOf(dm), seg = G.edgeSegment(sd.at, sd.edge);
  const piece = mine.walls.find((w) => Math.abs((w.a[0] + w.b[0]) / 2 - (seg[0][0] + seg[1][0]) / 2) < 3 && Math.abs((w.a[1] + w.b[1]) / 2 - (seg[0][1] + seg[1][1]) / 2) < 3 && w.id !== 'w1');
  assert.ok(piece, 'it is among the walls a player is sent');
  assert.equal(thingName(mine, { k: 'wall', id: piece.id }), 'Wall');
  assert.equal(JSON.stringify(mine).includes('Secret door'), false);
  assert.equal(thingName(mine, { k: 'object', id: 'door' }), 'Wooden door (closed)', 'an ordinary door is named');
});

test('a thing in a cell of its own is named by the cell, on its own floor only', () => {
  const s = game(), G = gridOf(s.map);
  assert.deepEqual(thingInCell(s.map, { q: 2, r: 2, z: 0 }, G), { k: 'object', id: 'lever' });
  assert.deepEqual(thingInCell(s.map, { q: 2, r: 2 }, G), { k: 'object', id: 'lever' });
  assert.equal(thingInCell(s.map, { q: 2, r: 2, z: 20 }, G), null, 'another level of the column is not meant');
  assert.equal(thingInCell(s.map, { q: 0, r: 0, z: 0 }, G), null, 'an empty cell');
  assert.equal(thingInCell(s.map, { q: 1, r: 0, z: 0 }, G), null, 'a door is on an edge: the ray meets it');
});

test('the walls are drawn marked, and a ray names the nearest wall or door it meets', () => {
  const s = game(), theme = THEMES.classic;
  const { b } = B.buildWalls({ map: s.map, theme, ceiling: Infinity, floorData: [], cut: null, doors: new Map() });
  const tags = b.marks.filter((m) => m.tag).map((m) => `${m.tag.k}:${m.tag.id}`);
  for (const t of ['wall:w1', 'wall:w2', 'object:door', 'object:lever']) assert.ok(tags.includes(t), t);
  assert.ok(b.marks.every((m, i, a) => i === 0 || m.at > a[i - 1].at), 'marks run in order of the vertex they start at');
  const arr = new Float32Array(b.d), n = b.count, U = B.UNIT, y = 0.55 + 0.4;
  const look = (x, z, from) => { const eye = [x * U + from[0], y + from[1], z * U + from[2]], d = [-from[0], -from[1], -from[2]], l = Math.hypot(...d); return nearestTag(eye, d.map((v) => v / l), arr, n, b.marks); };
  assert.deepEqual(look(2.5, 0, [0, 3, -8]).tag, { k: 'wall', id: 'w1' }, 'seen from the north side');
  assert.deepEqual(look(2.5, 0, [0, 3, 8]).tag, { k: 'wall', id: 'w1' }, 'and from the south: a wall has two faces');
  assert.deepEqual(look(2.5, 10, [0, 3, 8]).tag, { k: 'wall', id: 'w2' });
  assert.equal(look(8, 5, [0, 3, 8]), null, 'a ray that meets nothing drawn names nothing');
});

test('a window drawn through the same builder is still one named thing, not its parts', () => {
  const map = { levels: [{ id: 'ground', name: 'Ground', z: 0, tiles: { '0,0': { t: 'stone', h: 0 } } }], walls: [{ id: 'w9', level: 'ground', a: [0, 0], b: [5, 0], kind: 'window' }], objects: [], grid: 'hex' };
  const { b } = B.buildWalls({ map, theme: THEMES.classic, ceiling: Infinity, floorData: [], cut: null, doors: new Map() });
  const arr = new Float32Array(b.d), U = B.UNIT, hits = new Set();
  for (const h of [0.7, 0.95, 1.3, 1.6]) { const r = nearestTag([2.5 * U, h, -6], [0, 0, 1], arr, b.count, b.marks); if (r) hits.add(r.tag.id); }
  assert.deepEqual([...hits], ['w9']);
});

test('#2042: the outer shell names its walls and its roof, and nothing of the inside', () => {
  const map = { shell: { tiles: [{ k: '1,1', base: 0, top: 20, b: 0 }], walls: [{ a: [0, 0], b: [5, 0], z0: 0, z1: 20, kind: 'wall', bld: 0 }, { a: [5, 0], b: [10, 0], z0: 0, z1: 20, kind: 'window', bld: 0 }] }, walls: [], objects: [] };
  assert.equal(thingName(map, { k: 'shell', wall: 0 }), 'Wall');
  assert.equal(thingName(map, { k: 'shell', wall: 1 }), 'Window');
  assert.equal(thingName(map, { k: 'shell', roof: true }), 'Roof');
  assert.equal(thingName(map, { k: 'shell', wall: 9 }), null, 'no such piece');
  assert.equal(thingName({ walls: [], objects: [] }, { k: 'shell', roof: true }), null, 'no shell sent, no name');
});
