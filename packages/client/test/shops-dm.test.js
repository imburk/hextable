// The DM's shop controls' pure half (shops-dm.js; docs/specs/shops.md, Decision 8; #2123, part 1), on what the engine makes.
import { CONTENT } from '../../rules/src/content/index.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { cpSync, mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url)), tmp = mkdtempSync(join(tmpdir(), 'hx-shops-dm-'));
cpSync(join(here, '..'), tmp, { recursive: true });
cpSync(join(here, '../../rules/src'), join(tmp, 'shared'), { recursive: true });
const load = (f) => import(pathToFileURL(join(tmp, f)));
const D = await load('shops-dm.js'), { apply } = await load('shared/engine.js'), { newGame } = await load('shared/scenario.js'), { view } = await load('shared/view.js');

const DM = { role: 'dm', userId: 'dm' }, PAT = { role: 'player', userId: 'pat' }, KIM = { role: 'player', userId: 'kim' }, PLAYERS = [{ id: 'pat', name: 'Pat' }, { id: 'kim', name: 'Kim' }];
const go = (s, a) => { const r = apply(s, a, DM); assert.ok(r.ok, r.error); return r.events; };
const market = (over = {}) => ({
  format: 'hextable-market', v: 1, id: 'port-goods', name: 'Port city goods', version: 1,
  lists: [{ id: 'standard', name: 'Standard goods', lines: [{ id: 'longsword', item: 'longsword' }, { id: 'rope', name: 'Rope', price: '1 GP', kind: 'gear' }] }],
  stores: [{ id: 'outfitter', name: 'Outfitter', lists: ['standard'], special: [{ id: 'spyglass', name: 'Spyglass', price: '1,000 GP', kind: 'valuable', qty: 1, hidden: true }] }],
  loot: [{ id: 'strongbox', name: 'A strongbox', lines: [{ id: 'dagger', item: 'dagger', qty: 2 }], coins: { gp: 40 } }], ...over });
const read = (s, doc) => D.readMarket(s, JSON.stringify(doc));

test('a market file is read into the one action that imports it, and nothing changes until it is sent', () => {
  const s = newGame(5), before = JSON.stringify(s), r = read(s, market());
  assert.deepEqual(Object.keys(r), ['action']); assert.equal(JSON.stringify(s), before);
  go(s, r.action);
  assert.deepEqual(D.marketRows(s).map((m) => [m.name, m.version, m.holds, m.stores.map((t) => t.name), m.loot.map((t) => t.name)]), [['Port city goods', 1, '1 store, 1 loot package', ['Outfitter'], ['A strongbox']]]);
});

test('a refused file says every sentence of the linter, or the engine\'s own', () => {
  const s = newGame(5), doc = market();
  doc.lists[0].lines[0].item = 'longswrod'; doc.lists[0].lines[1].price = 'cheap';
  const bad = read(s, doc).problems;
  assert.ok(bad.length >= 2 && bad.some((x) => /longswrod/.test(x)) && bad.some((x) => /rope/.test(x)), bad.join('; '));
  assert.equal(apply(structuredClone(s), { type: 'market', add: doc }, DM).error, `That market can't be imported. ${bad[0]}`);
  assert.match(D.readMarket(s, 'not json').problems[0], /not JSON/);
  for (const junk of ['null', '[]', '3', '{}']) assert.ok(D.readMarket(s, junk).problems.length, junk);
  go(s, read(s, market()).action);
  assert.deepEqual(read(s, market()).problems, ['Already imported.']);
});

test('a newer version is asked about first only when players would see it change', () => {
  const s = newGame(5); go(s, read(s, market()).action);
  const id = go(s, D.marketRows(s)[0].stores[0].action)[0].shop, v2 = market({ version: 2 });
  assert.equal(read(s, v2).sure, undefined);
  go(s, D.showAll(id));
  assert.match(read(s, v2).sure, /version 1; this is version 2\. Players have been shown the Outfitter/);
});

