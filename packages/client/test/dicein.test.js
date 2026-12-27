// Outside dice, the screens (docs/specs/outside-dice.md, stage O3): the pad's taps, the words of a question and of a mark, the countdown, the card drawn from what the viewer was
// sent (on a stand-in for the page: no browser), and the other screens' small parts. The client imports the rules as ./shared, so the test lays the two side by side in a
// temporary folder, as tracker.test.js does. The browser pass is scripts/smoke/outsidedice.mjs.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, cpSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url)), tmp = mkdtempSync(join(tmpdir(), 'dicein-'));
cpSync(join(here, '../../rules/src'), join(tmp, 'shared'), { recursive: true });
cpSync(join(here, '..'), tmp, { recursive: true, filter: (p) => !/[\\/](vendor|test)$/.test(p) });
after(() => rmSync(tmp, { recursive: true, force: true }));
const load = (f) => import(pathToFileURL(join(tmp, f)));
const D = await load('dicein.js');
const { outsideRules } = await load('tablecontrols.js');
const { rulesLines } = await load('settings.js');
const { screenTurnLine } = await load('tracker.js');
const { createLog, add, view, html } = await load('logview.js');
const { SETTINGS, SETTING_TEXT } = await load('shared/engine.js');

const d = (n, sides, more = {}) => ({ n, sides, ...more });

test('a tap fills the die the hand is on and moves to the next; one is picked and put right', () => {
  const e = D.createEntry(D.dieSlots([d(2, 8), d(1, 6, { name: 'Sneak Attack' })]));
  assert.equal(e.full(), false);
  e.press(8); e.press(1); e.press(6);
  assert.deepEqual(e.values, [8, 1, 6]);
  assert.equal(e.full(), true);
  e.pick(1); e.press(5);
  assert.deepEqual(e.values, [8, 5, 6]);
  e.pick(0);
  assert.equal(e.press(9), false, 'a d8 shows no 9');
  assert.equal(e.error, D.rangeWords(8));
  assert.deepEqual(e.values, [8, 5, 6], 'a refused face changes nothing');
  e.erase();
  assert.deepEqual(e.values, [null, 5, 6]);
});

test('typed digits: taken at once when nothing could follow, a d10\'s 0 is ten, a d100 digit by digit', () => {
  const e = D.createEntry(D.dieSlots([d(2, 20)]));
  e.digit(7);
  assert.deepEqual(e.values, [7, null], '70 is no face of a d20');
  e.digit(1);
  assert.deepEqual(e.values, [7, null], '1 may still grow');
  e.commit();
  assert.deepEqual(e.values, [7, 1]);
  const ten = D.createEntry(D.dieSlots([d(1, 10)]));
  ten.digit(0);
  assert.deepEqual(ten.values, [10]);
  const hundred = D.createEntry(D.dieSlots([d(1, 100)]));
  hundred.digit(4); hundred.digit(2);
  assert.deepEqual(hundred.values, [42]);
  assert.equal(D.faceKeys(100), null);
  assert.equal(D.faceKeys(20).length, 20);
});

test('a question in plain words: the dice, the bonus the game adds itself, Advantage, a critical hit', () => {
  assert.equal(D.rollWords({ parts: [d(2, 20)], keep: 'high', bonus: 5 }), 'Roll 1d20 with Advantage (two d20s, the higher counts) + 5.');
  assert.equal(D.rollWords({ parts: [d(2, 8), d(1, 4, { name: 'Bane', neg: true })], bonus: -1, crit: true }), 'Roll 2d8 - 1d4 (Bane) - 1. Critical hit: the dice are doubled.');
  assert.match(D.bonusWords({ bonus: 3 }), /^The game adds \+3 itself\. Enter only what the dice show\.$/);
  assert.match(D.bonusWords({ bonus: -2 }), /takes off 2 itself/);
});

test('the mark says where the faces came from, never that they were checked; a name in it is text', () => {
  const all = [{ from: 'typed' }, { from: 'dm' }, { from: 'camera' }, { from: 'bluetooth' }, { from: 'pixels' }, { from: 'roller:<b>x</b>' }, { from: '?' }, { took: 'player' }, { took: 'dm' }, { lapsed: true }];
  for (const o of all) assert.doesNotMatch(D.rolledWords(o), /verified|checked/i);
  assert.equal(D.rolledWords({ from: 'typed' }), 'rolled at the table, typed');
  assert.equal(D.rolledWords({ lapsed: true }), 'the wait ran out: the game\'s dice');
  assert.doesNotMatch(D.rolledHTML({ from: 'roller:<b>x</b>' }), /<b>/);
  assert.equal(D.rolledHTML(undefined), '');
});

