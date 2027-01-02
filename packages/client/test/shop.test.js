// The storefront's pure half (shop.js; docs/specs/shops.md, Decisions 3, 4, 8 and 9; #2120, part 1), on what the engine makes: a real market, a real store
// and the view a player is sent of them.
import test from 'node:test';
import assert from 'node:assert/strict';
import { cpSync, mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

// The client imports the rules as ./shared, as the build lays them out.
const here = dirname(fileURLToPath(import.meta.url)), tmp = mkdtempSync(join(tmpdir(), 'hx-shop-'));
cpSync(join(here, '..'), tmp, { recursive: true });
cpSync(join(here, '../../rules/src'), join(tmp, 'shared'), { recursive: true });
const load = (f) => import(pathToFileURL(join(tmp, f)));
const SH = await load('shop.js'), { kindOf } = await load('logview.js'), { apply } = await load('shared/engine.js'), { newGame } = await load('shared/scenario.js'), { view, viewEvents } = await load('shared/view.js');
const { CONTENT } = await import(pathToFileURL(join(tmp, 'shared/content/index.js')));

const DM = { role: 'dm', userId: 'dm' }, PAT = { role: 'player', userId: 'pat' }, KIM = { role: 'player', userId: 'kim' };
const ok = (r) => { assert.ok(r.ok, r.error); return r; };
const MARKET = {
  format: 'hextable-market', v: 1, id: 'port-goods', name: 'Port city goods', version: 1,
  lists: [{ id: 'standard', name: 'Standard goods', lines: [
    { id: 'longsword', item: 'longsword' }, { id: 'rope', name: 'Rope', price: '1 GP', kind: 'gear' }] }],
  stores: [{ id: 'outfitter', name: 'Outfitter', blurb: 'By the quay.', lists: ['standard'], markup: 100,
    special: [{ id: 'lamp', name: 'Lamp', price: '5 SP', kind: 'gear', qty: 2 }, { id: 'canary-orb', name: 'CANARY ORB', price: '999 GP', kind: 'valuable', qty: 1, hidden: true }] }],
  loot: [],
};
// The valley with a shop area on Brenna's own cell (Pat plays her); Pip (Kim's) stands elsewhere.
function table({ area = true, to = 'all', gp = 12 } = {}) {
  const s = newGame(5), f = s.entities.fighter;
  f.owner = 'pat'; s.entities.rogue.owner = 'kim';
  s.map.areas = [{ id: 'quay', name: 'The quay', level: 'ground', hexes: [`${f.pos.q},${f.pos.r}`] }];
  ok(apply(s, { type: 'market', add: MARKET }, DM));
  const shop = ok(apply(s, { type: 'openShop', kind: 'store', market: 'port-goods', template: 'outfitter', ...(area ? { at: { area: 'quay' } } : {}) }, DM)).events[0].shop;
  if (to) ok(apply(s, { type: 'showShop', shop, to }, DM));
  for (const id of ['fighter', 'rogue']) ok(apply(s, { type: 'give', actor: id, coins: { gp } }, DM));
  return { s, shop };
}
const seen = (s, who = PAT) => { const v = view(s, who); return { v, shop: SH.storesOf(v)[0] }; };
const engineSays = (s, who, action) => { const r = apply(structuredClone(s), action, who); return r.ok ? '' : r.error; };

test('the shelf: every line sent with the engine\'s price and stock, and nothing hidden or not shown', () => {
  const { s, shop } = table(), a = seen(s);
  assert.deepEqual(SH.rowsOf(a.shop, 'fighter').map((r) => [r.name, r.priceText, r.stock]), [['Lamp', '5 SP', '2 left'], ['Rope', '1 GP', ''], ['Longsword', '15 GP', '']]);
  assert.ok(!JSON.stringify(a.v.shops).includes('CANARY'));
  const none = table({ to: null });
  assert.deepEqual(SH.storesOf(seen(none.s).v), []);
  const kim = table({ to: ['kim'] });
  assert.deepEqual(SH.storesOf(seen(kim.s).v), []); assert.equal(SH.storesOf(seen(kim.s, KIM).v).length, 1);
  const ev = viewEvents(ok(apply(s, { type: 'revealGoods', shop, line: 'canary-orb' }, DM)).events, s, PAT).find((e) => e.type === 'goodsRevealed');
  const first = SH.rowsOf(seen(s).shop, 'fighter', new Set([ev.line]))[0];
  assert.deepEqual([first.name, first.fresh, first.stock], ['CANARY ORB', true, '1 left']);
});

test('Buy is open where the engine takes it, and the purchase it sends goes through', () => {
  const { s } = table(), { v, shop } = seen(s), b = SH.buyButton(v, shop, 'lamp', 'fighter', 2, 'pat');
  assert.deepEqual([b.words, b.why, b.most], ['Buy 2 for 1 GP', '', 2]);
  assert.equal(JSON.stringify(v), JSON.stringify(view(s, PAT)), 'asking changes nothing');
  const r = ok(apply(s, b.action, PAT)), bought = viewEvents(r.events, s, PAT).find((e) => e.type === 'bought');
  assert.equal(SH.boughtWords(bought, (id) => s.entities[id].name, seen(s).v.shops), `${s.entities.fighter.name} buys Lamp x2 at the Outfitter for 1 GP.`);
  assert.equal(kindOf(bought), 'loot');
  const after = seen(s);
  assert.equal(SH.purseText(after.v.entities.fighter), '11 GP');
  const gone = SH.buyButton(after.v, after.shop, 'lamp', 'fighter', 1, 'pat');
  assert.equal(gone.why, 'Sold out.'); assert.equal(gone.why, engineSays(s, PAT, gone.action));
  assert.ok(SH.rowsOf(after.shop, 'fighter').find((x) => x.id === 'lamp').out);
  const change = viewEvents(ok(apply(s, { type: 'buy', actor: 'fighter', shop: 'sh1', line: 'rope', pay: { gp: 2 } }, PAT)).events, s, PAT).find((e) => e.type === 'bought');
  assert.match(SH.boughtWords(change, () => 'B', after.v.shops), /^B buys Rope at the Outfitter for 1 GP \(paid 2 GP, 1 GP back\)\.$/);
});

test('a grey Buy says the engine\'s own sentence: the purse, the place, a character who is down', () => {
  const { s } = table();
  const same = (who, id, line, qty, want) => {
    const { v, shop } = seen(s, who), b = SH.buyButton(v, shop, line, id, qty, who.userId);
    assert.match(b.why, want); assert.equal(b.why, engineSays(s, who, b.action));
  };
  same(PAT, 'fighter', 'longsword', 1, /has 12 GP; Longsword costs 15 GP\./);
  same(KIM, 'rogue', 'rope', 1, /is not at the Outfitter\./);
  s.entities.fighter.hp = 0;
  same(PAT, 'fighter', 'rope', 1, /is down\./);
});

test('an offer to one character is their price, with the shop\'s beside it, and nobody else\'s', () => {
  const { s, shop } = table();
  ok(apply(s, { type: 'quote', shop, for: 'fighter', line: 'longsword', price: '10 GP' }, DM));
  const { v, shop: st } = seen(s), row = SH.rowsOf(st, 'fighter').find((r) => r.id === 'longsword');
  assert.deepEqual([row.priceText, row.was], ['10 GP', '15 GP']);
  assert.equal(SH.rowsOf(st, 'rogue').find((r) => r.id === 'longsword').was, undefined);
  const b = SH.buyButton(v, st, 'longsword', 'fighter', 1, 'pat');
  assert.deepEqual([b.words, b.why], ['Buy for 10 GP', '']);
  ok(apply(s, b.action, PAT));
  assert.equal(SH.purseText(s.entities.fighter), '2 GP');
});

test('a store with no area this player was sent leaves the place to the table, and still says the purse', () => {
  const { s } = table({ area: false }), { v, shop } = seen(s);
  assert.equal(SH.placeWords(shop, v.entities.fighter), '');
  assert.equal(SH.buyButton(v, shop, 'rope', 'fighter', 1, 'pat').why, '');
  assert.equal(engineSays(s, PAT, { type: 'buy', actor: 'fighter', shop: 'sh1', line: 'rope' }), 'The Outfitter has no place on this map.');
  assert.match(SH.buyButton(v, shop, 'longsword', 'fighter', 1, 'pat').why, /has 12 GP/);
});

test('who may shop, and where they stand', () => {
  const { s } = table(), { v, shop } = seen(s);
  assert.deepEqual(SH.shoppers(v, 'pat').map((e) => e.id), ['fighter']); assert.deepEqual(SH.shoppers(v, 'nobody'), []);
  assert.match(SH.placeWords(shop, v.entities.fighter), /is in the Outfitter\.$/);
  assert.match(SH.placeWords(shop, v.entities.rogue), /^Walk .* into the Outfitter's area to trade\.$/);
  // #2125: a player with one character is spoken to; the DM is told who is in, too.
  assert.equal(SH.placeWords(shop, v.entities.fighter, v, true), 'You are in the Outfitter.');
  assert.equal(SH.placeWords(shop, v.entities.rogue, v, true), "Walk into the Outfitter's area to trade.");
  assert.match(SH.placeWords(SH.dmShop(s, s.shops[0]), s.entities.fighter, s), /is in the Outfitter\.$/);
  assert.equal(SH.openWords('Outfitter'), 'The Outfitter is open.'); assert.equal(SH.theShop("Mira's Stall"), "Mira's Stall");
  assert.match(SH.aboutLine(shop.lines.find((l) => l.id === 'longsword')).sub, /^Weapon/);
});

test('Sell: what the character carries, at the coins the engine then pays, or its own reason', () => {
  const { s } = table(), f = s.entities.fighter;
  f.gear = ['Longsword', 'Rope', 'Rope', 'Old boot'];
  f.sheet.weapons = ['javelin'];                // the Longsword in the gear is a spare, not the one she has ready (that one is not sold)
  const { v, shop } = seen(s), rows = SH.sellRows(v, shop, 'fighter', 'pat');
  assert.deepEqual(rows.map((r) => [r.name, r.priceText ?? null, r.count]), [['Longsword', '7 GP 5 SP', 1], ['Rope', '5 SP', 2], ['Old boot', null, 1]]);
  assert.equal(rows[2].why, engineSays(s, PAT, { type: 'sell', actor: 'fighter', shop: 'sh1', item: 'Old boot' })); assert.match(rows[2].why, /makes no offer for Old boot/);
  const b = SH.sellButton(v, shop, rows[1], 'fighter', 'pat');
  assert.deepEqual([b.words, b.why], ['Sell one for 5 SP', '']);
  const sold = viewEvents(ok(apply(s, b.action, PAT)).events, s, PAT).find((e) => e.type === 'sold');
  assert.equal(sold.price, rows[1].price); assert.deepEqual(f.gear ?? s.entities.fighter.gear, ['Longsword', 'Rope', 'Old boot']);
  assert.equal(SH.soldWords(sold, () => 'Brenna', v.shops), 'Brenna sells Rope to the Outfitter for 5 SP.'); assert.equal(kindOf(sold), 'loot');
  // Somebody outside the area sees the offer, and why they may not take it up.
  s.entities.rogue.gear = ['Rope'];
  const k = seen(s, KIM), row = SH.sellRows(k.v, k.shop, 'rogue', 'kim')[0], out = SH.sellButton(k.v, k.shop, row, 'rogue', 'kim');
  assert.equal(row.priceText, '5 SP'); assert.match(out.why, /is not at the Outfitter\./); assert.equal(out.why, engineSays(s, KIM, out.action));
});

test('Sell: magic items on the sheet at the store\'s percent, and the DM\'s offer wins', () => {
  const { s, shop: id } = table();
  ok(apply(s, { type: 'give', actor: 'fighter', item: 'potion-of-healing' }, DM));
  const a = seen(s), row = SH.sellRows(a.v, a.shop, 'fighter', 'pat').find((r) => /Potion of Healing/.test(r.name));
  assert.equal(row.priceText, '35 GP');
  ok(apply(s, { type: 'quote', shop: id, for: 'fighter', item: row.id, sell: true, price: '40 GP' }, DM));
  const b = seen(s);
  assert.equal(SH.sellRows(b.v, b.shop, 'fighter', 'pat').find((r) => r.id === row.id).priceText, '40 GP');
});

test('Sell: a weapon on a marked-up shelf has the coins the engine pays (sent with the shop, the markup is not), and the DM\'s offer wins', () => {
  const { s, shop: id } = table();
  s.entities.fighter.gear = ['Longsword', 'Rope'];
  s.entities.fighter.sheet.weapons = ['javelin'];                // the Longsword in the gear is a spare, not the one she has ready (that one is not sold)
  ok(apply(s, { type: 'shopEdit', shop: id, set: { markup: 200 } }, DM));
  const a = seen(s), sword = SH.sellRows(a.v, a.shop, 'fighter', 'pat').find((r) => r.name === 'Longsword');
  assert.deepEqual([sword.priceText, sword.why, a.shop.markup], ['7 GP 5 SP', '', undefined]);
  assert.equal(viewEvents(ok(apply(structuredClone(s), SH.sellButton(a.v, a.shop, sword, 'fighter', 'pat').action, PAT)).events, s, PAT).find((e) => e.type === 'sold').price, sword.price);
  assert.deepEqual(Object.keys(a.shop.offers), ['fighter']); assert.deepEqual(Object.keys(seen(s, KIM).shop.offers), ['rogue']);
  ok(apply(s, { type: 'quote', shop: id, for: 'fighter', item: 'Longsword', sell: true, price: '8 GP' }, DM));
  const b = seen(s);
  assert.equal(SH.sellRows(b.v, b.shop, 'fighter', 'pat').find((r) => r.name === 'Longsword').priceText, '8 GP');
});

test('Sell: a stack is one row with how many, and one or all of it sells', () => {
  const { s } = table();
  s.entities.fighter.gear = ['Rope x3'];
  const { v, shop } = seen(s), [row] = SH.sellRows(v, shop, 'fighter', 'pat'), all = SH.sellButton(v, shop, row, 'fighter', 'pat', 3);
  assert.deepEqual([row.name, row.count, row.priceText, all.words, all.most], ['Rope', 3, '5 SP', 'Sell all 3 for 1 GP 5 SP', 3]);
  assert.equal(ok(apply(s, all.action, PAT)).events.find((e) => e.type === 'sold').price, 150);
  assert.deepEqual(s.entities.fighter.gear, []);
});

test('a loot package: its lines and coins, Take as the engine takes it, and the words of the log', () => {
  const { s } = table({ to: null });
  const id = ok(apply(s, { type: 'openShop', kind: 'loot', name: 'A strongbox' }, DM)).events[0].shop;
  ok(apply(s, { type: 'shopEdit', shop: id, add: [{ id: 'dagger', item: 'dagger', qty: 2 }], coins: { gp: 120, sp: 41 } }, DM));
  assert.deepEqual(SH.shopsOf(seen(s).v), []);
  ok(apply(s, { type: 'showShop', shop: id, to: 'all' }, DM));
  const v = seen(s).v, box = SH.shopsOf(v)[0];
  assert.deepEqual(SH.lootRows(box).map((r) => [r.name, r.priceText, r.stock]), [['Coins', '120 GP 41 SP', ''], ['Dagger', '', '2 here']]);
  assert.equal(SH.takeButton(v, box, SH.COIN_CARD, 'fighter', {}, 'pat').words, 'Take 120 GP 41 SP');
  const some = SH.takeButton(v, box, SH.COIN_CARD, 'fighter', { coins: { gp: '30', sp: '' } }, 'pat');
  assert.deepEqual([some.words, some.why, some.action.coins], ['Take 30 GP', '', { gp: 30 }]);
  for (const coins of [{ gp: '500', sp: '0' }, { gp: '0', sp: '0' }]) { const b = SH.takeButton(v, box, SH.COIN_CARD, 'fighter', { coins }, 'pat'); assert.ok(b.why); assert.equal(b.why, engineSays(s, PAT, b.action)); }
  const heard = (a, ctx) => viewEvents(ok(apply(s, a, ctx)).events, s, PAT).find((e) => e.type === 'took'), n = (x) => s.entities[x].name;
  assert.match(SH.tookWords(heard(some.action, PAT), n, v.shops), /^\S+ takes 30 GP from a strongbox\.$/);
  const both = SH.takeButton(v, box, 'dagger', 'fighter', { qty: 5 }, 'pat');
  assert.deepEqual([both.words, both.why, both.most], ['Take 2', '', 2]);
  const took = heard(both.action, PAT); assert.match(SH.tookWords(took, n, v.shops), /takes Dagger x2 from a strongbox\.$/); assert.equal(kindOf(took), 'loot');
  assert.match(SH.tookWords(heard({ type: 'take', shop: id, split: ['fighter', 'rogue'] }, DM), n, v.shops), /^The DM shares out a strongbox: 45 GP 20 SP each to .+, .+; 1 SP left\.$/);
  assert.equal(SH.lootRows(SH.shopsOf(seen(s).v)[0]).length, 1, 'only the odd coin is left');
});

test('one line for a trade: the gear of a purchase, a sale and a take is an echo of it, and no other gear is', () => {
  const { s, shop } = table({ gp: 900 }), told = (a, ctx, who = PAT) => viewEvents(ok(apply(s, a, ctx)).events, s, who);
  const gear = (evs) => evs.filter((e) => e.type === 'gear'), all = (evs) => { assert.ok(gear(evs).length); assert.deepEqual(SH.echoesOf(evs), gear(evs)); return evs; };
  const buy = { type: 'buy', actor: 'fighter', shop: 'sh1', line: 'rope', qty: 1 };
  const bought = all(told(buy, PAT));
  all(told({ type: 'sell', actor: 'fighter', shop: 'sh1', item: 'Rope' }, PAT));
  ok(apply(s, { type: 'shopEdit', shop, add: [{ id: 'potion', item: 'potion-of-healing' }] }, DM));
  const three = all(told({ type: 'buy', actor: 'fighter', shop: 'sh1', line: 'potion', qty: 3 }, PAT)); assert.equal(gear(three).length, 3, 'one for each on a built sheet');
  const box = ok(apply(s, { type: 'openShop', kind: 'loot', name: 'A strongbox' }, DM)).events[0].shop;
  ok(apply(s, { type: 'shopEdit', shop: box, add: [{ id: 'dagger', item: 'dagger', qty: 2 }], coins: { gp: 5 } }, DM)); ok(apply(s, { type: 'showShop', shop: box, to: ['pat'] }, DM));
  const take = { type: 'take', actor: 'fighter', shop: 'sh2', line: 'dagger', qty: 1 };
  all(told(take, PAT));
  // One rope was bought: a second thing in hand for the same reason, with no trade of its own, is not that trade's.
  assert.deepEqual(SH.echoesOf([...bought, structuredClone(gear(bought)[0])]), gear(bought));
  // Kim is not shown the strongbox: she is told only that Brenna has a dagger now, and that line stays, straight after a purchase she was told of too.
  const kim = told(take, PAT, KIM); assert.equal(kim.some((e) => e.type === 'took'), false); assert.equal(gear(kim).length, 1);
  assert.deepEqual(SH.echoesOf([...bought, ...kim]), gear(bought));
  // What the DM hands over, and coins taken followed by a gift, are nobody's echo.
  const gift = told({ type: 'give', actor: 'fighter', item: 'Lute' }, DM); assert.equal(gear(gift).length, 1);
  assert.deepEqual(SH.echoesOf([...bought, ...gift]), gear(bought));
  assert.deepEqual(SH.echoesOf([...told({ type: 'take', actor: 'fighter', shop: 'sh2', coins: { gp: 1 } }, PAT), ...gift]), []);
});

test('buying with help: who puts in what, the engine\'s reasons, and the purchase paid', () => {
  const { s } = table({ gp: 10 });
  s.map.areas[0].hexes.push(`${s.entities.rogue.pos.q},${s.entities.rogue.pos.r}`);
  const n = (x) => s.entities[x].name, heard = (a, ctx) => viewEvents(ok(apply(s, a, ctx)).events, s, PAT).filter((e) => ['jointOpened', 'pledged', 'jointEnded', 'bought'].includes(e.type));
  const words = (evs) => evs.map((e) => (e.type === 'bought' ? SH.boughtWords(e, n, []) : SH.jointWords(e, n, []))).filter(Boolean);
  let a = seen(s);
  assert.match(SH.buyButton(a.v, a.shop, 'longsword', 'fighter', 1, 'pat').why, /has 10 GP/);
  const open = SH.helpButton(a.v, a.shop, 'longsword', 'fighter', 1, 'pat'); assert.equal(open.why, '');
  assert.deepEqual(words(heard(open.action, PAT)), [`${n('fighter')} asks for help to buy Longsword: 15 GP.`]);
  a = seen(s); let j = SH.jointRows(a.v, a.shop, 'fighter', 'pat')[0];
  assert.deepEqual([j.name, j.total, j.left, j.pledges, j.may], ['Longsword', '15 GP', '15 GP', [], undefined]);
  assert.match(j.pay.why, /has 10 GP; .*share is 15 GP/); assert.equal(j.pay.why, engineSays(s, PAT, j.pay.action));
  const k = seen(s, KIM), kj = SH.jointRows(k.v, k.shop, 'rogue', 'kim')[0];
  assert.deepEqual([kj.pay, kj.may, kj.had], [undefined, 'rogue', false]);
  for (const gp of ['12', '16']) { const b = SH.pledgeButton(k.v, k.shop, kj.id, 'rogue', { gp }, 'kim'); assert.ok(b.why); assert.equal(b.why, engineSays(s, KIM, b.action)); }
  const p = SH.pledgeButton(k.v, k.shop, kj.id, 'rogue', { gp: '6', sp: '5' }, 'kim');
  assert.deepEqual([p.words, p.why, p.action.share], ['Pledge 6 GP 5 SP', '', 650]);
  assert.deepEqual(words(heard(p.action, KIM)), [`${n('rogue')} pledges 6 GP 5 SP towards Longsword.`]);
  a = seen(s); j = SH.jointRows(a.v, a.shop, 'fighter', 'pat')[0];
  assert.deepEqual([j.pledges, j.left, j.pay.why], [[{ id: 'rogue', name: n('rogue'), text: '6 GP 5 SP' }], '8 GP 5 SP', '']);
  assert.deepEqual(words(heard(j.pay.action, PAT)), [`${n('fighter')} buys Longsword for 15 GP: ${n('rogue')} ${'6 GP 5 SP'}, ${n('fighter')} 8 GP 5 SP.`]);
  assert.deepEqual(seen(s).shop.joint, []); assert.equal(SH.purseText(s.entities.fighter), '1 GP 5 SP');
  words(heard({ type: 'buy', actor: 'fighter', shop: 'sh1', line: 'rope', split: true }, PAT));
  a = seen(s); assert.deepEqual(words(heard(SH.jointRows(a.v, a.shop, 'fighter', 'pat')[0].cancel.action, PAT)), ['Buying Rope together was called off.']);
});

test('the DM\'s storefront: the players\' prices, every hidden thing marked, and coins shared out', () => {
  const { s, shop } = table({ to: null }), before = JSON.stringify(s);
  const d = SH.dmShop(s, s.shops.find((x) => x.id === shop)), row = (id, x = d) => SH.rowsOf(x, 'fighter').find((r) => r.id === id);
  assert.equal(JSON.stringify(s), before);
  assert.deepEqual([d.id, d.shown, row('canary-orb').hidden, row('canary-orb').priceText, row('rope').hidden], [shop, 'none', true, '999 GP', undefined]);
  assert.match(SH.shownWords('none'), /^Hidden from players/); assert.match(SH.shownRow({ kind: 'store', shown: 'none' }), /hidden from players/);
  assert.equal(SH.buyButton(s, d, 'canary-orb', 'fighter', 1, 'dm').why, 'CANARY ORB is hidden: reveal it first.');
  assert.equal(SH.buyButton(s, d, 'rope', 'rogue', 1, 'dm').why, '', 'the DM is not stopped by the place');
  assert.match(SH.placeWords(d, s.entities.rogue, s), /is not at the Outfitter\..*you still can/);
  assert.equal(SH.hideButton(d, 'rope'), null, 'a line of the market is not a special');
  const show = SH.hideButton(d, 'canary-orb'); assert.equal(show.words, 'Show it to players'); ok(apply(s, show.action, DM));
  const d2 = SH.dmShop(s, s.shops[0]); assert.equal(row('canary-orb', d2).hidden, undefined); assert.equal(SH.hideButton(d2, 'canary-orb').action.hide, true);
  // The price a player sees and the DM's are one, with a markup too.
  ok(apply(s, { type: 'shopEdit', shop, set: { markup: 130 } }, DM)); ok(apply(s, { type: 'showShop', shop, to: 'all' }, DM));
  assert.deepEqual(SH.rowsOf(SH.dmShop(s, s.shops[0]), 'fighter').map((r) => [r.id, r.price]), SH.rowsOf(seen(s).shop, 'fighter').map((r) => [r.id, r.price]));
  const box = ok(apply(s, { type: 'openShop', kind: 'loot', name: 'A strongbox' }, DM)).events[0].shop; ok(apply(s, { type: 'shopEdit', shop: box, coins: { gp: 61 } }, DM));
  const b = SH.dmShop(s, s.shops[1]), out = SH.shareButton(s, b, ['fighter', 'rogue']);
  assert.deepEqual([out.says, out.why], ['30 GP each; 1 GP stays.', '']); ok(apply(s, out.action, DM)); assert.equal(SH.purseText(s.entities.rogue), '42 GP');
  assert.deepEqual(SH.shoppers(s, 'dm', true).length, 4);
});

test('haggling: a player asks, the DM rolls, adds the bonus, sets a price and takes it back; players are told the price and never the DC', () => {
  const { s, shop } = table(), n = (x) => s.entities[x].name, dmOf = () => SH.dmShop(s, s.shops[0]), tools = (opt) => SH.haggleTools(s, dmOf(), { line: 'longsword' }, 'fighter', opt, 'dm');
  const ask = ok(apply(s, SH.askHaggle(seen(s).shop, 'longsword', 'fighter'), PAT)).events;
  assert.equal(SH.askedToHaggle(ask.find((e) => e.type === 'checkAsked'), n, [dmOf()]), `${n('fighter')} asks to haggle over Longsword at the Outfitter (Persuasion).`);
  assert.equal(SH.askedToHaggle(viewEvents(ask, s, PAT).find((e) => e.type === 'checkAsked'), n, seen(s).v.shops), `${n('fighter')} asks to haggle over Longsword at the Outfitter (Persuasion).`);
  assert.equal(SH.haggleTools(s, seen(s).shop, { line: 'longsword' }, 'fighter', {}, 'pat'), null, 'a player has none of it');
  const both = (a) => { const evs = ok(apply(s, a, DM)).events; return [SH.quotedWords(evs.find((e) => e.type === 'quoted'), n, s.shops), SH.quotedWords(viewEvents(evs, s, PAT).find((e) => e.type === 'quoted'), n, seen(s).v.shops)]; };
  let t = tools(); assert.equal(t.dc, 15); assert.equal(t.withdraw, undefined); assert.match(tools({ dc: '99' }).roll.why, /DC is a whole number/);
  let [dm, pl] = both(tools({ dc: '1', skill: 'deception' }).roll.action);
  assert.match(pl, new RegExp(`^${n('fighter')} haggles over Longsword \\(Deception \\d+\\): 1[23] GP( 5 SP)?\\.$`)); assert.match(dm, /\(Hidden from players: DC 1, \d steps?\.\)$/);
  [dm, pl] = both(tools().roleplay.action); assert.ok(!/roleplay|Hidden/i.test(pl)); assert.match(dm, /good roleplaying/);
  t = tools(); assert.match(t.offer, /step.* and good roleplaying$/); assert.match(t.roleplay.why, /in this price already/);
  [dm, pl] = both(t.set('9 GP').action); assert.equal(pl, `The Outfitter will sell ${n('fighter')} Longsword for 9 GP.`); assert.equal(dm, pl);
  assert.ok(tools().set('cheap').why); assert.equal(tools().set('9 GP 5 SP').why, '');
  assert.equal(SH.rowsOf(seen(s).shop, 'fighter').find((r) => r.id === 'longsword').priceText, '9 GP');
  [, pl] = both(tools().withdraw.action); assert.match(pl, /is taken back\.$/); assert.equal(tools().withdraw, undefined);
  both(tools({ dc: '40' }).roll.action); assert.match(tools().roll.why, /cannot haggle over Longsword again until a day has passed/);
});

test('the log says a shop opening, hidden, closing and new goods; making and changing one are the DM\'s alone', () => {
  const { s, shop } = table({ to: null });
  const both = (a) => { const evs = ok(apply(s, a, DM)).events, w = (list, dm, shops) => list.filter((e) => /^shop|^goods/.test(e.type) && e.type !== 'shopChanged').map((e) => SH.shopWords(e, dm, shops)); return [w(evs, true, s.shops), w(viewEvents(evs, s, PAT), false, seen(s).v.shops)]; };
  assert.deepEqual(both({ type: 'shopEdit', shop, set: { notes: 'CANARY' } }), [['You change the Outfitter.'], []]);
  assert.deepEqual(both({ type: 'showShop', shop, to: ['pat'] }), [['The Outfitter is open for one player.'], ['The Outfitter is open.']]);
  assert.deepEqual(both({ type: 'revealGoods', shop, line: 'canary-orb' })[1], ['Something new at the Outfitter: CANARY ORB, 999 GP.']);
  assert.deepEqual(both({ type: 'showShop', shop, to: 'none' }), [['The Outfitter is hidden again for one player.'], ['The Outfitter is no longer open to you.']]);
  ok(apply(s, { type: 'showShop', shop, to: 'all' }, DM));
  assert.deepEqual(both({ type: 'closeShop', shop }), [['The Outfitter has closed.'], ['The Outfitter has closed.']]);
  assert.deepEqual(both({ type: 'openShop', kind: 'store', name: 'Bakery' }), [['You make the Bakery. Players are not shown it yet.'], []]);
  assert.deepEqual(['shopShown', 'shopOpened', 'shopEdited'].map((type) => kindOf({ type })), ['loot', 'dm', 'dm']);
});

test('a long shelf is searched by name and kind; the detail says what a weapon weighs', () => {
  const { s, shop } = table();
  assert.equal(SH.findable(SH.rowsOf(seen(s).shop, 'fighter')), false);
  ok(apply(s, { type: 'shopEdit', shop, add: Array.from({ length: 10 }, (_, i) => ({ id: `lute-${i}`, name: `Lute ${i}`, price: '2 GP', kind: 'gear' })) }, DM));
  const st = seen(s).shop, rows = SH.rowsOf(st, 'fighter'), names = (f) => rows.filter((r) => SH.wanted(r, f)).map((r) => r.name);
  assert.equal(rows.length, 13); assert.ok(SH.findable(rows)); assert.deepEqual(SH.kindsOf(rows), ['gear', 'weapon']);
  assert.deepEqual(names({ text: '3 lut' }), ['Lute 3']); assert.deepEqual(names({ text: 'WEAPON' }), ['Longsword']); assert.deepEqual(names({ text: 'lute', kind: 'weapon' }), []); assert.equal(names({}).length, 13);
  assert.equal(SH.aboutLine(st.lines.find((l) => l.id === 'longsword')).sub, 'Weapon, 3 lb.');
});

test('the second half of a double tap never trades again, however fast the table answers', () => {
  for (const [after, answered, same] of [[50, true, true], [200, true, true], [499, true, true], [501, true, false], [501, false, true], [1201, false, false]]) assert.equal(SH.sameTap(10_000 + after, 10_000, answered), same, `${after} ms, ${answered ? 'answered' : 'no answer'}`);
  assert.equal(SH.sameTap(Date.now(), 0, true), false, 'the first tap of all');
});

test('a name kept from one table\'s log is not said at the next', () => {
  const n = () => 'Brenna', open = { type: 'jointOpened', shop: 'sh1', joint: 'j1', buyer: 'fighter', name: 'Silver Key', qty: 1, price: 100 }, off = { type: 'jointEnded', shop: 'sh1', joint: 'j1', why: 'cancelled' };
  SH.jointWords(open, n); assert.match(SH.jointWords(off, n), /Silver Key/);
  SH.shopWords({ type: 'shopShown', shop: 'sh1', name: 'Outfitter' }); assert.match(SH.shopWords({ type: 'shopClosed', shop: 'sh1' }), /Outfitter/);
  SH.forgetNames();
  assert.doesNotMatch(SH.jointWords(off, n), /Silver Key/); assert.doesNotMatch(SH.shopWords({ type: 'shopClosed', shop: 'sh1' }), /Outfitter/);
});

test('goods whose damage type a player is not sent are not greyed for that: the table answers', () => {
  const { s, shop } = table({ gp: 90000 }), id = 'potion-of-resistance';
  assert.equal(CONTENT.items[id].variant, 'damageType');
  ok(apply(s, { type: 'shopEdit', shop, add: [{ id: 'typed', item: id, type: 'fire', price: '10 GP' }] }, DM));
  const { v } = seen(s), x = SH.storesOf(v)[0]; assert.ok(x.lines.some((l) => l.id === 'typed'));
  assert.equal(SH.buyButton(v, x, 'typed', 'fighter', 1, 'pat').why, '');
});

// #2200 (review): Sell is grey where the name is the readied weapon itself, one sold or the whole stack.
test('Sell says to put a readied weapon away first, for one and for all of a stack', () => {
  const { s } = table(), first = (w) => `Put the ${w} away first: it is the one ${s.entities.fighter.name} has ready.`;
  const { v, shop } = seen(s), rows = SH.sellRows(v, shop, 'fighter', 'pat'), find = (re) => rows.find((r) => re.test(r.id));
  assert.equal(SH.sellButton(v, shop, find(/^Longsword$/), 'fighter', 'pat').why, first('Longsword'));
  const javelins = find(/Javelins/);
  assert.equal(SH.sellButton(v, shop, javelins, 'fighter', 'pat', 4).why, first('Javelin'));
  assert.notEqual(SH.sellButton(v, shop, javelins, 'fighter', 'pat', 3).why, first('Javelin'));
});

test('a failed haggle is read from what the player is sent, and said with the day it holds (#2409)', () => {
  const heard = (dc, before = null) => {
    const { s, shop } = table(), tools = (opt) => SH.haggleTools(s, SH.dmShop(s, s.shops[0]), { line: 'longsword' }, 'fighter', opt, 'dm');
    if (before) ok(apply(s, before(tools), DM));
    ok(apply(s, tools({ dc }).roll.action, DM));
    // A page loaded after the try: nothing but the view (#2435).
    return { s, shop, said: SH.waitWords(seen(s).shop, 'longsword', 'fighter').replace(/\d\d:\d\d/, 'HH:MM'), tools };
  };
  const lost = heard('40');
  assert.equal(lost.said, 'Haggling failed: the price stands. No new try until Day 2, HH:MM.');
  assert.match(lost.tools().roll.why, /until a day has passed/, 'the engine holds the wait');
  assert.equal(SH.waitWords(seen(lost.s).shop, 'longsword', 'rogue'), '', 'another character may still try');
  ok(apply(lost.s, { type: 'advanceTime', minutes: 1440 }, DM));
  assert.equal(SH.waitWords(seen(lost.s).shop, 'longsword', 'fighter'), '', 'the day is up');
  assert.equal(heard('1').said, '', 'a success leaves no wait');
  assert.equal(heard('40', (t) => t().set('9 GP').action).said, 'No new try until Day 2, HH:MM.', 'an offer that still stands is not "the price stands"');
});

// #2441: a haggle ask the DM has not answered outlives a reload of the page, and the DM's answer ends it, met live or not.
test('an unanswered haggle ask is kept for the window and the seat, and dropped once answered', () => {
  const kept = new Map(), storage = { getItem: (k) => kept.get(k) ?? null, setItem: (k, v) => kept.set(k, v) };
  for (const answer of [{ price: '10 GP' }, { check: { skill: 'persuasion', dc: 40 } }]) {
    kept.clear();
    const { s, shop } = table();
    const [ev] = ok(apply(s, SH.askHaggle(seen(s).shop, 'longsword', 'fighter'), PAT)).events;
    for (const who of [PAT, DM]) {
      const of = () => (who === DM ? view(s, DM) : view(s, PAT)), id = who === DM ? shop : seen(s).shop.id, at = of();
      SH.askStore(storage, who.userId).add('k', { shop: id, line: 'longsword', who: 'fighter', skill: ev.skill, mark: SH.answerMark(at.shops.find((x) => x.id === id), 'longsword', 'fighter', at.clock) });
      const again = SH.askStore(storage, who.userId);                   // the page loaded again
      again.prune(at.shops, at.clock);
      assert.equal(again.skill('k'), 'persuasion', 'still asked');
    }
    assert.ok(!SH.askStore(storage, 'another-seat').has('k'), 'another table or seat is told nothing of it');
    ok(apply(s, { type: 'quote', shop, for: 'fighter', line: 'longsword', ...answer }, DM));     // while both pages were away
    for (const who of [PAT, DM]) {
      const again = SH.askStore(storage, who.userId), at = view(s, who);
      again.prune(at.shops, at.clock);
      assert.ok(!again.has('k'), `answered: ${JSON.stringify(answer)}`);
    }
  }
  const off = SH.askStore(null, 'pat'); off.add('k', {}); assert.ok(off.has('k'), 'with no storage it is kept while the page is');
});

// #2447: the DM's unanswered asks are listed under "Waiting for you" from what the window keeps, so a page loaded again says them.
test('a haggle still waiting is listed for the DM after a reload', () => {
  const { s, shop } = table(), n = (x) => s.entities[x].name, mem = new Map();
  const storage = { getItem: (k) => mem.get(k) ?? null, setItem: (k, v) => mem.set(k, v) };
  SH.askStore(storage, 'dm').add(`${shop}:longsword:fighter`, { shop, line: 'longsword', who: 'fighter', skill: 'persuasion', mark: SH.answerMark(s.shops[0], 'longsword', 'fighter', s.clock) });
  const again = () => SH.askLines(SH.askStore(storage, 'dm'), s, n);       // the page loaded again
  assert.deepEqual(again().map((a) => [a.key, a.shop, a.who, a.line, a.text]), [[`${shop}:longsword:fighter`, shop, 'fighter', 'longsword', `${n('fighter')} asks to haggle over Longsword at the Outfitter (Persuasion).`]]);
  assert.deepEqual(SH.askLines(SH.askStore(storage, 'dm'), { ...s, encounter: {} }, n), [], 'no fight has a shop to open');
  assert.deepEqual(SH.askLines(SH.askStore(storage, 'dm'), { ...s, shops: [] }, n), [], 'the shop is gone');
  const app = readFileSync(join(here, '..', 'app.js'), 'utf8');
  assert.match(app, /items\.push\(\.\.\.SHOP\.waiting\(\)\.map\(/);
  assert.match(app, /kind === 'haggle'\) SHOP\.look\(id\)/);
});

// #2447: at a store, a companion with no purse is not offered as a shopper beside its master.
test('a companion with no purse is not a shopper at a store', () => {
  const { s } = table();
  const pet = { id: 'fang', side: 'party', kind: 'monster', abil: {}, bond: { to: 'fighter', kind: 'pet' }, name: 'Fang' };
  const t = { ...s, entities: { ...s.entities, fang: pet } }, ids = (shopNow) => SH.shopperList(t, shopNow, 'pat').map((e) => e.id).sort();
  assert.deepEqual(ids({ kind: 'store' }), ['fighter']);
  assert.deepEqual(ids({ kind: 'loot' }), ['fang', 'fighter'], 'a pile: it may carry');
  pet.coins = { gp: 1 };
  assert.deepEqual(ids({ kind: 'store' }), ['fang', 'fighter'], 'with a purse it may pay');
});
