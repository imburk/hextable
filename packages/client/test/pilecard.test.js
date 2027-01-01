// #2410: the card at a pile of things on the ground. Its rows are the sheet's own (`groundRows`), in reach and read from beside the pile when out of it; a pile the viewer was sent nothing of has no card; in a
// fight a thing costs what it costs on the sheet. A small stand-in for the page, as objectcard.test.js has (the click handler is kept, so a button can be pressed).
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, cpSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url)), tmp = mkdtempSync(join(tmpdir(), 'pilecard-'));
cpSync(join(here, '../../rules/src'), join(tmp, 'shared'), { recursive: true });
cpSync(join(here, '..'), tmp, { recursive: true, filter: (p) => !/[\\/](vendor|test)$/.test(p) });
after(() => rmSync(tmp, { recursive: true, force: true }));
let click = null;
const mkHost = () => (document.last = { hidden: true, style: {}, offsetWidth: 100, offsetHeight: 50, setAttribute() {}, addEventListener(type, fn) { if (type === 'click') click = fn; }, replaceChildren() {}, innerHTML: '' });
globalThis.document = { createElement: mkHost, body: { append() {} }, getElementById: () => null };
globalThis.addEventListener = () => {}; globalThis.innerWidth = 400; globalThis.innerHeight = 800;
globalThis.requestAnimationFrame = () => 0; globalThis.cancelAnimationFrame = () => {};
const imp = (f) => import(pathToFileURL(join(tmp, f)));
const { initObjectCard } = await imp('objectcard.js');
const { handRows } = await imp('actionpanel.js');
const { groundRows, pileRow, objectsTapped, reachPlan, farUseRows } = await imp('objectuse.js');
const { newGame } = await imp('shared/scenario.js');
const { apply, moveOptions } = await imp('shared/engine.js');
const { view } = await imp('shared/view.js');

const ROPE = { id: 'c1', name: 'Rope' }, BELL = { id: 'c2', name: 'Bell' };
// A PC in the valley with a pile `n` hexes east of it.
function world(n, { contents = [ROPE, BELL], by } = {}) {
  const S = newGame(7), e = Object.values(S.entities).find((x) => x.kind === 'pc'), level = S.map.levels[0];
  S.map.objects = [{ id: 'heap', def: 'pile', level: level.id, at: { q: e.pos.q + n, r: e.pos.r }, state: 'lying', contents: structuredClone(contents), ...(by ? { by } : {}) }];
  level.tiles[`${e.pos.q + n},${e.pos.r}`] ??= { t: 'grass', h: 0 };
  S.encounter = null;
  return { S, e, at: S.map.objects[0].at };
}
function cardFor(S, e, { dm = false } = {}) {
  const acts = [], toasts = [], retaps = [];
  const card = initObjectCard({ state: () => S, selected: () => e.id, mine: () => true, act: (a) => acts.push(a), toast: (m) => toasts.push(m), armChanged: () => {}, skipping: () => false, options: (x) => moveOptions(S, x), provokes: () => [], drop: () => null,
    question: () => null, gate: () => null, screen: () => ({ x: 100, y: 300 }), moved() {}, retap: (raw) => retaps.push(raw), isDM: () => dm });
  const tap = () => card.tap({ at: [100, 300], pointer: 'mouse' }, { hex: { ...S.map.objects[0].at } }, null);
  const press = (data, off = false) => {
    const has = (k) => k === `data-${Object.keys(data)[0]}`;
    click({ target: { closest: () => ({ hasAttribute: has, getAttribute: () => (off ? 'true' : 'false'), dataset: data }) } });
  };
  return { card, tap, press, acts, toasts, retaps, html: () => document.last.innerHTML };
}

test('in reach the card has a line for each thing and Take all: the sheet\'s own row, and its actions', () => {
  const { S, e } = world(1);
  const sheet = handRows(S, e).ground[0], { here: near, ...row } = pileRow(S, e, 'heap');
  assert.equal(near, true); assert.deepEqual(row, sheet);
  const c = cardFor(S, e);
  assert.equal(c.tap(), true);
  assert.match(c.html(), /<b>Items on the ground<\/b>/);
  assert.match(c.html(), /<span>Rope<\/span>[^]*aria-label="Pick up Rope"[^]*<span>Bell<\/span>[^]*Take all/);
  assert.doesNotMatch(c.html(), /Walk there first|Make a package/);
  c.press({ verb: 'pick:heap:c2' });
  assert.deepEqual(c.acts.at(-1), { type: 'pickUp', actor: e.id, object: 'heap', item: 'c2' });
  assert.equal(c.card.open(), true, 'the card stays for the next thing');
  c.press({ verb: 'pick:heap' });
  assert.deepEqual(c.acts.at(-1), { type: 'pickUp', actor: e.id, object: 'heap' });
  S.map.objects = []; c.card.updated(S, []); assert.equal(c.card.open(), false, 'an emptied pile closes its card');
});

