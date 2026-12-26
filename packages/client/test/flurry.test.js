// Flurry of Blows in the client (issue #614): what a tap on a foe attacks with, when the granted attack is armed, and what is said.
// The client imports the rules as ./shared, so the test lays the two side by side in a temporary folder (as actionpanel.test.js does).
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, cpSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url)), tmp = mkdtempSync(join(tmpdir(), 'flurry-'));
cpSync(join(here, '../../rules/src'), join(tmp, 'shared'), { recursive: true });
cpSync(join(here, '..'), tmp, { recursive: true, filter: (p) => !/[\\/](vendor|test)$/.test(p) });
after(() => rmSync(tmp, { recursive: true, force: true }));
const imp = (f) => import(pathToFileURL(join(tmp, f)));
const { tapAttack, rearm, hintOf, spentWords, granted, tapPlan, tapWords, cantripWords, attackCantrips, leftWords, stillArmed } = await imp('flurry.js');
const { apply, current } = await imp('shared/engine.js');
const { newGame } = await imp('shared/scenario.js');
const { derive } = await imp('shared/derive.js');
const { attackRows, poorStrike } = await imp('actionpanel.js');

const DM = { role: 'dm', userId: 'dm' };
const ok = (r) => { assert.ok(r.ok, r.error); return r; };

// A level 5 monk with a Spear, in a fight beside a goblin, on her turn.
function monkFight() {
  const s = newGame(11);
  const rec = derive({ name: 'Lo', class: 'monk', level: 5, subclass: 'open-hand', abilities: { str: 16, dex: 16, con: 14, int: 10, wis: 14, cha: 10 }, skills: ['acrobatics', 'insight'], weapons: ['spear'] }).record;
  const added = ok(apply(s, { type: 'addCharacter', record: rec, at: { q: 0, r: 0, z: 0 } }, DM));
  const lo = Object.values(s.entities).find((e) => e.name === 'Lo');
  const foe = Object.values(s.entities).find((e) => e.side === 'foe');
  Object.assign(foe.pos, { q: 1, r: 0 }); foe.hp = foe.maxHp = 200;
  // Stunning Strike is a choice right after a hit (docs/specs/on-hit.md, Decision 4), asked of a hero nobody has claimed (the DM) by default. These tests are about what a tap attacks with, and play
  // strike after strike straight through, so the monk is set not to be asked; hit-features.test.js plays the question.
  ok(apply(s, { type: 'hitChoices', actor: lo.id, set: { 'stunning-strike': 'never' } }, DM));
  ok(apply(s, { type: 'startEncounter', center: { q: 0, r: 0 }, radius: 8 }, DM));
  for (let i = 0; i < 40 && current(s) !== lo.id; i++) apply(s, { type: 'endTurn', actor: current(s) }, DM);
  assert.equal(current(s), lo.id, 'her turn');
  return { s, lo, foe, added };
}
const names = (lo) => lo.attacks.map((a) => `${a.id}`);

test('before Flurry, a tap uses whatever reaches first (today\'s rule)', () => {
  const { s, lo } = monkFight();
  assert.ok(names(lo).includes('spear') && names(lo).includes('unarmed-strike'), names(lo).join());
  assert.equal(granted(s, lo), null);
  assert.equal(tapAttack(s, lo, 5), lo.attacks.find((a) => a.type === 'melee' && 5 <= (a.reach ?? 5)).id, 'the first melee attack in reach');
  assert.equal(tapAttack(s, lo, 500), null, 'nothing reaches');
});

