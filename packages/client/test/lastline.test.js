// The last-thing line's choice (docs/specs/player-screen.md, Decision 5; #1949): which event, whether it names one of mine, the muted case of another's turn, and when it is hidden.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, cpSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url)), tmp = mkdtempSync(join(tmpdir(), 'lastline-'));
cpSync(join(here, '../../rules/src'), join(tmp, 'shared'), { recursive: true });
cpSync(join(here, '..'), tmp, { recursive: true, filter: (p) => !/[\\/](vendor|test)$/.test(p) });
after(() => rmSync(tmp, { recursive: true, force: true }));
const LL = await import(pathToFileURL(join(tmp, 'lastline.js')));
const LV = await import(pathToFileURL(join(tmp, 'logview.js')));

const MINE = new Set(['wren', 'pip']);
const owns = (id) => MINE.has(id);
let clock = 1000;
const feed = (st, ev, text = `${ev.type}!`, o = {}) => LL.feed(st, ev, text === null ? null : [text, o.cls ?? ''], { owns, now: o.now ?? (clock += 10), entry: o.entry ?? { text } });
const shows = (st, o = {}) => LL.choose(st, { now: clock, ...o });

test('idsOf names the creatures an event is about, subject and object, and nobody for a thing', () => {
  assert.deepEqual(LL.idsOf({ type: 'attack', actor: 'gob', target: 'wren' }).sort(), ['gob', 'wren']);
  assert.deepEqual(LL.idsOf({ type: 'attack', actor: null, target: 'wren', name: 'Trap' }), ['wren']);
  assert.deepEqual(LL.idsOf({ type: 'commanded', by: 'wren', ids: ['a', 'b'] }), ['wren', 'a', 'b']);
  assert.deepEqual(LL.idsOf({ type: 'time' }), []);
});

test('exploring: the newest line that names one of mine, as subject or object, and others pass by', () => {
  const st = LL.create();
  assert.equal(shows(st), null);
  feed(st, { type: 'damage', target: 'wren' }, 'Wren takes 3 fire damage.', { cls: 'bad' });
  assert.deepEqual({ ...shows(st), entry: undefined }, { text: 'Wren takes 3 fire damage.', cls: 'bad', muted: false, entry: undefined });
  feed(st, { type: 'damage', target: 'gob' }, 'Goblin takes 3 fire damage.');
  assert.equal(shows(st).text, 'Wren takes 3 fire damage.', 'a line about a foe does not replace it');
  feed(st, { type: 'cast', actor: 'wren', name: 'Fire Bolt' }, 'Wren casts Fire Bolt.');
  assert.equal(shows(st).text, 'Wren casts Fire Bolt.', 'as subject');
  feed(st, { type: 'attack', actor: 'gob', target: 'pip' }, 'Goblin attacks Pip. Hit.');
  assert.equal(shows(st).text, 'Goblin attacks Pip. Hit.', 'as object, and any of my creatures');
});

test('the line is the log\'s words and nothing else: an event with no line, or not a thing that happened, never shows', () => {
  const st = LL.create();
  feed(st, { type: 'damage', target: 'wren' }, null);
  feed(st, { type: 'say', id: 'wren' }, 'Wren: "hello"');
  feed(st, { type: 'marchingOrder', ids: ['wren'] }, 'Marching order: Wren.');
  feed(st, { type: 'follow', id: 'wren', leader: 'pip' }, 'Wren follows Pip.');
  assert.equal(shows(st), null);
  feed(st, { type: 'damage', target: 'wren' }, '');
  assert.equal(shows(st), null, 'empty words');
});

test('exploring: it goes after a minute with nothing new, and says when', () => {
  const st = LL.create();
  feed(st, { type: 'heal', target: 'wren' }, 'Wren regains 4 Hit Points.', { now: 5000 });
  assert.equal(LL.choose(st, { now: 5000 + LL.QUIET_MS - 1 }).text, 'Wren regains 4 Hit Points.');
  assert.equal(LL.expiry(st, 5000 + 10000), LL.QUIET_MS - 10000);
  assert.equal(LL.choose(st, { now: 5000 + LL.QUIET_MS }), null);
  assert.equal(LL.expiry(st, 5000 + LL.QUIET_MS), null);
});

function fight(st) {
  feed(st, { type: 'encounterStart', order: [] });
  feed(st, { type: 'turn', id: 'wren', round: 1 });
}

test('a fight: on my turn my last line, with no minute to run out', () => {
  const st = LL.create();
  feed(st, { type: 'damage', target: 'wren' }, 'Wren takes 2.', { now: 0 });
  fight(st);
  assert.equal(shows(st), null, 'a fight starts afresh: nothing has happened to me in it yet');
  feed(st, { type: 'cast', actor: 'wren' }, 'Wren casts Magic Missile.', { now: 0 });
  assert.equal(LL.choose(st, { now: 10 * LL.QUIET_MS }).text, 'Wren casts Magic Missile.');
  assert.equal(LL.expiry(st, 10 * LL.QUIET_MS), null);
});

