// #1860: the wait between a party turn and the next while the monsters act, as plain arithmetic: the DM's screen plays an update's beats, pauses `aiPause`, and sends the next step.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createTimeline } from '../timeline.js';
import { AI_PAUSE, AI_PAUSE_INSTANT, AI_PAUSE_PREF, AI_HURRY, HELD, aiPause, foeTurn, hurryHolds, hurryAtRest, hurrying, diceThrown, diceSkips, skipHurries, runTurn, autoSends, skipOffered } from '../pace.js';

const ent = (id, side, q) => ({ id, side, hp: 20, tempHp: 0, dead: false, pos: { q, r: 0, z: 0 }, cond: {} });
const world = (cur, order) => ({ entities: { h: ent('h', 'party', 0), g1: ent('g1', 'foe', 3), g2: ent('g2', 'foe', 4) }, encounter: { order, turn: order.findIndex((o) => o.id === cur), round: 1 } });
const order = [{ id: 'h' }, { id: 'g1' }, { id: 'g2' }];

// One monster's turn as the DM's screen plays it: a move, two attacks, End turn. Returns the seconds from the first step to the party's turn.
const step = (events) => ({ events, state: world('g1', order) });
const monsterTurn = () => [
  step([{ type: 'moved', id: 'g1', path: [1, 2, 3] }]),
  step([{ type: 'attack', actor: 'g1', target: 'h', hit: true }, { type: 'damage', target: 'h', amount: 5, hp: 15 }]),
  step([{ type: 'attack', actor: 'g1', target: 'h', hit: false }]),
  step([{ type: 'turn', id: 'g2' }]),
];
function stretch({ turns, pace, hurry }) {
  let t = 0;
  const tl = createTimeline({ clock: () => t, pace, onBeat() {}, onShow() {} });
  for (let i = 0; i < turns; i++) for (const st of monsterTurn()) {
    tl.push(st.state, st.events, { instant: hurry });
    while (tl.busy()) { t += 0.033; tl.tick(); }
    t += aiPause({ pace, hurry }) / 1000;
  }
  return t;
}

test('the pause: wait and flow are the same, instant is short (#1862), a hurry is the shortest', () => {
  assert.equal(aiPause({ pace: 'wait' }), AI_PAUSE);
  assert.equal(aiPause({ pace: 'flow' }), AI_PAUSE, 'flow used to wait 800 ms where wait waited 350');
  assert.equal(aiPause({ pace: 'instant' }), AI_PAUSE_INSTANT);
  for (const pace of ['wait', 'flow', 'instant']) assert.equal(aiPause({ pace, hurry: true }), AI_HURRY);
  assert.equal(AI_PAUSE_INSTANT, 150, 'one step is still seen after another');
  assert.ok(AI_HURRY < AI_PAUSE_INSTANT && AI_PAUSE_INSTANT < AI_PAUSE, 'whoever picks Instant no longer waits longest (it was 800 ms against 350)');
});

test('the smoke passes\' preference changes the pause at instant and nowhere else', () => {
  assert.equal(AI_PAUSE_PREF, 'hextable.aiPauseInstant');
  assert.equal(aiPause({ pace: 'instant', instantMs: 800 }), 800);
  assert.equal(aiPause({ pace: 'instant', instantMs: 0 }), 0);
  assert.equal(aiPause({ pace: 'wait', instantMs: 800 }), AI_PAUSE);
  assert.equal(aiPause({ pace: 'flow', instantMs: 800 }), AI_PAUSE);
  assert.equal(aiPause({ pace: 'instant', hurry: true, instantMs: 800 }), AI_HURRY, 'a hurry stays short');
  for (const bad of [null, undefined, '800', NaN, -1, 5001, Infinity, {}]) assert.equal(aiPause({ pace: 'instant', instantMs: bad }), AI_PAUSE_INSTANT, `not read: ${String(bad)}`);
});

