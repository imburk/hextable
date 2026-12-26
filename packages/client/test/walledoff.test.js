// #2202: the aim of an area names those a wall keeps out of it, and says nothing where no wall does.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { shelterWords, walledOff } from '../walledoff.js';

const foe = (id) => ({ id, name: id });
// An area that catches everyone when the map has no wall, and only `a` when it has one.
const aim = (S) => ({ targets: S.map.walls.length ? [foe('a')] : [foe('a'), foe('b'), foe('c'), foe('d')] });

test('those a wall shelters are those a bare map would add', () => {
  const S = { map: { walls: [{}], objects: [] } };
  assert.deepEqual(walledOff(aim, S, {}, 'x', {}, 0, { q: 0, r: 0 }, undefined, aim(S).targets).map((x) => x.id), ['b', 'c', 'd']);
  assert.equal(S.map.walls.length, 1);      // the state itself is not touched
});
test('nothing is said with no wall, no aim, or an area the engine refuses', () => {
  const S = { map: { walls: [], objects: [] } };
  assert.deepEqual(walledOff(aim, S, {}, 'x', {}, 0, { q: 0, r: 0 }, undefined, aim(S).targets), []);
  assert.deepEqual(walledOff(aim, { map: { walls: [{}], objects: [] } }, {}, 'x', {}, 0, null, undefined, []), []);
  assert.deepEqual(walledOff(() => { throw new Error('no'); }, { map: { walls: [{}], objects: [] } }, {}, 'x', {}, 0, { q: 0, r: 0 }, undefined, []), []);
});
test('the words name one or two, and count more', () => {
  assert.equal(shelterWords([]), '');
  assert.equal(shelterWords([foe('Ogre')]), ' (a wall shelters Ogre)');
  assert.equal(shelterWords([foe('Ogre'), foe('Bat')]), ' (a wall shelters Ogre and Bat)');
  assert.equal(shelterWords([foe('a'), foe('b'), foe('c')]), ' (a wall shelters 3 creatures)');
});
