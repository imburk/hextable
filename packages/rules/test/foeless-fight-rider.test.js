// #2432, from a play test: a fight that has never had a foe is not won, and a rider arrives mounted on another map.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { apply } from '../src/engine.js';
import { newGame } from '../src/scenario.js';
import { view, viewEvents } from '../src/view.js';
import keep from '../src/content/maps/keep.js';
import { STOCK_MAPS } from '../src/content/maps/index.js';

const GATE = [{ q: -13, r: 1 }, { q: -12, r: 1 }];
const keepMap = () => ({ ...structuredClone(keep), entries: [{ id: 'gate', name: 'The gatehouse', kind: 'gate' }], starts: [...keep.starts, ...GATE.map((h) => ({ level: 'ground', ...h, entry: 'gate' }))] });
const DM = { role: 'dm', userId: 'dm' };
const PAT = { role: 'player', userId: 'pat' };
const must = (s, a) => { const r = apply(s, a, DM); assert.ok(r.ok, `${a.type}: ${r.error}`); return r; };
const HEROES = ['wizard', 'fighter', 'rogue', 'cleric'];
const named = (s, name) => Object.values(s.entities).find((e) => e.name === name);

// The valley's heroes alone: no foe anywhere, or one of them hidden beside them.
function field({ lurker = false } = {}) {
  const s = newGame(5);
  for (const id of Object.keys(s.entities)) if (s.entities[id].side !== 'party') delete s.entities[id];
  must(s, { type: 'setting', key: 'autoEngage', value: false });
  // A foe a module staged, hidden in a room not shown: it stays out of the order, and `standingOut` names it to the DM.
  const at = s.entities.wizard.pos, lair = { q: at.q + 4, r: at.r };
  const spot = apply(s, { type: 'spawn', monster: 'goblin-warrior', at: lair, name: 'Lurker', hidden: true }, DM);
  assert.ok(spot.ok, spot.error);
  s.map.regions.push({ id: 'lair', name: 'The lair', level: s.map.levels[0].id, hexes: [`${lair.q},${lair.r}`], revealed: false });
  if (lurker) named(s, 'Lurker').enc = 'm/e1'; else delete s.entities[named(s, 'Lurker').id];
  return s;
}
const call = (s) => must(s, { type: 'startEncounter', center: { q: s.entities.wizard.pos.q, r: s.entities.wizard.pos.r }, radius: 12 }).events;
const turns = (s, n) => { const ev = []; for (let i = 0; i < n; i++) ev.push(...must(s, { type: 'endTurn', actor: s.encounter.order[s.encounter.turn].id }).events); return ev; };
const notes = (ev) => ev.filter((e) => e.type === 'manual' && e.name === 'No foes');

test('a fight called with no foe stays open, and the DM alone is told, once', () => {
  const s = field();
  const ev = [...call(s), ...turns(s, 9)];
  assert.ok(s.encounter, 'still open');
  assert.equal(ev.filter((e) => e.type === 'encounterEnd').length, 0);
  assert.equal(notes(ev).length, 1);
  assert.equal(notes(ev)[0].partial, true);
  assert.equal(viewEvents(notes(ev), s, PAT).length, 0, 'players are not told');
  assert.equal(view(s, PAT).encounter.foeless, undefined, 'nor sent the mark');
  const end = must(s, { type: 'endEncounter' }).events;
  assert.equal(end.find((e) => e.type === 'encounterEnd').result, 'ended');
});

test('a foe brought in makes it a fight to be won', () => {
  const s = field();
  call(s); turns(s, 1);
  const at = s.entities.wizard.pos;
  must(s, { type: 'spawn', monster: 'goblin-warrior', at: { q: at.q + 5, r: at.r }, name: 'Late' });
  assert.ok(s.encounter.order.some((o) => o.id === named(s, 'Late').id), 'it joined');
  turns(s, 1);
  assert.equal(s.encounter.foeless, undefined);
  const ev = must(s, { type: 'setHp', actor: named(s, 'Late').id, hp: 0 }).events;
  assert.equal(ev.find((e) => e.type === 'encounterEnd')?.result, 'victory');
});

test('a hidden foe outside the order changes nothing players are sent; the DM note names it', () => {
  const plain = field(), hid = field({ lurker: true });
  call(plain); const a = turns(plain, 5);
  call(hid); const b = turns(hid, 5);
  assert.ok(hid.encounter && plain.encounter);
  assert.equal(hid.encounter.radius, plain.encounter.radius);
  assert.ok(!hid.encounter.order.some((o) => o.id === named(hid, 'Lurker').id));
  assert.match(notes(b)[0].text, /Lurker/);
  assert.equal(viewEvents(b, hid, PAT).length, viewEvents(a, plain, PAT).length);
  assert.deepEqual(view(hid, PAT).encounter, view(plain, PAT).encounter);
});

