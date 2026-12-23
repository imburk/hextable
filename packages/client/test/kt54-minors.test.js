// #2095 (rehearsal KT54, findings 2 and 5): the open pit's question gives its real depth and where it lands, holds long enough for a second tap, and a thing that goes says how many are left. hints.js is
// pure and imports nothing; what app.js does with it is read from its source.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { goneWords, hearFalls, pitWords, stillHeld } from '../hints.js';

const app = readFileSync(new URL('../app.js', import.meta.url), 'utf8');
const to = { q: 1, r: 0, z: 0 };
const state = (pit, cellar = true) => ({ map: { id: 'keep',
  levels: [{ id: 'ground', name: 'Ground', z: 0, tiles: { '1,0': { t: 'stone' } } }, ...(cellar ? [{ id: 'cellar', name: 'Cellars (-30 ft)', z: -30, tiles: { '1,0': { t: 'stone' } } }] : [])],
  objects: [{ id: 'pit', def: 'hidden-pit', level: 'ground', at: { q: 1, r: 0 }, state: 'open', ...pit }] } });
const ASK = 'Open pit, 10 ft. Tap again';

test('the DM and a solo game read the pit\'s own depth and the floor under it', () => {
  assert.equal(pitWords(ASK, state({ fall: 30 }), to, new Map()), 'Open pit, 30 ft into Cellars. Tap again');
  assert.equal(pitWords(ASK, state({}), to, new Map()), ASK, 'a plain pit is its definition\'s 10 ft');
});

test('a table player, not sent the pit\'s depth, is told what a fall through it showed; with none, "at least"', () => {
  const heard = hearFalls(new Map(), 'keep', [{ type: 'fell', id: 'zaarth', feet: 30, object: 'pit', level: 'Cellars (-30 ft)' }, { type: 'fell', id: 'x', feet: 20 }]);
  assert.equal(heard.size, 1);
  assert.equal(pitWords(ASK, state({}), to, heard, true), 'Open pit, 30 ft into Cellars. Tap again');
  assert.equal(pitWords(ASK, state({}), to, new Map(), true), 'Open pit, at least 10 ft. Tap again');
});

test('any other question of a tap is left as it is', () => {
  for (const ask of [null, 'This takes Jed down to the cellar (30 ft). Tap again', 'Leaving reach. Tap again']) assert.equal(pitWords(ask, state({ fall: 30 }), to, new Map(), true), ask);
});

test('the question is held for at least 3 seconds, and app.js puts every tap\'s question through the pit words', () => {
  assert.ok(Number(/const MOVE_ASK_MS = (\d+);/.exec(app)[1]) >= 3000);
  assert.match(app, /const tapAsk = \(st, e, to, ways\) => pitWords\(dropAskOf\(st, e, to, ways\), st, to, fellHeard,/);
  assert.match(app, /hearFalls\(fellHeard, S\.map\?\.id, events\);/);
});

test('"no longer has" is for the last one only', () => {
  const ev = { id: 'z', item: 'Potion of Healing', key: 'i8', pack: 'potion-of-healing', taken: true };
  assert.equal(goneWords('Zaarth', { ...ev, left: 1 }), 'Zaarth has 1 Potion of Healing left.');
  assert.equal(goneWords('Zaarth', ev), 'Zaarth no longer has Potion of Healing.');
  // a table player is not sent `left`: the page counts its sheet
  const S = { entities: { z: { sheet: { items: [{ id: 'i9', item: 'potion-of-healing' }] }, gear: ['Rope'] } } };
  assert.equal(goneWords('Zaarth', ev, '', stillHeld(S, ev, () => 'Potion of Healing')), 'Zaarth has 1 Potion of Healing left.');
  assert.equal(stillHeld(S, ev, () => 'Spell Scroll of Bless'), 0, 'another thing of the same pack entry is not this one');
  assert.equal(stillHeld(S, { id: 'z', item: 'rope' }), 1);
});
