// A later action with an aim of its own (#1034; engine #1022, docs/specs/rules-expansion.md, the #1021 amendment): the "X again" row aims by the later action's target and range, not the spell's.
// The sample pack's Stone Hide is a mantle on its caster whose later action throws a 15-foot cone; a copy of it with a creature target stands for the other form.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, cpSync, rmSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url)), tmp = mkdtempSync(join(tmpdir(), 'againaim-own-'));
cpSync(join(here, '../../rules/src'), join(tmp, 'shared'), { recursive: true });
cpSync(join(here, '..'), tmp, { recursive: true, filter: (p) => !/[\\/](vendor|test)$/.test(p) });
after(() => rmSync(tmp, { recursive: true, force: true }));
const imp = (f) => import(pathToFileURL(join(tmp, f)));
const { againAim, againOffers, againRows, againMode, castsUnaimed, aimSpell, laterSpell, laterTargets, laterWhy, pointedLater, exploredOnly } = await imp('againaim.js');
const { SPELLS } = await imp('shared/content/index.js');
const { overlayOf, install } = await imp('shared/content/registry.js');
const { apply, current } = await imp('shared/engine.js');
const { newGame } = await imp('shared/scenario.js');

const pack = JSON.parse(readFileSync(join(here, '../../rules/test/fixtures/sample-pack.json'), 'utf8'));
const hide = pack.spells.find((x) => x.id === 'hb-sample-stone-hide');
// The creature form: one creature within 30 feet, a save for damage.
const mark = structuredClone(hide);
Object.assign(mark, { id: 'hb-sample-stone-mark', name: 'Stone Mark' });
mark.again = { time: 'action', range: 30, target: { creature: { count: 1 } }, effects: [{ save: 'dex', half: true, onFail: [{ damage: '2d6', type: 'bludgeoning' }] }] };
pack.spells = [hide, mark];
install(overlayOf([pack]));
const HIDE = SPELLS['hb-sample-stone-hide'], MARK = SPELLS['hb-sample-stone-mark'];

const DM = { role: 'dm', userId: 'dm' };
const ok = (r) => { assert.ok(r.ok, r.error); return r; };
function game(spell) {
  const s = newGame(5);
  for (const id of Object.keys(s.entities)) if (s.entities[id].side !== 'party') delete s.entities[id];
  s.settings.autoEngage = false;
  for (const [id, q, r] of [['wizard', 0, 0], ['fighter', -2, 0], ['rogue', -4, 4], ['cleric', -1, 1]]) ok(apply(s, { type: 'place', actor: id, to: { q, r } }, DM));
  Object.assign(s.entities.wizard, { slots: { 1: 4, 2: 3, 3: 3, 4: 3, 5: 2 }, slotsMax: { 1: 4, 2: 3, 3: 3, 4: 3, 5: 2 } });
  s.entities.wizard.spells.push(spell);
  s.entities.wizard.hp = s.entities.wizard.maxHp = 300;
  return s;
}
function fight(s, q) {
  const g = ok(apply(s, { type: 'spawn', monster: 'goblin-warrior', at: { q, r: 0 } }, DM)).events[0].id;
  ok(apply(s, { type: 'startEncounter', center: { q: 0, r: 0 }, radius: 12 }, DM));
  for (let i = 0; i < 40 && current(s) !== 'wizard'; i++) ok(apply(s, { type: 'endTurn', actor: current(s) }, DM));
  return g;
}
const cast = (s, spell) => { const r = apply(s, { type: 'cast', actor: 'wizard', spell, choice: 'wolf' }, DM); if (!r.ok) ok(apply(s, { type: 'cast', actor: 'wizard', spell }, DM)); };
// To the next turn of the wizard, where its Action is new.
const nextTurn = (s) => { ok(apply(s, { type: 'endTurn', actor: 'wizard' }, DM)); for (let i = 0; i < 40 && current(s) !== 'wizard'; i++) ok(apply(s, { type: 'endTurn', actor: current(s) }, DM)); };

