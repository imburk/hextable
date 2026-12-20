// Last-seen markers (#1961, lastseen.js): what a player's client remembers of a creature that left the views it was sent.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { newMemory, see, inView, stale, ghostWords, KEEP_ROUNDS, KEEP_MINUTES } from '../lastseen.js';

const tiles = () => { const t = {}; for (let q = 0; q < 8; q++) t[`${q},0`] = { h: 0 }; return t; };
const foe = (id, q, extra = {}) => ({ id, name: 'Gob', side: 'foe', kind: 'npc', size: 'Small', hp: 7, pos: { q, r: 0, z: 0 }, ...extra });
const hero = { id: 'h', name: 'Wren', side: 'party', kind: 'pc', hp: 10, pos: { q: 0, r: 0, z: 0 } };
// A view: the foes sent, the columns of the one level in view now (null: the rooms rule, no `sight`), the clock and the fight.
const view = ({ foes = [], now = [0, 1, 2], map = 'm1', clock = 480, enc = null, rule = 'los' } = {}) => ({
  clock, map: { id: map, levels: [{ id: 'L', z: 0, tiles: tiles() }] }, entities: Object.fromEntries([hero, ...foes].map((e) => [e.id, e])),
  encounter: enc, ...(rule === 'rooms' ? {} : { sight: { rule, now: { L: now.map((q) => `${q},0`) } } }),
});

test('a creature that leaves view is remembered where it was last seen, by the name it was shown', () => {
  const m = newMemory();
  assert.deepEqual(see(m, view({ foes: [foe('g', 6, { name: 'Goblin Boss' })], now: [0, 1, 2, 6] })), []);
  // the party turned away: cell 6 is no longer in view, and the goblin is not sent
  const g = see(m, view({ foes: [], now: [0, 1, 2] }));
  assert.equal(g.length, 1);
  assert.equal(g[0].id, 'g'); assert.equal(g[0].name, 'Goblin Boss'); assert.deepEqual(g[0].pos, { q: 6, r: 0, z: 0 });
  assert.equal(ghostWords(g[0]), 'Goblin Boss (last seen)');
  assert.equal(see(m, view({ foes: [], now: [0, 1, 2] })).length, 1, 'and it stays while nothing changes');
});

test('the party never gets a ghost of its own, and nothing is made of a creature that was never sent', () => {
  const m = newMemory();
  see(m, view({ foes: [foe('g', 6)], now: [6] }));
  const p = view({ foes: [], now: [] }); p.entities.h = undefined; delete p.entities.h;
  const g = see(m, p);
  assert.deepEqual(g.map((x) => x.id), ['g'], 'the hero that is not sent any more is not remembered');
  assert.deepEqual(see(newMemory(), view({ foes: [], now: [] })), []);
});

test('it comes back: sent again, the memory is forgotten', () => {
  const m = newMemory();
  see(m, view({ foes: [foe('g', 6)], now: [6] }));
  assert.equal(see(m, view({ foes: [], now: [0] })).length, 1);
  assert.equal(see(m, view({ foes: [foe('g', 5)], now: [0, 5] })).length, 0);
  assert.equal(see(m, view({ foes: [], now: [0] })).length, 1, 'lost again, it is where it was seen last: 5');
  assert.deepEqual(see(m, view({ foes: [], now: [0] }))[0].pos.q, 5);
});

test('death and removal in view leave nothing; a corpse is not remembered', () => {
  for (const [how, next, events] of [
    ['dead', (v) => v, []],
    ['removed', (v) => { delete v.entities.g; return v; }, [{ type: 'removed', id: 'g' }]],
    ['vanished', (v) => { delete v.entities.g; return v; }, [{ type: 'vanished', id: 'g' }]],
  ]) {
    const m = newMemory();
    see(m, view({ foes: [foe('g', 6)], now: [6] }));
    const v = next(view({ foes: [foe('g', 6, how === 'dead' ? { dead: true, hp: 0 } : {})], now: [0] }));
    assert.deepEqual(see(m, v, events), [], how);
    assert.deepEqual(see(m, view({ foes: [], now: [0] })), [], `${how}: and later`);
  }
  // one that died is sent dead, then is gone: it was dead when last seen
  const m = newMemory();
  see(m, view({ foes: [foe('g', 6, { dead: true, hp: 0 })], now: [6] }));
  assert.deepEqual(see(m, view({ foes: [], now: [0] })), []);
});

