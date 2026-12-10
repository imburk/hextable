// #1387: which creature a tap picks when its ray meets a friend and a foe. An attack or a hostile spell aimed at one creature takes the foe; a friend stays pickable on purpose.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { foeFirst, sideFirst, tapSide } from '../pickui.js';
import { CONTENT } from '../../rules/src/content/index.js';
import { featureProfile } from '../../rules/src/effects.js';

const foes = new Set(['orc', 'imp']), ok = { valid: () => true, foe: (x) => foes.has(x) };

test('a friend drawn in front of a foe does not take the tap: the foe behind it is picked', () => {
  assert.equal(foeFirst(['cleric', 'orc'], 'cleric', ok), 'orc');
});
test('a friend with no foe behind it along the ray is picked, as the player aimed at it', () => {
  assert.equal(foeFirst(['cleric'], 'cleric', ok), 'cleric');
  assert.equal(foeFirst(['cleric', 'rogue'], 'cleric', ok), 'cleric');
});
test('a foe met first stays picked, and the first of two foes wins', () => {
  assert.equal(foeFirst(['orc', 'cleric'], 'orc', ok), 'orc');
  assert.equal(foeFirst(['cleric', 'imp', 'orc'], 'cleric', ok), 'imp');
});
test('a foe the action cannot target is passed over', () => {
  assert.equal(foeFirst(['cleric', 'orc', 'imp'], 'cleric', { ...ok, valid: (x) => x !== 'orc' }), 'imp');
  assert.equal(foeFirst(['cleric', 'orc'], 'cleric', { ...ok, valid: (x) => x !== 'orc' }), 'cleric');
});
test('with no list along the ray the tapped creature stands, and no creature stays none', () => {
  assert.equal(foeFirst(undefined, 'cleric', ok), 'cleric');
  assert.equal(foeFirst([], null, ok), null);
  assert.equal(foeFirst(['orc'], null, ok), 'orc');
});

// #1599: a spell that helps, aimed at one creature, is the mirror: the first friend along the ray.
const friends = new Set(['cleric', 'rogue']), kind = { valid: () => true, want: (x) => friends.has(x) };

test('a foe drawn in front of a wounded friend does not take a healing tap: the friend behind it is picked', () => {
  assert.equal(sideFirst(['orc', 'rogue'], 'orc', kind), 'rogue');
});
test('a healing tap on a foe with no friend along the ray picks the foe, so a foe can still be chosen on purpose', () => {
  assert.equal(sideFirst(['orc'], 'orc', kind), 'orc');
  assert.equal(sideFirst(['orc', 'imp'], 'orc', kind), 'orc');
});
test('a friend the spell may not target is passed over, and the ray is walked nearest first', () => {
  assert.equal(sideFirst(['orc', 'cleric', 'rogue'], 'orc', { ...kind, valid: (x) => x !== 'cleric' }), 'rogue');
  assert.equal(sideFirst(['orc', 'cleric', 'rogue'], 'orc', kind), 'cleric');
  assert.equal(sideFirst(undefined, 'orc', kind), 'orc');
  assert.equal(sideFirst([], null, kind), null);
});
test('foeFirst is sideFirst with the foes wanted', () => {
  assert.equal(foeFirst(['cleric', 'orc'], 'cleric', ok), sideFirst(['cleric', 'orc'], 'cleric', { valid: ok.valid, want: ok.foe }));
});

test('the renderer sends the creatures a ray meets, and the app asks foeFirst for attacks and harmful spells', () => {
  const r = readFileSync(new URL('../render-three.js', import.meta.url), 'utf8'), a = readFileSync(new URL('../app.js', import.meta.url), 'utf8');
  assert.match(r, /return first \? \{ id: first, hex: this\.state\.entities\[first\]\.pos, along \}/);
  assert.match(a, /sideFirst\(hit\.along, hit\.id/);
  assert.match(a, /tapSide\(/);      // the harms and helps reading moved into pickui.js tapSide (T339); pickui.test.js pins it
  assert.match(a, /\(a friend\)/);
});

// DEBT T339: a class feature aimed at one creature takes the first foe (it harms) or the first friend (it helps) along the ray, by what the SRD feature's steps do.
const feature = (id) => { let found = null; const deep = (o) => { if (found || !o || typeof o !== 'object') return; if (Array.isArray(o)) return o.forEach(deep); if (o.id === id && o.grants?.action) { found = o.grants.action; return; } Object.values(o).forEach(deep); }; Object.values(CONTENT.classes).forEach(deep); assert.ok(found, id); return found; };
const pick = (along, id, a, mode) => {
  const side = tapSide({ kind: 'feature', feature: featureProfile(a, mode) });
  return side ? sideFirst(along, id, { valid: () => true, want: (x) => foes.has(x) === (side === 'foe') }) : id;
};
test('a feature that helps (Lay on Hands, Bardic Inspiration, Divine Spark: Heal) takes the friend behind a foe, and a foe is not picked past a friend in front', () => {
  for (const [id, mode] of [['lay-on-hands'], ['bardic-inspiration'], ['divine-spark', 'heal']]) {
    assert.equal(pick(['orc', 'cleric'], 'orc', feature(id), mode), 'cleric', id);
    assert.equal(pick(['cleric', 'orc'], 'cleric', feature(id), mode), 'cleric', id);
  }
});
test('a feature that harms (Stunning Strike, Hurl Through Hell, Divine Spark: Radiant) takes the foe behind a friend', () => {
  for (const [id, mode] of [['stunning-strike'], ['hurl-through-hell'], ['divine-spark', 'radiant'], ['divine-spark', 'necrotic']]) {
    assert.equal(pick(['cleric', 'orc'], 'cleric', feature(id), mode), 'orc', id);
    assert.equal(pick(['orc', 'cleric'], 'orc', feature(id), mode), 'orc', id);
  }
});
test('a feature with no side keeps the creature the ray met first; a friend with no foe behind it is still picked by a feature that harms', () => {
  assert.equal(pick(['cleric', 'orc'], 'cleric', feature('divine-spark')), 'cleric');          // a mode not chosen yet
  assert.equal(pick(['cleric', 'orc'], 'cleric', feature('divine-sense')), 'cleric');
  assert.equal(pick(['cleric'], 'cleric', feature('stunning-strike')), 'cleric');
});
test('the app reads the feature armed by its own steps (featureProfile, the mode chosen) and no longer leaves it as it was', () => {
  const a = readFileSync(new URL('../app.js', import.meta.url), 'utf8');
  assert.match(a, /featureProfile\(a, mode\.extra\?\.mode\)/);
  assert.match(a, /tapSide\(\{ kind: mode\.kind/);
  assert.doesNotMatch(a, /A feature aimed at one creature is left as it was/);
});
