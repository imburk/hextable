// A creature of a place that is not in play can be taken out of the game where it is (#2353, DEBT T536): the send-off takes a hero home from there.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { apply } from '../src/engine.js';
import { newGame } from '../src/scenario.js';
import { viewEvents } from '../src/view.js';
import tavern from '../src/content/maps/tavern.js';

const DM = { role: 'dm' }, PAT = { role: 'player', userId: 'pat' };
const ok = (r) => { assert.equal(r.ok, true, r.error); return r; };
// The fighter and the rogue stay behind in the valley; the cleric and the wizard go on to the mill, which is the place in play.
function split({ seed = 5, before = () => {}, go = ['cleric', 'wizard'] } = {}) {
  const s = newGame(seed);
  for (const id of ['fighter', 'rogue']) s.entities[id].owner = 'pat';
  before(s);
  ok(apply(s, { type: 'nodeAdd', node: { name: 'Valley', kind: 'map' }, here: true }, DM));
  ok(apply(s, { type: 'nodeAdd', node: { name: 'Mill', kind: 'map' }, map: structuredClone(tavern) }, DM));
  ok(apply(s, { type: 'loadMap', node: 'mill', who: go }, DM));
  for (const id of Object.keys(newGame(seed).entities)) if (!go.includes(id) && s.entities[id]) assert.fail(`${id} did not stay`);
  return s;
}

test('the DM removes a hero kept in a place that is not in play', () => {
  const s = split();
  const r = ok(apply(s, { type: 'remove', actor: 'fighter' }, DM));
  assert.equal(s.parked.valley.entities.fighter, undefined);
  assert.equal(s.entities.fighter, undefined);
  assert.ok(s.parked.valley.entities.rogue);
  assert.equal(s.place, 'mill');
  assert.ok(r.events.some((e) => e.type === 'removed' && e.id === 'fighter' && e.party === true));
  assert.deepEqual(viewEvents(r.events, s, PAT), []);      // players are told of no `remove`, from here or from there
});

test('a hero removed from a parked place lets go of what held it there: a grapple, a ride, a column and a spell', () => {
  const s = split({ go: ['wizard'], before: (s) => ok(apply(s, { type: 'cast', actor: 'cleric', spell: 'shield-of-faith', targets: ['fighter'], slot: 1 }, DM)) });
  const rec = s.parked.valley, { fighter, rogue, cleric } = rec.entities;
  assert.ok(rec.effects.some((fx) => fx.source === 'cleric'));
  rogue.cond.grappled = { source: 'fighter', holds: [{ by: 'fighter', with: 'x', range: 5, escape: 12 }] };
  rogue.follow = 'fighter';
  cleric.rider = 'fighter';
  fighter.riding = { on: 'cleric', size: cleric.size };
  const r = ok(apply(s, { type: 'remove', actor: 'fighter' }, DM));
  assert.equal(rogue.cond.grappled, undefined);
  assert.equal(s.parked.valley.entities.rogue.follow, undefined);
  assert.equal(s.parked.valley.entities.cleric.rider, undefined);
  assert.deepEqual(s.parked.valley.effects, [], 'the spell was on the fighter alone');
  assert.ok(r.events.some((e) => e.type === 'effectEnd' && e.source === 'cleric'));
  assert.ok(r.events.some((e) => e.type === 'condEnd' && e.id === 'rogue' && e.cond === 'grappled'));
  ok(apply(s, { type: 'remove', actor: 'cleric' }, DM));
  assert.equal(s.place, 'mill');
  assert.ok(s.entities.wizard && !s.parked.valley.entities.cleric);
});

test('the caster taken out of a parked place takes the spell with it', () => {
  const s = split({ go: ['wizard'], before: (s) => ok(apply(s, { type: 'cast', actor: 'cleric', spell: 'shield-of-faith', targets: ['fighter'], slot: 1 }, DM)) });
  assert.ok(s.parked.valley.effects.length);
  ok(apply(s, { type: 'remove', actor: 'cleric' }, DM));
  assert.deepEqual(s.parked.valley.effects, []);
  assert.ok(s.parked.valley.entities.fighter);
});

test('a refused removal from a parked place changes nothing; a player removes nobody, and a creature that is no hero is not found there', () => {
  const s = split();
  s.parked.valley.entities.fighter.pocket = { f: { id: 'f', name: 'Owl' } };
  const before = JSON.stringify(s);
  assert.match(apply(s, { type: 'remove', actor: 'fighter' }, DM).error, /pocket dimension/);
  assert.equal(apply(s, { type: 'remove', actor: 'rogue' }, PAT).ok, false);
  const monster = Object.values(s.parked.valley.entities).find((e) => e.kind !== 'pc');
  assert.equal(apply(s, { type: 'remove', actor: monster.id }, DM).error, 'No such creature.');
  assert.equal(JSON.stringify(s), before);
});

test('a place that only held the hero and no map of its own is let go', () => {
  const s = split();
  ok(apply(s, { type: 'nodeAdd', node: { name: 'Road inn', kind: 'scene' } }, DM));
  ok(apply(s, { type: 'place', who: ['fighter'], node: 'road-inn' }, DM));
  ok(apply(s, { type: 'remove', actor: 'fighter' }, DM));
  assert.equal(s.parked['road-inn'], undefined);
});

// The guard itself: what ends on another creature of that place is marked for the DM alone. (view-events.js would also drop it as a creature players do not know, so no player byte depends on the mark today.)
test('what ends on another creature of the parked place is marked for the DM alone', () => {
  // The wizard holds Invisibility on a foe; taking the wizard out ends it, and that `condEnd` names no party creature.
  const s = split({ before: (g) => {
    const w = g.entities.wizard, foe = g.entities.m1;
    w.spells.push('invisibility'); w.prepared?.push('invisibility');
    w.slots = { ...w.slots, 2: 1 };
    foe.pos = { ...w.pos, q: w.pos.q + 1 };
    ok(apply(g, { type: 'cast', actor: 'wizard', spell: 'invisibility', slot: 2, targets: ['m1'] }, DM));
  }, go: ['fighter', 'rogue', 'cleric'] });
  const r = ok(apply(s, { type: 'remove', actor: 'wizard' }, DM));
  const ended = r.events.filter((e) => e.type === 'condEnd' && e.id === 'm1');
  assert.equal(ended.length, 1);
  assert.equal(ended[0].hush, true);
});

test('the berries of a caster removed from a parked place vanish from a creature in the place in play', () => {
  // Cast where the party is, then handed to the fighter in the place that is then in play.
  const back = split({ go: ['fighter', 'rogue', 'wizard'], before: (g) => { g.entities.cleric.spells.push('goodberry'); g.entities.cleric.prepared?.push('goodberry'); ok(apply(g, { type: 'cast', actor: 'cleric', spell: 'goodberry', slot: 1 }, DM)); } });
  const cleric = back.parked.valley.entities.cleric, fighter = back.entities.fighter;
  const berries = (e) => (e.sheet.items ?? []).filter((i) => typeof i === 'object' && i.from);
  fighter.sheet.items = [...(fighter.sheet.items ?? []), ...berries(cleric)];
  cleric.sheet.items = cleric.sheet.items.filter((i) => !(typeof i === 'object' && i.from));
  assert.ok(berries(fighter).length);
  const r = ok(apply(back, { type: 'remove', actor: 'cleric' }, DM));
  assert.equal(berries(fighter).length, 0);
  assert.ok(r.events.some((e) => e.type === 'gear' && e.id === 'fighter' && !e.hush));
  assert.ok(!('@here' in back.parked));
});
