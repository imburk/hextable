// #1922: the object card closes when its hero is moved by anyone but the card's own walk, or another hero is selected. A small stand-in for the page (the card needs `document` and `addEventListener`).
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, cpSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url)), tmp = mkdtempSync(join(tmpdir(), 'objectcard-'));
cpSync(join(here, '../../rules/src'), join(tmp, 'shared'), { recursive: true });
cpSync(join(here, '..'), tmp, { recursive: true, filter: (p) => !/[\\/](vendor|test)$/.test(p) });
after(() => rmSync(tmp, { recursive: true, force: true }));
const mkHost = () => (document.last = { hidden: true, style: {}, offsetWidth: 100, offsetHeight: 50, setAttribute() {}, addEventListener() {}, replaceChildren() {}, innerHTML: '' });
globalThis.document = { createElement: mkHost, body: { append() {} } };
globalThis.addEventListener = () => {}; globalThis.innerWidth = 400; globalThis.innerHeight = 800;
globalThis.requestAnimationFrame = () => 0; globalThis.cancelAnimationFrame = () => {};
const { initObjectCard } = await import(pathToFileURL(join(tmp, 'objectcard.js')));
const { newGame } = await import(pathToFileURL(join(tmp, 'shared/scenario.js')));
const { moveOptions } = await import(pathToFileURL(join(tmp, 'shared/engine.js')));
const { farUseRows } = await import(pathToFileURL(join(tmp, 'objectuse.js')));

function setup(options, question = () => null, ttl = 6000, acts = [], toasts = [], changes = []) {
  const S = newGame(7), pcs = Object.values(S.entities).filter((x) => x.kind === 'pc'), e = pcs[0], level = S.map.levels[0];
  S.map.objects = [{ id: 'lever', def: 'lever', level: level.id, at: { ...e.pos, q: e.pos.q + 1 }, state: 'up' }];
  level.tiles[`${e.pos.q + 1},${e.pos.r}`] ??= { t: 'grass', h: 0 };
  S.encounter = null;
  let sel = e.id;
  const card = initObjectCard({ state: () => S, selected: () => sel, mine: () => true, act: (a) => acts.push(a), toast: (m) => toasts.push(m), armChanged: () => changes.push(Date.now()), skipping: () => false, options: options ?? ((x) => moveOptions(S, x)), provokes: () => [], drop: () => null,
    question, ttl, gate: () => null, screen: () => ({ x: 100, y: 300 }), moved() {}, retap() {} });
  const open = () => card.tap({ at: [100, 300] }, { hex: { ...S.map.objects[0].at } }, null);
  return { S, e, pcs, card, open, host: () => document.last, select: (id) => { sel = id; } };
}

test('an open card stays while nothing moves, and closes when the hero is moved by someone else', () => {
  const { S, e, card, open } = setup();
  assert.equal(open(), true); assert.equal(card.open(), true);
  card.updated(S, []); assert.equal(card.open(), true);
  e.pos = { ...e.pos, q: e.pos.q - 2 };
  card.updated(S, []); assert.equal(card.open(), false);
});

test('an open card closes when another hero is selected', () => {
  const { S, pcs, card, open, select } = setup();
  assert.equal(open(), true);
  select(pcs[1]?.id ?? 'nobody');
  card.updated(S, []); assert.equal(card.open(), false);
});

