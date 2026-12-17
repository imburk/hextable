// #1905 (the replay KT26, WAIT1): with Skip pressed, the update that ends a foe's turn and hands the table to a hero was judged by the state after it, so it counted as the hero's turn
// and every dice group in it was thrown at full length: a foe's end-of-turn save in Moonbeam and its damage took 4.1 to 4.3 s. Built on the engine's own events, as one viewer is sent them.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { apply, current } from '../../rules/src/engine.js';
import { view, viewEvents } from '../../rules/src/view.js';
import { table, fight, near, DM, ok, U1, U3 } from '../../rules/test/c7-brain-kit.js';
import { diceThrown, diceFrom, hurryHolds } from '../pace.js';

const PLAYER = { role: 'player', userId: 'u1' };      // sent a foe's damage dice but not its save's: the DM is sent both

// A goblin in a Moonbeam the wizard laid on it, the order [goblin, then who comes next], the goblin's turn up. `after` is who is next: a dying hero (a Death Saving Throw begins that turn), a hero,
// or a second goblin. Returns the table before the goblin ends its turn.
function moonbeam({ next = ['rogue', 'fighter', 'cleric'], hp = 300, hide = false } = {}) {
  const s = table('hex');
  const g = near(s, 'fighter', 'goblin-warrior', {}, { min: 1, max: 3 });
  s.entities.wizard.spells.push('moonbeam'); Object.assign(s.entities.wizard, { slots: { 1: 4, 2: 3, 3: 3 }, slotsMax: { 1: 4, 2: 3, 3: 3 } });
  s.entities[g].hp = s.entities[g].maxHp = 300;
  fight(s, 'hex');
  const enc = s.encounter, byId = (id) => enc.order.find((o) => o.id === id);
  enc.order = [byId('wizard'), byId(g), ...next.map(byId)]; enc.turn = 0;
  ok(apply(s, { type: 'cast', actor: 'wizard', spell: 'moonbeam', hex: s.entities[g].pos }, U3));
  ok(apply(s, { type: 'endTurn', actor: 'wizard' }, DM));
  assert.equal(current(s), g);
  s.entities[g].hp = hp;
  if (hide) s.entities[g].hidden = true;
  return { s, g };
}
// The goblin ends its turn: what this viewer is sent of it, and the state it is sent.
function endsTurn(world, viewer = DM) {
  const { s, g } = world, r = ok(apply(s, { type: 'endTurn', actor: g }, DM));
  return { events: viewEvents(r.events, s, viewer), S: view(s, viewer), all: r.events };
}
const diced = (events) => events.map((e, i) => [i, e]).filter(([, e]) => e.dice?.length).map(([i, e]) => `${e.type}:${e.id ?? e.target}`);
const thrownOf = (events, from) => diced(events.slice(from).map((e) => e));

test('the fault: the update that ends a foe\'s turn in Moonbeam and starts a dying hero\'s is judged as the hero\'s, so it was thrown whole', () => {
  const { events, S } = endsTurn(moonbeam({ next: ['rogue', 'fighter'] }));
  assert.deepEqual(events.filter((e) => e.dice?.length).map((e) => e.type), ['save', 'damage'], 'a foe\'s end-of-turn save and its damage');
  assert.equal(hurryHolds(S, true), false, 'the state after is a hero\'s turn: the hurry is over');
  assert.equal(diceThrown(S, true), true, 'the whole update was judged by it');
});

test('a hurry: the foe\'s end-of-turn save and damage are not thrown, the hero\'s Death Saving Throw is (#1905)', () => {
  const w = moonbeam({ next: ['rogue', 'fighter', 'cleric'] });
  w.s.entities.rogue.hp = 0;
  const { events, S } = endsTurn(w);
  assert.deepEqual(events.filter((e) => e.dice?.length).map((e) => `${e.type}:${e.id ?? e.target}`), ['save:' + w.g, 'damage:' + w.g, 'deathSave:rogue'], 'the true order');
  assert.equal(current(w.s), 'fighter');
  const from = diceFrom(S, true, events);
  assert.deepEqual(thrownOf(events, from), ['deathSave:rogue']);
});

test('a hero who comes next with no roll at the start of the turn: nothing is thrown', () => {
  const { events, S } = endsTurn(moonbeam({ next: ['rogue', 'fighter'] }));
  assert.deepEqual(thrownOf(events, diceFrom(S, true, events)), []);
});

