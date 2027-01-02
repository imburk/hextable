// water.js is pure in its helpers but imports the rules as ./shared (where the build puts them), so the test lays the two side by side in a temporary folder, as heights.test.js does.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, cpSync, writeFileSync, rmSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url)), tmp = mkdtempSync(join(tmpdir(), 'water-'));
cpSync(join(here, '../../rules/src'), join(tmp, 'shared'), { recursive: true });
cpSync(join(here, '..', 'water.js'), join(tmp, 'water.js'));
writeFileSync(join(tmp, 'package.json'), '{"type":"module"}');
after(() => rmSync(tmp, { recursive: true, force: true }));
const imp = (f) => import(pathToFileURL(join(tmp, f)).href);
const { levelAt, toggle, feetOf, where, waterAction, stopAction, tideText, tideRows, levelOf, levelText, planText, waterBeside, standingWater, startSel, formDefaults, chooseWords, besideWords, refusalWords, tideNote } = await imp('water.js');

const map = { id: 'm', levels: [{ id: 'ground', name: 'Ground', z: 0, tiles: { '0,0': { t: 'stone' }, '1,0': { t: 'stone' } } }, { id: 'up', name: 'Upper', z: 10, tiles: { '1,0': { t: 'stone' } } }], regions: [] };
const none = { level: null, cells: [], region: '' };

test('a hex is on the level whose tile has its top at the hex height', () => {
  assert.equal(levelAt(map, { q: 1, r: 0, z: 10 }), 'up');
  assert.equal(levelAt(map, { q: 1, r: 0, z: 0 }), 'ground');
  assert.equal(levelAt(map, { q: 0, r: 0 }), 'ground');
  assert.equal(levelAt(map, { q: 5, r: 5 }), null);
});
test('a tap adds a cell and a second tap takes it out; one level at a time', () => {
  let r = toggle(none, map, { q: 0, r: 0, z: 0 });
  assert.deepEqual(r.sel, { level: 'ground', cells: ['0,0'], region: '' });
  assert.match(toggle(r.sel, map, { q: 1, r: 0, z: 10 }).why, /one level at a time/);
  r = toggle(r.sel, map, { q: 0, r: 0, z: 0 });
  assert.deepEqual(r.sel, none);
  assert.match(toggle(none, map, { q: 9, r: 9 }).why, /no ground/);
});
test('feet are whole multiples of 5', () => {
  assert.equal(feetOf('10'), 10); assert.equal(feetOf(' -5 '), -5); assert.equal(feetOf('0'), 0);
  for (const bad of ['', '7', '2.5', 'x', null]) assert.equal(feetOf(bad), null);
});
test('the action names the cells or the room, and nothing when none are chosen', () => {
  assert.equal(where(none), null); assert.equal(waterAction(none, { by: 5 }), null);
  assert.deepEqual(waterAction({ level: 'ground', cells: ['0,0'], region: '' }, { by: 5 }), { type: 'water', level: 'ground', cells: ['0,0'], by: 5 });
  assert.deepEqual(waterAction({ level: null, cells: [], region: 'r-cave' }, { surface: 0, rise: { by: 5, to: 5 } }), { type: 'water', region: 'r-cave', surface: 0, rise: { by: 5, to: 5 } });
  assert.deepEqual(stopAction('T2'), { type: 'water', tide: 'T2', stop: true });
});
test('a running tide is said in words; one from another map waits', () => {
  const t = { id: 'T1', map: 'm', level: 'ground', cells: ['0,0', '1,0'], by: 5, to: 5, at: -5 };
  assert.equal(tideText(t, map), 'T1: 2 cells on Ground, now at -5 ft, +5 ft each round to 5 ft');
  assert.deepEqual(tideRows({ map, tides: [t, { ...t, id: 'T2', map: 'other', by: -5 }] }).map((r) => [r.id, r.waits]), [['T1', false], ['T2', true]]);
  assert.deepEqual(tideRows({ map }), []);
});
test('a tide listed outside a fight says it moves again in the next fight on its map (#2265)', () => {
  const t = { id: 'T1', map: 'm', level: 'ground', cells: ['0,0'], by: 5, to: 5, at: -5 };
  assert.equal(tideNote(t, { map }), 'No fight now: it moves again in the next fight on this map.');
  assert.equal(tideNote(t, { map, encounter: { round: 2 } }), '');
  assert.equal(tideNote({ ...t, map: 'other' }, { map, encounter: { round: 2 } }), 'Waiting, on another map: it moves again in the next fight on that map.');
  assert.equal(tideRows({ map, tides: [t] })[0].note, tideNote(t, { map }));
});

