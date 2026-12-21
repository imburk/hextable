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
const { attackRows, groupsFor, panelContext } = await imp('actionpanel.js');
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

const ids = (l) => l.map((a) => a.id);

test('heldFirst: the rule ON puts the weapon in hand first, the rest as the sheet has them; OFF or with no hands, the list as it is', () => {
  const on = zaarth({ fought: false }), spear = (k) => keyOf(k) === 'spear';
  const order = ids(H.heldFirst(on.s, on.hero, on.hero.attacks));
  assert.equal(order[0], 'spear', 'the Spear leads');
  assert.ok(order.slice(0, order.filter(spear).length).every(spear), 'with its own forms right behind it');
  assert.deepEqual(order.filter((k) => !spear(k)), ids(on.hero.attacks).filter((k) => !spear(k)), 'the others in the sheet\'s order');
  assert.equal(keyOf(ids(on.hero.attacks)[0]), 'greataxe', 'the sheet leads with the Greataxe');
  const off = zaarth({ rule: false, fought: false });
  assert.equal(H.heldFirst(off.s, off.hero, off.hero.attacks), off.hero.attacks, 'the rule off: the sheet\'s order');
  const bare = zaarth({ hands: null, fought: false });
  assert.equal(H.heldFirst(bare.s, bare.hero, bare.hero.attacks), bare.hero.attacks, 'no hands kept: as it is');
});

test('the rule ON: the attack rows, the group header, the first row of Attack and the tap all name the Spear, which is in hand, first', () => {
  const { s, hero, foe } = zaarth();
  assert.equal(keyOf(weaponIds(attackRows(s, hero))[0]), 'spear');
  const G = groupsFor(s, hero, panelContext(s, hero, { dm: true }), { dm: true });
  const atk = G.groups.find((g) => g.id === 'attacks');
  assert.match(atk.tip, /^Spear/, `the header: ${atk.tip}`);
  assert.equal(keyOf(atk.offered.find((r) => /^atk:/.test(r.id)).id), 'spear', 'the first weapon row of the Attack section');
  assert.equal(keyOf(tapAttack(s, hero, 5, null, foe)), 'spear', 'the tap (the engine refuses what is not in hand)');
  assert.equal(H.handsRow(s, hero).chips[0].label, 'Spear', 'and it is what the hand holds');
  hero.hands = ['greatsword'];
  assert.equal(keyOf(weaponIds(attackRows(s, hero))[0]), 'greatsword');
  assert.equal(keyOf(tapAttack(s, hero, 5, null, foe)), 'greatsword', 'what is in hand changes all of them');
});

test('the rule OFF: the rows, the header and the first row are the sheet\'s order (the Greataxe first); the tap keeps its own ranking', () => {
  const { s, hero, foe } = zaarth({ rule: false });
  assert.equal(hero.hands.join(), 'spear');
  assert.equal(keyOf(weaponIds(attackRows(s, hero))[0]), 'greataxe', 'the rows');
  const G = groupsFor(s, hero, panelContext(s, hero, { dm: true }), { dm: true });
  assert.match(G.groups.find((g) => g.id === 'attacks').tip, /^Greataxe/, 'the header');
  assert.equal(keyOf(G.groups.find((g) => g.id === 'attacks').offered.find((r) => /^atk:/.test(r.id)).id), 'greataxe', 'the first weapon row of the Attack section');
  assert.ok(tapAttack(s, hero, 5, null, foe), 'a tap answers which attack against this foe (flurry.test.js holds its ranking)');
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

// #2036 (KT48 finding 3): nothing in hand: the carried weapons' "Draw and attack" rows come before Unarmed Strike (which is ready, as no weapon is needed).
test('empty hands, rule ON: "Draw and attack" rows lead, Unarmed Strike follows; with a weapon in hand it is as before', () => {
  const { s, hero } = zaarth({ hands: [] });
  const rows = groupsFor(s, hero, panelContext(s, hero, { dm: true }), { dm: true }).groups.find((g) => g.id === 'attacks').rows.filter((r) => r.kind === 'arm' || r.kind === 'hands');
  const first = rows.findIndex((r) => /unarmed-strike/.test(r.id));
  assert.ok(first > 0, 'Unarmed Strike is not first');
  for (const k of ['greataxe', 'spear', 'greatsword']) assert.ok(rows.findIndex((r) => r.id === `atk:${k}`) < first, `${k} draws before Unarmed Strike`);
  assert.match(rows.find((r) => r.id === 'atk:greataxe').sub, /Draw and attack/);
  const held = zaarth();
  assert.equal(keyOf(weaponIds(attackRows(held.s, held.hero))[0]), 'spear', 'a weapon in hand still leads');
});
