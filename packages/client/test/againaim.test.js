// A spell's later action (#1011): when the "<Spell> again" row is offered, how it is aimed, what is sent, and the log line.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, cpSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url)), tmp = mkdtempSync(join(tmpdir(), 'againaim-'));
cpSync(join(here, '../../rules/src'), join(tmp, 'shared'), { recursive: true });
cpSync(join(here, '..'), tmp, { recursive: true, filter: (p) => !/[\\/](vendor|test)$/.test(p) });
after(() => rmSync(tmp, { recursive: true, force: true }));
const imp = (f) => import(pathToFileURL(join(tmp, f)));
const { againAim, againOffers, againRows, againAct, againMode, againLine, laterSpell } = await imp('againaim.js');
const { bonusRows, groupRows } = await imp('actionpanel.js');
const { SPELLS } = await imp('shared/content/index.js');
const { apply, current } = await imp('shared/engine.js');
const { newGame } = await imp('shared/scenario.js');

const DM = { role: 'dm', userId: 'dm' };
const ok = (r) => { assert.ok(r.ok, r.error); return r; };
function game() {
  const s = newGame(5);
  for (const id of Object.keys(s.entities)) if (s.entities[id].side !== 'party') delete s.entities[id];
  s.settings.autoEngage = false;
  for (const [id, q, r] of [['wizard', 0, 0], ['fighter', -2, 0], ['rogue', -4, 4], ['cleric', -1, 1]]) ok(apply(s, { type: 'place', actor: id, to: { q, r } }, DM));
  const slots = { 1: 4, 2: 3, 3: 3, 4: 3, 5: 2 };
  Object.assign(s.entities.wizard, { slots: { ...slots }, slotsMax: { ...slots } });
  s.entities.wizard.spells.push('call-lightning', 'heat-metal', 'sunbeam');
  s.entities.wizard.hp = s.entities.wizard.maxHp = 300;
  return s;
}
// A goblin to aim at, the fight on, and the wizard's turn.
function fight(s, q = 5) {
  const g = ok(apply(s, { type: 'spawn', monster: 'goblin-warrior', at: { q, r: 0 } }, DM)).events[0].id;
  ok(apply(s, { type: 'startEncounter', center: { q: 0, r: 0 }, radius: 12 }, DM));
  for (let i = 0; i < 40 && current(s) !== 'wizard'; i++) ok(apply(s, { type: 'endTurn', actor: current(s) }, DM));
  return g;
}

test('the aim of a later action comes from the spell', () => {
  assert.equal(againAim(SPELLS['call-lightning']), 'new');
  assert.equal(againAim(SPELLS['sunbeam']), 'new');
  assert.equal(againAim(SPELLS['heat-metal']), 'same');
  assert.equal(againAim(SPELLS['fireball']), null);
  assert.equal(againAim(null), null);
});

test('the row is offered to the source of a running effect whose spell has `again`, and to nobody else', () => {
  const s = game();
  assert.deepEqual(againOffers(s, s.entities.wizard), [], 'nothing runs yet');
  fight(s);
  ok(apply(s, { type: 'cast', actor: 'wizard', spell: 'call-lightning', hex: { q: 5, r: 0 } }, DM));
  const fx = s.effects.find((x) => x.name === 'Call Lightning');
  const offers = againOffers(s, s.entities.wizard);
  assert.deepEqual(offers, [{ effect: fx.id, spell: 'call-lightning', name: 'Call Lightning', time: 'action', aim: 'new' }]);
  assert.deepEqual(againOffers(s, s.entities.fighter), [], 'not its source');
  const [row] = againRows(s, s.entities.wizard);
  assert.equal(row.label, 'Call Lightning again');
  assert.equal(row.kind, 'again');
  assert.equal(row.time, 'action');
  assert.match(row.why, /already used an action/, 'the cast spent this turn\'s action');
  ok(apply(s, { type: 'endTurn', actor: 'wizard' }, DM));
  for (let i = 0; i < 40 && current(s) !== 'wizard'; i++) ok(apply(s, { type: 'endTurn', actor: current(s) }, DM));
  assert.equal(againRows(s, s.entities.wizard)[0].why, '', 'on its next turn it is offered');
  assert.equal(againRows(s, s.entities.wizard, { time: 'bonus' }).length, 0, 'Call Lightning is an Action');
  assert.ok(groupRows(s, s.entities.wizard, 'spells').some((r) => r.id === row.id), 'in the Cast group, where the Action tab finds it');
  assert.ok(!bonusRows(s, s.entities.wizard).rows.some((r) => r.id === row.id));
});

