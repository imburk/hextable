// The DM's shop controls' pure half (shops-dm.js; docs/specs/shops.md, Decision 8; #2123, part 1), on what the engine makes.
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
  s.map.areas = [{ id: 'quay', name: 'The quay', level: 'ground', hexes: ['0,0'] }];
  assert.deepEqual([tool(store).none, tool(store).choices.length], ['', 1]); assert.match(tool(store).choices[0].name, /^The quay/);
  put(store, 'quay'); assert.deepEqual([tool(store).now, tool(store).lost, D.shopRows(s, PLAYERS)[0].place], ['quay', false, undefined]);
  s.map.areas = []; assert.equal(tool(store).lost, true); assert.match(D.shopRows(s, PLAYERS)[0].place, /no place on this map/);
  put(store, ''); assert.equal(shop(store).at, undefined);
  s.map.objects = [{ id: 'o1', def: 'door-wooden', level: 'ground', at: { q: 0, r: 0 }, state: 'closed' }, ...['statue', 'chest'].map((def, i) => ({ id: `o${i + 2}`, def, level: 'ground', at: { q: i, r: 0 }, state: 'closed' }))];
  assert.ok(tool(loot).choices[0].id === 'o3' && !tool(loot).choices.some((c) => c.id === 'o1'));
  put(loot, 'o3'); assert.deepEqual(shop(loot).at, { object: 'o3' });
});

test('the page has the one place for it, on the DM\'s own screen', () => {
  const html = readFileSync(join(here, '../index.html'), 'utf8'), at = html.indexOf('id="dm-shops"');
  assert.ok(at > html.indexOf('id="dm-sec-scenes"') && at < html.indexOf('id="dm-sec-file"'));
});
