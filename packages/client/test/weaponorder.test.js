// #2017 (KT47 section 9): one order of a hero's weapons for the whole phone. A hero with a Spear in hand and a Greataxe, a Spear and a Greatsword on the sheet (the sheet lists the Greataxe first):
// the attack rows, the Attack group's header, the quick bar and a tap on a foe all name the Spear first; with the table's rule off the Hands row is one line under the attacks.
// The client imports the rules as ./shared, so the test lays the two side by side in a temporary folder, as actionpanel.test.js does.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, cpSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url)), tmp = mkdtempSync(join(tmpdir(), 'weaponorder-'));
cpSync(join(here, '../../rules/src'), join(tmp, 'shared'), { recursive: true });
cpSync(join(here, '..'), tmp, { recursive: true, filter: (p) => !/[\\/](vendor|test)$/.test(p) });
after(() => rmSync(tmp, { recursive: true, force: true }));
const imp = (f) => import(pathToFileURL(join(tmp, f)));
const H = await imp('handsrow.js');
const { attackRows, groupsFor, panelContext, quickRows } = await imp('actionpanel.js');
const { tapAttack, tapPlan } = await imp('flurry.js');
const { apply, current, makeEntity } = await imp('shared/engine.js');
const { derive } = await imp('shared/derive.js');
const { newGame } = await imp('shared/scenario.js');

const DM = { role: 'dm', userId: 'dm' };
const ok = (r) => { assert.ok(r.ok, r.error); return r; };
const A = { str: 16, dex: 14, con: 14, int: 10, wis: 12, cha: 8 };
const sheetOf = (weapons) => ({ name: 'Zaarth', class: 'fighter', level: 5, subclass: 'champion', abilities: A, skills: ['athletics', 'perception'], choices: { 'fighting-style': 'defense' }, weapons });

// Zaarth: the sheet lists the Greataxe, then the Spear, then the Greatsword; the Spear is what is in hand. A goblin stands beside him, on his turn. `rule`: the table's weaponsInHand.
function zaarth({ weapons = ['greataxe', 'spear', 'greatsword'], hands = ['spear'], rule = true, fought = true } = {}) {
  const s = newGame(7);
  for (const id of Object.keys(s.entities)) if (id !== 'm1') delete s.entities[id];
  s.settings.autoEngage = false;
  const sheet = sheetOf(weapons);
  s.entities.hero = makeEntity(derive(sheet).record, { id: 'hero', kind: 'pc', side: 'party', pos: { q: 0, r: 0, z: 0 }, owner: 'pat', ownerName: 'pat' });
  s.entities.hero.sheet = structuredClone(sheet);
  if (hands) s.entities.hero.hands = hands; else delete s.entities.hero.hands;
  ok(apply(s, { type: 'place', actor: 'm1', to: { q: 1, r: 0 } }, DM));
  s.entities.m1.hp = s.entities.m1.maxHp = 200;
  if (rule) ok(apply(s, { type: 'setting', key: 'weaponsInHand', value: 'on' }, DM));
  if (fought) {
    ok(apply(s, { type: 'startEncounter', center: { q: 0, r: 0 }, radius: 6 }, DM));
    for (let i = 0; i < 20 && current(s) !== 'hero'; i++) ok(apply(s, { type: 'endTurn', actor: current(s) }, DM));
  }
  return { s, hero: s.entities.hero, foe: s.entities.m1 };
}
const keyOf = (id) => id.replace(/^atk:/, '').replace(/-(two-handed|thrown)$/, '');       // a weapon's own form (versatile, thrown) is still the weapon
const weaponIds = (rows) => rows.filter((r) => /^atk:/.test(r.id)).map((r) => r.id.slice(4));

test('heldFirst: the weapon in hand leads, the rest keep the sheet\'s order; a creature with no hands is left alone', () => {
  const { hero } = zaarth({ rule: false, fought: false });
  const list = hero.attacks.filter((a) => a.weapon);
  assert.deepEqual(list.slice(0, 1).map((a) => a.id), ['greataxe'], 'the sheet leads with the Greataxe');
  const keys = (l) => l.map((a) => a.id);
  const ordered = keys(H.heldFirst(hero, hero.attacks)), spear = (k) => keyOf(k) === 'spear';
  assert.equal(ordered[0], 'spear', 'the Spear leads');
  assert.deepEqual(ordered.slice(0, ordered.filter(spear).length).filter((k) => !spear(k)), [], 'with its own forms right behind it');
  assert.deepEqual(ordered.filter((k) => !spear(k)), keys(hero.attacks).filter((k) => !spear(k)), 'the others as the sheet has them');
  const bare = { ...hero, hands: undefined };
  assert.equal(H.heldFirst(bare, bare.attacks), bare.attacks, 'no hands kept: the list as it is');
  assert.equal(H.heldFirst({ ...hero, hands: [] }, hero.attacks), hero.attacks, 'empty hands: as it is');
});

