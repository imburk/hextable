// water.js is pure in its helpers but imports the rules as ./shared (where the build puts them), so the test lays the two side by side in a temporary folder, as heights.test.js does.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, cpSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url)), tmp = mkdtempSync(join(tmpdir(), 'water-'));
cpSync(join(here, '../../rules/src'), join(tmp, 'shared'), { recursive: true });
cpSync(join(here, '..', 'water.js'), join(tmp, 'water.js'));
writeFileSync(join(tmp, 'package.json'), '{"type":"module"}');
after(() => rmSync(tmp, { recursive: true, force: true }));
const imp = (f) => import(pathToFileURL(join(tmp, f)).href);
const { levelAt, toggle, feetOf, where, waterAction, stopAction, tideText, tideRows, levelOf, levelText, planText } = await imp('water.js');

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