test('a shop is opened from a template, by another name, or from nothing; and no player is sent it', () => {
  const s = newGame(5); go(s, read(s, market()).action);
  const m = D.marketRows(s)[0], empty = { type: 'openShop', kind: 'store' };
  for (const a of [D.openAction(s, m.stores[0].action), D.openAction(s, m.stores[0].action, ' Quayside '), D.openAction(s, m.loot[0].action), D.openAction(s, empty, 'Pedlar')]) { assert.equal(a.why, ''); go(s, a.action); }
  assert.equal(D.openAction(s, empty, '  ').why, 'Give the shop a name.');
  assert.deepEqual(D.shopRows(s, PLAYERS).map((r) => [r.name, r.kind, r.shown, r.who]), [['Outfitter', 'Store', false, 'Hidden from players'], ['Quayside', 'Store', false, 'Hidden from players'], ['A strongbox', 'Loot package', false, 'Hidden from players'], ['Pedlar', 'Store', false, 'Hidden from players']]);
  assert.deepEqual(view(s, PAT).shops ?? [], []);
  assert.equal(D.marketRows(s)[0].remove.why, 'Port city goods is used by Outfitter, Quayside, A strongbox: close them first.');
});

test('shown to those ticked, to everyone, and hidden again: each player is sent it or not, as the row says', () => {
  const s = newGame(5); go(s, read(s, market()).action); const id = go(s, D.marketRows(s)[0].stores[0].action)[0].shop;
  const sent = () => [PAT, KIM].map((p) => (view(s, p).shops ?? []).length), who = () => D.shopRows(s, PLAYERS)[0].who;
  const none = D.showPicked(id, new Set(), PLAYERS); assert.ok(none.why);
  const pat = D.showPicked(id, new Set(['pat']), PLAYERS); assert.equal(pat.words, 'Show to Pat only'); go(s, pat.action);
  assert.deepEqual([sent(), who()], [[1, 0], 'Shown to Pat']);
  go(s, D.showAll(id)); assert.deepEqual([sent(), who()], [[1, 1], 'Shown to everyone']);
  go(s, D.showPicked(id, new Set(['kim', 'left']), PLAYERS).action); assert.deepEqual([sent(), who()], [[0, 1], 'Shown to Kim and someone not at the table']);
  go(s, D.hideAll(id)); assert.deepEqual([sent(), who()], [[0, 0], 'Hidden from players']);
});

test('before it is shown the DM is told what players will see, and that a store with no place cannot trade', () => {
  const s = newGame(5); go(s, read(s, market()).action); const m = D.marketRows(s)[0];
  go(s, m.stores[0].action); go(s, m.loot[0].action);
  const [store, loot] = D.shopRows(s, PLAYERS);
  assert.equal(store.sees, 'Players shown it see 2 lines of goods. 1 more stays hidden.'); assert.equal(loot.sees, 'Players shown it see 1 thing and the coins.');
  assert.match(store.place, /^The Outfitter has no place on this map\./); assert.equal(loot.place, undefined);
  s.map.areas = [{ id: 'quay', name: 'The quay', level: 'ground', hexes: ['0,0'] }]; go(s, { type: 'shopEdit', shop: store.id, set: { at: { area: 'quay' } } });
  assert.equal(D.shopRows(s, PLAYERS)[0].place, undefined);
  assert.match(D.closeAsks(store), /^Close the Outfitter\?/);
  go(s, { type: 'closeShop', shop: store.id }); go(s, { type: 'closeShop', shop: loot.id });
  assert.equal(D.marketRows(s)[0].remove.why, ''); go(s, D.marketRows(s)[0].remove.action); assert.deepEqual(D.marketRows(s), []);
});