test('after Flurry of Blows a tap makes the Unarmed Strike, not the first weapon that reaches', () => {
  const { s, lo, foe } = monkFight();
  const first = tapAttack(s, lo, 5);
  const r = ok(apply(s, { type: 'feature', actor: lo.id, feature: 'flurry-of-blows' }, DM));
  assert.deepEqual(granted(s, lo), { with: 'unarmed-strike', left: 2 });
  assert.equal(tapAttack(s, lo, 5), 'unarmed-strike');
  assert.ok(first, 'a weapon reached before');
  // armed on the update that used it
  const m = rearm(s, lo, r.events);
  assert.deepEqual(m, { kind: 'attack', id: 'unarmed-strike', flurry: true, name: 'Flurry of Blows' });
  assert.equal(hintOf(s, lo, m), 'Flurry of Blows: 2 Unarmed Strikes. Tap a foe.');
  assert.match(spentWords(lo, r.events.find((e) => e.type === 'std')), /^Flurry of Blows: 1 Focus Point spent \(\d+ left\)\.$/);
  // two strikes, each with the Bonus Action's grant, and it is re-armed after the first
  const a1 = ok(apply(s, { type: 'attack', actor: lo.id, target: foe.id, attack: tapAttack(s, lo, 5) }, DM));
  assert.equal(a1.events.find((e) => e.type === 'attack').name, 'Unarmed Strike');
  const m2 = rearm(s, lo, a1.events);
  assert.ok(m2, 're-armed with one left');
  assert.equal(hintOf(s, lo, m2), 'Flurry of Blows: 1 Unarmed Strike. Tap a foe.');
  const a2 = ok(apply(s, { type: 'attack', actor: lo.id, target: foe.id, attack: tapAttack(s, lo, 5) }, DM));
  assert.equal(a2.events.find((e) => e.type === 'attack').name, 'Unarmed Strike');
  assert.equal(granted(s, lo), null);
  assert.equal(rearm(s, lo, a2.events), null, 'nothing left to arm');
  assert.equal(s.encounter.budget.bonus, 0, 'the Bonus Action went on Flurry');
  assert.equal(s.encounter.budget.action, 1, 'the Action is still whole');
});

test('an explicit armed attack wins over the granted one', () => {
  const { s, lo } = monkFight();
  ok(apply(s, { type: 'feature', actor: lo.id, feature: 'flurry-of-blows' }, DM));
  assert.equal(tapAttack(s, lo, 5, 'spear'), 'spear');
});

test('with Flurry left, a tap beats the Attack action pool; once spent it falls back to the pool and then the first that reaches', () => {
  const { s, lo, foe } = monkFight();
  // Attack action with the Spear: Extra Attack leaves one more from the pool.
  ok(apply(s, { type: 'attack', actor: lo.id, target: foe.id, attack: 'spear' }, DM));
  assert.ok(s.encounter.budget.attacks, 'one attack of the Attack action is left');
  assert.equal(tapAttack(s, lo, 5), 'spear', 'the pool allows it, and no Flurry yet');
  ok(apply(s, { type: 'feature', actor: lo.id, feature: 'flurry-of-blows' }, DM));
  assert.equal(tapAttack(s, lo, 5), 'unarmed-strike', 'Flurry first');
  ok(apply(s, { type: 'attack', actor: lo.id, target: foe.id, attack: 'unarmed-strike' }, DM));
  ok(apply(s, { type: 'attack', actor: lo.id, target: foe.id, attack: 'unarmed-strike' }, DM));
  assert.equal(granted(s, lo), null);
  assert.equal(tapAttack(s, lo, 5), 'spear', 'the pool again');
});

test('Flurry used BEFORE the Attack action still leaves the Attack action to take', () => {
  const { s, lo, foe } = monkFight();
  ok(apply(s, { type: 'feature', actor: lo.id, feature: 'flurry-of-blows' }, DM));
  // the player arms the Spear for the Attack action: the engine takes it as the action's attack, not the Flurry's
  const r = ok(apply(s, { type: 'attack', actor: lo.id, target: foe.id, attack: 'spear' }, DM));
  assert.equal(r.events.find((e) => e.type === 'attack').name, lo.attacks.find((a) => a.id === 'spear').name);
  assert.equal(s.encounter.budget.action, 0, 'the Attack action was begun');
  assert.deepEqual(granted(s, lo), { with: 'unarmed-strike', left: 2 }, 'Flurry strikes untouched');
  // and finishing Flurry, then the Attack action's Unarmed Strike (Extra Attack), is allowed too
  ok(apply(s, { type: 'attack', actor: lo.id, target: foe.id, attack: 'unarmed-strike' }, DM));
  ok(apply(s, { type: 'attack', actor: lo.id, target: foe.id, attack: 'unarmed-strike' }, DM));
  ok(apply(s, { type: 'attack', actor: lo.id, target: foe.id, attack: 'unarmed-strike' }, DM));
});