test('the actions the buttons build are ones the engine takes: raise, a tide, stop', async () => {
  const { apply } = await imp('shared/engine.js'), { newGame } = await imp('shared/scenario.js'), { newMap } = await imp('shared/map.js');
  const tiles = Object.fromEntries(['0,0', '1,0', '0,1'].map((k) => [k, { t: 'stone' }]));
  const g = newGame(7), DM = { role: 'dm', userId: 'dm' }, sel = { level: 'ground', cells: ['0,0', '1,0'], region: '' };
  for (const id of Object.keys(g.entities)) delete g.entities[id];
  const ok = (r) => { assert.ok(r.ok, r.error); return r; };
  ok(apply(g, { type: 'loadMap', map: newMap({ id: 'w', name: 'W', starts: [{ q: 0, r: 0 }], levels: [{ id: 'ground', name: 'Ground', z: 0, tiles }] }) }, DM));
  ok(apply(g, waterAction(sel, { by: 5 }), DM));
  ok(apply(g, waterAction(sel, { rise: { by: 5, to: 15 } }), DM));
  assert.deepEqual(tideRows(g).map((t) => t.id), ['T1']);
  ok(apply(g, stopAction('T1'), DM));
  assert.deepEqual(tideRows(g), []);
  assert.equal(apply(g, stopAction('T9'), DM).ok, false);
});

// #1755: every height on the screen is feet on the map's own scale. A sea cave whose floor is at -140: a causeway, two ledges 5 feet lower, a pool 10 feet deep beside them.
const cave = { id: 'c', levels: [{ id: 'cave', name: 'Sea cave', z: -140, tiles: { '0,0': { t: 'stone' }, '1,0': { t: 'stone' }, '2,0': { t: 'stone', h: -5 }, '3,0': { t: 'water', depth: 10 }, '4,0': { t: 'water', h: 5, depth: 5, dry: { t: 'stone' } } } }],
  regions: [{ id: 'causeway', name: 'Causeway', level: 'cave', hexes: ['0,0', '1,0'] }, { id: 'ledge', name: 'Ledge', level: 'cave', hexes: ['2,0'] }] };
const room = (id) => ({ level: null, cells: [], region: id }), picked = (...cells) => ({ level: 'cave', cells, region: '' });

