// A turn by keys (#1839, docs/specs/keyboard.md): the order V and C go through the lit creatures, the mark and when it goes, and the words the hint bar says of it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PRESETS, ACTIONS, actionOf } from '../keys.js';
import { HEX, SQUARE } from '../../rules/src/grid.js';
import { mkdtempSync, cpSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { after } from 'node:test';
// #2355: the module asks the rules which refusals are for something solid between, so it is read beside them, as the page lays them (`./shared`).
const laid = mkdtempSync(join(tmpdir(), 'targetkeys-'));
cpSync(new URL('../../rules/src', import.meta.url), join(laid, 'shared'), { recursive: true });
cpSync(new URL('..', import.meta.url), laid, { recursive: true, filter: (p) => !/[\\/](vendor|test)$/.test(p) });
after(() => rmSync(laid, { recursive: true, force: true }));
const { orderTargets, stepMark, keepMark, markWords, aimKey } = await import(pathToFileURL(join(laid, 'targetkeys.js')));

const at = (m) => (id) => m[id] ?? null;

test('the order is nearest first, then round clockwise from north, then by id', () => {
  const from = { q: 0, r: 0 };
  // On hexes the six neighbours are as near as each other: they come round clockwise from the north-most one.
  const ring = HEX.DIRS.map(([q, r], i) => ['n' + i, { q, r }]);
  const pos = { far: { q: 3, r: 0 }, ...Object.fromEntries(ring) };
  const got = orderTargets(HEX, from, ['far', ...ring.map(([id]) => id)], at(pos));
  assert.equal(got.at(-1), 'far');
  assert.equal(got.length, 7);
  const ang = (id) => { const w = HEX.toWorld(pos[id]), o = HEX.toWorld(from), a = Math.atan2(w.x - o.x, -(w.z - o.z)); return a < 0 ? a + 2 * Math.PI : a; };
  for (let i = 1; i < 6; i++) assert.ok(ang(got[i]) > ang(got[i - 1]), 'clockwise');
  // Whatever order the ids come in, the order is the same (steady).
  assert.deepEqual(orderTargets(HEX, from, [...got].reverse(), at(pos)), got);
});

test('equal distance and direction fall back to the id; a creature with no place is left out', () => {
  const pos = { b: { q: 2, r: 0, z: 0 }, a: { q: 2, r: 0, z: 5 }, c: { q: 1, r: 0 } };
  assert.deepEqual(orderTargets(HEX, { q: 0, r: 0 }, ['b', 'a', 'c', 'gone'], at(pos)), ['c', 'a', 'b']);
});

test('squares: a side neighbour, a diagonal and one further off', () => {
  const pos = { e: { q: 1, r: 0 }, ne: { q: 1, r: -1 }, far: { q: 4, r: 4 } };
  const got = orderTargets(SQUARE, { q: 0, r: 0 }, ['far', 'ne', 'e'], at(pos));
  assert.equal(got.at(-1), 'far');
  assert.equal(got.length, 3);
});

test('V steps on round and back to the start; C goes the other way; with no mark V takes the first and C the last', () => {
  const o = ['a', 'b', 'c'];
  assert.equal(stepMark(o, null, 1), 'a');
  assert.equal(stepMark(o, null, -1), 'c');
  assert.equal(stepMark(o, 'a', 1), 'b');
  assert.equal(stepMark(o, 'c', 1), 'a');
  assert.equal(stepMark(o, 'a', -1), 'c');
  assert.equal(stepMark(o, 'gone', 1), 'a');
  assert.equal(stepMark([], null, 1), null);
  assert.equal(stepMark(['x'], 'x', 1), 'x');
});

test('the mark goes when the aim is put away, the turn changes, the selection changes or the creature is not lit', () => {
  const m = { id: 'g1', aim: aimKey({ kind: 'attack', id: 'sword' }), turn: '1:1:0', sel: 'p1' };
  const now = { lit: ['g1', 'g2'], aim: m.aim, turn: m.turn, sel: 'p1' };
  assert.equal(keepMark(m, now), m);
  assert.equal(keepMark(m, { ...now, lit: [] }), null, 'aim put away: nothing lit');
  assert.equal(keepMark(m, { ...now, lit: ['g2'] }), null, 'no longer lit');
  assert.equal(keepMark(m, { ...now, aim: aimKey({ kind: 'attack', id: 'bow' }) }), null, 'another aim');
  assert.equal(keepMark(m, { ...now, turn: '1:1:1' }), null, 'turn changed');
  assert.equal(keepMark(m, { ...now, sel: 'p2' }), null, 'selection changed');
  assert.equal(keepMark(null, now), null);
  assert.equal(aimKey({ kind: 'move' }), '');
});

test('the hint bar names the marked one and what Enter would say', () => {
  assert.equal(markWords({ name: 'Goblin 1', feet: 10, cover: 'half cover' }), 'Marked: Goblin 1, 10 ft, half cover. Enter takes it.');
  assert.equal(markWords({ name: 'Wolf', feet: 40, why: 'Out of reach.' }), 'Marked: Wolf, 40 ft. Enter would say: Out of reach.');
  assert.equal(markWords({ name: 'Wren', feet: 5, friend: true }), 'Marked: Wren, 5 ft. Not an enemy: Enter asks first.');
  assert.equal(markWords({ name: 'Ghoul' }), 'Marked: Ghoul. Enter takes it.');
});

test('every preset binds N, V, C and Enter to the turn keys, and nothing else takes them', () => {
  const want = { endTurn: 'KeyN', targetNext: 'KeyV', targetPrev: 'KeyC', confirmTarget: 'Enter' };
  for (const [id, p] of Object.entries(PRESETS)) {
    for (const [a, code] of Object.entries(want)) {
      assert.deepEqual(p.keys[a], [code], `${id} binds ${a}`);
      assert.equal(ACTIONS[a].kind, 'press');
      assert.equal(actionOf({ code }, p), a, `${id}: ${code} is ${a}`);
    }
  }
});

// #1924 (2): a mark behind a wall says that V goes on to the next foe; a touch has no V, and any other refusal reads as it did.
test('a marked foe behind a wall says V goes on (keys only)', () => {
  const why = 'There is a wall between Sanator and Wolf.';
  assert.equal(markWords({ name: 'Wolf', feet: 10, why }), 'Marked: Wolf, 10 ft. Enter would say: There is a wall between Sanator and Wolf. V for the next foe.');
  assert.equal(markWords({ name: 'Wolf', feet: 10, why, touch: true }), 'Marked: Wolf, 10 ft. A tap would say: There is a wall between Sanator and Wolf.');
  assert.equal(markWords({ name: 'Wolf', feet: 40, why: 'Out of reach.' }), 'Marked: Wolf, 40 ft. Enter would say: Out of reach.');
});

test('a marked creature that is chosen says that the next Enter casts, whatever a tap on it would say now', () => {
  assert.match(markWords({ name: 'Goblin', feet: 10, taken: true, why: 'No.' }), /^Marked: Goblin, 10 ft\. Enter casts, V or C mark another\.$/);
});

test('#1874: the words for a marked creature when the last thing used was a finger: a tap, never Enter', () => {
  assert.equal(markWords({ name: 'Goblin 1', feet: 10, cover: 'half cover', touch: true }), 'Marked: Goblin 1, 10 ft, half cover. Tap it to take it.');
  assert.equal(markWords({ name: 'Wolf', feet: 40, why: 'Out of reach.', touch: true }), 'Marked: Wolf, 40 ft. A tap would say: Out of reach.');
  assert.equal(markWords({ name: 'Wren', feet: 5, friend: true, touch: true }), 'Marked: Wren, 5 ft. Not an enemy: a tap asks first.');
  assert.equal(markWords({ name: 'Goblin', feet: 10, taken: true, touch: true }), 'Marked: Goblin, 10 ft. Tap the die to cast it.');
  for (const o of [{}, { why: 'No.' }, { friend: true }, { taken: true }]) assert.doesNotMatch(markWords({ name: 'X', feet: 5, touch: true, ...o }), /Enter/);
  assert.equal(markWords({ name: 'Ghoul' }), 'Marked: Ghoul. Enter takes it.', 'a key still says Enter');
});
