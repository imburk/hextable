// #2439: the opened-chest card and the words Undo reads for a use of an object.
import test from 'node:test';
import assert from 'node:assert/strict';
import { apply } from '../src/engine.js';
import { newGame } from '../src/scenario.js';
import { noteManual } from '../src/todo.js';
import { describeStep, mark } from '../src/history.js';

const DM = { role: 'dm' };
const NOTE = (name, actor) => ({ type: 'manual', actor, name, partial: true, text: `X opened the ${name}: give what is inside.` });

test('the opened-chest card offers its opener, and is made once for a chest and a hero', () => {
  const s = newGame(7), hero = s.entities.fighter;
  s.map.objects.push({ id: 'c1', def: 'chest', level: s.map.levels[0].id, at: { q: hero.pos.q + 1, r: hero.pos.r }, state: 'open' });
  noteManual(s, NOTE('Chest', 'fighter'));
  assert.equal(s.todo.cards.length, 1);
  assert.equal(s.todo.cards[0].give, 'fighter');
  s.todo.cards = [];      // dismissed, then the chest is shut and opened again
  noteManual(s, NOTE('Chest', 'fighter'));
  assert.equal(s.todo.cards.length, 0);
  noteManual(s, NOTE('Chest', 'wizard'));
  assert.equal(s.todo.cards.length, 1, 'another hero is told of');
});

test('Undo words for a use say what was done, and the DM\'s own tap credits no hero', () => {
  const s = newGame(7), hero = s.entities.fighter;
  s.map.objects.push({ id: 'd1', def: 'door-wooden', level: s.map.levels[0].id, at: { q: hero.pos.q + 1, r: hero.pos.r }, state: 'closed' });
  const before = mark(s), action = { type: 'use', actor: 'fighter', object: 'd1', verb: 'open' };
  const res = apply(s, { ...action, byDM: true }, DM);
  assert.ok(res.ok, res.error);
  const dm = describeStep({ ...action, byDM: true }, res.events, before, s);
  assert.equal(dm.label, 'The wooden door was opened');
  assert.equal(describeStep(action, res.events, before, s).label, `${hero.name} opened the wooden door`);
  assert.doesNotMatch(dm.shown ?? '', /door/, 'players are told nothing of what it was');
  // #2441: nor is a hero said to have done what the DM did.
  assert.equal(dm.shown, 'Something on the map was changed');
  assert.equal(describeStep(action, res.events, before, s).shown, `${hero.name} used something`);
});