test('out of reach the card names the things, says the walk, and a Pick up walks there and then picks up', async () => {
  const { S, e } = world(3);
  assert.deepEqual(handRows(S, e).ground, [], 'the sheet offers nothing from here');
  assert.equal(pileRow(S, e, 'heap').here, false);
  assert.deepEqual(farUseRows(S, e), [], 'a pile is not in the Use list');
  const c = cardFor(S, e);
  assert.equal(c.tap(), true);
  assert.match(c.html(), /Items on the ground[^]*Rope[^]*walk \d+ ft first[^]*Walk there first[^]*Move onto it/);
  c.press({ verb: 'pick:heap:c1' });
  assert.equal(c.acts.at(-1).type, 'move'); assert.equal(c.card.open(), false);
  e.pos = { ...c.acts.at(-1).to };
  c.card.updated(S, [{ type: 'moved', id: e.id }]);
  await new Promise((r) => setTimeout(r, 0));
  assert.deepEqual(c.acts.at(-1), { type: 'pickUp', actor: e.id, object: 'heap', item: 'c1' });
  assert.deepEqual(c.toasts, []);
});

test('a walk that ends with nothing left to pick up says so', () => {
  const { S, e } = world(3), c = cardFor(S, e);
  c.tap(); c.press({ verb: 'pick:heap:c1' });
  e.pos = { ...c.acts.at(-1).to }; S.map.objects = [];
  c.card.updated(S, [{ type: 'moved', id: e.id }]);
  assert.deepEqual(c.toasts, [`${e.name} reached the pile, but there is nothing to do there now.`]);
});

test('"Move onto it" is the ordinary tap on the pile\'s cell', () => {
  const { S, e } = world(3), c = cardFor(S, e);
  c.tap(); c.press({ onto: '' });
  assert.equal(c.retaps.length, 1); assert.equal(c.card.open(), false); assert.deepEqual(c.acts, []);
});

test('no way to a pile is said of "the pile", and nothing is sent', () => {
  const { S, e } = world(3);
  assert.equal(reachPlan(S, e, 'heap', new Map()).words, 'There is no way to the pile.');
});

test('the DM\'s card marks a pile dropped unseen and offers a package of it', () => {
  const { S, e } = world(1, { by: 'goblin' });
  const c = cardFor(S, e, { dm: true });
  assert.equal(c.tap(), true);
  assert.match(c.html(), /Not seen by the players[^]*Make a package of this/);
  c.press({ make: '' });
  assert.deepEqual(c.acts.at(-1), { type: 'openShop', kind: 'loot', pile: 'heap' });
  assert.equal(apply(S, c.acts.at(-1), { role: 'dm' }).error, undefined, 'the engine takes it');
});

test('a pile a player is not sent answers his tap as bare ground does', () => {
  for (const n of [1, 3]) {
    const { S, e, at } = world(n, { by: 'goblin' });
    e.owner = 'u1';
    const seen = view(S, { role: 'player', userId: 'u1' }), he = seen.entities[e.id];
    assert.equal(seen.map.objects.some((o) => o.id === 'heap'), false, 'not sent');
    assert.equal(pileRow(seen, he, 'heap'), null);
    const tap = { hex: { q: at.q, r: at.r }, at: [0, 0] };
    assert.deepEqual(objectsTapped(seen, he, tap), objectsTapped({ ...seen, map: { ...seen.map, objects: [] } }, he, tap));
    assert.equal(cardFor(seen, he).card.tap({ at: [0, 0], pointer: 'mouse' }, { hex: at }, null), false);
    // and from a state that holds it all, a player's rows leave it out
    assert.equal(pileRow(S, e, 'heap'), null);
    assert.deepEqual(groundRows(S, e), []);
  }
});

test('a pile sent without its things (remembered, out of view) has no card', () => {
  const { S, e } = world(3);
  delete S.map.objects[0].contents;
  assert.equal(pileRow(S, e, 'heap'), null);
  assert.equal(cardFor(S, e).tap(), false);
});

test('in a fight each thing is an interaction: no Take all, the sheet\'s cost, and its reason when it cannot be done', () => {
  const { S, e } = world(1);
  const goblin = Object.values(S.entities).find((x) => x.side === 'foe');
  goblin.pos = { q: e.pos.q, r: e.pos.r + 2, z: e.pos.z };
  assert.equal(apply(S, { type: 'startEncounter', center: e.pos, radius: 14 }, { role: 'dm' }).error, undefined);
  const T = S;
  T.encounter.turn = T.encounter.order.findIndex((x) => (x.id ?? x) === e.id);
  const c = cardFor(T, T.entities[e.id]);
  assert.equal(c.tap(), true);
  assert.doesNotMatch(c.html(), /Take all/);
  assert.match(c.html(), /Free: the first thing you handle this turn\./);
  assert.equal(apply(T, { type: 'pickUp', actor: e.id, object: 'heap', item: 'c1' }, { role: 'dm' }).error, undefined);
  const c2 = cardFor(T, T.entities[e.id]); c2.tap();
  assert.match(c2.html(), /Uses your action\./);
  T.encounter.turn = (T.encounter.turn + 1) % T.encounter.order.length;
  const why = handRows(T, T.entities[e.id]).ground[0].why, c3 = cardFor(T, T.entities[e.id]);
  assert.ok(why, 'not this hero\'s turn');
  c3.tap();
  assert.match(c3.html(), /aria-disabled="true"/); assert.doesNotMatch(c3.html(), /aria-disabled="false"/);
  assert.equal(pileRow(T, T.entities[e.id], 'heap').why, why);
});
