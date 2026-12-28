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
  const made = [], set = new Set(), up = [];       // up: what was appended to the body and not removed
  const element = () => {
    const el = { hidden: false, textContent: '', innerHTML: '', className: '', dataset: {}, style: {}, on: {}, addEventListener: (k, f) => { el.on[k] = f; }, remove: () => up.splice(up.indexOf(el), 1),
      querySelector: (s) => (s === '.di-card' && el.innerHTML.includes('di-card') ? { offsetHeight: 300, getBoundingClientRect: () => ({ left: 8, top: 400, width: 374, height: 300 }) } : null) };
    made.push(el);
    return el;
  };
  globalThis.document = { createElement: element, getElementById: () => null, activeElement: null, body: { append: (el) => up.push(el), classList: { toggle: (c, on) => (on ? set.add(c) : set.delete(c)) } } };
  globalThis.window = { addEventListener() {} };
  globalThis.innerHeight = 844;
  return { made, up };
}
function card(S, { dm = false, solo = false, act = () => true, told } = {}) {
  const at = page(), real = globalThis.setInterval;
  globalThis.setInterval = () => 0;
  const sent = [];
  const di = D.initDiceIn({ act: (a) => { sent.push(a); return act(a); }, state: () => S.now, isDM: () => dm, solo: () => solo, name: () => '<img src=x>', deskForm: () => 'card', line: () => null, told });
  globalThis.setInterval = real;
  const box = at.made[0];
  const tap = (dataset) => box.on.click({ target: { closest: () => ({ disabled: false, dataset }) } });
  return { box, di, tap, sent, up: at.up };
}
// The card takes no tap for its first moment: the test turns the clock past it.
function clock(t) {
  let now = 1000;
  t.mock.method(performance, 'now', () => now);
  return () => { now += 1000; };
}
const shut = (html, what) => new RegExp(`${what}[^>]* disabled`).test(html);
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
  assert.match(box.innerHTML, /Total 19\./);
  assert.equal(D.totalWords({ parts: [d(2, 20)], keep: 'low', bonus: 5, answer: { faces: [14, 3] } }, { name: 'Goblin', ac: 15 }), 'Total 8 against Goblin, AC 15 (cover not counted).');
});

