// #2304: the toast and the foot line for a handout come from `handoutShown`, and that event reaches only those it is shown to.
import test from 'node:test';
import assert from 'node:assert/strict';
import { apply } from '../src/engine.js';
import { newGame } from '../src/scenario.js';
import { viewEvents } from '../src/view.js';

test('only the players a handout is shown to are sent the event that says it, and never who else', () => {
  const s = newGame(1), DM = { role: 'dm', userId: 'dm' };
  const made = apply(s, { type: 'handout', handout: { title: 'The letter', text: 'Come at once.' } }, DM);
  assert.ok(made.ok, made.error);
  const show = apply(s, { type: 'showHandout', handout: s.handouts[0].id, to: ['ana'] }, DM);
  assert.ok(show.ok, show.error);
  const told = (userId) => viewEvents(show.events, s, { role: 'player', userId }).filter((e) => e.type === 'handoutShown');
  assert.deepEqual(told('ana'), [{ type: 'handoutShown', handout: s.handouts[0].id, title: 'The letter' }]);
  assert.deepEqual(told('bo'), []);
  assert.ok(!JSON.stringify(viewEvents(show.events, s, { role: 'player', userId: 'bo' })).includes('The letter'));
});