test('a map or place change, a rewind, forgets everything', () => {
  const m = newMemory();
  see(m, view({ foes: [foe('g', 6)], now: [6] }));
  assert.equal(see(m, view({ now: [0] })).length, 1);
  assert.deepEqual(see(m, view({ now: [0], map: 'm2' })), [], 'another map');
  assert.deepEqual(see(m, view({ now: [0], map: 'm1' })), [], 'and coming back does not bring it back');
  see(m, view({ foes: [foe('g', 6)], now: [6], map: 'm1' }));
  assert.equal(see(m, view({ now: [0] })).length, 1);
  assert.deepEqual(see(m, view({ now: [0] }), [{ type: 'undone' }]), [], 'a game taken back');
});

test('it is dropped after 10 rounds in the fight it was lost in, or an hour of the clock', () => {
  const m = newMemory(), enc = (round) => ({ id: 3, round });
  see(m, view({ foes: [foe('g', 6)], now: [6], enc: enc(2), clock: 500 }));
  assert.equal(see(m, view({ now: [0], enc: enc(3), clock: 500.1 })).length, 1);
  assert.equal(see(m, view({ now: [0], enc: enc(2 + KEEP_ROUNDS - 1), clock: 500.9 })).length, 1);
  assert.equal(see(m, view({ now: [0], enc: enc(2 + KEEP_ROUNDS), clock: 501 })).length, 0, 'ten rounds on');
  const o = newMemory();
  see(o, view({ foes: [foe('g', 6)], now: [6], clock: 500 }));
  assert.equal(see(o, view({ now: [0], clock: 500 + KEEP_MINUTES - 1 })).length, 1);
  assert.equal(see(o, view({ now: [0], clock: 500 + KEEP_MINUTES })).length, 0, 'an hour on');
  assert.ok(stale({ clock: 0, enc: null, round: null }, { clock: KEEP_MINUTES }));
});

test('never over a cell the player can see now: it is dropped, not just hidden', () => {
  const m = newMemory();
  see(m, view({ foes: [foe('g', 2)], now: [2] }));
  // the foe is not sent, and its cell is still in view: it left (or went unseen) under the player's eyes
  assert.deepEqual(see(m, view({ foes: [], now: [0, 1, 2] })), []);
  assert.deepEqual(see(m, view({ foes: [], now: [0] })), [], 'and looking away does not bring it back');
  // one lost with its cell out of view is shown until the cell is in view again
  const n = newMemory();
  see(n, view({ foes: [foe('g', 6)], now: [6] }));
  assert.equal(see(n, view({ now: [0, 1] })).length, 1);
  assert.deepEqual(see(n, view({ now: [0, 6] })), [], 'the player looks at the cell and it is empty');
  assert.deepEqual(see(n, view({ now: [0] })), []);
});

test('inView: the rooms rule sees every cell the map has; a cell the map lacks is not in view', () => {
  assert.equal(inView(view({ rule: 'rooms' }), { q: 3, r: 0, z: 0 }), true);
  assert.equal(inView(view({ rule: 'rooms' }), { q: 30, r: 0, z: 0 }), false);
  assert.equal(inView(view({ now: [3] }), { q: 3, r: 0, z: 0 }), true);
  assert.equal(inView(view({ now: [3] }), { q: 4, r: 0, z: 0 }), false);
});

test('under the rooms rule the memory ends with the fight (and its markers are never over an unseen cell anyway)', () => {
  const m = newMemory();
  see(m, view({ rule: 'rooms', foes: [foe('g', 6)], enc: { id: 1, round: 1 } }));
  assert.deepEqual(see(m, view({ rule: 'rooms', foes: [], enc: { id: 1, round: 2 } })), [], 'a cell of a revealed room is in view');
  assert.deepEqual(see(m, view({ rule: 'rooms', foes: [], enc: null })), []);
});

test('the DM sees no ghosts, and a DM view clears the memory', () => {
  const m = newMemory();
  see(m, view({ foes: [foe('g', 6)], now: [6] }));
  assert.deepEqual(see(m, view({ now: [0] }), [], { dm: true }), []);
  assert.deepEqual(see(m, view({ now: [0] })), [], 'nothing is kept from before');
  const d = newMemory();
  see(d, view({ foes: [foe('g', 6)], now: [6] }), [], { dm: true });
  assert.deepEqual(see(d, view({ now: [0] }), [], { dm: true }), []);
});

test('a hidden, melded or party creature is not remembered', () => {
  const m = newMemory();
  see(m, view({ foes: [foe('a', 6, { hidden: true }), foe('b', 5, { melded: true }), foe('c', 4, { side: 'party', kind: 'npc' })], now: [4, 5, 6] }));
  assert.deepEqual(see(m, view({ now: [0] })), []);
});