test('who rolls their own, by the table\'s rule', () => {
  const e = { id: 'a', dice: { kinds: ['attack'] } };
  const S = (outsideDice, owner) => ({ settings: { outsideDice }, entities: { a: { ...e, ...(owner ? { owner } : {}) } } });
  for (const [rule, owner, want] of [['off', 'u', []], [undefined, 'u', []], ['players', 'u', ['attack']], ['players', null, []], ['everyone', null, ['attack']]]) {
    const s = S(rule, owner);
    assert.deepEqual(D.rollsOwn(s, s.entities.a), want, `${rule} ${owner}`);
  }
  const off = S('off', 'u');
  assert.equal(D.diceFromHTML(off, off.entities.a, { mine: true }), '', 'off: the sheet says nothing');
  const on = S('players', 'u');
  assert.match(D.diceFromHTML(on, on.entities.a, { mine: true }), /data-dice-kind="attack" checked/);
  assert.doesNotMatch(D.diceFromHTML(on, on.entities.a), /input/, 'another\'s creature offers no ticks');
});

test('the countdown is what the server last said, for this question and only while it is open', () => {
  const frame = { n: 3, left: 60, wait: 60, at: 1000 };
  assert.equal(D.secondsLeft(frame, { n: 3 }, 1000), 60);
  assert.equal(D.secondsLeft(frame, { n: 3 }, 6500), 55);
  assert.equal(D.secondsLeft(frame, { n: 3 }, 999999), 0);
  assert.equal(D.secondsLeft(frame, { n: 4 }, 1000), null);
  assert.equal(D.secondsLeft(null, { n: 3 }), null);
  for (const closed of [{ sent: true }, { dm: true }, { answer: { faces: [1] } }, { to: 'dm' }]) assert.equal(D.secondsLeft(frame, { n: 3, ...closed }, 1000), null, JSON.stringify(closed));
  assert.equal(D.clockWords(65), '1:05');
});

// A stand-in for the page: what the card sets on its one element is all the test reads.
function page() {
  const box = { hidden: true, textContent: '', innerHTML: '', className: '', dataset: {}, addEventListener() {}, querySelector: () => null };
  const set = new Set();
  globalThis.document = { createElement: () => box, getElementById: () => null, activeElement: null, body: { append() {}, classList: { toggle: (c, on) => (on ? set.add(c) : set.delete(c)) } } };
  globalThis.window = { addEventListener() {} };
  return box;
}
function card(S, { dm = false, solo = false } = {}) {
  const box = page(), real = globalThis.setInterval;
  globalThis.setInterval = () => 0;
  const di = D.initDiceIn({ act: () => true, state: () => S.now, isDM: () => dm, solo: () => solo, name: () => '<img src=x>', deskForm: () => 'card', line: () => null });
  globalThis.setInterval = real;
  return { box, di };
}
const asked = { n: 2, kind: 'dice', roller: 'a', label: 'Longsword damage', parts: [d(2, 8)], bonus: 3, crit: true };

