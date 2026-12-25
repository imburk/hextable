// The DM's Give control (issue #1708): what a form means as the engine's `give` action, that the engine takes it, and that a player is
// sent nothing of a gift to a hidden creature. The client imports the rules as ./shared, so the test lays the two side by side, as askroll.test.js does.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, cpSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url)), tmp = mkdtempSync(join(tmpdir(), 'givepanel-'));
cpSync(join(here, '../../rules/src'), join(tmp, 'shared'), { recursive: true });
cpSync(join(here, '..'), tmp, { recursive: true, filter: (p) => !/[\\/](vendor|test)$/.test(p) });
after(() => rmSync(tmp, { recursive: true, force: true }));
const imp = (f) => import(pathToFileURL(join(tmp, f)));
const { blank, search, resolve, needs, build, words, purse, MAX_COUNT } = await imp('givepanel.js');
const { newGame } = await imp('shared/scenario.js');
const { apply } = await imp('shared/engine.js');
const { viewEvents } = await imp('shared/view.js');
const { CONTENT } = await imp('shared/content/index.js');

const DM = { role: 'dm', userId: 'dm' }, PLAYER = { role: 'player', userId: 'ana' };
const S = newGame(7);
const hero = Object.values(S.entities).find((e) => e.side === 'party' && e.sheet), foe = Object.values(S.entities).find((e) => e.side !== 'party');
const form = (o) => ({ ...blank(hero.id), ...o });

test('the search lists magic items by name, the names that start with it first, and nothing for nothing', () => {
  assert.deepEqual(search(''), []);
  const l = search('potion');
  assert.ok(l.length && l.length <= 6 && l.every((x) => CONTENT.items[x.id] && /potion/i.test(x.name)));
  assert.ok(search('zzzz-not-an-item').length === 0);
});