test('three monsters\' turns: flow is no slower than wait, and one skip takes the run to a fraction', () => {
  const wait = stretch({ turns: 3, pace: 'wait' }), flow = stretch({ turns: 3, pace: 'flow' }), skipped = stretch({ turns: 3, pace: 'wait', hurry: true });
  assert.ok(Math.abs(wait - flow) < 0.2, `wait ${wait}, flow ${flow}`);
  assert.ok(wait > 8 && wait < 20, `three turns at wait take ${wait.toFixed(1)} s`);
  assert.ok(skipped < wait / 4, `skipped ${skipped.toFixed(1)} s against ${wait.toFixed(1)} s`);
  assert.ok(Math.abs(skipped - 12 * AI_HURRY / 1000) < 0.05, 'twelve steps, each its short pause and no beats');
});

test('whose turn it is: a foe\'s, or one this viewer is told nothing of, is a foe\'s; a party creature\'s and a pause between turns are not', () => {
  assert.equal(foeTurn(world('g1', order)), true);
  assert.equal(foeTurn(world('h', order)), false);
  assert.equal(foeTurn({ ...world('g1', order), encounter: { order: [{ someone: true }], turn: 0 } }), true, 'a hidden creature\'s turn reads as a foe\'s: a skip is not ended where one is hidden');
  assert.equal(foeTurn({ ...world('g1', order), encounter: { ...world('g1', order).encounter, between: true } }), false);
  assert.equal(foeTurn({ entities: {} }), false);
});

test('a hurry holds through foe turns and ends at a party turn or the end of the fight; a question holds it (#1886)', () => {
  assert.equal(hurryHolds(world('g2', order), true), true);
  assert.equal(hurryHolds(world('g2', order), false), false, 'no skip, no hurry');
  assert.equal(hurryHolds(world('h', order), true), false, 'a hero\'s turn is somebody\'s to play');
  assert.equal(hurryHolds({ ...world('g2', order), pending: { type: 'reaction' } }, true), HELD, 'a question to the DM pauses it');
  assert.equal(hurryHolds({ ...world('g2', order), prompt: { waiting: true } }, true), HELD, 'a question to a player, or the wait for it, pauses it');
  const over = world('g2', order); delete over.encounter;
  assert.equal(hurryHolds(over, true), false);
});

// #1867: a skip shows the rest of the run at once, and the dice of a foe's attack are not thrown for it (they held each step 2 to 4 s: measured on the DM's desk, 22 steps).
test('dice are thrown unless a skip hurries a run of foe turns that still holds', () => {
  assert.equal(diceThrown(world('g2', order), false), true, 'no skip: the dice are thrown as ever');
  assert.equal(diceThrown(world('g2', order), true), false, 'a foe\'s turn in a hurried run');
  assert.equal(diceThrown(world('h', order), true), true, 'a hero\'s turn: the hurry is over');
  assert.equal(diceThrown({ ...world('g2', order), pending: { type: 'reaction' } }, true), true, 'a question: the roll that led to it is shown');
  assert.equal(diceThrown({ ...world('g2', order), prompt: { waiting: true } }, true), true);
  const over = world('g2', order); delete over.encounter;
  assert.equal(diceThrown(over, true), true, 'the fight is over');
});

// #1862, part 2 (the replay KT19: one Skip did not always end the foes' run). A run of foe turns with a dying hero between two foes, played through the engine as the
// DM's screen plays it (the brain's step, then the next), is checked state by state. The dying hero's turn is never a state of its own: `advanceTurn` rolls the death
// save and goes on to the next creature in the same action, so a hurry is not ended there. What ends a hurry in such a run is a question a person has to answer
// (the replay's one real case: a Shield offered to a player in round 6), and nothing else.
import { aiStep } from '../../rules/src/ai.js';
import { apply, current } from '../../rules/src/engine.js';
import { table, fight, near, DM, ok } from '../../rules/test/c7-brain-kit.js';