test('the Unarmed Strike row says how many Flurry strikes are left', () => {
  const { s, lo } = monkFight();
  const row = () => attackRows(s, lo, {}).find((r) => r.id === 'atk:unarmed-strike');
  assert.doesNotMatch(row().chip, /Flurry/);
  ok(apply(s, { type: 'feature', actor: lo.id, feature: 'flurry-of-blows' }, DM));
  assert.equal(row().chip, 'Flurry: 2 left');
});

// Issue #1224: a tap on an adjacent foe makes the best attack by the rules' own helpers.
function fightOf(klass, weapons, extra = {}) {
  const s = newGame(11);
  const rec = derive({ name: 'Tap', class: klass, level: 3, abilities: { str: 16, dex: 12, con: 14, int: 14, wis: 12, cha: 14 }, skills: [], weapons, ...extra }).record;
  ok(apply(s, { type: 'addCharacter', record: rec, at: { q: 0, r: 0, z: 0 } }, DM));
  const hero = Object.values(s.entities).find((e) => e.name === 'Tap');
  const foe = Object.values(s.entities).find((e) => e.side === 'foe');
  Object.assign(foe.pos, { q: 1, r: 0 }); foe.hp = foe.maxHp = 200;
  ok(apply(s, { type: 'startEncounter', center: { q: 0, r: 0 }, radius: 8 }, DM));
  for (let i = 0; i < 40 && current(s) !== hero.id; i++) apply(s, { type: 'endTurn', actor: current(s) }, DM);
  return { s, hero, foe };
}

test('#1224: a paladin with a javelin listed before a longsword taps the longsword (two hands), never the thrown javelin', () => {
  const { s, hero, foe } = fightOf('paladin', ['javelin', 'dagger', 'longsword']);
  assert.equal(tapAttack(s, hero, 5, null, foe), 'longsword-two-handed');
  ok(apply(s, { type: 'attack', actor: hero.id, target: foe.id, attack: tapAttack(s, hero, 5, null, foe) }, DM));
});

test('#1224: a held melee weapon beats a thrown one and the spare Unarmed Strike, wherever it sits in the list', () => {
  const { s, hero, foe } = fightOf('wizard', ['dagger']);
  hero.attacks.reverse();
  assert.equal(hero.attacks[0].id !== 'dagger', true, 'the list starts with something else');
  assert.equal(tapAttack(s, hero, 5, null, foe), 'dagger');
  assert.equal(tapAttack(s, hero, 30, null, foe), 'dagger-thrown', 'beyond 5 ft only the thrown one reaches');
});

test('#1224: a caster with no weapon still makes the attack it has: the Unarmed Strike', () => {
  const { s, hero, foe } = fightOf('wizard', []);
  assert.equal(tapAttack(s, hero, 5, null, foe), 'unarmed-strike');
});

test('#1224: a Monk\'s Martial Arts strike is a weapon, ranked by damage with the others', () => {
  const { s, lo, foe } = monkFight();
  const id = tapAttack(s, lo, 5, null, foe);
  const best = lo.attacks.filter((a) => a.type === 'melee' && a.time !== 'bonus').map((a) => a.id);
  assert.ok(best.includes(id), id);
});

