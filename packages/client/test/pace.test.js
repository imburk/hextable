// #1860: the wait between a party turn and the next while the monsters act, as plain arithmetic: the DM's screen plays an update's beats, pauses `aiPause`, and sends the next step.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createTimeline } from '../timeline.js';
import { AI_PAUSE, AI_PAUSE_INSTANT, AI_HURRY, aiPause, foeTurn, hurryHolds } from '../pace.js';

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

test('the pause: wait and flow are the same, instant keeps its own, a hurry is the shortest', () => {
  assert.equal(aiPause({ pace: 'wait' }), AI_PAUSE);
  assert.equal(aiPause({ pace: 'flow' }), AI_PAUSE, 'flow used to wait 800 ms where wait waited 350');
  assert.equal(aiPause({ pace: 'instant' }), AI_PAUSE_INSTANT);
  for (const pace of ['wait', 'flow', 'instant']) assert.equal(aiPause({ pace, hurry: true }), AI_HURRY);
  assert.ok(AI_HURRY < AI_PAUSE && AI_PAUSE < AI_PAUSE_INSTANT);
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

test('a hurry holds through foe turns and ends at a party turn, a question or the end of the fight', () => {
  assert.equal(hurryHolds(world('g2', order), true), true);
  assert.equal(hurryHolds(world('g2', order), false), false, 'no skip, no hurry');
  assert.equal(hurryHolds(world('h', order), true), false, 'a hero\'s turn is somebody\'s to play');
  assert.equal(hurryHolds({ ...world('g2', order), pending: { type: 'reaction' } }, true), false, 'a question to the DM');
  assert.equal(hurryHolds({ ...world('g2', order), prompt: { waiting: true } }, true), false, 'a question to a player, or the wait for it');
  const over = world('g2', order); delete over.encounter;
  assert.equal(hurryHolds(over, true), false);
});