test('where the chosen cells stand: the lowest floor, the highest water, and where a tide with no start begins', () => {
  assert.deepEqual(levelOf(cave, room('causeway')), { floor: -140, high: -140, water: null, start: -140 });
  assert.deepEqual(levelOf(cave, room('ledge')), { floor: -145, high: -145, water: null, start: -145 });
  assert.deepEqual(levelOf(cave, picked('1,0', '2,0')), { floor: -145, high: -140, water: null, start: -145 });
  assert.deepEqual(levelOf(cave, picked('1,0', '3,0')), { floor: -150, high: -140, water: -140, start: -140 }, 'a pool: its bed is the floor, its surface the water');
  assert.deepEqual(levelOf(cave, picked('4,0')), { floor: -140, high: -140, water: -135, start: -135 }, 'flooded stone: the floor is the dry tile kept under it');
  for (const sel of [none, room('nowhere'), picked('9,9'), { level: 'gone', cells: ['0,0'], region: '' }]) assert.equal(levelOf(cave, sel), null);
  assert.equal(levelText(levelOf(cave, room('causeway'))), 'Their floor is at -140 ft; no water stands on them.');
  assert.equal(levelText(levelOf(cave, picked('1,0', '3,0'))), 'Their floor is from -150 to -140 ft; the water stands at -140 ft.');
  assert.equal(levelText(null), '');
});
test('the tide as typed is said before it is sent: "to 15" in a cave at -140 is 155 feet of water, 31 rounds', () => {
  const lv = levelOf(cave, room('causeway'));
  assert.equal(planText(lv, { by: 5, to: 15 }), 'As typed: from -140 ft to 15 ft, 155 ft up in 31 rounds of a fight; 155 ft deep over the lowest floor at the end. Nothing changes until a round of a fight ends.');
  assert.equal(planText(lv, { by: 5, to: -125 }), 'As typed: from -140 ft to -125 ft, 15 ft up in 3 rounds of a fight; 15 ft deep over the lowest floor at the end. Nothing changes until a round of a fight ends.');
  assert.equal(planText(lv, { by: 10, to: -125 }), 'As typed: from -140 ft to -125 ft, 15 ft up in 2 rounds of a fight; 15 ft deep over the lowest floor at the end. Nothing changes until a round of a fight ends.');
  assert.equal(planText(lv, { by: 5, to: -130, from: -135 }), 'As typed: the water is set to -135 ft at once (5 ft deep over the lowest floor), then to -130 ft, 5 ft up in 1 round of a fight; 10 ft deep over the lowest floor at the end. The tide first moves when a round of a fight ends.');
  assert.equal(planText(levelOf(cave, picked('4,0')), { by: -5, to: -140 }), 'As typed: from -135 ft to -140 ft, 5 ft down in 1 round of a fight; no water over the lowest floor at the end. Nothing changes until a round of a fight ends.');
  assert.match(planText(lv, { by: 5, to: 100 }), /240 ft up in 48 rounds of a fight; past the deepest water there can be \(200 ft\): the tide stops there/);
  assert.equal(planText(lv, { by: 5, to: -140 }), 'As typed, no tide: it would start at -140 ft, and +5 ft each round never reaches -140 ft. "to" is a height, not a depth.');
  assert.match(planText(lv, { by: -5, to: 15 }), /^As typed, no tide: it would start at -140 ft, and -5 ft each round never reaches 15 ft\./);
  for (const nothing of [planText(null, { by: 5, to: 15 }), planText(lv, { by: 5, to: null })]) assert.equal(nothing, '');
});
test('the screen and the engine agree: the start it shows is the tide\'s, nothing moves at the start, and the rounds it counts are the rounds the tide takes', async () => {
  const { apply } = await imp('shared/engine.js'), { newGame } = await imp('shared/scenario.js'), { newMap } = await imp('shared/map.js'), { stepTides } = await imp('shared/tides.js');
  const DM = { role: 'dm', userId: 'dm' }, ok = (r) => { assert.ok(r.ok, r.error); return r; };
  for (const [sel, what] of [[room('causeway'), { rise: { by: 5, to: -125 } }], [room('ledge'), { rise: { by: 10, to: -120 } }], [picked('1,0', '3,0'), { rise: { by: 5, to: -130 } }], [picked('4,0'), { rise: { by: -5, to: -140 } }]]) {
    const g = newGame(7);
    for (const id of Object.keys(g.entities)) delete g.entities[id];
    ok(apply(g, { type: 'loadMap', map: newMap({ ...structuredClone(cave), name: 'Cave', starts: [{ q: 0, r: 0 }] }) }, DM));
    const lv = levelOf(g.map, sel), before = JSON.stringify(g.map.levels), said = planText(lv, { by: what.rise.by, to: what.rise.to });
    ok(apply(g, waterAction(sel, what), DM));
    assert.equal(g.tides[0].at, lv.start, 'the start the screen shows is where the engine starts the tide');
    assert.equal(JSON.stringify(g.map.levels), before, 'no tile changes when the tide is started');
    let rounds = 0;
    while (g.tides && rounds < 100) { stepTides(g, []); rounds++; }
    assert.match(said, new RegExp(` in ${rounds} rounds? of a fight`), `${said} (the tide took ${rounds})`);
  }
});