function foeRun() {
  const s = table('hex');
  const gs = [1, 2, 3].map(() => near(s, 'fighter', 'goblin-warrior', {}, { min: 1, max: 3 }));
  fight(s, 'hex');
  const enc = s.encounter, byId = (id) => enc.order.find((o) => o.id === id);
  Object.assign(s.entities.rogue, { hp: 500, maxHp: 500 });           // it takes the goblins' blows and is up for its turn
  s.entities.wizard.hp = 0;                                            // dying, between the first goblin and the second
  enc.order = [byId(gs[0]), byId('wizard'), byId(gs[1]), byId(gs[2]), byId('rogue')];
  enc.turn = 0;
  assert.equal(current(s), gs[0]);
  return { s, gs };
}
const stepsOf = (s, id) => {                                          // one turn as the DM's screen plays it, every state it passes through
  const seen = [];
  for (let n = 0; n < 20 && s.encounter && current(s) === id; n++) {
    const a = aiStep(s, id);
    assert.ok(a, `a step for ${id}`);
    const r = apply(s, a, DM);
    assert.ok(r.ok, r.error);
    seen.push({ a, events: r.events, state: structuredClone(s) });
  }
  return seen;
};

test('a hurry holds through a run of foe turns with a dying hero between two foes: the death save is no turn of its own', () => {
  const { s, gs } = foeRun();
  const saves = [];
  for (const g of gs) {
    for (const st of stepsOf(s, g)) {
      saves.push(...st.events.filter((e) => e.type === 'deathSave' && e.id === 'wizard'));
      if (current(st.state) !== 'rogue') assert.equal(hurryHolds(st.state, true), true, `held after ${st.a.type} of ${g}`);
    }
  }
  assert.ok(saves.length >= 1, 'the dying hero rolled a death save between the foes');
  assert.equal(current(s), 'rogue');
  assert.equal(hurryHolds(s, true), false, 'a hero\'s turn ends it');
});

test('the same run with a question to a person (a reaction waiting) holds the hurry', () => {
  const { s, gs } = foeRun();
  const first = stepsOf(s, gs[0]);
  assert.ok(first.length);
  const asked = { ...s, pending: { type: 'reaction' } };
  assert.equal(hurryHolds(asked, true), HELD, '#1886: held, not ended');
  assert.equal(hurryHolds(s, HELD), true, 'and once it is answered the run goes on hurried');
});

// #1870: a skip pressed during the dice of a foe's attack. `S` is the state before the update whose dice fly, `dicing` the update's own.
test('a foe\'s dice offer the skip and a skip there hurries the run; a hero\'s own dice do not (#1870)', () => {
  const foe = world('g1', order), hero = world('h', order), unseen = { ...world('g1', order), encounter: { order: [{ someone: true }], turn: 0 } };
  assert.equal(diceSkips(foe), true);
  assert.equal(diceSkips(unseen), true, 'a hidden creature\'s dice read as a foe\'s (foeTurn)');
  assert.equal(diceSkips(hero), false, 'a hero\'s own dice: a tap ends that throw and nothing else');
  assert.equal(diceSkips(null), false, 'no dice in the air');
  assert.equal(diceSkips({ ...foe, encounter: { ...foe.encounter, between: true } }), false);
  assert.equal(skipHurries(foe, foe), true);
  assert.equal(skipHurries(hero, hero), false);
});

test('whose turn decides a skip during dice: the update\'s state, not the one before it (#1870)', () => {
  const foe = world('g1', order), hero = world('h', order);
  assert.equal(skipHurries(hero, foe), true, 'a foe\'s turn begins in this update (its Command save): the state before is still the hero\'s');
  assert.equal(skipHurries(foe, hero), false, 'a hero\'s turn begins in this update (a death save): the state before is still the foe\'s');
  assert.equal(skipHurries(foe, null), true, 'with no dice in the air the state in hand is current');
  assert.equal(skipHurries(hero, null), false);
});

test('a skip during a foe\'s dice hurries every pace alike, and the next foe attack\'s dice are not thrown (#1870)', () => {
  const foe = world('g1', order);
  for (const pace of ['wait', 'flow', 'instant']) {
    const hurry = skipHurries(foe, foe);
    assert.equal(hurry, true, pace);
    assert.equal(diceThrown(world('g2', order), hurry), false, `${pace}: the next foe's attack throws nothing`);
    assert.equal(aiPause({ pace, hurry }), AI_HURRY, `${pace}: the pause is short`);
  }
  assert.equal(diceThrown(world('h', order), true), true, 'a hero\'s turn ends the hurry: its dice are thrown');
});

