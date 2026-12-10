// The events of a Short Rest (#1582): `rest` says with `open: true` that the rest stays open for Hit Point Dice, and closing it (`closeRest`) sends `{ type: 'rest', short: true, done: true }`.
// It is a `rest`, as the client's log kinds are classified by event type (feedback.js, outside this change). Only `closeRest` says so: history.js pins a rewind point at every `rest`
// event, which a rest that ends because time passes must not move. Players are sent both as they are (a rest is the party's).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { apply } from '../src/engine.js';
import { newGame } from '../src/scenario.js';
import { viewEvents } from '../src/view.js';

const DM = { role: 'dm', userId: 'dm' };
const P = { role: 'player', userId: 'u1' };
const ok = (r) => { assert.ok(r.ok, r.error); return r; };
const rests = (r) => r.events.filter((e) => e.type === 'rest');
const opened = () => { const s = newGame(5); ok(apply(s, { type: 'shortRest', open: true }, DM)); return s; };

test('a Short Rest that stays open says so; one that is over at once does not; a Long Rest says neither', () => {
  assert.deepEqual(rests(ok(apply(newGame(5), { type: 'shortRest', open: true }, DM))), [{ type: 'rest', short: true, open: true }]);
  assert.deepEqual(rests(ok(apply(newGame(5), { type: 'shortRest' }, DM))), [{ type: 'rest', short: true }]);
  assert.deepEqual(rests(ok(apply(newGame(5), { type: 'rest' }, DM))), [{ type: 'rest' }]);
});

test('closing an open rest sends the done event, once; with none open the action is refused and sends nothing', () => {
  const s = opened();
  const r = ok(apply(s, { type: 'closeRest' }, DM));
  assert.deepEqual(r.events, [{ type: 'rest', short: true, done: true }]);
  assert.equal(s.restOpen, undefined);
  const again = apply(s, { type: 'closeRest' }, DM);
  assert.equal(again.ok, false);
  assert.deepEqual(again.events ?? [], []);
  assert.equal(apply(opened(), { type: 'closeRest' }, P).ok, false, 'a player cannot close it');
});

test('a rest that ends some other way sends no done event (time passing must not move the rewind pin)', () => {
  assert.deepEqual(rests(ok(apply(opened(), { type: 'advanceTime', minutes: 10 }, DM))), []);
  assert.deepEqual(rests(ok(apply(opened(), { type: 'rest' }, DM))), [{ type: 'rest' }]);
  assert.deepEqual(rests(ok(apply(opened(), { type: 'shortRest' }, DM))), [{ type: 'rest', short: true }]);
});

test('a refused rest closes nothing', () => {
  const s = opened();
  assert.equal(apply(s, { type: 'shortRest', open: 'yes' }, DM).ok, false);
  assert.ok(s.restOpen, 'still open');
});

test('players are sent both events as they are', () => {
  const s = newGame(5);
  const a = ok(apply(s, { type: 'shortRest', open: true }, DM)), b = ok(apply(s, { type: 'closeRest' }, DM));
  const told = viewEvents([...a.events, ...b.events], s, P).filter((e) => e.type === 'rest');
  assert.deepEqual(told, [{ type: 'rest', short: true, open: true }, { type: 'rest', short: true, done: true }]);
});