// #2210: the cells of a tide just started were lit until Clear. The panel over a page of stand-in elements.
test('Start a tide unlights the chosen cells; a refusal gives them back', async () => {
  const el = () => { const kids = [], n = { value: '', children: kids, dataset: {}, style: {}, listeners: {}, append: (...k) => kids.push(...k), replaceChildren: (...k) => kids.splice(0, kids.length, ...k), setAttribute() {}, addEventListener(t, f) { n.listeners[t] = f; }, querySelector: () => kids.find((k) => typeof k === 'object') ?? null, querySelectorAll: () => [] }; return n; };
  const host = el(), was = globalThis.document;
  globalThis.document = { getElementById: () => host, createElement: el };
  try {
    const { initWater } = await imp('water.js');
    const S = { map: { ...map, regions: [{ id: 'pool', name: 'Pool', level: 'ground', hexes: ['0,0', '1,0'] }] }, tides: [] }, sent = [];
    const WT = initWater({ act: (a) => sent.push(a), toast() {}, getState: () => S, closeMenu() {}, refresh: () => WT.sync(S), tileHex: () => null, dmLevel: () => S.map.levels[0] });
    const all = (n) => [n, ...(n.children ?? []).filter((k) => typeof k === 'object').flatMap(all)], find = (id) => all(host).find((n) => n.id === id);
    WT.sync(S);
    const pick = () => { const r = find('water-region'); r.value = 'pool'; r.onchange(); };
    pick();
    find('water-up').onclick();
    assert.equal(WT.marks().length, 2, 'raise and lower keep the cells chosen, to press again');
    find('water-to').value = '10';
    find('water-tide').onclick();
    assert.equal(find('water-says').style.color, 'inherit', '#2214: what was done is not said in red');
    assert.equal(sent.at(-1).rise.to, 10);
    assert.deepEqual(WT.marks(), []);
    WT.refused('no');
    assert.equal(find('water-says').style.color, '', 'a refusal keeps the red of the style sheet');
    assert.equal(WT.marks().length, 2, 'refused: chosen again');
  } finally { globalThis.document = was; }
});

// ---- the water beside the chosen cells (#2246) ----
// A made-up cove: a row of four stone cells (the causeway) with sea on both sides of it at the same level.
const stone = { t: 'stone' }, sea = (depth = 10, h) => ({ t: 'water', depth, ...(h !== undefined ? { h } : {}) });
const cove = (tiles, extra = {}) => ({ id: 'c', levels: [{ id: 'cave', name: 'Cave', z: -140, tiles }], regions: [], ...extra });
const pick = (cells) => ({ level: 'cave', cells, region: '' });
const sorted = (a) => [...a].sort();