test('Heat Metal is a Bonus Action row with no aim', () => {
  const s = game();
  const g = fight(s, 3);
  ok(apply(s, { type: 'cast', actor: 'wizard', spell: 'heat-metal', target: g }, DM));
  const [row] = againRows(s, s.entities.wizard);
  assert.ok(row, 'the effect runs even if the save was made');
  assert.equal(row.time, 'bonus');
  assert.equal(row.again.aim, 'same');
  assert.ok(bonusRows(s, s.entities.wizard).rows.some((r) => r.id === row.id), 'in the Bonus tab');
});

test('a spent action greys the row with the engine\'s words', () => {
  const s = game();
  fight(s);
  ok(apply(s, { type: 'cast', actor: 'wizard', spell: 'call-lightning', hex: { q: 5, r: 0 } }, DM));
  assert.match(againRows(s, s.entities.wizard)[0].why, /already used an action/);
});

test('what is sent: the effect, and only the cast\'s own aim fields', () => {
  assert.deepEqual(againAct('wizard', 'fx1'), { type: 'again', actor: 'wizard', effect: 'fx1' });
  assert.deepEqual(againAct('wizard', 'fx1', { hex: { q: 1, r: 2 }, choice: 'x', slot: 5 }), { type: 'again', actor: 'wizard', effect: 'fx1', hex: { q: 1, r: 2 } });
  assert.deepEqual(againAct('wizard', 'fx1', { hex: undefined, toward: { q: 0, r: 1 } }), { type: 'again', actor: 'wizard', effect: 'fx1', toward: { q: 0, r: 1 } });
  const m = againMode({ effect: 'fx1', spell: 'call-lightning' }, SPELLS['call-lightning']);
  assert.equal(m.kind, 'spell'); assert.equal(m.again, 'fx1'); assert.equal(m.id, 'call-lightning'); assert.equal(m.keep, true);
});

test('the log line', () => {
  assert.equal(againLine({ type: 'act', action: 'again:call-lightning', name: 'Call Lightning' }, 'Mira'), 'Mira uses Call Lightning again.');
  assert.equal(againLine({ type: 'act', action: 'dodge', name: 'Dodge' }, 'Mira'), null);
});

test('a spell with a second form (Dispel Evil and Good) has two rows, named by what each does, and the second sends other: true (#1121)', () => {
  const s = game();
  s.entities.wizard.spells.push('dispel-evil-and-good');
  fight(s);
  ok(apply(s, { type: 'cast', actor: 'wizard', spell: 'dispel-evil-and-good', slot: 5 }, DM));
  const fx = s.effects.find((x) => x.spell === 'dispel-evil-and-good');
  assert.ok(fx, 'the spell runs');
  const rows = againRows(s, s.entities.wizard);
  assert.deepEqual(rows.map((r) => r.label), ['Dispel Evil and Good: send home', 'Dispel Evil and Good: free from enchantment']);
  assert.notEqual(rows[0].id, rows[1].id);
  assert.equal(rows[0].again.other, undefined);
  assert.equal(rows[1].again.other, true);
  assert.equal(againAim(SPELLS['dispel-evil-and-good'], true), 'new');
  const m = againMode(rows[1].again, SPELLS['dispel-evil-and-good']);
  assert.equal(m.other, true);
  assert.equal(againMode(rows[0].again, SPELLS['dispel-evil-and-good']).other, undefined);
  assert.equal(laterSpell(SPELLS['dispel-evil-and-good'], true).aim, 'creature');
  assert.notEqual(laterSpell(SPELLS['dispel-evil-and-good'], true), laterSpell(SPELLS['dispel-evil-and-good']));
  assert.equal(laterSpell(SPELLS['dispel-evil-and-good'], true), laterSpell(SPELLS['dispel-evil-and-good'], true), 'one record each time');
  assert.deepEqual(againAct('wizard', fx.id, { target: 'x' }, false, true), { type: 'again', actor: 'wizard', effect: fx.id, other: true, target: 'x' });
  assert.deepEqual(againAct('wizard', fx.id, { target: 'x' }), { type: 'again', actor: 'wizard', effect: fx.id, target: 'x' });
  assert.equal(laterSpell(SPELLS['call-lightning'], true), null, 'a spell without `other` has no second form');
  assert.equal(againRows(game(), game().entities.wizard).length, 0);
});