test('a later action of its own is aimed by its own target, though the spell is on its caster', () => {
  assert.equal(HIDE.aim, 'self');
  assert.equal(againAim(HIDE), 'new', 'the cone is aimed on the map');
  assert.equal(againAim(MARK), 'new', 'a creature is picked');
  const a = aimSpell(HIDE, true);
  assert.equal(a.aim, 'area'); assert.equal(a.area.shape, 'cone'); assert.equal(a.area.size, 15); assert.equal(a.range, 0);
  assert.equal(a.name, 'Stone Hide'); assert.equal(a.id, HIDE.id);
  assert.equal(aimSpell(HIDE, false), HIDE, 'the cast itself is the spell\'s');
  const m = aimSpell(MARK, true);
  assert.equal(m.aim, 'creature'); assert.equal(m.range, 30); assert.equal(m.harmful, true);
  assert.equal(laterSpell(SPELLS['heat-metal']), null, 'a later action that runs the cast\'s own steps has none of its own');
  assert.equal(againAim(SPELLS['heat-metal']), 'same');
  assert.equal(againAim(SPELLS['call-lightning']), 'new');
});

test('the cast is one tap on its caster; the later action is not', () => {
  assert.equal(castsUnaimed(HIDE), true);
  assert.equal(castsUnaimed(HIDE, true), false, 'the mode of the later action is aimed');
  assert.equal(castsUnaimed(MARK, true), false);
  const mode = againMode({ effect: 'fx1', spell: HIDE.id }, HIDE);
  assert.equal(mode.again, 'fx1'); assert.equal(mode.keep, true, 'a cone is kept lit');
  assert.equal(againMode({ effect: 'fx1', spell: MARK.id }, MARK).keep, false);
});

test('an area aim: the row is offered, and the engine takes the cone at the point the row sends', () => {
  const s = game(HIDE.id);
  fight(s, 3);
  cast(s, HIDE.id);
  assert.match(againRows(s, s.entities.wizard)[0].why, /already used an action/);
  s.encounter.budget.action = 1; delete s.encounter.flags['magic:wizard'];      // Stone Hide's own save may end it by the next turn: give back the Action instead of waiting
  const [offer] = againOffers(s, s.entities.wizard);
  assert.ok(offer && offer.aim === 'new', JSON.stringify(offer));
  const [row] = againRows(s, s.entities.wizard);
  assert.match(row.sub, /tap the map/);
  assert.equal(row.why, '');
  const none = apply(s, { type: 'again', actor: 'wizard', effect: offer.effect }, DM);
  assert.equal(none.ok, false, 'sent with no aim, the engine refuses');
  const r = apply(s, { type: 'again', actor: 'wizard', effect: offer.effect, hex: { q: 3, r: 0 } }, DM);
  assert.ok(r.ok, r.error);
  assert.ok(r.events.some((e) => e.type === 'act' && e.action === `again:${HIDE.id}`));
});

test('a creature aim: who may be picked is by the later action\'s range, not the spell\'s', () => {
  const s = game(MARK.id);
  const near = fight(s, 4);
  const far = ok(apply(s, { type: 'spawn', monster: 'goblin-warrior', at: { q: 9, r: 0 } }, DM)).events[0].id;      // 45 ft away
  cast(s, MARK.id);
  nextTurn(s);
  const e = s.entities.wizard, m = aimSpell(MARK, true), ids = laterTargets(s, e, m);
  assert.ok(ids.includes(near), 'a goblin 20 ft away');
  assert.ok(!ids.includes(far), 'a goblin 45 ft away is beyond 30 ft');
  assert.ok(!ids.includes('wizard'), 'a harmful one is not aimed at its caster');
  assert.deepEqual(laterTargets(s, e, aimSpell(HIDE, true)), [], 'an area has no creature pick');
  const [offer] = againOffers(s, e);
  assert.equal(apply(s, { type: 'again', actor: 'wizard', effect: offer.effect }, DM).ok, false, 'no target: refused');
  const r = apply(s, { type: 'again', actor: 'wizard', effect: offer.effect, target: near }, DM);
  assert.ok(r.ok, r.error);
});

test('a player is held to cells the party has seen for a point aim, as the engine holds them', () => {
  const s = game(MARK.id);
  const e = s.entities.wizard;
  const point = { ...mark.again.target, aim: 'area', area: { shape: 'sphere', size: 10 }, range: 60, name: 'Stone Mark', harmful: true };
  assert.equal(pointedLater(point), true);
  assert.equal(pointedLater(aimSpell(HIDE, true)), false, 'a cone from the caster is not a point');
  assert.equal(laterWhy(s, e, point, { q: 1, r: 0 }, { player: false }), '', 'the DM is held to nothing');
  assert.equal(laterWhy(s, e, aimSpell(HIDE, true), { q: 1, r: 0 }, { player: true }), '', 'nor is a cone');
  assert.equal(laterWhy(s, e, point, null, { player: true }), '');
  assert.deepEqual(exploredOnly(s, e, []), []);
});