test('hexes: all the water joined to what touches the choice, at its own surface; a hole in the water, two pools not joined, and dry ground are left alone', () => {
  const tiles = { '0,0': stone, '1,0': stone,
    '0,1': sea(), '1,1': sea(), '2,1': sea(), '1,2': stone /* a rock in the water */, '0,2': sea(), '0,3': sea(), '1,3': sea(),
    '6,0': sea(), '7,0': sea(), '5,0': stone };                                       // a second pool that nothing joins to the choice
  const f = waterBeside(cove(tiles), pick(['0,0', '1,0']), -130);
  assert.deepEqual(sorted(f.keys), sorted(['0,1', '1,1', '2,1', '0,2', '0,3', '1,3']));
  assert.deepEqual([f.total, f.surfaces, f.level], [6, [-140], 'cave']);
  assert.equal(f.dry, 1);                                                             // the rock at -140, under a surface of -130
  assert.equal(besideWords(f, { to: -130 }), 'The water beside them (6 cells) stays at -140 ft. 1 cell of dry ground beside it lies lower than -130 ft and would stand dry behind the water.');
  assert.equal(waterBeside(cove(tiles), pick(['0,0', '1,0']), -140).dry, 0);
  assert.equal(besideWords(waterBeside(cove(tiles), pick(['0,0', '1,0'])), {}), 'The water beside them (6 cells) stays at -140 ft.');
});
test('squares: joined side to side, never corner to corner', () => {
  const tiles = { '0,0': stone, '1,0': sea(), '2,1': sea() /* corner to corner with 1,0 */, '0,1': stone, '-1,-1': sea() /* corner of the choice */ };
  assert.deepEqual(waterBeside(cove(tiles, { grid: 'square' }), pick(['0,0']), -130).keys, ['1,0']);
  assert.deepEqual(sorted(waterBeside(cove({ ...tiles, '2,0': sea() }, { grid: 'square' }), pick(['0,0']), -130).keys), ['1,0', '2,0', '2,1']);
});
test('which water counts: left lower when it rises, at the old surface or above the new one when it falls', () => {
  // chosen water at -130; a low pool at -140, a pool at -130 and one above at -120, none joined to another
  const tiles = { '0,0': sea(20, 10), '1,0': sea(10, 0), '-1,0': sea(20, 10), '0,-1': sea(30, 20) };
  const m = cove(tiles), at = (to) => sorted(waterBeside(m, pick(['0,0']), to).keys);
  assert.deepEqual(at(-125), ['-1,0', '1,0']);                      // rising: the low pool and the level one stay behind; the high one is not left lower
  assert.deepEqual(at(-115), ['-1,0', '0,-1', '1,0']);              // rising past the high pool: it is left lower too
  assert.deepEqual(at(-135), ['-1,0']);                             // falling: the water at the old surface is left higher; the low pool is not
  assert.deepEqual(at(-150), ['-1,0', '1,0']);                      // falling below the low pool: it would be left higher as well
  assert.equal(besideWords(waterBeside(m, pick(['0,0']), -125), { to: -125 }), 'The water beside them (2 cells) stays at -140 and -130 ft.');
});
test('nothing beside: nothing is said; once taken in, the count is said, and the dry ground still', () => {
  const m = cove({ '0,0': stone, '1,0': stone });
  assert.equal(besideWords(waterBeside(m, pick(['0,0']), 0), { to: 0 }), '');
  assert.equal(waterBeside(m, { level: null, cells: [], region: '' }, 0), null);
  assert.equal(besideWords(null), '');
  const taken = cove({ '0,0': stone, '1,0': sea(), '2,0': stone });
  assert.equal(besideWords(waterBeside(taken, pick(['0,0', '1,0']), -130), { to: -130, took: 1 }), 'The water beside them is taken in: 1 cell. 1 cell of dry ground beside it lies lower than -130 ft and would stand dry behind the water.');
});
test('the limit of one change: the nearest water that fits, said in words', () => {
  const tiles = { '0,0': stone };
  for (let q = 1; q <= 5200; q++) tiles[`${q},0`] = sea();
  const f = waterBeside(cove(tiles), pick(['0,0']), -130);
  assert.deepEqual([f.keys.length, f.total, f.keys[0], f.keys.at(-1)], [4999, 5200, '1,0', '4999,0']);
  assert.equal(besideWords(f, { to: -130 }), 'The water beside them (5,200 cells) stays at -140 ft. One change takes 5,000 cells at most: the button adds the nearest 4,999 cells of it.');
  const full = waterBeside(cove(tiles), pick([...f.chosen, ...f.keys]), -130);
  assert.equal(full.keys.length, 0);
  assert.match(besideWords(full, { to: -130, took: 4999 }), /^The water beside them \(201 cells\) stays at -140 ft\. No more of it fits/);
});
test('a room with the sea taken in is a change the engine takes, and its tide moves both; its size is under what a hosted table takes', async () => {
  const { apply } = await imp('shared/engine.js'), { newGame } = await imp('shared/scenario.js'), { newMap } = await imp('shared/map.js');
  const tiles = {}; for (let q = 0; q < 12; q++) { tiles[`${q},0`] = { t: 'stone' }; for (let r = 1; r <= 12; r++) tiles[`${q},${r}`] = { t: 'water', depth: 10 }; }
  const g = newGame(7), DM = { role: 'dm', userId: 'dm' };
  for (const id of Object.keys(g.entities)) delete g.entities[id];
  const ok = (r) => { assert.ok(r.ok, r.error); return r; };
  ok(apply(g, { type: 'loadMap', map: newMap({ id: 'w', name: 'W', starts: [{ q: 0, r: 0 }], levels: [{ id: 'cave', name: 'Cave', z: -140, tiles }], regions: [{ id: 'way', name: 'Way', level: 'cave', hexes: Array.from({ length: 12 }, (_, q) => `${q},0`), revealed: true }] }) }, DM));
  const room = { level: null, cells: [], region: 'way' }, f = waterBeside(g.map, room, -130);
  assert.deepEqual([f.chosen.length, f.total, f.dry], [12, 144, 0]);
  const a = waterAction(pick([...f.chosen, ...f.keys]), { surface: -135, rise: { by: 5, to: -130 } });
  assert.ok(Buffer.byteLength(JSON.stringify(a)) < 4 * 1024);
  ok(apply(g, a, DM));
  assert.equal(g.tides[0].cells.length, 156);
  assert.ok(Object.values(g.map.levels[0].tiles).every((t) => t.t === 'water' && g.map.levels[0].z + (t.h ?? 0) === -135));
});
test('a hosted table\'s refusal of too large a change is said with the count; other refusals are the engine\'s words', () => {
  assert.equal(refusalWords('That action is too large.', 1200), '1,200 cells are more than a hosted table takes in one change (a few hundred). Nothing changed: Clear, then choose fewer.');
  assert.equal(refusalWords('The water is already there.', 3), 'The water is already there.');
});

