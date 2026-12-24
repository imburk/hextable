// My markets' pure half (markets.js; docs/specs/shops.md, stage P7; #2134): the list on this device, the edits of a market, the linter's sentences and the preview.
import test from 'node:test';
import assert from 'node:assert/strict';
import { cpSync, mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url)), tmp = mkdtempSync(join(tmpdir(), 'hx-markets-'));
cpSync(join(here, '..'), tmp, { recursive: true });
cpSync(join(here, '../../rules/src'), join(tmp, 'shared'), { recursive: true });
const load = (f) => import(pathToFileURL(join(tmp, f)));
const M = await load('markets.js'), D = await load('shops-dm.js'), { lintMarket } = await load('shared/market.js'), { apply, marketEnv } = await load('shared/engine.js'), { newGame } = await load('shared/scenario.js'), { view } = await load('shared/view.js');

const DM = { role: 'dm', userId: 'dm' }, GOODS = { kind: 'list', id: 'goods' }, OWN = { kind: 'special', id: 'store' };
const store = (start = {}) => { const kept = { ...start }; return { kept, getItem: (k) => kept[k] ?? null, setItem: (k, v) => { kept[k] = v; } }; };
const ok = (r) => { assert.equal(r.why, undefined); return r.doc; };
const clean = (doc) => { assert.deepEqual(lintMarket(doc, marketEnv()), []); return doc; };
const frozen = (x) => { if (x && typeof x === 'object') { Object.freeze(x); Object.values(x).forEach(frozen); } return x; };
const small = () => frozen(ok(M.addLine(ok(M.addLine(M.newMarket('Port goods', 'port-goods'), GOODS, { item: 'longsword' }, 'own-sword')), GOODS, { name: 'Rope', price: '1 GP' }, 'own-rope')));

test('a new market has one list and one store that sells from it, and passes the linter as it is', () => {
  const doc = clean(M.newMarket());
  assert.deepEqual([doc.lists.length, doc.stores.length, doc.stores[0].lists], [1, 1, [doc.lists[0].id]]);
  assert.notEqual(M.newMarket().id, M.newMarket().id);
});

test('the list: added, renamed, copied, deleted; at most twenty; nothing given is changed', () => {
  const doc = small(), list = frozen(M.addMarket([], doc).list);
  assert.equal(M.addMarket(list, doc).had, true);
  const two = M.copyMarket(list, doc, 'other').list;
  assert.deepEqual(two.map((e) => [e.doc.id, e.doc.name, e.doc.version]), [['port-goods', 'Port goods', 1], ['other', 'Port goods (copy)', 1]]);
  assert.equal(M.renameMarket(two, 'other', '  Hill goods ').list[1].doc.name, 'Hill goods'); assert.match(M.renameMarket(two, 'other', ' ').error, /must be text that is not empty/);
  assert.deepEqual(M.removeMarket(two, 'port-goods').list.map((e) => e.doc.id), ['other']);
  const long = M.copyMarket([], { ...doc, name: 'x'.repeat(60) }).list[0].doc; clean(long); assert.match(long.name, /\(copy\)$/);
  const full = Array.from({ length: 20 }, (_, i) => ({ doc: { ...doc, id: `m-${i}` } }));
  assert.equal(M.addMarket(full, doc).error, 'My markets holds 20. Delete one first.');
});

test('a version that has left the device is never changed under its number', () => {
  const doc = small(); let list = M.addMarket([], doc).list;
  list = M.putMarket(list, { ...doc, name: 'Quay' }).list; assert.equal(list[0].doc.version, 1);
  list = M.leftDevice(list, doc.id).list; assert.equal(M.putMarket(list, list[0].doc).list[0].out, true);       // nothing changed: still the same version
  list = M.putMarket(list, { ...list[0].doc, name: 'Docks' }).list; assert.deepEqual([list[0].doc.version, list[0].out], [2, undefined]);
  list = M.putMarket(list, { ...list[0].doc, name: 'Pier' }).list; assert.equal(list[0].doc.version, 2);
});

test('storage that is full, blocked or spoilt is said in words, and no market is lost by a save', () => {
  const blocked = { getItem() { throw new Error('no'); }, setItem() { throw new Error('no'); } };
  assert.match(M.loadMarkets(blocked).error, /would not let the page read/); assert.match(M.saveMarkets([], [], blocked).error, /Export the market/);
  assert.deepEqual(M.loadMarkets(store()), { list: [], lost: [], error: '' });
  assert.match(M.loadMarkets(store({ [M.KEY]: '{oops' })).error, /could not be read/);
  const s = store({ [M.KEY]: JSON.stringify([{ doc: { format: 'hextable-market', v: 1, id: 'odd', lists: 3 } }]) });
  assert.match(M.loadMarkets(s).error, /1 saved market could not be read and is not shown/);
  assert.ok(M.change((l) => M.addMarket(l, small()), s).ok);
  assert.deepEqual(JSON.parse(s.kept[M.KEY]).map((e) => e.doc.id), ['port-goods', 'odd']);
  const full = { getItem: s.getItem, setItem: blocked.setItem }, r = M.change((l) => M.removeMarket(l, 'port-goods'), full);
  assert.equal(r.ok, false); assert.deepEqual(r.list.map((e) => e.doc.id), ['port-goods']);
});

