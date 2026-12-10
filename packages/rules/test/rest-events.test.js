// The events of a Short Rest (#1582): `rest` says with `open: true` that the rest stays open for Hit Point Dice, and whatever ends an open rest in rests.js sends `restClosed`
// (a new type, not a second `rest`: a `rest` event pins "the last rest" for a rewind in history.js and counts as a rest's time in durations.js). Players are sent both.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { apply } from '../src/engine.js';
import { newGame } from '../src/scenario.js';
import { viewEvents } from '../src/view.js';

const DM = { role: 'dm', userId: 'dm' };
const P = { role: 'player', userId: 'u1' };
const ok = (r) => { assert.ok(r.ok, r.error); return r; };
const types = (r) => r.events.map((e) => e.type).filter((t) => t === 'rest' || t === 'restClosed');

test('a Short Rest that stays open says so; one that is over at once does not', () => {
  const s = newGame(5);
  const open = ok(apply(s, { type: 'shortRest', open: true }, DM));
  assert.deepEqual(open.events.find((e) => e.type === 'rest'), { type: 'rest', short: true, open: true });
  const shut = ok(apply(newGame(5), { type: 'shortRest' }, DM));
  assert.deepEqual(shut.events.find((e) => e.type === 'rest'), { type: 'rest', short: true });
  assert.deepEqual(types(shut), ['rest'], 'nothing to close');
});

test('closing an open rest sends restClosed, once; with none open the action is refused and sends nothing', () => {
  const s = newGame(5);
  ok(apply(s, { type: 'shortRest', open: true }, DM));
  const r = ok(apply(s, { type: 'closeRest' }, DM));
  assert.deepEqual(r.events, [{ type: 'restClosed' }]);
  assert.equal(s.restOpen, undefined);
  const again = apply(s, { type: 'closeRest' }, DM);
  assert.equal(again.ok, false);
  assert.deepEqual(again.events ?? [], []);
  assert.equal(apply(newGame(5), { type: 'closeRest' }, P).ok, false, 'a player cannot close it');
});

test('time, a Long Rest or another Short Rest ends an open rest and says so, before what follows; a rest not open says nothing', () => {
  const open = () => { const s = newGame(5); ok(apply(s, { type: 'shortRest', open: true }, DM)); return s; };
  assert.deepEqual(types(ok(apply(open(), { type: 'advanceTime', minutes: 10 }, DM))), ['restClosed']);
  assert.deepEqual(types(ok(apply(open(), { type: 'rest' }, DM))), ['restClosed', 'rest']);
  const next = ok(apply(open(), { type: 'shortRest' }, DM));
  assert.deepEqual(types(next), ['restClosed', 'rest']);
  const s = newGame(5);
  assert.deepEqual(types(ok(apply(s, { type: 'advanceTime', minutes: 10 }, DM))), [], 'no rest was open');
  assert.deepEqual(types(ok(apply(s, { type: 'rest' }, DM))), ['rest']);
  const reopened = open();
  assert.deepEqual(types(ok(apply(reopened, { type: 'shortRest', open: true }, DM))), ['restClosed', 'rest']);
  assert.ok(reopened.restOpen, 'the new one is open');
});

test('a refused rest closes nothing and sends nothing', () => {
  const s = newGame(5);
  ok(apply(s, { type: 'shortRest', open: true }, DM));
  const r = apply(s, { type: 'shortRest', open: 'yes' }, DM);
  assert.equal(r.ok, false);
  assert.ok(s.restOpen, 'still open');
});

test('players are sent both events as they are', () => {
  const s = newGame(5);
  const a = ok(apply(s, { type: 'shortRest', open: true }, DM)), b = ok(apply(s, { type: 'closeRest' }, DM));
  const told = viewEvents([...a.events, ...b.events], s, P).filter((e) => e.type === 'rest' || e.type === 'restClosed');
  assert.deepEqual(told, [{ type: 'rest', short: true, open: true }, { type: 'restClosed' }]);
});