// #1873 (the replay KT21): in a run of foe turns the "…" button showed only while beats or dice played, and a press in between did nothing.
const dmScreen = { dm: true, readOnly: false, tookBack: false, auto: true, between: false, selfPlays: false, plays: true, waits: false };
const offered = (S, over = {}) => skipOffered({ S, pace: 'wait', busy: false, dicing: null, hurry: false, sends: autoSends(dmScreen), ...over });

test('what the screen sends by itself: one answer for the pause and for the offer (#1873)', () => {
  assert.equal(autoSends(dmScreen), 'step');
  assert.equal(autoSends({ ...dmScreen, between: true, selfPlays: true }), 'window');
  assert.equal(autoSends({ ...dmScreen, between: true, selfPlays: false }), '', 'a window set to Suggest waits for the DM');
  assert.equal(autoSends({ ...dmScreen, between: true, selfPlays: true, plays: false }), 'window', 'a window plays itself whoever the turn was');
  for (const [why, over] of [['not the DM\'s screen', { dm: false }], ['a read-only table', { readOnly: true }], ['an undo or redo was shown', { tookBack: true }], ['the switch is off', { auto: false }],
    ['a hero the screen does not play', { plays: false }], ['it waits for a party creature (an Opportunity Attack)', { waits: true }]]) assert.equal(autoSends({ ...dmScreen, ...over }), '', why);
  assert.equal(autoSends(), '');
});

test('the skip is offered for the whole run of foe turns on the screen that plays them: moving or not, at every pace (#1873)', () => {
  for (const pace of ['wait', 'flow', 'instant']) {
    assert.equal(offered(world('g1', order), { pace, busy: false }), true, `${pace}: nothing moves between two steps`);
    assert.equal(offered(world('g2', order), { pace, busy: true }), true, `${pace}: beats play`);
    assert.equal(offered(world('h', order), { pace }), false, `${pace}: the hero's turn has nothing to skip`);
  }
  assert.equal(offered({ ...world('g1', order), encounter: { order: [{ someone: true }], turn: 0 } }), true, 'a turn nobody is told of reads as a foe\'s');
});

test('the offer ends where a person has something to do, and once the hurry is on (#1873)', () => {
  const foe = world('g1', order);
  assert.equal(offered({ ...foe, pending: { type: 'reaction' } }), false, 'a question waits');
  assert.equal(offered({ ...foe, prompt: { waiting: true } }), false, 'a question waits for another player');
  assert.equal(offered({ ...foe, encounter: undefined }), false, 'the fight is over');
  assert.equal(offered(foe, { hurry: true }), false, 'the hurry is on: the button goes');
  assert.equal(offered(foe, { hurry: true, busy: true }), false);
  assert.equal(offered(foe, { sends: '' }), false, 'a screen that does not play the monsters is offered nothing between steps');
});

test('a screen that does not play the monsters: offered while something plays, as before (#1873)', () => {
  const foe = world('g1', order), hero = world('h', order), none = { sends: autoSends({ ...dmScreen, dm: false }) };
  assert.equal(offered(foe, { ...none }), false, 'nothing moves');
  assert.equal(offered(foe, { ...none, busy: true, pace: 'wait' }), true);
  assert.equal(offered(hero, { ...none, busy: true, pace: 'wait' }), true, 'at wait any beat is skipped');
  assert.equal(offered(foe, { ...none, busy: true, pace: 'flow' }), true, 'at flow a foe\'s beats');
  assert.equal(offered(hero, { ...none, busy: true, pace: 'flow' }), false, 'but not a hero\'s');
  assert.equal(offered(foe, { ...none, busy: true, pace: 'instant' }), false);
  assert.equal(offered(foe, { ...none, dicing: foe, pace: 'instant' }), true, 'a foe\'s dice, at every pace');
  assert.equal(offered(hero, { ...none, dicing: hero, pace: 'instant' }), false, 'a hero\'s own dice');
  const byHand = autoSends({ ...dmScreen, auto: false });
  assert.equal(offered(foe, { sends: byHand }), false, 'a DM who plays the monsters by hand');
});

