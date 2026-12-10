// Polish from the 6 Dec playability rerun (#1390): the Turns list is not rebuilt under a finger, a fight's aim hint names cover only for creatures in the fight,
// and a Shield prompt for a critical hit says it will not turn it. The client imports the rules as ./shared, so the test lays the two side by side in a temporary folder.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, cpSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url)), tmp = mkdtempSync(join(tmpdir(), 'polish1390-'));
cpSync(join(here, '../../rules/src'), join(tmp, 'shared'), { recursive: true });
cpSync(join(here, '..'), tmp, { recursive: true, filter: (p) => !/[\\/](vendor|test)$/.test(p) });
after(() => rmSync(tmp, { recursive: true, force: true }));
const imp = (p) => import(pathToFileURL(join(tmp, p)).href);
const { createTracker, inTheFight } = await imp('tracker.js');
const { critNote, triggerText } = await imp('reactionprompt.js');
const { apply } = await imp('shared/engine.js');
const { newGame } = await imp('shared/scenario.js');

const DM = { role: 'dm', userId: 'dm' };
const later = () => new Promise((r) => setTimeout(r, 10));

// A root with just enough DOM for the tracker: elements that keep their listeners, and a list whose innerHTML writes are counted.
function fakeRoot() {
  const els = {};
  const el = (id) => (els[id] ??= { id, textContent: '', hidden: false, innerHTML: '', scrollTop: 0, value: '', ls: {}, writes: 0, setAttribute() {}, querySelector: () => null, classList: { toggle() {}, contains: () => false },
    addEventListener(t, f) { (this.ls[t] ??= []).push(f); }, fire(t, ev = {}) { for (const f of this.ls[t] ?? []) f(ev); } });
  const list = el('#tr-list');
  let html = '';
  Object.defineProperty(list, 'innerHTML', { get: () => html, set(v) { html = v; list.writes++; } });
  return { root: { hidden: false, classList: { toggle() {}, contains: () => false }, innerHTML: '', querySelector: (sel) => el(sel), addEventListener() {} }, list };
}

test('the Turns list is not rebuilt while a pointer is down on it, and is when the pointer lifts', async () => {
  const S = newGame(3);
  const { root, list } = fakeRoot();
  const tr = createTracker({ root, state: () => S, isDM: () => true, mine: () => false, act() {}, pick() {}, openSheet() {}, toast() {}, link: () => null });
  tr.render();
  const n = list.writes;
  assert.ok(n > 0);
  tr.render(); assert.equal(list.writes, n + 1, 'with nothing held it is drawn each time');
  list.fire('pointerdown');
  tr.render(); tr.render();
  assert.equal(list.writes, n + 1, 'an update that arrives under the finger draws nothing');
  list.fire('pointerup'); list.fire('click', { target: { closest: () => null } });
  assert.equal(list.writes, n + 1, 'the click is dispatched before the list is drawn again');
  await later();
  assert.equal(list.writes, n + 2, 'one redraw once the finger is up, however many updates came');
  tr.render(); assert.equal(list.writes, n + 3, 'and it is drawn as before afterwards');
});

test('a cancelled pointer lets the list be drawn again; with no update waiting nothing is drawn', async () => {
  const S = newGame(3);
  const { root, list } = fakeRoot();
  const tr = createTracker({ root, state: () => S, isDM: () => true, mine: () => false, act() {}, pick() {}, openSheet() {}, toast() {}, link: () => null });
  tr.render();
  const n = list.writes;
  list.fire('pointerdown'); list.fire('pointercancel'); await later();
  assert.equal(list.writes, n, 'no update came: no redraw');
  list.fire('pointerdown'); tr.render(); list.fire('pointercancel'); await later();
  assert.equal(list.writes, n + 1);
});

test('in a fight an aim names only the creatures in it; outside one it names them all', () => {
  const s = newGame(7);
  const ids = Object.keys(s.entities);
  assert.deepEqual(inTheFight(s, ids), ids, 'no fight: everyone');
  const foe = Object.values(s.entities).find((e) => e.side === 'foe');
  const r = apply(s, { type: 'startEncounter', center: s.entities.fighter.pos }, DM); assert.ok(r.ok, r.error);
  const inside = new Set(s.encounter.order.map((o) => o.id)), outside = ids.filter((i) => !inside.has(i));
  assert.ok(outside.length > 0 && inside.size > 0, 'the valley has creatures on both sides of the line');
  assert.deepEqual(inTheFight(s, ids), ids.filter((i) => inside.has(i)));
});

test('Shield against a critical hit says it will not turn the hit; against an ordinary hit it says nothing', () => {
  const shield = { reaction: 'shield', name: 'Shield', ac: 5 };
  assert.match(critNote(shield, { trigger: 'hit', crit: true }), /will not turn this hit/);
  assert.match(critNote(shield, { trigger: 'hit', crit: true }), /still lasts/);
  assert.equal(critNote(shield, { trigger: 'hit', total: 15, ac: 14 }), '');
  assert.equal(critNote({ reaction: 'parry', name: 'Parry' }, { trigger: 'hit', crit: true }), '', 'an option that adds nothing to Armor Class is not touched');
  assert.equal(critNote(shield, { trigger: 'ownHit', crit: true }), '', 'only a hit on the creature');
  assert.match(triggerText({ trigger: 'hit', crit: true }, null), /critical hit/);
});

// #1582: the log says when a Short Rest begins (it stays open for Hit Point Dice) and when it is finished (at once, or when it closes).
test('the log says a Short Rest that stays open begins and closing it finishes it; one over at once, and a Long Rest, finish as told', async () => {
  const { restLine } = await imp('logview.js');
  assert.equal(restLine({ type: 'rest', short: true, open: true }), 'The party begins a Short Rest.');
  assert.equal(restLine({ type: 'rest', short: true, done: true }), 'The party finishes a Short Rest.');
  assert.equal(restLine({ type: 'rest', short: true }), 'The party finishes a Short Rest.');
  assert.equal(restLine({ type: 'rest' }), 'The party finishes a Long Rest.');
  assert.equal(restLine({ type: 'time', minutes: 5 }), null);
  // and the events the engine sends read in that order
  const s = newGame(3), lines = [];
  for (const a of [{ type: 'shortRest', open: true }, { type: 'closeRest' }, { type: 'shortRest' }]) { const r = apply(s, a, DM); assert.ok(r.ok, r.error); for (const e of r.events) lines.push(restLine(e)); }
  assert.deepEqual(lines.filter(Boolean), ['The party begins a Short Rest.', 'The party finishes a Short Rest.', 'The party finishes a Short Rest.']);
});
