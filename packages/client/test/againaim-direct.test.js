// #1689: a later action that names a direction (Compulsion's `again.direct`, Gust of Wind's `again.turn`): aimed by one tap on a space, sent with `hex` and no `targets`.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, cpSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url)), tmp = mkdtempSync(join(tmpdir(), 'againaim-direct-'));
cpSync(join(here, '../../rules/src'), join(tmp, 'shared'), { recursive: true });
cpSync(join(here, '..'), tmp, { recursive: true, filter: (p) => !/[\\/](vendor|test)$/.test(p) });
after(() => rmSync(tmp, { recursive: true, force: true }));
const imp = (f) => import(pathToFileURL(join(tmp, f)));
const { againAim, againOffers, againRows, againMode, directionAct, directionWhy, directionWords, isDirection, castsUnaimed } = await imp('againaim.js');
const { SPELLS } = await imp('shared/content/index.js');
const { apply, current } = await imp('shared/engine.js');
const { newGame } = await imp('shared/scenario.js');

const DM = { role: 'dm', userId: 'dm' };
const ok = (r) => { assert.ok(r.ok, r.error); return r; };
function scene(spell, tier) {
  const s = newGame(5);
  for (const id of Object.keys(s.entities)) if (s.entities[id].side !== 'party') delete s.entities[id];
  for (const k of Object.keys(s.map.levels[0].tiles)) s.map.levels[0].tiles[k] = { t: 'grass' };
  s.settings.autoEngage = false;
  for (const [id, q, r] of [['wizard', -6, 3], ['fighter', -6, 0], ['rogue', -6, -3], ['cleric', 0, 0]]) ok(apply(s, { type: 'place', actor: id, to: { q, r } }, DM));
  const slots = { 1: 4, 2: 3, 3: 3, 4: 3, 5: 2 };
  Object.assign(s.entities.cleric, { slots: { ...slots }, slotsMax: { ...slots } });
  s.entities.cleric.spells.push(spell);
  s.entities.cleric.hp = s.entities.cleric.maxHp = 300;
  const gs = [[2, 0], [2, 2]].map(([q, r]) => { const e = s.entities[ok(apply(s, { type: 'spawn', monster: 'goblin-warrior', at: { q, r } }, DM)).events[0].id]; e.hp = e.maxHp = 300; e.abil.wis = -20; return e.id; });
  ok(apply(s, { type: 'startEncounter', center: { q: 0, r: 0 }, radius: 14 }, DM));
  const turn = (id) => { for (let i = 0; i < 40 && current(s) !== id; i++) ok(apply(s, { type: 'endTurn', actor: current(s) }, DM)); };
  turn('cleric');
  ok(apply(s, { type: 'cast', actor: 'cleric', spell, ...(spell === 'compulsion' ? { targets: gs } : { hex: { q: 5, r: 0 } }), slot: tier }, DM));
  const fx = s.effects.find((x) => x.spell === spell);
  assert.ok(fx);
  // Round to the cleric's next turn: the cast's own turn is no turn for a later action of Gust of Wind.
  ok(apply(s, { type: 'endTurn', actor: 'cleric' }, DM)); turn('cleric');
  return { s, fx, gs };
}

test('Compulsion is aimed by a direction, not by creatures', () => {
  assert.equal(againAim(SPELLS.compulsion), 'direction');
  assert.ok(isDirection(SPELLS.compulsion));
  assert.equal(castsUnaimed(SPELLS.compulsion, true), false);
});

test('Gust of Wind is a direction too (it fell to the cast area aim, which sends no direction)', () => {
  assert.equal(againAim(SPELLS['gust-of-wind']), 'direction');
  assert.ok(isDirection(SPELLS['gust-of-wind']));
});

test('other later actions are unchanged', () => {
  assert.equal(againAim(SPELLS['call-lightning']), 'new');
  assert.equal(againAim(SPELLS['heat-metal']), 'same');
  assert.notEqual(againAim(SPELLS.moonbeam), 'direction');
  assert.ok(!isDirection(SPELLS.moonbeam));
});

test('the offer, the row and the mode for Compulsion', () => {
  const { s, fx } = scene('compulsion', 4);
  const e = s.entities.cleric;
  const o = againOffers(s, e).find((x) => x.effect === fx.id);
  assert.equal(o.aim, 'direction'); assert.equal(o.time, 'bonus');
  const row = againRows(s, e, { time: 'bonus' }).find((r) => r.again.effect === fx.id);
  assert.match(row.sub, /direction/); assert.equal(row.why, '');
  const m = againMode(o, SPELLS.compulsion);
  assert.equal(m.again, fx.id); assert.equal(m.kind, 'spell');
});

test('a tapped space builds an action with hex and no targets; the engine takes it and the goblins walk', () => {
  const { s, fx, gs } = scene('compulsion', 4);
  const act = directionAct('cleric', fx.id, { q: 5, r: 0, z: 0, extra: 1 });
  assert.deepEqual(act, { type: 'again', actor: 'cleric', effect: fx.id, hex: { q: 5, r: 0 } });
  assert.equal('targets' in act, false); assert.equal('target' in act, false);
  const from = gs.map((id) => ({ ...s.entities[id].pos }));
  ok(apply(s, act, DM));
  assert.ok(s.effects.find((x) => x.id === fx.id).order);
  for (let i = 0; i < 40 && gs.every((id) => s.entities[id].pos.q === from[gs.indexOf(id)].q); i++) ok(apply(s, { type: 'endTurn', actor: current(s) }, DM));
  assert.ok(gs.some((id, i) => s.entities[id].pos.q > from[i].q), 'a charmed goblin walked east');
});

test("a tap on the caster's own space says why not, in the engine's words", () => {
  const { s, fx } = scene('compulsion', 4);
  const e = s.entities.cleric, why = directionWhy(s, e, 'Compulsion', e.pos);
  const r = apply(s, directionAct('cleric', fx.id, e.pos), DM);
  assert.equal(r.ok, false);
  assert.equal(why, r.error);
  assert.equal(directionWhy(s, e, 'Compulsion', { q: e.pos.q + 1, r: e.pos.r }), '');
  assert.match(directionWords('Compulsion', false), /direction/);
});

test("Gust of Wind's later turn: the same tap turns the Line", () => {
  const { s, fx } = scene('gust-of-wind', 2);
  const e = s.entities.cleric;
  const o = againOffers(s, e).find((x) => x.effect === fx.id);
  assert.equal(o.aim, 'direction');
  const r = apply(s, directionAct('cleric', fx.id, { q: e.pos.q, r: e.pos.r + 3 }), DM);
  assert.ok(r.ok, r.error);
  assert.equal(directionWhy(s, e, 'Gust of Wind', e.pos), apply(s, directionAct('cleric', fx.id, e.pos), DM).error);
});