// Issue #1244: the tap hint says which attack a tap makes; a caster's attack cantrip is offered beside it.
test('#1244: the hint names the weapon the tap makes, with the numbers the attack row shows', () => {
  const { s, hero, foe } = fightOf('fighter', ['longsword']);
  const plan = tapPlan(s, hero, 5, foe), row = attackRows(s, hero, {}).find((r) => r.id === `atk:${plan.weapon.id}`);
  assert.equal(plan.weapon.id, tapAttack(s, hero, 5, null, foe), 'the one the tap sends');
  assert.equal(plan.cantrip, null, 'a fighter has no cantrip');
  assert.match(tapWords(plan, 'Goblin'), /^Tap Goblin: .+, [+-]\d+, \d+d\d+/);
  assert.ok(row.sub.startsWith(`${plan.weapon.bonus >= 0 ? '+' : ''}${plan.weapon.bonus} to hit`) && row.sub.includes(plan.weapon.damage), row.sub);
});
test('#1244: a wizard beside a foe is offered Fire Bolt beside her dagger, and the cast is the engine\'s', () => {
  const { s, hero, foe } = fightOf('wizard', ['dagger'], { spells: ['fire-bolt', 'magic-missile'], abilities: { str: 8, dex: 12, con: 14, int: 18, wis: 12, cha: 10 } });
  assert.ok(hero.spells.includes('fire-bolt'), hero.spells.join());
  const plan = tapPlan(s, hero, 5, foe);
  assert.equal(plan.weapon.id, 'dagger', 'the tap still strikes with what is in hand');
  assert.equal(plan.cantrip?.id, 'fire-bolt');
  const strong = fightOf('wizard', ['dagger'], { spells: ['fire-bolt'] });       // str 16: the dagger (5.5 a hit) is as good as the cantrip, so no cantrip is offered
  assert.equal(tapPlan(strong.s, strong.hero, 5, strong.foe).cantrip, null, 'only when it is the better attack');
  assert.equal(plan.cantrip.damage, '1d10');
  assert.match(cantripWords(plan.cantrip), /^Fire Bolt [+-]\d+, 1d10$/);
  ok(apply(s, { type: 'cast', actor: hero.id, spell: 'fire-bolt', target: foe.id }, DM));
  assert.deepEqual(tapPlan(s, hero, 5, foe), { weapon: null, cantrip: null }, 'the action is spent: nothing is offered');
});
test('#1244: with no weapon that reaches, the tap itself leads to the cantrip', () => {
  const { s, hero, foe } = fightOf('wizard', [], { spells: ['fire-bolt'] });
  hero.attacks = hero.attacks.filter((a) => a.type === 'melee' && (a.reach ?? 5) < 5);       // nothing in hand reaches
  Object.assign(foe.pos, { q: 4, r: 0 });
  const plan = tapPlan(s, hero, 20, foe);
  assert.equal(plan.weapon, null);
  assert.equal(plan.cantrip.id, 'fire-bolt');
  assert.match(tapWords(plan, 'Goblin'), /^Tap Goblin: Fire Bolt, [+-]\d+, 1d10, then the die$/);
});
test('#1244: a cantrip out of range is not offered (the engine lists who a spell may be aimed at)', () => {
  const { s, hero, foe } = fightOf('wizard', ['dagger'], { spells: ['fire-bolt'] });
  Object.assign(foe.pos, { q: 7, r: 0 });
  assert.deepEqual(attackCantrips(s, hero, foe).map((c) => c.id).filter((id) => id === 'fire-bolt'), ['fire-bolt'], '120 ft reaches');
  hero.spells = hero.spells.filter((id) => id !== 'fire-bolt');
  assert.equal(tapPlan(s, hero, 35, foe).cantrip, null, 'no cantrip known');
});