test('a store is put in one of the map\'s shop areas, a loot package at one of its objects, and either nowhere again', () => {
  const s = newGame(5); go(s, read(s, market()).action); const m = D.marketRows(s)[0], store = go(s, m.stores[0].action)[0].shop, loot = go(s, m.loot[0].action)[0].shop;
  const shop = (id) => s.shops.find((x) => x.id === id), tool = (id) => D.placeTool(s, shop(id)), put = (id, at) => { const a = D.placeAction(s, shop(id), at); assert.equal(a.why, ''); go(s, a.action); };
  assert.deepEqual([tool(store).choices, tool(store).now], [[], '']); assert.match(tool(store).none, /drawn in the map editor/);
  // #2388: where it says so a button opens that editor, at its Shop area tool.
  assert.equal(tool(store).draw, true); assert.equal(tool(loot).draw, undefined);
  const clicked = [], el = (name) => ({ click: () => clicked.push(name) });
  D.drawShopArea({ getElementById: el, querySelector: el });
  assert.deepEqual(clicked, ['dm-edit', '#ed-tools [data-tool="shop"]']);
  s.map.areas = [{ id: 'quay', name: 'The quay', level: 'ground', hexes: ['0,0'] }];
  assert.deepEqual([tool(store).none, tool(store).choices.length], ['', 1]); assert.match(tool(store).choices[0].name, /^The quay/);
  assert.equal(tool(store).draw, undefined);
  put(store, 'quay'); assert.deepEqual([tool(store).now, tool(store).lost, D.shopRows(s, PLAYERS)[0].place], ['quay', false, undefined]);
  s.map.areas = []; assert.equal(tool(store).lost, true); assert.match(D.shopRows(s, PLAYERS)[0].place, /no place on this map/);
  put(store, ''); assert.equal(shop(store).at, undefined);
  s.map.objects = [{ id: 'o1', def: 'door-wooden', level: 'ground', at: { q: 0, r: 0 }, state: 'closed' }, ...['statue', 'chest'].map((def, i) => ({ id: `o${i + 2}`, def, level: 'ground', at: { q: i, r: 0 }, state: 'closed' }))];
  assert.ok(tool(loot).choices[0].id === 'o3' && !tool(loot).choices.some((c) => c.id === 'o1'));
  put(loot, 'o3'); assert.deepEqual(shop(loot).at, { object: 'o3' });
});

// A game with the Outfitter and the strongbox open; `shop(i)` reads one fresh, `sent()` is what Pat is sent of it, `does` sends a button's action and wants no refusal.
function stocked() {
  const s = newGame(5); go(s, read(s, market()).action); const m = D.marketRows(s)[0]; go(s, m.stores[0].action); go(s, m.loot[0].action);
  const shop = (i = 0) => s.shops[i], does = (b) => { assert.equal(b.why, ''); return go(s, b.action); };
  return { s, shop, does, row: (id, i = 0) => D.shelfLines(s, shop(i)).find((l) => l.id === id), sent: (i = 0) => (view(s, PAT).shops ?? []).find((x) => x.name === shop(i).name)?.lines.map((l) => [l.name, l.price, l.qty]) };
}

test('a line\'s price and count are changed for this shop, only what was typed, and given back when emptied', () => {
  const { s, shop, does, row } = stocked(), save = (id, t, i = 0) => D.saveLine(s, shop(i), id, t);
  assert.deepEqual(D.shelfLines(s, shop()).map((l) => [l.name, l.says, l.own, l.hidden]), [['Spyglass', '1,000 GP, 1 left', true, true], ['Longsword', '15 GP, no limit', false, false], ['Rope', '1 GP, no limit', false, false]]);
  does(save('longsword', { price: '12 GP 5 SP', qty: '3' })); assert.equal(row('longsword').says, '12 GP 5 SP, 3 left');
  shop().overrides.longsword.qty = 2;                        // one is sold while the DM types a price
  does(save('longsword', { price: '14 GP' })); assert.equal(row('longsword').says, '14 GP, 2 left');
  assert.ok(save('longsword', { price: '14 GP' }).why); assert.ok(save('longsword', {}).why);
  assert.equal(save('longsword', { price: 'cheap' }).why, 'A price reads like "15 GP", or is a whole number of copper pieces.');
  for (const q of ['many', '-1', '1.5']) assert.equal(save('longsword', { qty: q }).why, 'How many: a whole number from 0 to 9999.');
  does(save('longsword', { price: '', qty: ' ' })); assert.equal(row('longsword').says, '15 GP, no limit'); assert.deepEqual(shop().overrides, {});
  does(save('dagger', { qty: '0' }, 1)); assert.match(row('dagger', 1).unseen, /not told/);
});

