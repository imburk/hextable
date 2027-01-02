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

function setup(options, question = () => null, ttl = 6000, acts = [], toasts = [], changes = [], skip = () => false) {
  const S = newGame(7), pcs = Object.values(S.entities).filter((x) => x.kind === 'pc'), e = pcs[0], level = S.map.levels[0];
  S.map.objects = [{ id: 'lever', def: 'lever', level: level.id, at: { ...e.pos, q: e.pos.q + 1 }, state: 'up' }];
  level.tiles[`${e.pos.q + 1},${e.pos.r}`] ??= { t: 'grass', h: 0 };
  S.encounter = null;
  let sel = e.id;
  const card = initObjectCard({ state: () => S, selected: () => sel, mine: () => true, act: (a) => acts.push(a), toast: (m) => toasts.push(m), armChanged: () => changes.push(Date.now()), skipping: () => skip(), options: options ?? ((x) => moveOptions(S, x)), provokes: () => [], drop: () => null,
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

// #1955 (HALL2): the second press of a walk-first row never goes quiet.
const far = (S, e) => { S.map.objects[0].at = { q: e.pos.q + 3, r: e.pos.r }; S.map.levels[0].tiles[`${e.pos.q + 3},${e.pos.r}`] ??= { t: 'grass', h: 0 }; };
const THEIRS = 'Player Two plays Zaarth. Tap again to move them.';

test('#1955: the second press goes although a state update between the presses moved the hero (the cheapest cell is another): the question is the same', () => {
  const acts = [], toasts = [], { S, e, card } = setup(undefined, () => THEIRS, 6000, acts, toasts);
  far(S, e);
  assert.equal(card.go(e, 'lever', 'pull'), 'asked');
  const first = acts.length;
  e.pos = { ...e.pos, q: e.pos.q + 6 }; S.map.levels[0].tiles[`${e.pos.q},${e.pos.r}`] ??= { t: 'grass', h: 0 };       // the other phone moved the hero to the far side of the lever: the cheapest cell to reach it from is another
  card.updated(S, [{ type: 'moved', id: e.id }]);
  assert.equal(card.go(e, 'lever', 'pull'), 'sent', 'asked once, not again'); assert.equal(acts.length, first + 1); assert.equal(acts.at(-1).type, 'move'); assert.ok(acts.at(-1).to.q > S.map.objects[0].at.q, 'and it walked from the new side');
  card.close();
});

test('#1955: a press that only skipped the beats says so and keeps the ask, so the press again goes', () => {
  let busy = false; const acts = [], toasts = [], { S, e, card } = setup(undefined, () => THEIRS, 6000, acts, toasts, [], () => busy);
  far(S, e);
  assert.equal(card.go(e, 'lever', 'pull'), 'asked'); toasts.length = 0;
  busy = true; assert.equal(card.go(e, 'lever', 'pull'), 'refused'); assert.equal(acts.length, 0);
  assert.match(toasts.at(-1), /only skipped what was playing\. Press again/);
  busy = false; assert.equal(card.go(e, 'lever', 'pull'), 'sent'); assert.equal(acts.at(-1).type, 'move');
  card.close();
});

test('#1955: a use whose walk did not move the hero says why (the move echoed with the hero still where it was)', () => {
  const acts = [], toasts = [], { S, e, card } = setup(undefined, () => '', 6000, acts, toasts);
  far(S, e);
  assert.equal(card.go(e, 'lever', 'pull'), 'sent'); assert.equal(acts.at(-1).type, 'move');
  card.updated(S, [{ type: 'moved', id: e.id }]);       // the hero is where it was
  assert.deepEqual(toasts, [`${e.name} did not move, so the lever was not used.`]);
  card.close();
});

test('#1955: the use after the walk is sent although beats are still playing (they are skipped first, not the use)', async () => {
  let busy = false; const acts = [], { S, e, card } = setup(undefined, () => '', 6000, acts, [], [], () => { const was = busy; busy = false; return was; });
  far(S, e);
  assert.equal(card.go(e, 'lever', 'pull'), 'sent');
  const to = acts.at(-1).to; e.pos = { ...e.pos, q: to.q, r: to.r, z: to.z ?? 0 };
  busy = true; card.updated(S, [{ type: 'moved', id: e.id }]); await Promise.resolve();
  assert.equal(acts.at(-1).type, 'use', 'the use went'); assert.equal(busy, false, 'after the beats were skipped');
  card.close();
});

// #2453: a figure hid a lever behind it: the tap selected the creature and the lever could not be reached.
test('a tap on a figure that stands over a lever offers the lever beside the creature', () => {
  const S = newGame(7), [e, mate] = Object.values(S.entities).filter((x) => x.kind === 'pc'), level = S.map.levels[0];
  S.encounter = null;
  S.map.objects = [{ id: 'lever', def: 'lever', level: level.id, at: { ...e.pos, q: e.pos.q + 1 }, state: 'up' }];
  level.tiles[`${e.pos.q + 1},${e.pos.r}`] ??= { t: 'grass', h: 0 };
  let sel = e.id, spot = { x: 100, y: 280 };
  const card = initObjectCard({ state: () => S, selected: () => sel, mine: () => true, act() {}, toast() {}, armChanged() {}, skipping: () => false, options: (x) => moveOptions(S, x), provokes: () => [], drop: () => null,
    question: () => null, gate: () => null, screen: () => spot, moved() {}, retap() {}, body: () => ({ x: 100, y: 320, head: { x: 100, y: 240 }, r: 22 }) });
  const tap = (who, at = [100, 300]) => card.tap({ at, pointer: 'touch' }, { hex: { ...who.pos } }, who);
  assert.equal(tap(e), true, 'the selected hero\'s own figure');
  assert.match(document.last.innerHTML, /Which did you mean\?[\s\S]*data-hero[\s\S]*Lever/);
  card.close();
  assert.equal(tap(mate), true, 'another hero\'s figure');
  assert.match(document.last.innerHTML, new RegExp(`data-hero><span>${mate.name}</span><small>the creature`));
  card.close();
  assert.equal(tap(mate, [100, 200]), false, 'a tap on the name over it is the creature\'s');
  spot = { x: 100, y: 360 };
  assert.equal(tap(mate), false, 'a lever that shows in front of the figure: the tap is the creature\'s');
});