test('the DM\'s Undo says what it takes back; a player whose roll is taken back is told', async () => {
  const at = (over) => ({ action: { type: 'attack' }, ask: {}, answers: [], ...over });
  assert.equal(D.takesBack(at({})), 'Take back the whole attack');
  assert.equal(D.takesBack(at({ answers: [{ dice: {} }] })), 'Take back the last roll');
  assert.equal(D.takesBack(at({ answers: [{ dice: {} }, { take: 'smite' }] })), 'Take back the whole attack');
  assert.equal(D.takesBack(at({ ask: { answer: {} } })), 'Take back what was sent');
  assert.equal(D.takesBack(at({}), true), 'Undo "Ask again"');
  const S = { now: { prompt: asked, settings: { outsideDice: 'players' }, entities: {} } }, told = [];
  const { box, di } = card(S, { told: (w) => told.push(w) });
  di.refresh();
  S.now = { ...S.now, prompt: { ...asked, n: 1 } };      // an earlier question is back, with no event
  di.heard([]);
  di.refresh();
  assert.match(box.innerHTML, /The DM took your roll back\. Enter this one again\./);
  di.heard([]);
  S.now = { ...S.now, prompt: null };
  di.refresh();
  assert.deepEqual(told, ['The DM took your roll back.']);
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

test('solo: the answer is applied inside `act`, and the damage card it opens is not "Sent" and has every button (attack, then damage)', (t) => {
  const later = clock(t);
  const ask = (label, parts) => ({ kind: 'dice', roller: 'a', label, parts, bonus: 3, to: 'dm' });
  const S = { now: { pending: { n: 1, ask: ask('Longsword attack', [d(1, 20)]), action: { type: 'attack' } }, settings: { outsideDice: 'everyone' }, entities: {} } };
  let di;
  const c = card(S, { dm: true, solo: true, act: () => { S.now = { ...S.now, pending: { ...S.now.pending, n: 2, ask: ask('Longsword damage', [d(1, 8)]) } }; di.refresh(); return true; } });
  di = c.di;
  di.refresh(); later();
  c.tap({ face: '20' }); c.tap({ do: 'send' });
  assert.deepEqual(c.sent, [{ type: 'roll', prompt: 1, faces: [20], from: 'typed' }]);
  assert.match(c.box.innerHTML, /Longsword damage/);
  assert.doesNotMatch(c.box.innerHTML, />Sent</);
  assert.ok(!shut(c.box.innerHTML, 'data-do="game"'), 'Use the game\'s dice');
  assert.ok(!shut(c.box.innerHTML, 'data-face="1"'), 'the pad');
  later();
  c.tap({ face: '6' });
  assert.ok(!shut(c.box.innerHTML, 'data-do="send"'), 'Send');
  c.tap({ do: 'send' });
  assert.deepEqual(c.sent[1], { type: 'roll', prompt: 2, faces: [6], from: 'typed' });
});

test('an answer the app dropped can be sent again; one lost with the link can be sent again once it is back', (t) => {
  const later = clock(t);
  const S = { now: { prompt: asked, settings: { outsideDice: 'players' }, entities: {} } };
  let takes = false;
  const { box, di, tap, sent } = card(S, { act: () => takes });
  di.refresh(); later();
  tap({ do: 'game' });
  assert.ok(!shut(box.innerHTML, 'data-do="game"'), 'dropped: still offered');
  takes = true;
  tap({ do: 'game' });
  assert.ok(shut(box.innerHTML, 'data-do="game"'), 'on its way');
  tap({ do: 'game' });
  assert.equal(sent.length, 2, 'once');
  di.reconnected();
  assert.ok(!shut(box.innerHTML, 'data-do="game"'), 'the same question still waits');
  tap({ do: 'game' });
  assert.equal(sent.length, 3);
});

test('only the answer\'s own refusal gives Send back and is shown on the card', (t) => {
  const later = clock(t);
  const S = { now: { prompt: asked, settings: { outsideDice: 'players' }, entities: {} } };
  const { box, di, tap } = card(S);
  di.refresh(); later();
  di.refused('That question has already been answered.');
  assert.doesNotMatch(box.innerHTML, /already been answered/, 'nothing of this card\'s was on its way');
  tap({ do: 'game' });
  for (const other of ['The table is waiting for dice to be rolled.', 'A question waits for you.', 'You are speaking too fast. Wait a moment.', 'No such reaction.']) {
    di.refused(other);
    assert.ok(shut(box.innerHTML, 'data-do="game"'), other);
    assert.ok(!box.innerHTML.includes(other), other);
  }
  di.refused('A d8 shows 1 to 8.');
  assert.ok(!shut(box.innerHTML, 'data-do="game"'));
  assert.match(box.innerHTML, /A d8 shows 1 to 8\./);
});

test('every refusal the engine gives a `roll` or a `diceOk` is known for one', async () => {
  const { apply } = await load('shared/engine.js'), { newGame } = await load('shared/scenario.js');
  const s = newGame(7), DM = { role: 'dm', userId: 'dm' }, ME = { role: 'player', userId: 'u' };
  const ok = (r) => assert.ok(r.ok, r.error);
  ok(apply(s, { type: 'setting', key: 'outsideDice', value: 'players' }, DM));
  ok(apply(s, { type: 'claim', entity: 'fighter', user: 'u' }, ME));
  ok(apply(s, { type: 'diceFrom', actor: 'fighter', kinds: ['check'] }, ME));
  ok(apply(s, { type: 'check', actor: 'fighter', skill: 'athletics' }, ME));
  const n = s.pending.n, other = { role: 'player', userId: 'v' };
  for (const [a, who] of [
    [{ type: 'roll', prompt: n + 7, faces: [3], from: 'typed' }, ME], [{ type: 'roll', prompt: n, faces: [3], from: 'typed' }, other], [{ type: 'roll', prompt: n, faces: [], from: 'typed' }, ME],
    [{ type: 'roll', prompt: n, faces: [21], from: 'typed' }, ME], [{ type: 'roll', prompt: n, faces: [3], from: 'guess' }, ME], [{ type: 'roll', prompt: n, faces: [3], from: 'dm' }, ME],
    [{ type: 'roll', prompt: n, game: true, faces: [3] }, ME], [{ type: 'roll', prompt: n, game: true, rolls: -1 }, ME], [{ type: 'diceOk', prompt: n, take: 'accept' }, ME],
    [{ type: 'diceOk', prompt: n, take: 'accept' }, DM], [{ type: 'diceOk', prompt: n + 7, take: 'accept' }, DM],
  ]) {
    const r = apply(s, a, who);
    assert.equal(r.ok, false, JSON.stringify(a));
    assert.ok(D.diceRefusal(r.error), r.error);
  }
});

test('where the card stood takes the next tap for a moment, when the question goes away', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const S = { now: { prompt: asked, settings: { outsideDice: 'players' }, entities: {} } };
  const { di, up } = card(S);
  const guards = () => up.filter((el) => el.id === 'di-guard');
  di.refresh();
  assert.equal(guards().length, 0);
  S.now = { ...S.now, prompt: null };      // the DM answered, or the wait ran out
  di.refresh();
  assert.equal(guards().length, 1);
  assert.deepEqual(guards()[0].style, { left: '8px', top: '400px', width: '374px', height: '300px' });
  t.mock.timers.tick(599);
  assert.equal(guards().length, 1);
  t.mock.timers.tick(1);
  assert.equal(guards().length, 0);
});