test('a file: exported and read back the same; a bad one says every sentence of the linter; homebrew goods are let in', () => {
  const doc = small();
  assert.deepEqual(M.readFile(`\uFEFF${M.fileText(doc)}`).doc, doc); assert.equal(M.fileName(doc), 'port-goods.hextable-market.json'); assert.equal(M.fileName({ name: '!!' }), 'market.hextable-market.json');
  assert.match(M.readFile('nope').problems[0], /not JSON/); assert.ok(M.readFile('[]').problems.length); assert.ok(M.readFile('null').problems.length);
  const bad = structuredClone(doc); bad.lists[0].lines[0].price = 'cheap'; bad.lists[0].lines[1].qty = 3; bad.extra = 1;
  assert.deepEqual(M.readFile(JSON.stringify(bad)).problems, lintMarket(bad)); assert.equal(lintMarket(bad).length, 3);
  const brew = structuredClone(doc); brew.lists[0].lines[1].item = 'hb-moonblade';
  const read = M.readFile(JSON.stringify(brew)).doc; assert.deepEqual(M.problemsOf(read).map((p) => p.at), ['lists/goods/lines/own-sword']); assert.ok(M.previewOf(read, 'store', 'store'));
  assert.match(M.readFile('x'.repeat(M.LIMITS.fileBytes + 1)).problems[0], /too large/);
});

test('goods are added with the price filled in, a choice made first, or as a thing of their own; the linter refuses the rest', () => {
  const doc = small(), row = (d, w = GOODS) => M.lineRow(M.linesAt(d, w)[0], w);
  assert.deepEqual(M.linesAt(doc, GOODS), [{ id: 'own-rope', name: 'Rope', kind: 'gear', price: '1 GP' }, { id: 'own-sword', item: 'longsword' }]);
  assert.equal(M.lineRow(M.linesAt(doc, GOODS)[1], GOODS).says, '15 GP');
  assert.equal(M.addLine(doc, GOODS, { name: 'Old map' }).why, 'A named line needs a price.'); assert.match(M.addLine(doc, GOODS, { name: 'Old map', price: 'cheap' }).why, /is not a price like/);
  assert.equal(M.addLine(doc, GOODS, { item: 'spell-scroll' }).why, 'Choose: which spell.');
  const scroll = clean(ok(M.addLine(doc, OWN, { item: 'spell-scroll', spell: 'fireball', qty: '2', hide: true })));
  assert.deepEqual([row(scroll, OWN).says, row(scroll, OWN).hidden], ['300 GP, 2 left', true]);
  assert.equal(M.linesAt(ok(M.addLine(doc, GOODS, { name: 'Map', price: '12 GP 5 SP', qty: '3', hide: true }, 'own-map')), GOODS)[0].price, '1250 CP');
  assert.equal(M.linesAt(ok(M.addLine(doc, GOODS, { name: 'Map', price: '12 GP 5 SP', qty: '3', hide: true }, 'own-map')), GOODS)[0].qty, undefined);       // a list has no stock
});

test('a line is changed field by field, and what cannot be read stays as typed with the linter\'s sentence at that line', () => {
  const doc = small(), sword = (d) => M.linesAt(d, GOODS).find((l) => l.id === 'own-sword');
  assert.equal(sword(M.setLine(doc, GOODS, 'own-sword', 'price', '20 GP')).price, '20 GP');
  assert.deepEqual(sword(M.setLine(M.setLine(doc, GOODS, 'own-sword', 'price', '20 GP'), GOODS, 'own-sword', 'price', ' ')), { id: 'own-sword', item: 'longsword' });
  const bad = M.setLine(M.setLine(doc, GOODS, 'own-sword', 'price', 'lots'), GOODS, 'own-rope', 'name', '');
  assert.deepEqual(M.problemsOf(bad).map((p) => [p.at, p.where]), [['lists/goods/lines/own-rope', 'Standard goods'], ['lists/goods/lines/own-sword', 'Standard goods, Longsword']]);
  assert.match(M.problemsOf(bad)[1].words, /^Price "lots" is not a price/);
  assert.deepEqual(M.linesAt(M.dropLine(doc, GOODS, 'own-rope'), GOODS).map((l) => l.id), ['own-sword']);
  assert.equal(M.linesAt(M.setLine(ok(M.addLine(doc, OWN, { item: 'dagger' }, 'own-d')), OWN, 'own-d', 'qty', 'many'), OWN)[0].qty, 'many');
});