test('a line is taken off, brought back as it was, shown and hidden; what players would see at once is asked first', () => {
  const { s, shop, does, row, sent } = stocked(), b = (k, id) => D.shelfButton(s, shop(), k, id), asks = (k, id) => D.seenAtOnce(s, shop(), k, id), names = () => sent().map((l) => l[0]);
  assert.equal(asks('flip', 'spyglass'), '');                // nobody sees the shop yet
  go(s, D.showAll(shop().id)); assert.deepEqual(names(), ['Longsword', 'Rope']);
  assert.match(asks('flip', 'spyglass'), /see Spyglass at once/); does(b('flip', 'spyglass')); assert.ok(names().includes('Spyglass'));
  assert.equal(asks('flip', 'spyglass'), ''); assert.equal(b('flip', 'spyglass').words, 'Hide it from players'); does(b('flip', 'spyglass')); assert.ok(!names().includes('Spyglass'));
  does(D.saveLine(s, shop(), 'rope', { price: '2 GP' })); does(b('off', 'rope')); assert.deepEqual([names(), row('rope').off], [['Longsword'], true]);
  assert.match(asks('back', 'rope'), /see Rope at once/); does(b('back', 'rope')); assert.equal(row('rope').says, '2 GP, no limit');
  does(b('off', 'spyglass')); assert.equal(asks('back', 'spyglass'), ''); does(b('back', 'spyglass')); assert.ok(!names().includes('Spyglass'), 'a hidden special comes back hidden');
  assert.ok(b('drop', 'rope').why); does(b('drop', 'spyglass')); assert.equal(row('spyglass'), undefined);
});

test('goods are found by name and added, hidden or not; refusals are the engine\'s', () => {
  const { s, shop, does, row, sent } = stocked(), add = (f, i = 0) => D.addLine(s, shop(i), f, 'own-test');
  assert.equal(D.findGoods('longsw')[0].id, 'longsword'); assert.match(D.findGoods('longsw')[0].says, /15 GP/); assert.deepEqual(D.findGoods('  '), []);
  go(s, D.showAll(shop().id)); const before = sent();
  does(add({ name: 'Old map', price: '3 GP', qty: '1', note: 'Torn in half', hide: true })); assert.deepEqual([row('own-test').hidden, sent()], [true, before]);
  assert.deepEqual(D.shelfLines(s, shop())[0].name, 'Old map'); does(D.shelfButton(s, shop(), 'drop', 'own-test'));
  assert.match(add({ name: 'Old map' }).why, /needs a price/); assert.match(add({ name: ' ', price: '1 GP' }).why, /name/); assert.match(add({ name: 'Old map', price: '1 GP', qty: 'x' }).why, /qty/);
  assert.equal(add({ item: 'weapon-plus-1' }).why, "That line can't be added. Weapon, +1 needs a base."); assert.deepEqual(D.choicesFor('weapon-plus-1').map((c) => c.key), ['base']);
  assert.match(add({ item: 'potion-of-resistance' }).why, /damage type/);
  does(add({ item: 'weapon-plus-1', base: 'longsword' })); assert.deepEqual(sent().find((l) => /Longsword/.test(l[0]) && l[1] > 1500)?.slice(1), [41500, undefined]);
  go(s, D.showAll(shop(1).id)); const box = sent(1);         // a package's line kept from players is off its shelf
  does(add({ name: 'Letter', hide: true }, 1)); assert.deepEqual([row('own-test', 1).off, sent(1)], [true, box]);
  does(D.shelfButton(s, shop(1), 'back', 'own-test')); assert.ok(sent(1).some((l) => l[0] === 'Letter'));
  assert.match(D.newLineId(), /^own-[a-z]{8}$/);
});

test('the pack\'s ordinary gear is found with its price, and goes on the shelf at it (#2388)', () => {
  const { s, shop, does, row } = stocked();
  assert.deepEqual(D.findGoods('rope')[0], { id: 'rope', name: 'Rope', says: 'Gear, 1 GP' });
  assert.deepEqual(D.findGoods('rations')[0], { id: 'rations', name: 'Rations', says: 'Gear, 5 SP' });
  assert.equal(D.findGoods('arrows')[0].says, 'Gear, 1 GP for 20');
  assert.equal(D.findGoods('potion of healing').filter((g) => g.name === 'Potion of Healing').length, 1);
  does(D.addLine(s, shop(), { item: 'rations' }, 'own-test'));
  assert.equal(row('own-test').says, '5 SP, no limit');
});

