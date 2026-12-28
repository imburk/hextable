// Which hand of a figure holds what (docs/specs/model-packs.md, Decision 6; #2128): the pure rule, on records as the engine makes them.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, cpSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url)), tmp = mkdtempSync(join(tmpdir(), 'handslots-'));
cpSync(join(here, '../../rules/src'), join(tmp, 'shared'), { recursive: true });
cpSync(join(here, '../handslots.js'), join(tmp, 'handslots.js'));
writeFileSync(join(tmp, 'package.json'), '{"type":"module"}');
after(() => rmSync(tmp, { recursive: true, force: true }));
const load = (f) => import(pathToFileURL(join(tmp, f)).href);
const { sidesOf, swingHand, swingSides, itemKeys, sameSides } = await load('handslots.js');
const { carriedLines } = await load('shared/modelpack.js');
const { derive } = await load('shared/derive.js');
const { makeEntity } = await load('shared/engine.js');

const hero = (hands, more = {}, sheet = {}) => {
  const s = { name: 'Brenna', class: 'fighter', level: 5, subclass: 'champion', abilities: { str: 16, dex: 14, con: 14, int: 10, wis: 12, cha: 8 }, skills: ['athletics', 'perception'], choices: { 'fighting-style': 'defense' }, weapons: ['longsword', 'dagger', 'dagger', 'greatsword', 'javelin'], ...sheet };
  const e = makeEntity(derive(s).record, { id: 'hero', kind: 'pc', side: 'party', pos: { q: 0, r: 0, z: 0 } });
  return Object.assign(e, { sheet: s, shield: false, hands, ...more });
};
const say = (x) => (x ? `${x.l?.key ?? '-'}|${x.r?.key ?? '-'}` : null);
const told = (e, was, o) => say(sidesOf(e, was, o));

test('first seen: the first weapon right, the second left, a Shield left, a two-hander right alone', () => {
  assert.equal(told(hero([])), '-|-');
  assert.equal(told(hero(['longsword'])), '-|longsword');
  assert.equal(told(hero(['longsword', 'dagger'])), 'dagger|longsword');
  assert.equal(told(hero(['longsword'], { shield: true })), 'shield|longsword');
  assert.equal(told(hero([], { shield: true })), 'shield|-');
  assert.equal(told(hero(['greatsword'])), '-|greatsword');
  assert.equal(sidesOf(hero(['longsword'])).r.kind, 'weapon');
});

test('a weapon stays in the hand it was drawn in for as long as it is held', () => {
  const two = sidesOf(hero(['longsword', 'dagger']));
  const left = sidesOf(hero(['dagger']), two);
  assert.equal(say(left), 'dagger|-', 'the sword is stowed, thrown or dropped: the dagger does not move');
  assert.equal(told(hero(['dagger', 'javelin']), left), 'dagger|javelin', 'a new one goes to the free right hand');
  assert.equal(told(hero(['dagger']), null), '-|dagger', 'with nothing remembered (a reload) the rule starts again');
  const pair = sidesOf(hero(['dagger', 'dagger']));
  assert.equal(say(pair), 'dagger|dagger');
  assert.equal(told(hero(['dagger']), pair), '-|dagger', 'one of two alike put away: the right hand keeps its own');
  assert.equal(told(hero(['dagger'], { shield: true }), left), 'shield|dagger', 'a Shield taken up turns the weapon out of the left hand, to the free right');
  assert.ok(sameSides(two, sidesOf(hero(['longsword', 'dagger']), two)) && !sameSides(two, left));
});

test('a lit Torch, Lamp or Lantern takes the left hand, else the right, else is not drawn; a candle and a light with no item take none', () => {
  const lit = (item) => ({ light: { item, bright: 20, dim: 20 } });
  assert.equal(told(hero(['longsword'], lit('torch'))), 'torch|longsword');
  assert.equal(told(hero([], { ...lit('torch'), shield: true })), 'shield|torch');
  assert.equal(told(hero(['longsword'], { ...lit('torch'), shield: true })), 'shield|longsword');
  assert.equal(told(hero([], lit('hooded-lantern-lowered'))), 'hooded-lantern|-', 'the hood changes no model');
  assert.equal(told(hero([], lit('candle'))), '-|-');
  assert.equal(told(hero([], { light: { bright: 20, dim: 20 } })), '-|-');
  const right = sidesOf(hero([], { ...lit('torch'), shield: true }));
  assert.equal(told(hero([], lit('torch')), right), '-|torch', 'the Shield put away: the torch stays where it is');
  assert.equal(told(hero([]), right), '-|-', 'put out');
});

test('nothing for a creature with no hands, one in another form, or, as the players look, one that is not the party\'s', () => {
  const e = hero(['longsword']);
  const { hands: _h, ...none } = e;
  assert.equal(sidesOf(none), null);
  assert.equal(sidesOf(null), null);
  assert.equal(sidesOf({ ...e, form: { block: 'wolf' } }), null);
  const foe = { ...e, side: 'foe' };
  assert.equal(sidesOf(foe), null, 'left unsaid, the screen is a player\'s');
  assert.equal(sidesOf(foe, null, { eyes: true }), null);
  assert.equal(told(foe, null, { eyes: false }), '-|longsword', 'the DM\'s own screen');
  assert.equal(told(hero(['nothing', 'longsword'])), '-|longsword', 'a key that names no weapon it carries fills no hand');
});

test('the lines that may draw an item: a magic item\'s own by its id in the game, then the weapon it is made from; the same as the sheet\'s', () => {
  const e = hero([], {}, { weapons: ['dagger'], items: [{ id: 'i1', item: 'weapon-plus-1', base: 'longsword', equipped: true }] });
  const key = e.attacks.find((a) => a.weapon === 'longsword').id;
  assert.equal(key, 'item-i1', 'the engine\'s key is a number of the sheet\'s list');
  const slot = sidesOf({ ...e, hands: [key] }).r;
  assert.deepEqual(itemKeys(e, slot), ['item-weapon-plus-1', 'longsword']);
  assert.deepEqual(itemKeys(e, { kind: 'weapon', key: 'dagger' }), ['dagger']);
  assert.deepEqual(itemKeys(e, { kind: 'shield', key: 'shield' }), ['shield']);
  assert.deepEqual(itemKeys(e, null), []);
  const lines = carriedLines(e).map((l) => l.join());
  for (const k of [key, 'dagger']) assert.ok(lines.includes(itemKeys(e, { kind: 'weapon', key: k }).join()), `the sheet has the lines of ${k}`);
});

test('the hand that swings the weapon an attack names (#2251)', () => {
  const rec = (weapon, id = weapon) => ({ id, weapon, name: weapon }), e = { side: 'party', hands: ['shortsword', 'dagger'], attacks: [rec('shortsword'), rec('dagger'), rec('flail')] };
  const of = (weapon, hands = e.hands) => { const x = { ...e, hands }, ev = { weapon, use: 'one', name: weapon }; return swingHand(x, swingSides(x, sidesOf(x), ev), ev); };
  assert.equal(of('shortsword'), 'r');
  assert.equal(of('dagger'), 'l', 'the second weapon stays in the left hand, and it is that hand');
  assert.equal(of('flail'), 'r', 'one not held is shown in the right');
  assert.equal(of('unarmed-strike'), null); assert.equal(of('maul'), null, 'a weapon it no longer has');
  assert.equal(swingHand(e, null, { weapon: 'flail' }), null);
});
