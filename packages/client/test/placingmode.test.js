// The DM's placing modes (a monster to spawn, a creature to place) stay in hand over a turn change (#1911): the table's turn moving on is
// not the DM putting them down. Cancel, Escape and the button's second tap are.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { placingStays } from '../timeline.js';

const here = dirname(fileURLToPath(import.meta.url)), src = readFileSync(join(here, '../app.js'), 'utf8');
const MOVE = { kind: 'move' };
const S = (...ids) => ({ entities: Object.fromEntries(ids.map((id) => [id, { id }])) });

test('a monster in hand stays whoever is selected, up or not, and the placing of a creature stays while it is there', () => {
  assert.equal(placingStays({ kind: 'spawn', monster: 'goblin' }, S(), null), true, 'nobody selected');
  assert.equal(placingStays({ kind: 'spawn', monster: 'goblin' }, S('a'), 'a'), true);
  assert.equal(placingStays({ kind: 'place' }, S('a'), 'a'), true);
  assert.equal(placingStays({ kind: 'place' }, S(), 'a'), false, 'the creature to place is gone: nothing to put down');
  for (const m of [MOVE, { kind: 'attack' }, { kind: 'spell' }, { kind: 'encounter' }, { kind: 'party' }]) assert.equal(placingStays(m, S('a'), 'a'), false, m.kind);
});

test('onUpdate does not put a placing mode down for a selected creature that is not up', () => {
  const at = src.indexOf('function onUpdate('), body = src.slice(at, src.indexOf('\n}\n', at));
  const line = body.split('\n').find((l) => /\(!S\.entities\[selId\] \|\| !up\(S\.entities\[selId\]\)\)\) mode = MOVE;/.test(l));
  assert.ok(line, 'the reset line is there');
  assert.match(line, /!placingStays\(mode, S, selId\)/, 'the placing modes are exempt from it (#1911)');
});

test('a turn event selects the hero whose turn it is, but not while something is in hand to place (select() puts the mode down)', () => {
  const line = src.split('\n').find((l) => /ev\.type === 'turn' && ev\.id\)/.test(l));
  assert.ok(line);
  assert.match(line, /!placingStays\(mode, S, selId\)\) select\(ev\.id\)/, 'the turn does not take the selection, and with it the mode, from the DM placing');
});