test('a legendary window after a foe\'s turn is in the run, one after a hero\'s is not (#1873)', () => {
  const win = (after) => ({ ...world('g1', order), encounter: { ...world('g1', order).encounter, between: { after, offered: ['g2'], done: [] } } });
  assert.equal(runTurn(win('g1')), true);
  assert.equal(runTurn(win('h')), false);
  assert.equal(runTurn(win('gone')), true, 'one the viewer is sent nothing of reads as a foe\'s');
  assert.equal(foeTurn(win('g1')), false, 'a pause between turns is still no one\'s turn');
  const sends = autoSends({ ...dmScreen, between: true, selfPlays: true });
  assert.equal(offered(win('g1'), { sends }), true);
  assert.equal(offered(win('h'), { sends }), false);
  assert.equal(hurryHolds(win('g1'), true), true, 'the hurry goes on through a window that plays itself');
  assert.equal(hurryHolds({ ...win('g1'), pending: { type: 'reaction' } }, true), HELD, 'a question in the window holds it too');
  assert.equal(hurryHolds(win('h'), true), false);
  assert.equal(skipHurries(win('g1')), true);
});

// #1886 (the replay KT24): a question to a player in the middle of a hurried run PAUSES the hurry; the run goes on hurried once it is answered. The run is played here as app.js plays it: each update is
// received (`diceThrown` says whether its dice fly), shown (`hurryHolds` says what is left of the hurry) and, once the screen is still, `hurryAtRest`.
const foes3 = [{ id: 'h' }, { id: 'g1' }, { id: 'g2' }, { id: 'g3' }, { id: 'h2' }];
const big = (cur, extra = {}) => {
  const w = { entities: { h: ent('h', 'party', 0), h2: ent('h2', 'party', 1), g1: ent('g1', 'foe', 3), g2: ent('g2', 'foe', 4), g3: ent('g3', 'foe', 5) }, encounter: { order: foes3, turn: foes3.findIndex((o) => o.id === cur), round: 1 } };
  return Object.assign(w, extra);
};
const ask = { pending: { type: 'reaction', ask: { by: 'g1' } } };
function play(updates, { screen = { dm: true, plays: true, auto: true }, start = false, press = 0 } = {}) {
  let hurry = start, dice = [], shownAs = [];
  updates.forEach((u, i) => {
    if (i === press && !start) hurry = skipHurries(u.S, null);
    dice.push(diceThrown(u.S, hurry, u.opts));
    hurry = hurryHolds(u.S, hurry, u.opts);
    hurry = hurryAtRest(hurry, { ...screen, ...u.screen });
    shownAs.push(hurry);
  });
  return { hurry, dice, shownAs };
}
const U = (S, extra = {}) => ({ S, ...extra });

test('a question in the middle of a hurried run holds the hurry, and the rest of the run is hurried once it is answered (#1886)', () => {
  const r = play([U(big('g1')), U(big('g1', ask)), U(big('g2')), U(big('g3')), U(big('h2'))]);
  assert.deepEqual(r.shownAs, [true, HELD, true, true, false], 'hurrying, held while the question waits, hurrying again, ended at the hero');
  assert.deepEqual(r.dice, [false, true, false, false, true], 'the dice that lead to the question fly as ever; the answered attack\'s and the next foes\' do not; the hero\'s do');
  assert.equal(hurrying(r.shownAs[1]), false, 'while the question waits nothing is hurried');
  assert.equal(aiPause({ pace: 'wait', hurry: r.shownAs[1] }), AI_PAUSE, 'a held hurry hurries no pause');
  assert.equal(aiPause({ pace: 'wait', hurry: r.shownAs[2] }), AI_HURRY, 'the answered run is hurried');
});

test('a second question holds it again, and a question held across two updates stays held (#1886)', () => {
  const r = play([U(big('g1', ask)), U(big('g1', { prompt: { waiting: true } })), U(big('g2')), U(big('g2', ask)), U(big('g3')), U(big('h2'))], { start: true });
  assert.deepEqual(r.shownAs, [HELD, HELD, true, HELD, true, false]);
});