test('stores and packages: their settings as the shop\'s own, a list taken from every store that used it', () => {
  let doc = small(); const set = (k, v) => { doc = M.setPart(doc, 'store', 'store', k, v); };
  assert.deepEqual(M.partFields(doc, 'store', 'store').map((f) => f.key), ['name', 'blurb', 'markup', 'buys.equipment', 'buys.trade', 'buys.magic', 'haggle.dc', 'haggle.step', 'haggle.bonus']);
  set('name', 'Outfitter'); set('blurb', 'Rope and steel'); set('markup', '120'); set('buys.magic', ''); set('haggle.dc', '18'); clean(doc);
  assert.deepEqual([doc.stores[0].markup, doc.stores[0].buys, doc.stores[0].haggle], [120, { equipment: 50, trade: 100, magic: null }, { step: 10, dc: 18, bonus: 5 }]);
  set('markup', 'dear'); assert.deepEqual(M.problemsOf(doc).map((p) => p.at), ['stores/store/markup']); assert.ok(M.previewOf(doc, 'store', 'store').rows.length);
  set('markup', ''); set('blurb', ''); set('haggle.dc', ''); clean(doc); assert.deepEqual([doc.stores[0].markup, doc.stores[0].blurb, doc.stores[0].haggle], [undefined, undefined, { step: 10, bonus: 5 }]);
  const list = M.addPart(doc, 'list', 'list-two'); doc = M.useList(list.doc, 'store', 'list-two', true); clean(doc); assert.deepEqual(doc.stores[0].lists, ['goods', 'list-two']);
  assert.deepEqual(M.addPart(doc, 'store', 'store-two').doc.stores[1].lists, []);
  doc = clean(M.dropPart(doc, 'list', 'goods')); assert.deepEqual(doc.stores[0].lists, ['list-two']);
  const box = M.addPart(doc, 'loot', 'loot-box'), LOOT = { kind: 'loot', id: 'loot-box' };
  doc = clean(M.setCoin(ok(M.addLine(box.doc, LOOT, { item: 'dagger' })), 'loot-box', 'gp', '40')); assert.deepEqual([doc.loot[0].coins, M.lineRow(M.linesAt(doc, LOOT)[0], LOOT).says], [{ gp: 40 }, '1 here']);
  assert.deepEqual(M.previewOf(doc, 'loot', 'loot-box').rows.map((r) => r.name), ['Coins', 'Dagger']);
  doc = M.setCoin(doc, 'loot-box', 'gp', 'lots'); assert.deepEqual(M.problemsOf(doc).map((p) => p.at), ['loot/loot-box/coins']); assert.equal(M.previewOf(doc, 'loot', 'loot-box').rows.length, 1);
  assert.equal(M.setCoin(doc, 'loot-box', 'gp', '').loot[0].coins, undefined);
});

test('starting from the SRD prices: every weapon and armour once, each with its price', () => {
  const r = M.srdLines(small(), 'goods'); clean(r.doc);
  assert.ok(r.added > 40); assert.equal(M.linesAt(r.doc, GOODS).filter((l) => l.item === 'longsword').length, 1); assert.equal(M.srdLines(r.doc, 'goods').added, 0);
  assert.equal(M.previewOf(r.doc, 'store', 'store').unpriced, 0);
});

test('the preview is what a player shown the store is sent, and a market made here goes into a game and is used', () => {
  let doc = small(); doc = ok(M.addLine(doc, OWN, { name: 'Spyglass', price: '1,000 GP', kind: 'valuable', qty: '1', hide: true })); doc = clean(M.setPart(doc, 'store', 'store', 'markup', '200'));
  const p = M.previewOf(doc, 'store', 'store'); assert.deepEqual([p.rows.map((r) => [r.name, r.priceText]), p.hidden], [[['Rope', '1 GP'], ['Longsword', '30 GP']], 1]);
  const s = newGame(5), go = (a) => { const r = apply(s, a, DM); assert.ok(r.ok, r.error); return r.events; };
  assert.deepEqual(D.mineRows(s, [doc])[0].why, ''); go(D.readMarket(s, M.fileText(doc)).action);
  assert.equal(D.mineRows(s, [doc])[0].why, 'Port goods is in the game already.'); assert.equal(D.mineRows(s, [{ ...doc, version: 2 }])[0].words, 'Bring in Port goods, version 2');
  const id = go(D.marketRows(s)[0].stores[0].action)[0].shop; go(D.showAll(id));
  const shop = view(s, { role: 'player', userId: 'pat' }).shops[0]; assert.deepEqual(shop.lines.map((l) => [l.name, l.price]).sort(), [['Longsword', 3000], ['Rope', 100]]);
});
test('the start page has its button under Prep, and the page its styles', () => {
  const html = readFileSync(join(here, '../index.html'), 'utf8'), at = html.indexOf('id="markets-open"');
  assert.ok(at > html.indexOf('id="start-prep-panel"') && at < html.indexOf('id="start-prep-homebrew"')); assert.match(html, /href="\.\/markets\.css"/);
});
