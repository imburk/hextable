// The events of a Short Rest (#1582): `rest` says with `open: true` that the rest stays open for Hit Point Dice, and closing it (`closeRest`) sends `{ type: 'restClosed', short: true }`.
// It is a type of its own because history.js pins the last rest at every `rest` event, and the close must not move that pin.
// Every other way an open rest ends sends the same `restClosed`, once, and only when one was open (#1587, `endRest` in engine/shared.js).
// Players are sent both as they are (a rest is the party's).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { apply } from '../src/engine.js';
import { newGame } from '../src/scenario.js';
import { viewEvents } from '../src/view.js';
import { createHistory, mark } from '../src/history.js';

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

test('closing an open rest sends restClosed, once; with none open the action is refused and sends nothing', () => {
  const s = opened();
  const r = ok(apply(s, { type: 'closeRest' }, DM));
  assert.deepEqual(r.events, [{ type: 'restClosed', short: true }]);
  assert.equal(s.restOpen, undefined);
  const again = apply(s, { type: 'closeRest' }, DM);
  assert.equal(again.ok, false);
  assert.deepEqual(again.events ?? [], []);
  assert.equal(apply(opened(), { type: 'closeRest' }, P).ok, false, 'a player cannot close it');
});

const closed = (r) => r.events.filter((e) => e.type === 'restClosed');
const CLOSED = [{ type: 'restClosed', short: true }];
const ritual = (s) => apply(s, { type: 'cast', actor: 'cleric', spell: 'detect-magic', ritual: true }, DM);
const readied = () => { const s = newGame(5); s.entities.cleric.spells.push('detect-magic'); return s; };

test('every way an open rest ends sends exactly one restClosed (and moves the rewind pin no further)', () => {
  const ends = {
    'a Long Rest': [{ type: 'rest' }, [{ type: 'rest' }]],
    'another Short Rest': [{ type: 'shortRest' }, [{ type: 'rest', short: true }]],
    'another open Short Rest': [{ type: 'shortRest', open: true }, [{ type: 'rest', short: true, open: true }]],
    'advanceTime': [{ type: 'advanceTime', minutes: 10 }, []],
    'a fight starting': [{ type: 'startEncounter', center: { q: 0, r: 0 }, radius: 8 }, []],
  };
  for (const [name, [action, restEvents]] of Object.entries(ends)) {
    const s = opened(), r = ok(apply(s, action, DM));
    assert.deepEqual(closed(r), CLOSED, name);
    assert.deepEqual(rests(r), restEvents, `${name}: the rest events are as they were`);
    // It is told before whatever ended the rest, so the log reads "finishes" and then the next thing.
    const types = r.events.map((e) => e.type);
    assert.ok(types.indexOf('restClosed') < Math.max(types.indexOf('rest'), 0) || !types.includes('rest'), `${name}: the old rest finishes first`);
    assert.equal(s.restOpen === undefined, !action.open, `${name}: ${action.open ? 'the new rest is open' : 'no rest is open'}`);
  }
});

test('time passing in some other way (a ritual, taking minutes) ends an open rest with a restClosed', () => {
  const s = readied();
  ok(apply(s, { type: 'shortRest', open: true }, DM));
  const r = ok(ritual(s));
  assert.deepEqual(closed(r), CLOSED);
  assert.equal(s.restOpen, undefined);
});

test('with no rest open, no ending sends a restClosed', () => {
  for (const action of [{ type: 'rest' }, { type: 'shortRest' }, { type: 'shortRest', open: true }, { type: 'advanceTime', minutes: 10 }, { type: 'startEncounter', center: { q: 0, r: 0 }, radius: 8 }]) {
    assert.deepEqual(closed(ok(apply(newGame(5), action, DM))), [], action.type);
  }
  assert.deepEqual(closed(ok(ritual(readied()))), []);
  // and a rest already closed is not closed again by what follows
  const s = opened();
  ok(apply(s, { type: 'closeRest' }, DM));
  assert.deepEqual(closed(ok(apply(s, { type: 'advanceTime', minutes: 10 }, DM))), []);
});

test('a refused action that would have ended the rest sends nothing and leaves it open', () => {
  const s = opened();
  for (const action of [{ type: 'advanceTime', minutes: 0 }, { type: 'startEncounter' }]) {
    const r = apply(s, action, DM);
    assert.equal(r.ok, false);
    assert.deepEqual(r.events ?? [], []);
  }
  assert.ok(s.restOpen, 'still open');
  assert.equal(apply(s, { type: 'rest' }, P).ok, false);
  assert.ok(s.restOpen, 'a player cannot end it with a Long Rest');
});

test('a refused rest closes nothing', () => {
  const s = opened();
  assert.equal(apply(s, { type: 'shortRest', open: 'yes' }, DM).ok, false);
  assert.ok(s.restOpen, 'still open');
});

test('players are sent both events as they are', () => {
  const s = newGame(5);
  const a = ok(apply(s, { type: 'shortRest', open: true }, DM)), b = ok(apply(s, { type: 'closeRest' }, DM));
  const told = viewEvents([...a.events, ...b.events], s, P).filter((e) => e.type === 'rest' || e.type === 'restClosed');
  assert.deepEqual(told, [{ type: 'rest', short: true, open: true }, { type: 'restClosed', short: true }]);
});

test('players are sent the restClosed of every other ending exactly as the DM is', () => {
  for (const action of [{ type: 'rest' }, { type: 'shortRest' }, { type: 'advanceTime', minutes: 10 }, { type: 'startEncounter', center: { q: 0, r: 0 }, radius: 8 }]) {
    const r = ok(apply(opened(), action, DM)), s = newGame(5);
    assert.deepEqual(closed({ events: viewEvents(r.events, s, P) }), CLOSED, action.type);
  }
});

test('closing an open rest does not move the rewind pin of the last rest', () => {
  const s = newGame(9), h = createHistory();
  const step = (action) => { const before = mark(s), r = ok(apply(s, action, DM)); h.record(before, s, 'x'); h.track(action, r.events, before, s); return r; };
  step({ type: 'shortRest', open: true });
  const pin = JSON.stringify(h.dump().pins.rest);
  assert.ok(pin && pin !== 'null');
  step({ type: 'closeRest' });
  assert.equal(JSON.stringify(h.dump().pins.rest), pin, 'the pin is where the rest left it, with the rest still open');
  assert.deepEqual(h.pins(), { fight: false, rest: true });
});

test('the other endings do not move the rewind pin of the last rest either', () => {
  const s = newGame(9), h = createHistory();
  const step = (action) => { const before = mark(s), r = ok(apply(s, action, DM)); h.record(before, s, 'x'); h.track(action, r.events, before, s); return r; };
  step({ type: 'shortRest', open: true });
  const pin = JSON.stringify(h.dump().pins.rest);
  step({ type: 'advanceTime', minutes: 5 });
  assert.equal(JSON.stringify(h.dump().pins.rest), pin, 'time passing ends the rest and the pin stays');
});