test('a package\'s coins and a shop\'s settings: only what was typed is changed', () => {
  const { s, shop, does } = stocked(), set = (t, i = 0) => D.saveSettings(s, shop(i), t);
  does(D.saveCoins(s, shop(1), { sp: '5' })); assert.deepEqual(shop(1).coins, { gp: 40, sp: 5 }); does(D.saveCoins(s, shop(1), { gp: '' })); assert.deepEqual(shop(1).coins, { sp: 5 });
  assert.match(D.saveCoins(s, shop(1), { gp: 'lots' }).why, /^Coins are whole numbers/); assert.ok(D.saveCoins(s, shop(1), {}).why);
  does(set({ name: 'Quayside', blurb: 'Rope and steel', notes: 'The keeper lies', markup: '120', 'buys.magic': '', 'haggle.dc': '18' }));
  assert.deepEqual([shop().name, shop().markup, shop().buys, shop().haggle], ['Quayside', 120, { equipment: 50, trade: 100, magic: null }, { step: 10, dc: 18, bonus: 5 }]);
  go(s, D.showAll(shop().id)); assert.ok(!JSON.stringify(view(s, PAT).shops).includes('keeper lies'));
  assert.equal(set({ markup: '5' }).why, 'A markup is a whole percent from 10 to 1000.'); assert.match(set({ name: '' }).why, /A name is 1 to 60/); assert.ok(set({ name: 'Quayside' }).why);
  does(set({ blurb: '' })); assert.equal(shop().blurb, undefined); assert.deepEqual(D.settingsOf(shop(1)).map((f) => f.key), ['name', 'blurb', 'notes']);
});

test('the page has the one place for it, on the DM\'s own screen', () => {
  const html = readFileSync(join(here, '../index.html'), 'utf8'), at = html.indexOf('id="dm-shops"');
  assert.ok(at > html.indexOf('id="dm-sec-scenes"') && at < html.indexOf('id="dm-sec-file"'));
});
test('a choice made for the goods picked before is never sent with others: a longsword is no base of an armour', () => {
  const { s, shop } = stocked(), add = (f) => D.addLine(s, shop(0), f, 'own-test');
  const armour = Object.values(CONTENT.items).find((d) => d.base?.armour === 'any').id, weapon = Object.values(CONTENT.items).find((d) => d.base?.weapon === 'any').id;
  assert.equal(add({ item: weapon, base: 'longsword' }).why, '');
  const wrong = add({ item: armour, base: 'longsword' });
  assert.equal(wrong.action.add[0].base, undefined); assert.match(wrong.why, /needs a base/);
});

test('one change shows every hidden line, after asking how many; an empty shelf is said before the shop is shown (#2140)', () => {
  const s = newGame(5); go(s, read(s, market()).action);
  const shop = () => s.shops[0], row = () => D.shopRows(s, PLAYERS)[0];
  go(s, { type: 'openShop', kind: 'store', name: 'Pedlar' });
  assert.deepEqual([row().empty, row().sees, D.revealAll(s, shop())], [true, 'Nothing on the shelf is visible: players shown it see an empty shelf.', null]);
  for (const [id, name] of [['own-a', 'Lamp'], ['own-b', 'Chalk'], ['own-c', 'Twine']]) go(s, D.addLine(s, shop(), { name, price: '1 GP', hide: true }, id).action);
  assert.deepEqual([row().empty, row().sees], [true, 'Nothing on the shelf is visible: players shown it see an empty shelf. 3 lines stay hidden.']);
  go(s, { type: 'shopEdit', shop: shop().id, override: { 'own-c': { gone: true } } });       // taken off: it is not counted, and stays off
  let all = D.revealAll(s, shop());
  assert.deepEqual([all.n, all.words, all.yes, all.note], [2, 'Show all 2 hidden lines…', 'Yes, show all 2', undefined]);
  assert.match(all.asks, /^Show all 2 hidden lines of the Pedlar\? Nobody has been shown the shop yet/);
  go(s, D.showAll(shop().id));
  assert.match(D.revealAll(s, shop()).asks, /Players who have been shown it see them at once\.$/);
  assert.deepEqual(view(s, PAT).shops[0].lines, []);
  all = D.revealAll(s, shop());
  const told = go(s, all.action).filter((e) => e.type === 'goodsRevealed').map((e) => e.name);
  assert.deepEqual(told.sort(), ['Chalk', 'Lamp']);
  assert.deepEqual(view(s, PAT).shops[0].lines.map((l) => l.name).sort(), ['Chalk', 'Lamp']);
  assert.deepEqual([row().empty, D.revealAll(s, shop())], [false, null]);
  assert.equal(apply(s, all.action, DM).error, 'Nothing on the shelf is hidden.');
});
