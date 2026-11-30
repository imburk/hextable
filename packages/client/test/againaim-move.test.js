// #1019: the row's aim for the two shapes #1017 added: a cast that only opens its later action (`again.open`) and a zone's move (`again.move`, Moonbeam).
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, cpSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url)), tmp = mkdtempSync(join(tmpdir(), 'againmove-'));
cpSync(join(here, '../../rules/src'), join(tmp, 'shared'), { recursive: true });
cpSync(join(here, '..'), tmp, { recursive: true, filter: (p) => !/[\\/](vendor|test)$/.test(p) });
after(() => rmSync(tmp, { recursive: true, force: true }));
const imp = (f) => import(pathToFileURL(join(tmp, f)));
const { againAim, againOffers, againRows, againMode, isOpen, castsUnaimed, moveOf, moveFeet, moveHexes, moveWhy, moveEdge, moveWords, moveAct } = await imp('againaim.js');
const { spellRow, groupRows } = await imp('actionpanel.js');
const { SPELLS } = await imp('shared/content/index.js');
const { loadPack, overlayOf, using } = await imp('shared/content/registry.js');
const { apply, current } = await imp('shared/engine.js');
const { newGame } = await imp('shared/scenario.js');
const { gridOf, key } = await imp('shared/grid.js');

const DM = { role: 'dm', userId: 'dm' };
const ok = (r) => { assert.ok(r.ok, r.error); return r; };
function game() {
  const s = newGame(5);
  for (const id of Object.keys(s.entities)) if (s.entities[id].side !== 'party') delete s.entities[id];
  s.settings.autoEngage = false;
  for (const [id, q, r] of [['wizard', 0, 0], ['fighter', -2, 0], ['rogue', -4, 4], ['cleric', -1, 1]]) ok(apply(s, { type: 'place', actor: id, to: { q, r } }, DM));
  const slots = { 1: 4, 2: 3, 3: 3, 4: 3, 5: 2 };
  Object.assign(s.entities.wizard, { slots: { ...slots }, slotsMax: { ...slots } });
  s.entities.wizard.hp = s.entities.wizard.maxHp = 300;
  return s;
}
function fight(s, q = 5) {
  const g = ok(apply(s, { type: 'spawn', monster: 'goblin-warrior', at: { q, r: 0 } }, DM)).events[0].id;
  ok(apply(s, { type: 'startEncounter', center: { q: 0, r: 0 }, radius: 14 }, DM));
  for (let i = 0; i < 40 && current(s) !== 'wizard'; i++) ok(apply(s, { type: 'endTurn', actor: current(s) }, DM));
  return g;
}
const nextTurn = (s) => { ok(apply(s, { type: 'endTurn', actor: 'wizard' }, DM)); for (let i = 0; i < 40 && current(s) !== 'wizard'; i++) ok(apply(s, { type: 'endTurn', actor: current(s) }, DM)); };

// A table's own spell whose cast only opens the later action (the SRD has none of this shape).
const SRC = 'homebrew:againui';
const PACK = { format: 'hextable-pack', v: 1, pack: { id: 'againui', name: 'againui', version: 1, license: 'CC0, by the author', attribution: 'Written for a test.' }, spells: [{
  id: 'hb-againui-aura', name: 'Mending Aura', source: SRC, level: 3, school: 'abjuration', classes: ['wizard'], time: 'action', range: 30,
  components: ['v'], duration: '1 minute', concentration: true, ritual: false, target: { creature: { count: 1 } },
  effects: [{ heal: '2d6' }], again: { time: 'bonus', open: true }, tier: 'auto', checked: false, text: 'An aura of mending: a Bonus Action heals one creature in it.',
}] };
const withPack = (fn) => { const loaded = loadPack(PACK); assert.ok(loaded.ok, JSON.stringify(loaded.problems)); return using(overlayOf([loaded.pack]), fn); };