test('the attack rows, the group header, the quick bar and the tap on a foe all start with the Spear (the rule on)', () => {
  const { s, hero, foe } = zaarth();
  assert.equal(keyOf(weaponIds(attackRows(s, hero))[0]), 'spear');
  const G = groupsFor(s, hero, panelContext(s, hero, { dm: true }), { dm: true });
  const atk = G.groups.find((g) => g.id === 'attacks');
  assert.match(atk.tip, /^Spear/, `the header: ${atk.tip}`);
  assert.equal(keyOf(quickRows(G)[0].id), 'spear', 'the quick bar');
  assert.equal(keyOf(tapAttack(s, hero, 5, null, foe)), 'spear', 'the tap');
  assert.match(tapPlan(s, hero, 5, foe).weapon.name, /^Spear/);
  assert.equal(H.handsRow(s, hero).chips[0].label, 'Spear', 'and it is what the hand holds');
});

test('the same order with the table\'s rule off: hands are bookkeeping and the three still agree', () => {
  const { s, hero, foe } = zaarth({ rule: false });
  const G = groupsFor(s, hero, panelContext(s, hero, { dm: true }), { dm: true });
  assert.match(G.groups.find((g) => g.id === 'attacks').tip, /^Spear/);
  assert.equal(keyOf(quickRows(G)[0].id), 'spear');
  assert.equal(keyOf(tapAttack(s, hero, 5, null, foe)), 'spear');
});

test('the tap picks what is in hand over a heavier weapon that is not, and a weapon the rules refuse is passed over', () => {
  const { s, hero, foe } = zaarth();
  assert.equal(keyOf(tapAttack(s, hero, 5, null, foe)), 'spear', 'the Greataxe hits harder and is not in hand');
  hero.hands = ['greatsword'];
  assert.equal(keyOf(tapAttack(s, hero, 5, null, foe)), 'greatsword', 'what is in hand changes the answer');
  assert.equal(keyOf(weaponIds(attackRows(s, hero))[0]), 'greatsword');
  const none = zaarth({ rule: false, hands: [] });
  assert.notEqual(keyOf(tapAttack(none.s, none.hero, 5, null, none.foe)), 'spear', 'nothing in hand: today\'s pick by damage, which is a two-hander');
  // a held weapon the engine refuses (a Shield with a Two-Handed weapon in hand) is not tapped
  hero.hands = ['greatsword']; hero.shield = true;
  const pick = tapAttack(s, hero, 5, null, foe);
  assert.notEqual(pick, null);
  assert.ok(!/greatsword/.test(pick) || !H.drawFirst(s, hero, hero.attacks.find((a) => a.id === pick)), 'what it picks the rules allow');
});

test('a creature that keeps no hands is ordered as it was (a monster\'s actions, a hand-typed record)', () => {
  const { s, hero, foe } = zaarth({ hands: null });
  assert.equal(hero.hands, undefined);
  const first = hero.attacks.find((a) => a.weapon)?.id;
  assert.equal(weaponIds(attackRows(s, hero))[0], first);
  assert.ok(tapAttack(s, hero, 5, null, foe));
});

test('the Hands row with the rule off: not drawn for one weapon, one folded line under the attacks for more; with it on, whole and first', () => {
  const off = zaarth({ rule: false });
  const h = H.handsRow(off.s, off.hero);
  assert.equal(H.handsPlace(h), 'under');
  const line = H.handsHtml(h, { fold: { unfold: false } });
  assert.match(line, /data-hands-fold/);
  assert.match(line, /<b[^>]*>Spear<\/b>/, 'it says what is in hand');
  assert.doesNotMatch(line, /ap-hands"|data-hand="/, 'one line, no chips');
  assert.equal((line.match(/<button/g) ?? []).length, 1, 'one button');
  const open = H.handsHtml(h, { fold: { unfold: true } });
  assert.match(open, /data-hands-fold[\s\S]*class="ap-hands"/, 'unfolded: the line, then the whole row');
  assert.match(H.handsHtml(h), /class="ap-hands"/, 'without `fold` the row is whole, as it was');
  const one = zaarth({ weapons: ['spear'], hands: ['spear'], rule: false });
  assert.equal(H.handsPlace(H.handsRow(one.s, one.hero)), 'none', 'one weapon and no Shield: nothing to change to');
  assert.equal(H.handsHtml(H.handsRow(one.s, one.hero), { fold: { unfold: false } }), '');
  const on = zaarth();
  assert.equal(H.handsPlace(H.handsRow(on.s, on.hero)), 'top');
  assert.match(H.handsHtml(H.handsRow(on.s, on.hero), { fold: { unfold: false } }), /class="ap-hands"/, 'the rule on: never folded');
});

test('a hero that keeps hands taps what its hand holds, a Javelin included, as its rows and header say (the order is one, whatever it ranks by damage)', () => {
  const { s, hero, foe } = zaarth({ weapons: ['javelin', 'dagger', 'longsword'], hands: ['javelin'], rule: false });
  assert.equal(keyOf(tapAttack(s, hero, 5, null, foe)), 'javelin');
  assert.equal(keyOf(weaponIds(attackRows(s, hero))[0]), 'javelin');
  hero.hands = ['longsword'];
  assert.equal(keyOf(tapAttack(s, hero, 5, null, foe)), 'longsword');
  assert.equal(tapAttack(s, hero, 30, null, foe), 'javelin-thrown', 'beyond reach only a throw reaches: held-ness moves nothing that cannot be made');
});