// ---- the low dry ground (#2265): holes left in the risen water ----
test('low dry ground is followed onward from the choice, never through a wall-like tile or ground at or above the surface', () => {
  const tiles = { '0,0': stone, '1,0': sea(),
    '2,0': { t: 'stone', h: -5 }, '3,0': { t: 'stone' }, '4,0': { t: 'grass', h: 5 },      // two ledges, one beyond the other, under -130
    '5,0': { t: 'stone', h: 10 } /* at the surface */, '6,0': stone /* low, but behind it */,
    '-1,0': { t: 'rock' }, '-2,0': stone /* behind the rock */ };
  const f = waterBeside(cove(tiles), pick(['0,0', '1,0']), -130);
  assert.deepEqual([f.low, f.dry, f.wet, f.total], [['2,0', '3,0', '4,0'], 3, true, 0]);
  assert.equal(besideWords(f, { to: -130 }), '3 cells of dry ground beside them lie lower than -130 ft and would stand dry behind the water.');
  assert.deepEqual(waterBeside(cove(tiles), pick(['0,0', '1,0']), -140).low, ['2,0'], 'only what is below the surface asked for');
  assert.deepEqual(waterBeside(cove(tiles), pick(['0,0', '1,0'])).low, [], 'no height typed: none');
  assert.equal(besideWords(waterBeside(cove(tiles), pick(['0,0']), -130), { to: -130 }).startsWith('The water beside them (1 cell)'), true);
  assert.equal(besideWords(waterBeside(cove(tiles), pick(['3,0']), -130), { to: -130 }), '', 'no water chosen, beside or taken in: nothing new shows');
});
test('low ground beyond the water beside is counted with it, and the limit of one change is said', () => {
  const tiles = { '0,0': stone, '1,0': sea(), '2,0': stone };
  const f = waterBeside(cove(tiles), pick(['0,0']), -130);
  assert.deepEqual([f.keys, f.low, f.dry], [['1,0'], ['2,0'], 1]);
  const long = { '0,0': sea() };
  for (let q = 1; q <= 5200; q++) long[`${q},0`] = stone;
  const g = waterBeside(cove(long), pick(['0,0']), -130);
  assert.deepEqual([g.dry, g.low.length, g.low[0], g.low.at(-1)], [5200, 4999, '1,0', '4999,0']);
  assert.equal(besideWords(g, { to: -130 }), '5,200 cells of dry ground beside them lie lower than -130 ft and would stand dry behind the water. One change takes 5,000 cells at most: the button adds the nearest 4,999 cells of that ground.');
  const full = waterBeside(cove(long), pick([...g.chosen, ...g.low]), -130);
  assert.match(besideWords(full, { to: -130, lowTook: 4999 }), /^The low ground is taken in: 4,999 cells\. 201 cells of dry ground beside them .* None of that ground fits/);
});
test('the whole 5,000 cells are under what a hosted table takes of a water change', async () => {
  const { MAX_CELLS } = await imp('shared/tides.js');
  const a = waterAction(pick(Array.from({ length: MAX_CELLS }, (_, i) => `-${1000 + i},-1000`)), { surface: -135, rise: { by: 5, to: -130 } });
  const src = readFileSync(join(here, '../../server/src/tables.js'), 'utf8');
  assert.match(src, /MAX_MAP_ACTION_BYTES = 1024 \* 1024;/);
  assert.match(src, /MAP_ACTIONS = new Set\(\[[^\]]*"water"/);
  assert.ok(Buffer.byteLength(JSON.stringify(a)) < 1024 * 1024);
});

// The two buttons over a page of stand-in elements.
test('the water is taken in, then the low ground; each is one press and Clear lets it all go', async () => {
  const el = () => { const kids = [], n = { value: '', children: kids, dataset: {}, style: {}, listeners: {}, append: (...k) => kids.push(...k), replaceChildren: (...k) => kids.splice(0, kids.length, ...k), setAttribute() {}, addEventListener(t, f) { n.listeners[t] = f; }, querySelector: () => kids.find((k) => typeof k === 'object') ?? null, querySelectorAll: () => [] }; return n; };
  const host = el(), was = globalThis.document;
  globalThis.document = { getElementById: () => host, createElement: el };
  try {
    const { initWater } = await imp('water.js');
    const S = { map: { ...cove({ '0,0': stone, '1,0': sea(), '2,0': stone }), regions: [{ id: 'way', name: 'Way', level: 'cave', hexes: ['0,0'] }] } };
    const WT = initWater({ act() {}, toast() {}, getState: () => S, closeMenu() {}, refresh: () => WT.sync(S), tileHex: () => null, dmLevel: () => S.map.levels[0] });
    const all = (n) => [n, ...(n.children ?? []).filter((k) => typeof k === 'object').flatMap(all)], find = (id) => all(host).find((n) => n.id === id);
    WT.sync(S);
    find('water-to').value = '-130'; find('water-to').oninput();      // typed: never filled over (#2461)
    const r = find('water-region'); r.value = 'way'; r.onchange();
    assert.deepEqual([find('water-take').hidden, find('water-low').hidden], [false, true], 'the water first');
    find('water-take').onclick();
    assert.deepEqual([find('water-take').hidden, find('water-low').hidden, WT.marks().length, find('water-take').textContent], [false, true, 2, 'Take the rest in too']);      // #2272: one button from here on
    find('water-take').onclick();
    assert.deepEqual([find('water-take').hidden, find('water-low').hidden, WT.marks().length], [true, true, 3]);
    assert.equal(find('water-beside').textContent, 'The water beside them is taken in: 1 cell. The low ground is taken in: 1 cell.');
    find('water-clear').onclick();
    assert.deepEqual([WT.marks(), find('water-beside').hidden, find('water-low').hidden], [[], true, true]);
  } finally { globalThis.document = was; }
});

// Point 2 of #2265: the engine floods each cell of a tide when the water reaches its floor and gives it back when it falls, whatever the floors are.
test('a tide on a causeway, its sea and two ledges floods each ledge as the water reaches it and gives it back as it falls', async () => {
  const { apply } = await imp('shared/engine.js'), { newGame } = await imp('shared/scenario.js'), { newMap } = await imp('shared/map.js'), { stepTides } = await imp('shared/tides.js');
  // causeway at -140, the sea beside it (surface -140), a ledge 5 feet up and one 10 feet up beyond it
  const tiles = { '0,0': { t: 'stone' }, '0,1': { t: 'water', depth: 10 }, '1,0': { t: 'stone', h: 5 }, '2,0': { t: 'grass', h: 10 } };
  const g = newGame(7), DM = { role: 'dm', userId: 'dm' }, ok = (r) => { assert.ok(r.ok, r.error); return r; };
  for (const id of Object.keys(g.entities)) delete g.entities[id];
  ok(apply(g, { type: 'loadMap', map: newMap({ id: 'w', name: 'W', starts: [{ q: 0, r: 0 }], levels: [{ id: 'cave', name: 'Cave', z: -140, tiles }] }) }, DM));
  const f = waterBeside(g.map, pick(['0,0']), -125);
  assert.deepEqual([f.keys, f.low], [['0,1'], ['1,0', '2,0']]);
  const cells = [...f.chosen, ...f.keys, ...f.low], now = () => g.map.levels[0].tiles;
  const depths = () => ['0,0', '0,1', '1,0', '2,0'].map((k) => (now()[k].t === 'water' ? now()[k].depth : 0));
  const before = structuredClone(now()), run = () => { const seen = []; while (g.tides) { stepTides(g, []); seen.push(depths()); } return seen; };
  ok(apply(g, waterAction(pick(cells), { rise: { by: 5, to: -125 } }), DM));
  assert.deepEqual(run(), [[5, 15, 0, 0], [10, 20, 5, 0], [15, 25, 10, 5]]);
  ok(apply(g, waterAction(pick(cells), { rise: { by: -5, to: -140 } }), DM));
  assert.deepEqual(run(), [[10, 20, 5, 0], [5, 15, 0, 0], [0, 10, 0, 0]]);
  for (const k of ['0,0', '1,0', '2,0']) assert.deepEqual(now()[k], before[k], `${k} is given back as it was`);
});

test('#2272: after the first press, one takes the low ground and the water beyond it, until nothing joined is left', async () => {
  const { takeRest } = await imp('water.js');
  const map = cove({ '0,0': stone, '1,0': sea(), '2,0': stone, '3,0': sea(), '4,0': stone });
  const one = waterBeside(map, pick(['0,0']), -130);
  const r = takeRest(map, pick([...one.chosen, ...one.keys]), -130);
  assert.deepEqual([r.sel.cells.slice().sort(), r.took, r.lowTook], [['0,0', '1,0', '2,0', '3,0', '4,0'], 1, 2]);
  assert.deepEqual([waterBeside(map, r.sel, -130).keys, waterBeside(map, r.sel, -130).low], [[], []]);
});

test('the form starts from the water that is there (#2461)', () => {
  assert.deepEqual(standingWater(cave).map((b) => [b.surface, b.cells]), [[-140, ['3,0']], [-135, ['4,0']]]);
  assert.equal(startSel(cave), null);
  assert.equal(chooseWords(cave), 'Water stands at -140 and -135 ft: pick one of them with "Pick on the map" or a room by name.');
  assert.deepEqual(formDefaults(cave, picked('4,0')), { surface: -135, to: -130 });
  assert.deepEqual(formDefaults(cave, picked('4,0'), -10), { surface: -135, to: -140 });
  assert.equal(formDefaults(cave, { level: null, cells: [], region: '' }), null);

  const sea = { id: 's', levels: [{ id: 'cave', z: -140, tiles: { '0,0': { t: 'stone' }, '1,0': { t: 'water', depth: 10 }, '2,0': { t: 'water', depth: 5 } } }], regions: [{ id: 'dry', level: 'cave', hexes: ['0,0'] }] };
  assert.deepEqual(startSel(sea), { level: 'cave', cells: ['1,0', '2,0'], region: '', auto: true });
  assert.equal(chooseWords(sea), '');
  assert.deepEqual(formDefaults(sea, startSel(sea)), { surface: -140, to: -135 });
  assert.deepEqual(formDefaults(sea, room('dry')), { surface: -140, to: -135 });

  assert.equal(startSel(map), null);
  assert.equal(formDefaults(map, none), null);
  assert.match(chooseWords(map), /^No water stands on this map/);
});