test('each way a held hurry ends (#1886)', () => {
  // the answer gives the turn to a hero (the last foe's turn ended with the question's answer)
  assert.equal(play([U(big('g3', ask)), U(big('h2'))], { start: true }).hurry, false, 'a hero\'s turn');
  // the fight ends while held (the party fled, the DM ended it)
  const over = big('g1'); delete over.encounter;
  assert.equal(play([U(big('g1', ask)), U(over)], { start: true }).hurry, false, 'the end of the fight');
  assert.equal(play([U(big('g1', ask)), U(big('g1'), { opts: { broken: true } })], { start: true }).hurry, false, 'an undo or a redo, or a table sent anew (a reconnect)');
  assert.equal(diceThrown(big('g2'), true, { broken: true }), true, 'dice of an undo or a new table are thrown as ever');
  // the DM takes the monsters by hand, held or not
  assert.equal(play([U(big('g1', ask)), U(big('g1', ask), { screen: { auto: false } })], { start: true }).hurry, false, 'the switch is turned off while held');
  assert.equal(play([U(big('g1', ask)), U(big('g1', ask), { screen: { plays: false } })], { start: true }).hurry, false, 'a creature this screen does not play');
  assert.equal(hurryAtRest(true, { dm: false, plays: false, auto: false }), true, 'a player\'s screen keeps what it has');
  assert.equal(hurryAtRest(HELD, { dm: false }), HELD);
  assert.equal(hurryAtRest(HELD, { dm: true, plays: true, auto: true }), HELD, 'the DM\'s auto-play still has the turn: held stays held');
  // no press, no hurry: a question changes nothing
  assert.equal(play([U(big('g1', ask)), U(big('g1'))], { press: -1 }).hurry, false);
});

test('a question on a hero\'s turn does not carry a hurry over, and none comes back after it (#1886)', () => {
  const r = play([U(big('g3')), U(big('h2', ask)), U(big('h2')), U(big('g1'))], { start: true });
  assert.deepEqual(r.shownAs, [true, false, false, false]);
  assert.deepEqual(r.dice, [false, true, true, true], 'a hero\'s question and its answer are thrown as ever');
  assert.equal(hurryHolds(big('h2', ask), HELD), false, 'even a hurry held from before');
});

test('a press while a question waits is held, one that answers it hurries; "…" is not offered while held (#1886)', () => {
  const foe = big('g1', ask);
  assert.equal(skipHurries(foe, null), HELD, 'Escape or a tap with a question waiting');
  assert.equal(skipHurries(foe, big('g1')), true, 'the dice of the answering update');
  assert.equal(skipHurries(big('h'), null), false);
  for (const busy of [false, true]) for (const pace of ['wait', 'flow', 'instant']) assert.equal(offered(foe, { hurry: HELD, busy, pace }), false, `held, ${pace}, busy ${busy}: a press would do nothing`);
  assert.equal(offered(big('g1'), { hurry: HELD }), false, 'nor the moment the answer is in: the hurry is about to go on');
  assert.equal(offered(big('g1'), { hurry: false }), true);
});

// The KT24 run through the engine's own states is not rebuilt here (the replay needs the journal); `foeRun` above plays one with a dying hero. This one asks in the middle of it.
test('the engine\'s run of three goblins with a question after the first attack: held, then hurried to the hero (#1886)', () => {
  const { s, gs } = foeRun();
  let hurry = true, steps = 0;
  const seen = [];
  for (const g of gs) {
    for (const st of stepsOf(s, g)) {
      steps++;
      const S = steps === 2 ? { ...st.state, pending: { type: 'reaction' } } : st.state;
      const thrown = diceThrown(S, hurry);
      hurry = hurryHolds(S, hurry);
      seen.push([steps === 2 ? 'asked' : 'step', hurry, thrown]);
    }
  }
  const asked = seen.find((x) => x[0] === 'asked');
  assert.equal(asked[1], HELD);
  assert.equal(asked[2], true, 'the dice that lead to the question are thrown');
  const after = seen.slice(seen.indexOf(asked) + 1).filter((x) => x[1] !== false);
  assert.ok(after.length >= 2 && after.every((x) => x[1] === true), 'every later step of the run is hurried');
  assert.equal(hurryHolds(s, hurry), false, 'a hero\'s turn ends it');
});