test('the player\'s card: the pad, the game\'s dice, the countdown when one was said; names are text', () => {
  const S = { now: { prompt: asked, settings: { outsideDice: 'players' }, entities: {} } };
  const { box, di } = card(S);
  di.refresh();
  assert.equal(box.hidden, false);
  assert.doesNotMatch(box.innerHTML, /<img/);
  assert.match(box.innerHTML, /&lt;img/);
  assert.match(box.innerHTML, /Use the game's dice/);
  assert.match(box.innerHTML, /The game adds \+3 itself/);
  assert.equal(box.innerHTML.match(/data-face="/g).length, 8);
  assert.match(box.innerHTML, /role="timer"><\/span>/, 'no time said: none drawn');
  assert.doesNotMatch(box.innerHTML, /verified|shadow/i);
  S.now = { ...S.now, prompt: { ...asked, n: 3 } };
  di.clock({ t: 'diceClock', n: 3, left: 30, wait: 30 });      // the frame may come before the card is drawn
  di.refresh();
  assert.match(box.innerHTML, /role="timer">0:30 left</);
  di.done();      // the answer has arrived and its dice are about to be shown, the screen still on the state before
  assert.equal(box.hidden, true);
  di.refresh();
  assert.equal(box.hidden, true, 'the same question is not drawn again');
  S.now = { ...S.now, prompt: null };
  di.refresh();
  S.now = { ...S.now, prompt: asked };
  di.refresh();
  assert.equal(box.hidden, false);
});

test('the player whose dice wait, and a player only told of the wait, have no pad', () => {
  const S = { now: { prompt: { ...asked, sent: true }, settings: { outsideDice: 'players' }, entities: {} } };
  const { box, di } = card(S);
  di.refresh();
  assert.match(box.innerHTML, /The DM is looking at your dice/);
  assert.doesNotMatch(box.innerHTML, /data-face|data-do="game"/);
  S.now = { ...S.now, prompt: { waiting: true, on: 'a' } };
  di.refresh();
  assert.equal(box.hidden, true);
});

test('the DM\'s card for entered dice: Accept, the game\'s dice, Ask again', () => {
  const ask = { kind: 'dice', roller: 'a', label: 'Athletics check', parts: [d(1, 20)], bonus: 5, to: 'u', answer: { faces: [14], from: 'typed', by: 'u' } };
  const { box, di } = card({ now: { pending: { n: 1, ask, action: { type: 'check' } }, settings: { outsideDice: 'players' }, entities: {} } }, { dm: true });
  di.refresh();
  for (const what of ['data-do="accept"', 'data-do="game"', 'data-do="again"', '<b>14</b>', 'rolled at the table, typed']) assert.ok(box.innerHTML.includes(what), what);
  assert.doesNotMatch(box.innerHTML, /data-face/);
});

test('the four rules in the drawer: the other three appear with the first; a solo game is asked off or on', () => {
  const shown = (s, solo) => outsideRules(s, solo).filter((r) => r.shown).map((r) => r.key);
  assert.deepEqual(shown({}), ['outsideDice']);
  assert.deepEqual(shown({ outsideDice: 'players' }), ['outsideDice', 'outsideWait', 'outsideLapse', 'outsideCheck']);
  assert.deepEqual(shown({ outsideDice: 'everyone' }, true), ['outsideDice']);
  assert.deepEqual(outsideRules({}, true)[0].choices.map((c) => c[0]), ['off', 'everyone']);
  for (const r of outsideRules({ outsideDice: 'players' })) {
    assert.deepEqual(r.choices.map((c) => c[0]), SETTINGS[r.key].map(String), r.key);
    assert.ok(r.choices.every((c) => c[1]), r.key);
    assert.equal(r.text, SETTING_TEXT[r.key][r.value]);
  }
});

test('with the rule off the other screens say what they said before; with it on, the rules, the turn line and the log say it', () => {
  assert.deepEqual(rulesLines({ outsideDice: 'off' }), rulesLines({}));
  assert.equal(rulesLines({ outsideDice: 'players' }).filter((l) => /^Own dice/.test(l)).length, 1);
  const S = { encounter: { round: 1, turn: 0, order: [{ id: 'a' }] }, entities: { a: { id: 'a', name: 'Brenna' } }, prompt: { waiting: true, on: 'a' } };
  assert.equal(screenTurnLine(S).text, 'Waiting for Brenna\'s dice\u2026');
  assert.equal(screenTurnLine({ ...S, prompt: { waiting: true } }).text, 'Waiting for a reaction\u2026');
  assert.equal(D.diceLine({ type: 'diceFrom', id: 'a', kinds: ['attack', 'damage'] }, () => 'Brenna'), 'Brenna rolls their own dice: attacks, damage.');
  assert.equal(D.diceLine({ type: 'attack' }, () => 'x'), null);
  const log = createLog();
  add(log, { type: 'check', id: 'a' }, ['Brenna rolls STR: 8.', '', 'explore'], 60);
  add(log, { type: 'check', id: 'a', outside: { from: 'typed', by: 'u' } }, ['Brenna rolls STR: 19.', '', 'explore'], 60);
  const only = view(log, { filter: ['outside'] });
  assert.deepEqual(only.flatMap((g) => g.entries.map((e) => e.text)), ['Brenna rolls STR: 19.']);
  const out = html(view(log, {}), { isOpen: () => true });
  assert.equal(out.match(/class="di-mark"/g).length, 1);
});