test('no hurry, a hurry held by a question, or an update that is undone, redone or sent anew: every die is thrown as today', () => {
  const w = moonbeam({ next: ['rogue', 'fighter'] }); w.s.entities.rogue.hp = 0;
  const { events, S } = endsTurn(w), all = diced(events);
  assert.equal(all.length, 3);
  assert.deepEqual(thrownOf(events, diceFrom(S, false, events)), all, 'no hurry');
  assert.deepEqual(thrownOf(events, diceFrom({ ...S, pending: { type: 'reaction' } }, true, events)), all, 'a question in the update (#1886)');
  assert.deepEqual(thrownOf(events, diceFrom({ ...S, prompt: { waiting: true } }, 'held', events)), all, 'held, with a question');
  assert.deepEqual(thrownOf(events, diceFrom(S, true, events, { broken: true })), all, 'an undo, a redo or a table sent anew (#1870)');
});

test('the run goes on to another foe: the whole update is hurried, as before', () => {
  const s = table('hex');
  const gs = [1, 2].map(() => near(s, 'fighter', 'goblin-warrior', {}, { min: 1, max: 3 }));
  s.entities.wizard.spells.push('moonbeam'); Object.assign(s.entities.wizard, { slots: { 1: 4, 2: 3, 3: 3 }, slotsMax: { 1: 4, 2: 3, 3: 3 } });
  s.entities[gs[0]].hp = s.entities[gs[0]].maxHp = 300;
  fight(s, 'hex');
  const enc = s.encounter, byId = (id) => enc.order.find((o) => o.id === id);
  enc.order = [byId('wizard'), byId(gs[0]), byId(gs[1]), byId('rogue')]; enc.turn = 0;
  ok(apply(s, { type: 'cast', actor: 'wizard', spell: 'moonbeam', hex: s.entities[gs[0]].pos }, U3));
  ok(apply(s, { type: 'endTurn', actor: 'wizard' }, DM));
  const { events, S } = endsTurn({ s, g: gs[0] });
  assert.ok(diced(events).length >= 2);
  assert.equal(diceFrom(S, true, events), events.length, 'nothing is thrown');
  assert.equal(diceFrom(S, 'held', events), events.length, 'a hurry that a question held and an answer has released');
});

test('the fight ends in that update: the dice that led to it are the run\'s, not thrown (#1905)', () => {
  const w = moonbeam({ next: ['rogue', 'fighter'], hp: 1 });
  const { events, S, all } = endsTurn(w);
  assert.ok(all.some((e) => e.type === 'encounterEnd'), 'the zone killed the last foe');
  assert.ok(diced(events).length >= 1);
  assert.equal(S.encounter ?? null, null);
  assert.deepEqual(thrownOf(events, diceFrom(S, true, events)), []);
  assert.deepEqual(thrownOf(events, diceFrom(S, false, events)), diced(events));
});

test('a creature the viewer is told nothing of ends its turn: only what this viewer is sent is judged (#1905)', () => {
  const w = moonbeam({ next: ['rogue', 'fighter', 'cleric'], hide: true });
  w.s.entities.rogue.hp = 0;
  const { events, S, all } = endsTurn(w, PLAYER);
  assert.ok(all.some((e) => e.type === 'save' && e.id === w.g), 'the goblin rolled its save');
  assert.ok(!events.some((e) => e.id === w.g), 'but the player is not sent it');
  assert.deepEqual(thrownOf(events, diceFrom(S, true, events)), ['deathSave:rogue'], 'the hero\'s own roll is thrown, as when nothing is hidden');
  assert.deepEqual(thrownOf(events, diceFrom(S, false, events)), ['deathSave:rogue']);
});

test('a creature the viewer is told nothing of takes the next turn: it reads as a foe\'s, the hurry holds and nothing is thrown (#1905)', () => {
  const s = table('hex');
  const gs = [1, 2].map(() => near(s, 'fighter', 'goblin-warrior', {}, { min: 1, max: 3 }));
  s.entities.wizard.spells.push('moonbeam'); Object.assign(s.entities.wizard, { slots: { 1: 4, 2: 3, 3: 3 }, slotsMax: { 1: 4, 2: 3, 3: 3 } });
  s.entities[gs[0]].hp = s.entities[gs[0]].maxHp = 300;
  fight(s, 'hex');
  const enc = s.encounter, byId = (id) => enc.order.find((o) => o.id === id);
  enc.order = [byId('wizard'), byId(gs[0]), byId(gs[1]), byId('rogue')]; enc.turn = 0;
  ok(apply(s, { type: 'cast', actor: 'wizard', spell: 'moonbeam', hex: s.entities[gs[0]].pos }, U3));
  ok(apply(s, { type: 'endTurn', actor: 'wizard' }, DM));
  s.entities[gs[1]].hidden = true;
  const { events, S } = endsTurn({ s, g: gs[0] }, PLAYER);
  assert.ok(S.encounter.order[S.encounter.turn].someone, 'this viewer is told only that someone acts');
  assert.ok(diced(events).length >= 1, 'the first goblin\'s damage is sent');
  assert.equal(diceFrom(S, true, events), events.length);
  assert.equal(diceFrom(S, false, events), 0);
});
