import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { ofThisFight, whoJoins, cannotWords } from '../hints.js';

const app = readFileSync(new URL('../app.js', import.meta.url), 'utf8');

// #2108 (KT56 minor 4): the turn's hint suggests no creature that stands apart from the fight.
test('a creature left out of the order is not one the hint may suggest', () => {
  const S = { encounter: { order: [{ id: 'hero' }, { id: 'gargoyle' }], apart: ['armor'] } };
  assert.equal(ofThisFight(S, 'gargoyle'), true);
  assert.equal(ofThisFight(S, 'armor'), false);
  assert.equal(ofThisFight({ encounter: { order: S.encounter.order } }, 'armor'), false, 'a player is not sent `apart`: the order says it');
  assert.equal(ofThisFight({}, 'armor'), true, 'no fight');
  assert.ok(app.includes('if (!tapsAt(e, f) || !ofThisFight(S, f.id)) continue;'));
});

// #2108 (KT56 minor 1): past an open way the words are "Step closer to see past it", held 3 s, and the tap walks up where there is a seen cell to walk to.
test('past an open way: the words, and the walk from the player\'s own state', async () => {
  const { STEP_CLOSER_WORDS } = await import('../tilepick.js');
  assert.equal(STEP_CLOSER_WORDS, 'Step closer to see past it.');
  assert.ok(app.includes('way !== PAST_FAR_WORDS ? STEP_CLOSER_WORDS : way'));
  assert.ok(app.includes('else toast(past, true, 3200);'));
  assert.ok(app.includes('moveOptions(previewState(S, e), e).values()'), 'the cells are the preview of the player\'s own state');
});

// #2108 (KT56 minor 3): the join card offers whom the engine's own `joinFight` takes, and says why of the rest.
test('who the Bring button brings is what apply() says of it, and the card names the rest', async () => {
  const { apply } = await import('../../rules/src/engine.js');
  const { newGame } = await import('../../rules/src/scenario.js');
  const { gridOf } = await import('../../rules/src/grid.js');
  const S = newGame(7), G = gridOf(S.map), foe = Object.values(S.entities).find((e) => e.side === 'foe');
  const act = (a) => { const r = apply(S, a, { role: 'dm' }); assert.ok(r.ok, r.error); };
  const party = Object.values(S.entities).filter((e) => e.side === 'party'), [far, ...near] = party;
  const cells = Object.keys(S.map.levels[0].tiles).map((k) => { const [q, r] = k.split(',').map(Number); return { q, r }; });
  const put = (e, list) => list.some((t) => apply(S, { type: 'place', actor: e.id, to: t }, { role: 'dm' }).ok && G.dist(foe.pos, e.pos) > 0);
  for (const e of near) put(e, [...cells].sort((a, b) => G.dist(foe.pos, a) - G.dist(foe.pos, b)));
  put(far, [...cells].sort((a, b) => G.dist(foe.pos, b) - G.dist(foe.pos, a)));
  act({ type: 'startEncounter', center: foe.pos });
  assert.ok(!S.encounter.order.some((o) => o.id === far.id), 'the far hero is outside');
  const before = JSON.stringify(S), who = whoJoins(S, [far.id], apply);
  assert.equal(JSON.stringify(S), before, 'asking changes nothing');
  assert.deepEqual(who.can, []);
  assert.match(who.cannot[0].why, new RegExp(`^${far.name} `));
  assert.ok(app.includes("$('join-yes').hidden = !can.length;") && app.includes('if (who && !who.can.length) return refresh();'));
});
test('the reasons of those who stay out are said once for each reason', () => {
  const why = (n) => `${n} is too far to be brought in: walk into the fight to join.`;
  assert.equal(cannotWords([{ name: 'Jed', why: why('Jed') }, { name: 'Ventus', why: why('Ventus') }]), 'Jed and Ventus are too far to be brought in: walk into the fight to join.');
  assert.equal(cannotWords([{ name: 'Jed', why: why('Jed') }]), why('Jed'));
  assert.equal(cannotWords([{ name: 'Jed', why: '' }]), "Jed can't be brought in now.");
  assert.equal(cannotWords([]), '');
});

// #2108 (KT56 small things 4 and 6).
test('one "Spotted!" to a spot, and a mouse click on a figure behind a hero is the figure\'s', async () => {
  const { onSpot } = await import('../labels.js');
  assert.equal(onSpot([], { x: 0, y: 0 }), false);
  assert.equal(onSpot([{ x: 100, y: 100 }], { x: 140, y: 120 }), true);
  assert.equal(onSpot([{ x: 100, y: 100 }], { x: 300, y: 100 }), false);
  assert.ok(app.includes("!['touch', 'pen', 'mouse'].includes(hit.pointer)"));
});
