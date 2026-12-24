// The storefront's pure half (shop.js; docs/specs/shops.md, Decisions 3, 4, 8 and 9; #2120, part 1), on what the engine makes: a real market, a real store
// and the view a player is sent of them.
import test from 'node:test';
import assert from 'node:assert/strict';
import { cpSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

// The client imports the rules as ./shared, as the build lays them out.
const here = dirname(fileURLToPath(import.meta.url)), tmp = mkdtempSync(join(tmpdir(), 'hx-shop-'));
cpSync(join(here, '..'), tmp, { recursive: true });
cpSync(join(here, '../../rules/src'), join(tmp, 'shared'), { recursive: true });
const load = (f) => import(pathToFileURL(join(tmp, f)));
const SH = await load('shop.js'), { kindOf } = await load('logview.js'), { apply } = await load('shared/engine.js'), { newGame } = await load('shared/scenario.js'), { view, viewEvents } = await load('shared/view.js');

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
  assert.equal(SH.openWords('Outfitter'), 'The Outfitter is open.'); assert.equal(SH.theShop("Mira's Stall"), "Mira's Stall");
  assert.match(SH.aboutLine(shop.lines.find((l) => l.id === 'longsword')).sub, /^Weapon/);
});