test('an open cast is not aimed; its later action is, as the spell\'s own target says', () => withPack(() => {
  const sp = SPELLS['hb-againui-aura'];
  assert.ok(isOpen(sp));
  assert.equal(sp.aim, 'creature', 'the target is the later action\'s');
  assert.equal(castsUnaimed(sp), true, 'the cast names nothing: sent at once');
  assert.equal(castsUnaimed(sp, true), false, 'the row aims at a creature');
  assert.equal(againAim(sp), 'new');
  assert.equal(isOpen(SPELLS['call-lightning']), false);
  assert.equal(castsUnaimed(SPELLS['call-lightning']), false);
  assert.equal(castsUnaimed(SPELLS['shield-of-faith'] ?? SPELLS['bless']), false);

  const s = game();
  s.entities.wizard.spells.push('hb-againui-aura');
  for (const id of ['fighter', 'rogue', 'cleric']) ok(apply(s, { type: 'place', actor: id, to: { q: -12 + ['fighter', 'rogue', 'cleric'].indexOf(id), r: 0 } }, DM));
  fight(s, 12);
  assert.equal(spellRow(s, s.entities.wizard, 'hb-againui-aura').why, '', 'nobody need be in range to cast it');
  ok(apply(s, { type: 'cast', actor: 'wizard', spell: 'hb-againui-aura' }, DM));        // what the Cast group sends: no aim
  const fx = s.effects.find((x) => x.spell === 'hb-againui-aura');
  const [row] = againRows(s, s.entities.wizard);
  assert.equal(row.label, 'Mending Aura again');
  assert.equal(row.time, 'bonus');
  assert.equal(row.again.aim, 'new');
  assert.equal(row.why, '', 'the Bonus Action is left on the turn of the cast');
  assert.ok(groupRows(s, s.entities.wizard, 'spells').some((r) => r.id === row.id));
  const m = againMode(row.again, sp);
  assert.deepEqual([m.kind, m.id, m.again, m.keep], ['spell', sp.id, fx.id, false], 'the cast\'s own target pick, as the later action');
}));