test('a foe brought in and felled before anything else is checked still makes a won fight', () => {
  const s = field();
  call(s);
  const at = s.entities.wizard.pos;
  must(s, { type: 'spawn', monster: 'goblin-warrior', at: { q: at.q + 5, r: at.r }, name: 'Late' });
  const ev = must(s, { type: 'setHp', actor: named(s, 'Late').id, hp: 0 }).events;
  assert.equal(ev.find((e) => e.type === 'encounterEnd')?.result, 'victory');
});

test('a Strike first blow that fells the only foe starts a fight that is won, not one left open', () => {
  const s = field();
  s.settings.strikeFirst = 'all';
  const at = s.entities.wizard.pos;
  must(s, { type: 'spawn', monster: 'goblin-warrior', at: { q: at.q + 3, r: at.r }, name: 'Only' });
  named(s, 'Only').hp = 1;
  const ev = must(s, { type: 'cast', actor: 'wizard', spell: 'magic-missile', target: named(s, 'Only').id }).events;
  assert.equal(named(s, 'Only').dead, true);
  assert.equal(notes(ev).length, 0);
  assert.equal(s.encounter, null);
});

// A hero on a horse; `side`: a horse spawned by the DM is of the foe side, one of the party's own (a steed) of the party's.
function mounted(side) {
  const s = field();
  const at = s.entities.fighter.pos;
  let spot = null;
  for (const [dq, dr] of [[1, 0], [0, 1], [-1, 1], [-1, 0], [0, -1], [1, -1]]) {
    const r = apply(s, { type: 'spawn', monster: 'riding-horse', at: { q: at.q + dq, r: at.r + dr }, name: 'Horse' }, DM);
    if (r.ok) { spot = r; break; }
  }
  assert.ok(spot, 'room for the horse');
  const horse = named(s, 'Horse');
  horse.side = side;
  must(s, { type: 'mount', actor: 'fighter', mount: horse.id });
  return { s, id: horse.id };
}
const together = (s, id) => {
  assert.equal(s.entities.fighter.riding?.on, id);
  assert.equal(s.entities[id].rider, 'fighter');
  assert.deepEqual(s.entities.fighter.pos, s.entities[id].pos);
};
const other = () => structuredClone(STOCK_MAPS.find((m) => m.id === 'tavern').map);

for (const side of ['party', 'foe']) {
  test(`a rider arrives mounted on another map (a ${side} side horse)`, () => {
    const { s, id } = mounted(side);
    const ev = must(s, { type: 'loadMap', map: other() }).events;
    together(s, id);
    assert.equal(ev.filter((e) => e.type === 'dismounted').length, 0);
    assert.equal(new Set(HEROES.map((h) => `${s.entities[h].pos.q},${s.entities[h].pos.r}`)).size, HEROES.length, 'nobody shares a cell with another hero');
  });
}

test('a rider in a place put back as prepared is still mounted', () => {
  const { s, id } = mounted('foe');
  s.world = { id: 'w', version: 1, hash: null, root: 'land', routes: [], tables: [], nodes: {
    land: { id: 'land', kind: 'nav', scale: 'world', name: 'The land', pins: [{ id: 'p', at: [1, 1], name: 'The keep', to: 'keep' }] },
    keep: { id: 'keep', kind: 'map', scale: 'tactical', parent: 'land', name: 'The keep', entries: [{ id: 'gate', name: 'The gatehouse', kind: 'gate' }] },
    cave: { id: 'cave', kind: 'map', scale: 'tactical', parent: 'land', name: 'The cave' },
  } };
  s.place = null; s.parked = {}; s.journey = null;
  must(s, { type: 'loadMap', node: 'keep', map: keepMap(), entry: 'gate' });
  together(s, id);
  must(s, { type: 'loadMap', node: 'cave', map: structuredClone(STOCK_MAPS.find((m) => m.id === 'cave').map), who: ['wizard', 'rogue', 'cleric'] });
  must(s, { type: 'resetPlace', node: 'keep', map: keepMap() });
  const rec = s.parked.keep.entities;
  assert.equal(rec.fighter.riding?.on, id);
  assert.deepEqual(rec.fighter.pos, rec[id].pos);
});