test('#1922: when no walk reaches the object every use on the card is greyed with the reason', () => {
  const { S, e, host, open } = setup(() => new Map());
  S.map.objects[0].at = { q: e.pos.q + 3, r: e.pos.r }; S.map.levels[0].tiles[`${e.pos.q + 3},${e.pos.r}`] ??= { t: 'grass', h: 0 };
  assert.equal(open(), true);
  const html = host().innerHTML;
  assert.match(html, /aria-disabled="true"/); assert.doesNotMatch(html, /aria-disabled="false"/);
  assert.match(html, /data-why="There is no way to the lever\./);
});

test('#1926: a row whose press only asked shows it waits for the second tap, until the ask lapses or the card changes; the second tap goes', async () => {
  const acts = [], { S, e, card, open, host } = setup(undefined, () => 'Player Two plays Zaarth. Tap again to move them.', 150, acts);
  S.map.objects[0].at = { q: e.pos.q + 3, r: e.pos.r }; S.map.levels[0].tiles[`${e.pos.q + 3},${e.pos.r}`] ??= { t: 'grass', h: 0 };
  assert.equal(open(), true);
  assert.doesNotMatch(host().innerHTML, /armed/);
  assert.equal(card.go(e, 'lever', 'pull'), 'asked');
  assert.equal(acts.length, 0);
  assert.match(host().innerHTML, /uc-use armed[^>]*data-armed="true"[^>]*><span>Tap again: Player Two plays Zaarth\.<\/span>/);
  card.updated(S, []); assert.match(host().innerHTML, /data-armed="true"/);       // a redraw keeps it
  assert.equal(card.go(e, 'lever', 'pull'), 'sent'); assert.equal(acts.at(-1).type, 'move');
  card.updated(S, []);
  assert.doesNotMatch(host().innerHTML, /data-armed/);
  // lapses
  card.refused(); acts.length = 0;
  assert.equal(card.go(e, 'lever', 'pull'), 'asked'); assert.match(host().innerHTML, /data-armed/);
  await new Promise((r) => setTimeout(r, 250));
  assert.doesNotMatch(host().innerHTML, /data-armed/);
  // a new tap on the map changes the card
  assert.equal(card.go(e, 'lever', 'pull'), 'asked'); assert.match(host().innerHTML, /data-armed/);
  open(); assert.doesNotMatch(host().innerHTML, /data-armed/);
  card.close();
});

test('#1926: a hero the viewer plays asks nothing, and the row is never armed', () => {
  const acts = [], { S, e, card, open, host } = setup(undefined, () => '', 6000, acts);
  S.map.objects[0].at = { q: e.pos.q + 3, r: e.pos.r }; S.map.levels[0].tiles[`${e.pos.q + 3},${e.pos.r}`] ??= { t: 'grass', h: 0 };
  open(); assert.equal(card.go(e, 'lever', 'pull'), 'sent'); assert.doesNotMatch(host().innerHTML, /armed/);
});

test('#1939: a press on the Use list row that only asked arms that row with the card\'s words, the toast reads "Tap again: <player> plays <hero>.", the second press goes, and the row is plain again when it lapses', async () => {
  const acts = [], toasts = [], changes = [], { S, e, card } = setup(undefined, () => 'Player Two plays Zaarth. Tap again to move them.', 150, acts, toasts, changes);
  S.map.objects[0].at = { q: e.pos.q + 3, r: e.pos.r }; S.map.levels[0].tiles[`${e.pos.q + 3},${e.pos.r}`] ??= { t: 'grass', h: 0 };
  const row = () => farUseRows(S, e).find((r) => r.id === 'usefar:lever:pull');
  assert.equal(row().armed, undefined);
  assert.equal(card.go(e, 'lever', 'pull'), 'asked');       // the Use list's press: no card is open
  assert.equal(acts.length, 0); assert.deepEqual(toasts, ['Tap again: Player Two plays Zaarth.']);
  assert.equal(row().armed, true); assert.equal(row().label, 'Tap again: Player Two plays Zaarth.'); assert.equal(changes.length, 1, 'the page is told to draw the list again');
  assert.equal(card.go(e, 'lever', 'pull'), 'sent'); assert.equal(acts.at(-1).type, 'move');
  assert.equal(row().armed, undefined, 'sent: no longer waiting');
  card.refused(); toasts.length = 0;
  assert.equal(card.go(e, 'lever', 'pull'), 'asked'); assert.equal(row().armed, true);
  await new Promise((r) => setTimeout(r, 250));
  assert.equal(row().armed, undefined, 'lapsed'); assert.ok(changes.length >= 4, 'and the page is told again');
  assert.equal(card.go(e, 'lever', null), 'asked'); assert.equal(toasts.at(-1), 'Player Two plays Zaarth. Tap again to move them.', 'a walk with no use keeps its words');
  card.close();
});