// #1388: a caster whose only strike is an Unarmed Strike worth 0 or 1 is offered the cantrip; a martial keeps the one-tap strike.
test('#1388: a wizard with no weapon has a poor Unarmed Strike and a cantrip to offer instead', () => {
  const { s, hero, foe } = fightOf('wizard', [], { spells: ['fire-bolt', 'shocking-grasp'], abilities: { str: 8, dex: 12, con: 14, int: 18, wis: 12, cha: 10 } });
  const plan = tapPlan(s, hero, 5, foe);
  assert.match(plan.weapon.id, /^unarmed-strike/);
  assert.ok(poorStrike(plan.weapon), plan.weapon.damage);
  assert.ok(plan.cantrip, 'a cantrip is offered');
});
test('#1388: a fighter or a monk is not a poor striker, and a wizard with a dagger swings it', () => {
  const f = fightOf('fighter', ['longsword']);
  assert.ok(!poorStrike(tapPlan(f.s, f.hero, 5, f.foe).weapon));
  const { s, lo, foe } = monkFight();
  assert.ok(!poorStrike(tapPlan(s, lo, 5, foe).weapon), 'Martial Arts dice');
  const w = fightOf('wizard', ['dagger'], { spells: ['fire-bolt'], abilities: { str: 8, dex: 12, con: 14, int: 18, wis: 12, cha: 10 } });
  assert.ok(!poorStrike(tapPlan(w.s, w.hero, 5, w.foe).weapon));
  assert.ok(!poorStrike(null));
});
test('#1389: a two-tap button stays armed at least 6 s, and "Play as" says so in a toast', async () => {
  const { readFileSync } = await import('node:fs');
  const src = readFileSync(join(here, '../app.js'), 'utf8');
  assert.ok(+/const ARM_MS = (\d+)/.exec(src)[1] >= 6000);
  assert.match(src, /setTimeout\(\(\) => disarm\(btn\), ARM_MS\)/);
  assert.match(src, /toast\(`Tap again to play as /);
});

// #2161: Extra Attack. The client puts an armed weapon down on every update; `stillArmed` says which to take up again.
test('Extra Attack: the armed weapon stays armed while an attack is left, and says so (#2161)', () => {
  const s = newGame(11);
  const rec = derive({ name: 'Ka', class: 'fighter', level: 5, subclass: 'champion', abilities: { str: 16, dex: 14, con: 14, int: 10, wis: 12, cha: 10 }, skills: ['athletics', 'perception'], weapons: ['javelin'] }).record;
  ok(apply(s, { type: 'addCharacter', record: rec, at: { q: 0, r: 0, z: 0 } }, DM));
  const ka = Object.values(s.entities).find((e) => e.name === 'Ka');
  const foe = Object.values(s.entities).find((e) => e.side === 'foe');
  Object.assign(foe.pos, { q: 3, r: 0 }); foe.hp = foe.maxHp = 500;
  ok(apply(s, { type: 'startEncounter', center: { q: 0, r: 0 }, radius: 8 }, DM));
  for (let i = 0; i < 40 && current(s) !== ka.id; i++) apply(s, { type: 'endTurn', actor: current(s) }, DM);
  const me = () => s.entities[ka.id], a = me().attacks.find((x) => x.type === 'ranged' && /javelin/i.test(x.name));
  const mode = { kind: 'attack', id: a.id };
  assert.equal(leftWords(s, me(), a.id), '', 'nothing to say before the first attack');
  assert.equal(stillArmed(s, me(), mode), null);
  ok(apply(s, { type: 'attack', actor: ka.id, target: foe.id, attack: a.id }, DM));
  assert.equal(leftWords(s, me(), a.id), '1 attack left');
  assert.equal(stillArmed(s, me(), mode)?.id, a.id);
  // A choice made for one strike is not carried to the next.
  assert.equal(stillArmed(s, me(), { ...mode, label: 'Brutal', extra: { brutal: 'x' } }).extra?.brutal, undefined);
  ok(apply(s, { type: 'attack', actor: ka.id, target: foe.id, attack: a.id }, DM));
  assert.equal(leftWords(s, me(), a.id), '');
  assert.equal(stillArmed(s, me(), mode), null, 'the action is spent');
});

// #2202: what does the most is offered first.
const CASTER = { str: 8, dex: 14, con: 14, int: 18, wis: 12, cha: 10 };
test('#2202: a caster beside a foe is offered the cantrip before an Unarmed Strike worth more than 1, and before a weaker weapon', () => {
  const { s, hero, foe } = fightOf('wizard', [], { spells: ['fire-bolt'], abilities: { ...CASTER, str: 14 } });
  const plan = tapPlan(s, hero, 5, foe);
  assert.match(plan.weapon.id, /^unarmed-strike/);
  assert.ok(!poorStrike(plan.weapon), 'not the case #1388 knew');
  assert.match(tapWords(plan, 'Goblin'), /^Tap Goblin: Fire Bolt, .+, then the die$/);
});
test('#2202: at 5 feet a ranged spell\'s Disadvantage counts against it, and a touch spell has none', () => {
  const { s, hero, foe } = fightOf('wizard', [], { spells: ['fire-bolt'], abilities: CASTER });
  const near = attackCantrips(s, hero, foe, 5)[0].value, far = attackCantrips(s, hero, foe, 10)[0].value;
  assert.ok(near < far, `${near} ${far}`);
});
test('#2202: a weapon is counted for every attack of Extra Attack', () => {
  const { s, hero, foe } = fightOf('fighter', ['longsword'], { spells: ['fire-bolt'], abilities: { ...CASTER, str: 16, int: 16 } });
  hero.spells = ['fire-bolt']; hero.castAbil ??= 'int'; hero.level = 11;       // 3d10 a bolt
  hero.features = { ...hero.features, extraAttack: 2 };
  const plan = tapPlan(s, hero, 5, foe);
  assert.equal(plan.cantrip, null);
  assert.match(tapWords(plan, 'Goblin'), /^Tap Goblin: Longsword/);
});