test('a name typed out in full is the magic item; any other name is given as written, once or several times', () => {
  const def = Object.values(CONTENT.items).find((d) => !needs(d).length);
  assert.equal(resolve(form({ q: def.name.toUpperCase() })).id, def.id);
  const r = build(form({ q: def.name }), S);
  assert.deepEqual(r.actions, [{ type: 'give', actor: hero.id, item: def.id }]);
  const k = build(form({ q: "  Keeper's key ", count: 3 }), S);
  assert.deepEqual(k.actions, Array(3).fill({ type: 'give', actor: hero.id, item: "Keeper's key" }));
  assert.match(words(form({ q: "Keeper's key", count: 3 }), S), /3 × “Keeper's key”/);
});

test('an item that must be made from something, or given a type or a spell, asks first', () => {
  const w = CONTENT.items['weapon-plus-1'], n = needs(w);
  assert.equal(n.length, 1); assert.equal(n[0].key, 'base'); assert.ok(n[0].options.some(([id]) => id === 'longsword'));
  assert.match(build(form({ q: w.name }), S).error, /which weapon/i);
  const ok = build(form({ q: w.name, base: 'longsword' }), S);
  assert.deepEqual(ok.actions, [{ type: 'give', actor: hero.id, item: 'weapon-plus-1', base: 'longsword' }]);
  assert.equal(build(form({ q: w.name, base: 'not-a-weapon' }), S).error?.length > 0, true);
  assert.equal(needs(CONTENT.items['ring-of-resistance'])[0].key, 'damageType');
  assert.deepEqual(needs(CONTENT.items['armor-of-resistance']).map((x) => x.key), ['base', 'damageType'], 'a suit of armour that resists asks for both');
  assert.equal(needs(CONTENT.items['spell-scroll'])[0].key, 'spell');
  assert.equal(needs(CONTENT.items['armor-of-invulnerability']).length, 0, 'one suit it can be: nothing to choose');
  const sc = build(form({ q: 'Spell Scroll', spell: 'fireball' }), S);
  assert.ok(!sc.error, sc.error);
  const out = apply(structuredClone(S), sc.actions[0], DM);
  assert.ok(!out.error && out.ok !== false, out.error);
});

test('bad forms are refused in words and send nothing', () => {
  assert.match(build(blank(null), S).error, /select a creature/i);
  assert.match(build(form({ q: '' }), S).error, /name the item/i);
  assert.match(build(form({ q: 'Rope', count: 0 }), S).error, /how many/i);
  assert.match(build(form({ q: 'Rope', count: MAX_COUNT + 1 }), S).error, /how many/i);
  assert.match(build(form({ q: 'x'.repeat(81) }), S).error, /up to 80/);
  assert.match(build(form({ mode: 'coins', coins: {} }), S).error, /coins/i);
  assert.match(build(form({ mode: 'coins', coins: { gp: '2.5' } }), S).error, /whole/i);
  assert.match(build(form({ mode: 'coins', coins: { gp: '-3' } }), S).error, /whole/i);
});

test('coins are one action of the kinds typed; the engine takes it and the purse grows', () => {
  assert.deepEqual(purse({ gp: '35', sp: '', cp: '0', pp: 2 }), { gp: 35, pp: 2 });
  const r = build(form({ mode: 'coins', coins: { gp: '35', sp: '4' } }), S);
  assert.deepEqual(r.actions, [{ type: 'give', actor: hero.id, coins: { gp: 35, sp: 4 } }]);
  const out = apply(structuredClone(S), r.actions[0], DM);
  assert.ok(!out.error && out.ok !== false, out.error);
  const ev = out.events.find((e) => e.type === 'coins');
  assert.equal(ev.why, 'dm'); assert.deepEqual(ev.given, { gp: 35, sp: 4 });
  assert.match(words(form({ mode: 'coins', coins: { gp: '35' } }), S), /35 GP/);
});

test('the engine takes what the form builds, a pack item and a plain name, and says so in a gear event', () => {
  let s = structuredClone(S);
  for (const a of build(form({ q: 'Weapon, +1', base: 'longsword' }), S).actions.concat(build(form({ q: "Keeper's key", count: 2 }), S).actions)) {
    const out = apply(s, a, DM); assert.ok(!out.error && out.ok !== false, out.error);
    assert.equal(out.events.find((e) => e.type === 'gear').why, 'dm');
    s = out.state ?? s;
  }
  const e = s.entities[hero.id];
  assert.ok(e.sheet.items?.some((x) => x.item === 'weapon-plus-1' && x.base === 'longsword'));
  assert.equal(e.gear.filter((g) => g === "Keeper's key").length, 2);
});

test('only the DM can give: a player is refused and nothing changes', () => {
  const s = structuredClone(S), before = JSON.stringify(s);
  const out = apply(s, build(form({ q: 'Rope' }), S).actions[0], PLAYER);
  assert.ok(out.error || out.ok === false);
  assert.equal(JSON.stringify(s), before);
});

test('a gift to a hidden creature sends a player nothing; a gift to the party is sent', () => {
  const s = structuredClone(S);
  assert.ok(apply(s, { type: 'reveal', actor: foe.id, hidden: true }, DM).ok !== false);
  const cases = [{ type: 'give', actor: foe.id, item: "Keeper's key" }, { type: 'give', actor: foe.id, coins: { gp: 5 } }];
  for (const a of cases) {
    const out = apply(s, a, DM); assert.ok(!out.error && out.ok !== false, out.error);
    assert.deepEqual(viewEvents(out.events, s, PLAYER).filter((e) => e.type === 'gear' || e.type === 'coins'), [], 'a hidden creature\'s gift is not told');
  }
  for (const a of [{ type: 'give', actor: hero.id, item: 'Rope' }, { type: 'give', actor: hero.id, coins: { gp: 5 } }]) {
    const out = apply(s, a, DM);
    assert.equal(viewEvents(out.events, s, PLAYER).filter((e) => e.type === 'gear' || e.type === 'coins').length, 1);
  }
});

// ---- Give to: the selected creature, each hero, or the heroes sharing it out (#1725) ----
const G2138 = await imp('givepanel.js');
const { heroes, GIVE_TO, spawnHint, removeAsk } = await imp('givepanel.js');
const four = () => {      // a table of four heroes in a marching order that is not the order they were made in, a summoned companion and a dead hero who are not heroes for this
  const s = structuredClone(S), pcs = Object.values(s.entities).filter((e) => e.side === 'party' && e.kind === 'pc');
  assert.ok(pcs.length >= 1);
  const ids = [];
  for (let i = 0; i < 4; i++) { const src = pcs[i % pcs.length], id = `h${i}`; s.entities[id] = { ...structuredClone(src), id, name: `Hero ${i}`, march: 10 - i, coins: undefined }; delete s.entities[id].coins; ids.push(id); }
  for (const e of pcs) delete s.entities[e.id];
  s.entities.pet = { ...structuredClone(s.entities.h0), id: 'pet', name: 'Pet', kind: 'companion' };
  s.entities.dead = { ...structuredClone(s.entities.h0), id: 'dead', name: 'Dead', dead: true };
  return s;
};

test('the heroes are the living characters of the party in marching order, not a companion or the dead', () => {
  const s = four();
  assert.deepEqual(heroes(s).map((e) => e.id), ['h3', 'h2', 'h1', 'h0']);
  assert.deepEqual(GIVE_TO.map(([v]) => v), ['selected', 'each', 'split']);
  assert.equal(blank().to, 'selected');
});

test('900 gp split among four heroes is one give of 225 gp to each; the engine takes all four', () => {
  const s = four(), f = { ...blank('h0'), mode: 'coins', to: 'split', coins: { gp: '900' } };
  const r = build(f, s);
  assert.deepEqual(r.actions, ['h3', 'h2', 'h1', 'h0'].map((id) => ({ type: 'give', actor: id, coins: { gp: 225 } })));
  assert.match(words(f, s), /Split 900 GP among the 4 heroes: 225 GP each/);
  for (const a of r.actions) { const out = apply(s, a, DM); assert.ok(!out.error && out.ok !== false, out.error); }
  assert.deepEqual(['h0', 'h1', 'h2', 'h3'].map((id) => s.entities[id].coins), Array(4).fill({ gp: 225 }));
  assert.equal(s.entities.pet.coins, undefined);
});

test('an uneven split gives the odd coins to the first in the marching order, a kind at a time, and drops those who get none', () => {
  const s = four();
  const r = build({ ...blank(null), mode: 'coins', to: 'split', coins: { gp: '10', sp: '2' } }, s);
  assert.deepEqual(r.actions.map((a) => [a.actor, a.coins]), [['h3', { gp: 3, sp: 1 }], ['h2', { gp: 3, sp: 1 }], ['h1', { gp: 2 }], ['h0', { gp: 2 }]]);
  const few = build({ ...blank(null), mode: 'coins', to: 'split', coins: { gp: '2' } }, s);
  assert.deepEqual(few.actions.map((a) => [a.actor, a.coins]), [['h3', { gp: 1 }], ['h2', { gp: 1 }]], 'two coins, four heroes: two get one, nobody gets 0');
  const total = (list, k) => list.reduce((n, a) => n + (a.coins[k] ?? 0), 0);
  assert.equal(total(r.actions, 'gp'), 10); assert.equal(total(r.actions, 'sp'), 2);
  assert.match(words({ ...blank(null), mode: 'coins', to: 'split', coins: { gp: '10' } }, s), /Hero 3 3 GP, Hero 2 3 GP, Hero 1 2 GP, Hero 0 2 GP/);
});

test('each hero gets the whole amount; it needs no creature selected, and the selected choice still needs one', () => {
  const s = four();
  const r = build({ ...blank(null), mode: 'coins', to: 'each', coins: { gp: '5' } }, s);
  assert.equal(r.actions.length, 4); assert.ok(r.actions.every((a) => a.coins.gp === 5));
  assert.match(words({ ...blank(null), mode: 'coins', to: 'each', coins: { gp: '5' } }, s), /each of the 4 heroes 5 GP/);
  assert.match(build({ ...blank(null), mode: 'coins', to: 'selected', coins: { gp: '5' } }, s).error, /select a creature/i);
  assert.match(build({ ...blank(null), mode: 'coins', to: 'each', coins: { gp: '5' } }, { ...s, entities: {} }).error, /no heroes/i);
  assert.match(build({ ...blank(null), mode: 'coins', to: 'split', coins: { gp: '2.5' } }, s).error, /whole/i, 'a bad amount is refused before it is shared');
});

test('items: each hero gets the count; split deals the copies round the table; a pack item keeps its choices', () => {
  const s = four();
  const each = build({ ...blank(null), to: 'each', q: 'Rope', count: 2 }, s);
  assert.equal(each.actions.length, 8); assert.deepEqual(each.actions.slice(0, 2), Array(2).fill({ type: 'give', actor: 'h3', item: 'Rope' }));
  const split = build({ ...blank(null), to: 'split', q: 'Rope', count: 6 }, s);
  assert.deepEqual(['h3', 'h2', 'h1', 'h0'].map((id) => split.actions.filter((a) => a.actor === id).length), [2, 2, 1, 1]);
  assert.match(words({ ...blank(null), to: 'split', q: 'Rope', count: 6 }, s), /Share out 6 × “Rope” among the 4 heroes: Hero 3 2, Hero 2 2, Hero 1, Hero 0/);
  const w = CONTENT.items['weapon-plus-1'];
  assert.match(build({ ...blank(null), to: 'each', q: w.name }, s).error, /which weapon/i);
  const ok = build({ ...blank(null), to: 'each', q: w.name, base: 'longsword' }, s);
  assert.equal(ok.actions.length, 4); assert.ok(ok.actions.every((a) => a.item === 'weapon-plus-1' && a.base === 'longsword'));
  const one = apply(structuredClone(S), { ...ok.actions[0], actor: hero.id }, DM); assert.ok(!one.error && one.ok !== false, one.error);
});

test('the Creatures page words: the spawn hint says it stays on and how to stop; the removal asks by name', () => {
  assert.equal(spawnHint('Skeleton'), 'Tap hexes to add Skeleton. Cancel when done');
  assert.equal(removeAsk({ name: 'Skeleton 2' }), 'Remove Skeleton 2 from the game?');
  assert.equal(spawnHint('Wight', 'The Ferryman'), 'Tap hexes to add The Ferryman (Wight). Cancel when done');
  assert.equal(spawnHint('Wight', ''), spawnHint('Wight'));
});

test('the rename (#2138): offered for any creature but a player\'s character, and sent only when the box holds a new name', () => {
  const { canRename, renameAction } = G2138, foe = { id: 'm1', name: 'Wight 1', kind: 'npc' };
  assert.deepEqual([canRename(foe), canRename({ kind: 'pc' }), canRename(undefined)], [true, false, false]);
  assert.deepEqual(renameAction(foe, '  The Ferryman '), { type: 'rename', actor: 'm1', name: 'The Ferryman' });
  for (const t of ['', '  ', 'Wight 1', ' Wight 1 ', undefined]) assert.equal(renameAction(foe, t), null);
  assert.equal(renameAction({ ...foe, kind: 'pc' }, 'Bob'), null);
});