test('a fight: on another\'s turn with nothing new about me since my turn, the newest line of the fight, muted', () => {
  const st = LL.create();
  fight(st);
  feed(st, { type: 'cast', actor: 'wren' }, 'Wren casts Magic Missile.');
  feed(st, { type: 'damage', target: 'gob' }, 'Goblin takes 8 force damage.');
  feed(st, { type: 'turn', id: 'gob', round: 1 });
  let s = shows(st);
  assert.equal(s.muted, true);
  assert.equal(s.text, 'Goblin takes 8 force damage.');
  feed(st, { type: 'attack', actor: 'gob', target: 'orc' }, 'Goblin attacks Orc. Miss.');
  assert.deepEqual([shows(st).text, shows(st).muted], ['Goblin attacks Orc. Miss.', true], 'it follows the fight');
  feed(st, { type: 'attack', actor: 'gob', target: 'wren' }, 'Goblin attacks Wren. Hit.');
  assert.deepEqual([shows(st).text, shows(st).muted], ['Goblin attacks Wren. Hit.', false], 'something happened to me: my line, not muted');
  feed(st, { type: 'attack', actor: 'orc', target: 'gob' }, 'Orc attacks Goblin. Hit.');
  assert.deepEqual([shows(st).text, shows(st).muted], ['Goblin attacks Wren. Hit.', false], 'and it stays until the next about me');
  feed(st, { type: 'turn', id: 'pip', round: 1 });
  assert.equal(shows(st).muted, false, 'on another of my creatures\' turn it is mine, not muted');
  feed(st, { type: 'turn', id: 'orc', round: 1 });
  assert.deepEqual([shows(st).text, shows(st).muted], ['Orc attacks Goblin. Hit.', true], 'my turn over again: nothing about me since it');
  feed(st, { type: 'turn', id: 'wren', round: 2 });
  assert.deepEqual([shows(st).text, shows(st).muted], ['Goblin attacks Wren. Hit.', false]);
});

test('a fight begun with nothing about me yet: the newest line of the fight, muted, on another\'s turn', () => {
  const st = LL.create();
  feed(st, { type: 'encounterStart', order: [] });
  feed(st, { type: 'turn', id: 'gob', round: 1 });
  assert.equal(shows(st), null, 'no line yet to show');
  feed(st, { type: 'attack', actor: 'gob', target: 'orc' }, 'Goblin attacks Orc. Hit.');
  assert.deepEqual([shows(st).text, shows(st).muted], ['Goblin attacks Orc. Hit.', true]);
  feed(st, { type: 'turn', id: 'someone', someone: true, round: 1 });
  assert.equal(shows(st).muted, true, 'an unseen turn is nobody of mine');
});

test('hidden while a card or the reaction question is open, and for a viewer with no creature', () => {
  const st = LL.create();
  fight(st);
  feed(st, { type: 'cast', actor: 'wren' }, 'Wren casts Magic Missile.');
  assert.ok(shows(st));
  assert.equal(shows(st, { blocked: true }), null);
  assert.equal(shows(st, { any: false }), null);
  assert.ok(shows(st, { blocked: false }), 'and back when the card is gone');
});

test('the end of a fight clears the line at once; what happens after it is told for a minute (#2453)', () => {
  const st = LL.create();
  fight(st);
  feed(st, { type: 'damage', target: 'wren' }, 'Wren takes 4.', { now: 100 });
  feed(st, { type: 'encounterEnd', result: 'victory' });
  assert.equal(LL.choose(st, { now: 200 }), null);
  feed(st, { type: 'heal', target: 'wren' }, 'Wren regains 3.', { now: 300 });
  assert.equal(LL.choose(st, { now: 400 }).text, 'Wren regains 3.');
  assert.equal(LL.choose(st, { now: 300 + LL.QUIET_MS }), null);
});

test('the log hands back its entry and numbers it, so the chevron can open the log at it', () => {
  const m = LV.createLog();
  const e = LV.add(m, { type: 'damage', target: 'wren' }, ['Wren takes 3.', 'bad']);
  assert.equal(e.text, 'Wren takes 3.');
  assert.equal(LV.lineId(e), LV.lineId(e));
  const f = LV.add(m, { type: 'damage', target: 'wren' }, ['Wren takes 4.', 'bad']);
  assert.notEqual(LV.lineId(e), LV.lineId(f));
  assert.match(LV.html(LV.view(m), { isOpen: () => true }), new RegExp(`data-ln="${LV.lineId(f)}"`));
});