test('Moonbeam\'s row moves the area: a point within `move` feet of where the area is, not of the caster', () => {
  assert.equal(againAim(SPELLS.moonbeam), 'move');
  const s = game();
  s.entities.wizard.spells.push('moonbeam');
  ok(apply(s, { type: 'place', actor: 'wizard', to: { q: -12, r: 0 } }, DM));
  fight(s, 5);
  assert.deepEqual(againOffers(s, s.entities.wizard), []);
  ok(apply(s, { type: 'cast', actor: 'wizard', spell: 'moonbeam', hex: { q: 1, r: 0 } }, DM));
  const fx = s.effects.find((x) => x.spell === 'moonbeam'), w = s.entities.wizard;
  nextTurn(s);
  const [row] = againRows(s, w);
  assert.equal(row.label, 'Moonbeam again');
  assert.equal(row.time, 'action');
  assert.equal(row.again.aim, 'move');
  assert.match(row.sub, /tap where the area moves to/);
  const m = moveOf(s, fx.id);
  assert.equal(m.feet, 60);
  assert.deepEqual({ q: m.from.q, r: m.from.r }, { q: 1, r: 0 });
  assert.equal(m.area.shape, 'cylinder');

  // The reach is from the area's point: 12 cells on from it is 25 cells from the caster, beyond Moonbeam's own 120 ft range, and may be picked;
  // the caster's own cell is 65 ft from the area and may not.
  const G = gridOf(s.map), far = { q: 13, r: 0 }, tooFar = { q: -12, r: 0 };
  assert.equal(moveFeet(s, m, far), 60);
  assert.ok(G.dist(w.pos, far) * 5 > SPELLS.moonbeam.range);
  assert.equal(moveWhy(s, w, m, far), '');
  assert.match(moveWhy(s, w, m, tooFar), /65 ft from where Moonbeam is\. It moves 60 ft/);
  assert.match(moveWhy(s, w, m, { q: 1, r: 0 }), /is there already/);
  assert.equal(moveWhy(s, w, m, null), '');
  // Where the area would lie, and the outline of where its point may go (round the area, not round the caster).
  assert.deepEqual(moveHexes(s, w, m, { q: 7, r: 0 }).map(key).sort(), G.range({ q: 7, r: 0 }, 1).map(key).sort());
  const edge = moveEdge(s, m);
  assert.ok(edge.length > 0);
  assert.ok(edge.every((k) => { const [q, r] = k.split(',').map(Number); return G.dist(m.from, { q, r }) * 5 <= 60; }));
  assert.ok(edge.includes(key({ q: -11, r: 0 })), 'the farthest cell of the move toward the caster is on the edge');
  assert.ok(!edge.includes(key(w.pos)), 'not the caster\'s cell, a step beyond');
  // The words, and what one confirm sends: the point alone.
  assert.match(moveWords(m), /tap where the area moves to \(up to 60 ft from where it is\)/);
  assert.equal(moveWords(m, { aimed: true, names: ['Goblin'], tail: 'Tap the die' }), 'Moonbeam moves here, onto Goblin. Tap the die');
  assert.match(moveWords(m, { aimed: true }), /onto nobody/);
  assert.deepEqual(moveAct('wizard', fx.id, { q: 13, r: 0, z: 0 }), { type: 'again', actor: 'wizard', effect: fx.id, hex: { q: 13, r: 0 } });
  const r = ok(apply(s, moveAct('wizard', fx.id, far), DM));
  assert.ok(r.events.some((e) => e.type === 'zoneMoved'));
  assert.deepEqual({ q: moveOf(s, fx.id).from.q, r: moveOf(s, fx.id).from.r }, far, 'the next move is counted from the new point');
  assert.match(againRows(s, w)[0].why, /already used an action/);
});

test('a player is offered only where the party has seen; the DM is not held to it, as in the engine', () => {
  const s = game();
  s.entities.wizard.spells.push('moonbeam');
  fight(s, 3);
  ok(apply(s, { type: 'cast', actor: 'wizard', spell: 'moonbeam', hex: { q: 6, r: 0 } }, DM));
  const fx = s.effects.find((x) => x.spell === 'moonbeam'), w = s.entities.wizard;
  nextTurn(s);
  s.map.regions.push({ id: 'r1', name: 'Hid', level: s.map.levels[0].id, hexes: Object.keys(s.map.levels[0].tiles).filter((k) => Number(k.split(',')[0]) >= 10), revealed: false });
  const m = moveOf(s, fx.id), inside = { q: 12, r: 0 }, brink = { q: 9, r: 0 }, seen = { q: 8, r: 0 };
  assert.match(moveWhy(s, w, m, inside, { player: true }), /Pick a place the party has seen for Moonbeam\.$/);
  assert.match(moveWhy(s, w, m, brink, { player: true }), /part of its area would lie where the party has not been/);
  assert.equal(moveWhy(s, w, m, seen, { player: true }), '');
  assert.equal(moveWhy(s, w, m, inside), '', 'the DM may');
  const edge = moveEdge(s, m, { player: true });
  assert.ok(edge.every((k) => Number(k.split(',')[0]) < 10), 'the outline stops where the explored map does');
  assert.ok(moveEdge(s, m).some((k) => Number(k.split(',')[0]) >= 10));
  // The engine agrees with each answer.
  const P = { role: 'player', userId: 'u1' };
  s.entities.wizard.owner = 'u1';
  for (const [h, re] of [[inside, /party has seen/], [brink, /party has not been/]]) { const r = apply(structuredClone(s), moveAct('wizard', fx.id, h), P); assert.equal(r.ok, false); assert.match(r.error, re); }
  ok(apply(structuredClone(s), moveAct('wizard', fx.id, seen), P));
});
