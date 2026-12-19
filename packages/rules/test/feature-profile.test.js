// What a class feature's action is for, read from its steps (effects.js `featureProfile`; DEBT T339): the client takes the first foe a tap meets for a feature that harms and
// the first friend for one that helps. Read over the SRD class features, and over small actions for the cases the SRD does not show.
import test from 'node:test';
import assert from 'node:assert/strict';
import { CONTENT } from '../src/content/index.js';
import { featureProfile } from '../src/effects.js';

const action = (id) => {
  let found = null;
  const deep = (o) => {
    if (found || !o || typeof o !== 'object') return;
    if (Array.isArray(o)) return o.forEach(deep);
    if (o.id === id && o.grants?.action) { found = o.grants.action; return; }
    Object.values(o).forEach(deep);
  };
  for (const c of Object.values(CONTENT.classes)) deep(c);
  assert.ok(found, `${id} is a class feature with an action`);
  return found;
};
const one = (steps, extra = {}) => ({ time: 'action', target: { creature: { range: [30, 30] } }, effects: steps, ...extra });

test('Stunning Strike (a save, then a condition) harms the one creature hit: it is aimed at that creature, so it has no reach of its own', () => {
  // docs/specs/on-hit.md, Decision 4: its action has `hit`, so it is a choice made after a hit, not aimed from afar; far is null.
  assert.deepEqual(featureProfile(action('stunning-strike')), { harmful: true, helps: false, single: true, far: null });
  assert.deepEqual(action('stunning-strike').hit, { with: 'monk', once: 'turn' });
});
test('Hurl Through Hell (a save, damage) harms one creature far off', () => {
  const p = featureProfile(action('hurl-through-hell'));
  assert.ok(p.harmful && !p.helps && p.single);
});
test('Lay on Hands (a pool of healing) and Bardic Inspiration (a helping modifier) help one creature', () => {
  assert.deepEqual(featureProfile(action('lay-on-hands')), { harmful: false, helps: true, single: true, far: 5 });
  const p = featureProfile(action('bardic-inspiration'));
  assert.ok(p.helps && !p.harmful && p.single && p.far === 60);
});
test('Divine Spark reads the mode chosen: heal helps, radiant and necrotic harm; with no mode it has no side', () => {
  const a = action('divine-spark');
  assert.ok(featureProfile(a, 'heal').helps && !featureProfile(a, 'heal').harmful);
  for (const m of ['radiant', 'necrotic']) assert.ok(featureProfile(a, m).harmful && !featureProfile(a, m).helps, m);
  assert.deepEqual(featureProfile(a), { harmful: false, helps: false, single: false, far: null });
  assert.deepEqual(featureProfile(a, 'no-such-mode'), { harmful: false, helps: false, single: false, far: null });
  assert.equal(featureProfile(a, 'heal').far, 30);
});
test('a feature that does neither (no steps, a form, an extra action) has no side', () => {
  for (const id of ['wild-shape', 'action-surge', 'flurry-of-blows', 'divine-sense']) {
    const p = featureProfile(action(id));
    assert.ok(!p.harmful && !p.helps, id);
  }
});
test('a feature for several creatures is not single (Abjure Foes, Intimidating Presence)', () => {
  assert.equal(featureProfile(action('abjure-foes')).single, false);
  assert.equal(featureProfile(action('intimidating-presence')).single, false);
  assert.equal(featureProfile(one([{ heal: '1d4' }], { target: { creature: { range: [30, 30], count: 2 } } })).single, false);
});
test('harm wins over help, as for a spell; a drain is not a heal; a manual step says nothing', () => {
  assert.equal(featureProfile(one([{ damage: '1d6', type: 'radiant' }, { heal: '1d6' }])).harmful, true);
  assert.equal(featureProfile(one([{ damage: '1d6', type: 'radiant' }, { heal: '1d6' }])).helps, false);
  assert.equal(featureProfile(one([{ heal: { drain: 0.5 } }])).helps, false);
  assert.deepEqual(featureProfile(one([{ manual: 'The DM applies it.' }])), { harmful: false, helps: false, single: true, far: 30 });
  assert.deepEqual(featureProfile(one([])), { harmful: false, helps: false, single: true, far: 30 });
});
test('a benefit condition helps, another condition harms, a move step is neither', () => {
  assert.equal(featureProfile(one([{ condition: 'invisible' }])).helps, true);
  assert.equal(featureProfile(one([{ condition: 'prone' }])).harmful, true);
  const p = featureProfile(one([{ move: 10, dir: 'away' }]));
  assert.ok(!p.harmful && !p.helps);
});
test('data that is not an action reads as no side', () => {
  assert.deepEqual(featureProfile(undefined), { harmful: false, helps: false, single: false, far: null });
  assert.deepEqual(featureProfile(null, 'x'), { harmful: false, helps: false, single: false, far: null });
});
