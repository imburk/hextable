// The DM's shop controls (docs/specs/shops.md, Decision 8, stage P6; #2123): the "Shops" part of DM tools' "Scenes and handouts" screen. The shops in the game and who has been
// shown each, the markets, opening a shop, showing it, closing it, and its Edit panel: the shelf, the place, the details. The first half is pure and tested in Node on what `apply()` makes; `initShopsDM` at the foot draws it.
// It sends only the engine's own actions (`market`, `openShop`, `showShop`, `shopEdit`, `revealGoods`, `closeShop`), and every refusal is the engine's or its linter's sentence, asked of `apply()` on a copy.
// A shop opens shown to nobody, and showing it is always two taps: "Show to…", then to whom.
import { escStrict as esc } from './esc.js';
import { apply, contentName, isPile, lineName, marketEnv, marketOfShop, objectName, pileContents, placeProblem } from './shared/engine.js';
import { col } from './shared/grid.js';
import { CONTENT } from './shared/content/index.js';
import { COINS, LINE_KINDS, buysOf, formatCp, haggleOf, kindOf, lintMarket, listPrice, migrateMarket, unitValue } from './shared/market.js';
import { needs } from './givepanel.js';
import { dmShop, findable, hasCoins, kindWord, sameTap, shopsOf, theShop, typedPrice, wanted } from './shop.js';

// ---------- pure ----------
const count = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const namesOf = (list) => (list.length < 2 ? list.join('') : `${list.slice(0, -1).join(', ')} and ${list.at(-1)}`);
export const marketsOf = (state) => state?.markets ?? [];

// What the engine would answer, on a copy (the markets lent and not copied: no action changes one in place).
function ask(state, action) {
  const { markets, ...rest } = state, s = structuredClone({ ...rest, timeline: [] });
  if (markets) s.markets = markets;
  return apply(s, action, { role: 'dm', userId: 'dm' });
}
const button = (state, words, action) => { const r = ask(state, action); return { words, action, why: r.ok ? '' : r.error }; };

// ---------- markets ----------
// A market file as text: { action } to send it, `sure` with it when shops players have been shown would change (then the DM is asked first), or `problems`, every sentence of the linter's.
export function readMarket(state, text) {
  let doc;
  try { doc = JSON.parse(String(text).replace(/^\uFEFF/, '')); } catch { return { problems: ['That file is not a market: it is not JSON.'] }; }
  const r = ask(state, { type: 'market', add: doc });
  if (!r.ok) {
    let all = []; try { all = lintMarket(migrateMarket(structuredClone(doc)), marketEnv()); } catch { /* the engine's own sentence is enough */ }
    return { problems: all.length ? all : [r.error] };
  }
  const action = { type: 'market', add: noPictures(doc) }, had = marketsOf(state).find((m) => m.id === doc.id), seen = had ? shopsOf(state).filter((x) => x.from?.market === had.id && isShown(x)) : [];
  return { action, ...(seen.length ? { sure: `${had.name} is in the game as version ${had.version}; this is version ${doc.version}. Players have been shown ${namesOf(seen.map((x) => theShop(x.name)))}, and would see what changes there at once.` } : {}) };
}
// A game keeps none of a market's pictures (engine/trade.js), and a hosted table takes at most 1 MB: they are left out of what is sent, and with them the lines' names for them.
export function noPictures({ assets, ...doc }) {
  const bare = (x) => { if (x.art === undefined || !Object.hasOwn(assets ?? {}, x.art)) return x; const { art: _a, ...rest } = x; return rest; };
  const all = (list, lines) => (Array.isArray(list) ? list.map((x) => ({ ...bare(x), ...(x[lines] ? { [lines]: x[lines].map(bare) } : {}) })) : list);
  return { ...doc, ...(doc.lists ? { lists: all(doc.lists, 'lines') } : {}), ...(doc.stores ? { stores: all(doc.stores, 'special') } : {}), ...(doc.loot ? { loot: all(doc.loot, 'lines') } : {}) };
}
export function marketRows(state) {
  return marketsOf(state).map((m) => ({ id: m.id, name: m.name, version: m.version, holds: [count(m.stores?.length ?? 0, 'store'), count(m.loot?.length ?? 0, 'loot package')].join(', '),
    stores: (m.stores ?? []).map((t) => opener('store', m, t)), loot: (m.loot ?? []).map((t) => opener('loot', m, t)), remove: button(state, 'Remove', { type: 'market', remove: m.id }) }));
}
// The markets kept on this device (markets.js; `mine`: their documents) as rows to bring in; one that is here already, as new or newer, says so.
export function mineRows(state, mine) {
  return mine.map((d) => { const had = marketsOf(state).find((m) => m.id === d.id);
    return { id: d.id, name: d.name, words: had && had.version < d.version ? `Bring in ${d.name}, version ${d.version}` : `Bring in ${d.name}`, why: had && had.version >= d.version ? `${d.name} is in the game already.` : '' }; });
}
// ---------- opening ----------
const opener = (kind, m, t) => ({ name: t.name, action: { type: 'openShop', kind, market: m.id, template: t.id } });
// The action of an opener with the name typed, if any: a template keeps its own name when none is; a shop from nothing needs one, which the engine says.
export function openAction(state, action, name = '') {
  // The name box is under "Open a shop": it does not name a package made of a pile, listed above it.
  const a = { ...action, ...(!action.pile && String(name).trim() ? { name: String(name).trim() } : {}) };
  return button(state, '', a);
}
// ---------- the shops ----------
export const isShown = (shop) => shop.shown === 'all' || (Array.isArray(shop.shown) && shop.shown.length > 0);
// `players`: those at the table, [{ id, name }]. Somebody shown a shop who is not among them is still counted and still said.
export function shownTo(shop, players = []) {
  if (!isShown(shop)) return 'Hidden from players';
  if (shop.shown === 'all') return 'Shown to everyone';
  const known = shop.shown.map((id) => players.find((p) => p.id === id)?.name).filter(Boolean), gone = shop.shown.length - known.length;
  return `Shown to ${namesOf([...known, ...(gone ? [gone === 1 ? 'someone not at the table' : `${gone} not at the table`] : [])])}`;
}
export function shopRows(state, players = []) {
  return shopsOf(state).map((x) => {
    const shelf = dmShop(state, x).lines, hidden = shelf.filter((l) => l.hidden).length, open = shelf.length - hidden, coins = x.kind === 'loot' && hasCoins(x);
    const placed = (state.map?.areas ?? []).some((a) => a.id === x.at?.area), why = x.kind === 'store' && !placed ? placeProblem(state, x, null) : null;
    const empty = !open && !coins;
    return { id: x.id, name: x.name, ...(x.pile ? { pile: true } : {}), kind: x.kind === 'loot' ? 'Loot package' : 'Store', shown: isShown(x), who: shownTo(x, players), empty, ...(why ? { place: `${why} Players shown it can look, but not buy or sell.` } : {}),
      sees: empty ? `Nothing on the shelf is visible: players shown it see an empty shelf.${hidden ? ` ${count(hidden, 'line')} ${hidden === 1 ? 'stays' : 'stay'} hidden.` : ''}`
        : `Players shown it see ${open || !coins ? count(open, x.kind === 'loot' ? 'thing' : 'line of goods', x.kind === 'loot' ? 'things' : 'lines of goods') : ''}${coins ? `${open ? ' and ' : ''}the coins` : ''}.${hidden ? ` ${hidden} more ${hidden === 1 ? 'stays' : 'stay'} hidden.` : ''}` };
  });
}
// Showing it: to everyone, or to those ticked. `picks`: a Set of player ids.
export const showAll = (id) => ({ type: 'showShop', shop: id, to: 'all' });
export const hideAll = (id) => ({ type: 'showShop', shop: id, to: 'none' });
export function showPicked(id, picks, players) {
  const to = [...picks];
  return { words: to.length ? `Show to ${namesOf(to.map((u) => players.find((p) => p.id === u)?.name ?? 'someone not here'))} only` : 'Tick who sees it', why: to.length ? '' : 'Nobody is ticked.', action: { type: 'showShop', shop: id, to } };
}
// Every hidden line still on the shelf, shown in one change (#2140): the button's words, what is asked first, and the action. Null when there is none. A line taken off the shelf stays off.
export function revealAll(state, shop) {
  const hid = shelfLines(state, shop).filter((l) => l.hidden && !l.off), n = hid.length; if (!n) return null;
  const bare = hid.filter((l) => l.unseen).length, lines = n === 1 ? 'the 1 hidden line' : `all ${n} hidden lines`;
  return { n, words: `Show ${lines}…`, yes: n === 1 ? 'Yes, show it' : `Yes, show all ${n}`,
    asks: isShown(shop) ? `Show ${lines} of ${theShop(shop.name)}? Players who have been shown it see ${n === 1 ? 'it' : 'them'} at once.` : `Show ${lines} of ${theShop(shop.name)}? Nobody has been shown the shop yet: players see ${n === 1 ? 'it' : 'them'} when you show it.`,
    ...(bare ? { note: shop.kind === 'store' ? `${bare} of them ${bare === 1 ? 'has' : 'have'} no price: players are not told of ${bare === 1 ? 'it' : 'them'} until there is one.` : `${bare} of them ${bare === 1 ? 'has' : 'have'} none left: players are not told of ${bare === 1 ? 'it' : 'them'}.` } : {}),
    action: { type: 'shopEdit', shop: shop.id, reveal: 'all' } };
}
// ---------- where a shop is (Decision 4) ----------
// A store stands in one of the map's shop areas, a loot package lies at one of its objects (chests and the like first), and either may be nowhere. `now` is the id it has ('' for none);
// `lost` says it has one that is not on the map in play. `none`: what to do when there is nothing to choose from;
// `draw`: a button opens the map editor to do it.
export function placeTool(state, shop) {
  const store = shop.kind === 'store', map = state.map, now = (store ? shop.at?.area : shop.at?.object) ?? '', level = (id) => ((map?.levels?.length ?? 0) > 1 ? map.levels.find((l) => l.id === id)?.name ?? '' : '');
  const words = (name, ...more) => [name, ...more].filter(Boolean).join(', ');
  const sort = (o) => (Object.hasOwn(CONTENT.objects, o.def) ? CONTENT.objects[o.def].kind : null);
  const all = store ? (map?.areas ?? []).map((a) => ({ id: a.id, name: words(a.name, level(a.level)) }))
    : (map?.objects ?? []).filter((o) => sort(o) && sort(o) !== 'door').map((o) => ({ id: o.id, name: words(objectName(o), level(o.level), `at ${col(o.at)}`), first: ['chest', 'crate', 'pile'].includes(o.def) })).sort((a, b) => Number(b.first) - Number(a.first) || a.name.localeCompare(b.name));
  return { now, choices: all.map(({ id, name }) => ({ id, name })), lost: !!now && !all.some((x) => x.id === now), nowhere: store ? 'No place on the map' : 'No place: taken from anywhere',
    none: all.length ? '' : store ? 'This map has no shop areas. One is drawn in the map editor.' : 'This map has no objects to put it at.',
    ...(store && !all.length && map && !map.holding ? { draw: true } : {}) };
}
// Opens the map editor at its Shop area tool, by the screen's own two buttons ("Edit map", which also shuts the DM's panel, then the tool).
export function drawShopArea(doc) {
  doc.getElementById('dm-edit')?.click();
  doc.querySelector('#ed-tools [data-tool="shop"]')?.click();
}
export const placeAction = (state, shop, id) => button(state, 'Put it there', { type: 'shopEdit', shop: shop.id, set: { at: id ? (shop.kind === 'store' ? { area: id } : { object: id }) : null } });
// ---------- the shelf (Decision 4, `shopEdit`) ----------
// Every line of a shop as the DM edits it: its own first, the newest on top, then those of its lists. `off`: taken off the shelf (it can come back); `own`: a line of the shop itself,
// which alone can be hidden or removed for good. `price` and `qty` are this shop's own change to the line ('' for none), `price0` and `qty0` what holds without one.
export function shelfLines(state, shop) {
  const env = marketEnv(), m = marketOfShop(state, shop), store = shop.kind === 'store', seen = new Set(), mine = new Set((shop.lines ?? []).map((l) => l.id));
  const all = [...[...(shop.lines ?? [])].reverse(), ...(shop.lists ?? []).flatMap((id) => m?.lists?.find((l) => l.id === id)?.lines ?? [])];
  return all.filter((l) => !seen.has(l.id) && seen.add(l.id)).map((l) => {
    const ov = shop.overrides?.[l.id] ?? {}, price = store ? listPrice(l, shop, m, env) : null, plain = store ? listPrice(l, { ...shop, overrides: {} }, m, env) : null, left = ov.qty ?? l.qty;
    return { id: l.id, name: lineName(l), kind: kindOf(l, env), own: mine.has(l.id), off: ov.gone === true, hidden: l.hidden === true,
      price: ov.price !== undefined && price !== null ? formatCp(price) : '', price0: plain === null ? 'No price' : formatCp(plain), qty: ov.qty === undefined ? '' : String(ov.qty), qty0: l.qty === undefined ? 'No limit' : String(l.qty),
      says: [store ? (price === null ? 'no price' : formatCp(price)) : '', left === undefined ? 'no limit' : left > 0 ? `${left} left` : store ? 'sold out' : 'none left'].filter(Boolean).join(', '),
      ...(store && price === null ? { unseen: 'Players are not told of it until it has a price.' } : !store && left !== undefined && left <= 0 ? { unseen: 'Players are not told of it while there are none.' } : {}) };
  });
}
const NOTHING = { words: 'Save', why: 'Nothing is changed.', action: null };
const number = (t) => (String(t).trim() === '' ? NaN : Number(t));       // what is no number stays none, and the engine says what it wanted
const priceOf = (text) => typedPrice(text) ?? String(text).trim();
// A line's price and count, as typed: only what was typed is changed (a sale made meanwhile still counts), and an empty field gives the line back its own.
export function saveLine(state, shop, id, typed) {
  const row = shelfLines(state, shop).find((l) => l.id === id), ov = { ...shop.overrides?.[id] }, given = ['price', 'qty'].filter((k) => typed[k] !== undefined && String(typed[k]).trim() !== row?.[k]);
  if (!row || !given.length) return NOTHING;
  for (const k of given) { if (String(typed[k]).trim() === '') delete ov[k]; else ov[k] = k === 'price' ? priceOf(typed[k]) : number(typed[k]); }
  return button(state, 'Save', { type: 'shopEdit', shop: shop.id, override: { [id]: Object.keys(ov).length ? ov : null } });
}
// Taking a line off the shelf and bringing it back keep its price and count; one of the shop's own can then be removed for good.
export function shelfButton(state, shop, k, id) {
  const { gone: _g, ...ov } = shop.overrides?.[id] ?? {}, line = (shop.lines ?? []).find((l) => l.id === id), edit = { type: 'shopEdit', shop: shop.id };
  if (k === 'off') return button(state, 'Take it off the shelf', { ...edit, override: { [id]: { ...ov, gone: true } } });
  if (k === 'back') return button(state, 'Bring it back', { ...edit, override: { [id]: Object.keys(ov).length ? ov : null } });
  if (k === 'drop') return button(state, 'Remove it for good', { ...edit, remove: [id] });
  return button(state, line?.hidden ? 'Show it to players' : 'Hide it from players', { type: 'revealGoods', shop: shop.id, line: id, ...(line?.hidden ? {} : { hide: true }) });
}
// Whether this tap would put something before players at once, and so is asked about first: '' when nobody would see a change.
export function seenAtOnce(state, shop, k, id) {
  const row = shelfLines(state, shop).find((l) => l.id === id);
  return row && isShown(shop) && !row.unseen && ((k === 'flip' && row.hidden) || (k === 'back' && !row.hidden)) ? `Players who have been shown ${theShop(shop.name)} see ${row.name} at once.` : '';
}
// The pack's goods whose names hold every word typed, those that start with it first. What a spell made is nobody's to sell.
export function findGoods(text, most = 8) {
  const env = marketEnv(), t = String(text ?? '').trim().toLowerCase(), words = t.split(/\s+/); if (!t) return [];
  const priced = (table) => Object.values(table).filter((d) => d.cost);
  // A gear entry that is also a magic item (Potion of Healing) is found once, as the item.
  const all = [...priced(CONTENT.weapons), ...priced(CONTENT.armour), ...priced(CONTENT.gear).filter((d) => !Object.hasOwn(CONTENT.items, d.id)), ...Object.values(CONTENT.items).filter((d) => !env.item(d.id)?.noSale)];
  return all.filter((d) => words.every((w) => d.name.toLowerCase().includes(w))).sort((a, b) => Number(b.name.toLowerCase().startsWith(t)) - Number(a.name.toLowerCase().startsWith(t)) || a.name.localeCompare(b.name)).slice(0, most)
    .map((d) => { const v = unitValue({ item: d.id }, env), it = env.item(d.id); return { id: d.id, name: d.name, says: [kindWord(it.kind), v === null ? '' : `${formatCp(v)}${it.bundle ? ` for ${it.bundle}` : ''}`].filter(Boolean).join(', ') }; });
}
export const choicesFor = (item) => (item && Object.hasOwn(CONTENT.items, item) ? needs(CONTENT.items[item]) : []);
// A line's id is sent to whoever sees the line, so it says nothing: one made from the name, and numbered when taken, would tell of a hidden one.
export const newLineId = (rnd = Math.random) => `own-${Array.from({ length: 8 }, () => 'abcdefghijkmnpqrstuvwxyz'[Math.floor(rnd() * 24)]).join('')}`;
// The line of a market document or of a shop that a filled-in form means (`store`: it may have a price and be hidden; a package's line has a count).
export function lineFrom(f, store, id = newLineId()) {
  const has = (k) => f[k] !== undefined && String(f[k]).trim() !== '';
  const line = { id, ...(f.item ? { item: f.item } : { name: String(f.name ?? '').trim(), kind: f.kind || 'gear' }) };
  for (const n of f.item ? choicesFor(f.item) : []) if (has(n.key) && n.options.some(([o]) => o === f[n.key])) line[n.key === 'damageType' ? 'type' : n.key] = f[n.key];
  if (store && has('price')) { const p = priceOf(f.price); line.price = typeof p === 'number' ? `${p} CP` : p; }
  if (has('qty')) line.qty = number(f.qty); else if (!store) line.qty = 1;
  if (has('note')) line.note = String(f.note).trim();
  if (f.hide && store) line.hidden = true;
  return line;
}
// Adding a line: `f` is { item } of the pack or { name, kind } for a thing of its own, with the choices the item needs, price, qty, note, and `hide`: hidden in a store,
// off the shelf in a package (whose lines the engine hides in no other way).
export function addLine(state, shop, f, id = newLineId()) {
  const store = shop.kind === 'store', line = lineFrom(f, store, id);
  const words = f.hide ? 'Add it, hidden from players' : isShown(shop) ? 'Add it: players see it at once' : 'Add it', go = button(state, words, { type: 'shopEdit', shop: shop.id, add: [line], ...(f.hide && !store ? { override: { [id]: { gone: true } } } : {}) });
  go.why = go.why.replace(`${id}: `, '');       // the engine names the line by its id, which says nothing here
  return go;
}
// A package's coins: only the kinds typed are set, so what was taken meanwhile stays taken.
export function saveCoins(state, shop, typed) {
  const now = shop.coins ?? {}, given = COINS.filter((k) => typed[k] !== undefined && String(typed[k]).trim() !== String(now[k] ?? ''));
  return given.length ? button(state, 'Save', { type: 'shopEdit', shop: shop.id, coins: { ...now, ...Object.fromEntries(given.map((k) => [k, String(typed[k]).trim() === '' ? 0 : Number(typed[k])])) } }) : NOTHING;
}
// ---------- the shop's own settings ----------
const text = (v) => (v === null || v === undefined ? '' : String(v));
export function settingsOf(shop) {
  const buys = buysOf(shop.buys), hag = haggleOf(shop.haggle), f = (key, label, value, more = {}) => ({ key, label, value: text(value), ...more });
  return [f('name', 'Name', shop.name, { most: 60 }), f('blurb', 'What players read under the name', shop.blurb, { most: 300 }), f('notes', 'Your notes', shop.notes, { most: 300, hidden: true }),
    ...(shop.kind === 'store' ? [f('markup', 'Prices, percent of the list (a price you set yourself stays)', shop.markup ?? 100, { num: true }),
      f('buys.equipment', 'Pays for equipment, percent', buys.equipment, { num: true, ph: 'No offer' }), f('buys.trade', 'Pays for trade goods and valuables, percent', buys.trade, { num: true, ph: 'No offer' }), f('buys.magic', 'Pays for magic items, percent', buys.magic, { num: true, ph: 'No offer' }),
      f('haggle.dc', 'Haggling: DC', hag.dc, { num: true, hidden: true }), f('haggle.step', 'Haggling: percent off a step', hag.step, { num: true, hidden: true }), f('haggle.bonus', 'Haggling: percent off for good roleplaying', hag.bonus, { num: true, hidden: true })] : [])];
}
// What was typed of a shop's settings (or a store template's, markets.js) as the fields to set: only what differs.
export function settingsSet(shop, typed) {
  const set = {}, whole = { buys: buysOf(shop.buys), haggle: haggleOf(shop.haggle) };
  for (const f of settingsOf(shop)) {
    const v = typed[f.key]; if (v === undefined || String(v).trim() === f.value) continue;
    const [k, part] = f.key.split('.'), empty = String(v).trim() === '';
    if (part) set[k] = { ...(set[k] ?? whole[k]), [part]: empty && k === 'buys' ? null : number(v) };
    else set[k] = k === 'markup' ? number(v) : empty && k !== 'name' ? null : v;
  }
  return set;
}
export function saveSettings(state, shop, typed) {
  const set = settingsSet(shop, typed);
  return Object.keys(set).length ? button(state, 'Save', { type: 'shopEdit', shop: shop.id, set }) : NOTHING;
}
export const closeAsks = (row) => (row.pile && !row.empty ? `Close ${theShop(row.name)}? What is left goes back into the pile it came from. Undo brings the package back.`
  : `Close ${theShop(row.name)}? ${row.shown ? 'Players lose sight of it, and its' : 'Its'} shelf, prices and offers go. Undo brings it back.`);
// The piles of the map in play with something on them, each to be made a package of (docs/specs/shops.md, P8 part 2).
export const pileRows = (state) => (state?.map?.holding ? [] : state?.map?.objects ?? []).filter((o) => isPile(o) && pileContents(o).length).map((o) => {
  const names = pileContents(o).map(contentName);
  return { id: o.id, things: `${names.slice(0, 4).join(', ')}${names.length > 4 ? ` and ${names.length - 4} more` : ''}`, action: { type: 'openShop', kind: 'loot', pile: o.id } };
});

// ---------- the screen ----------
const FILE_MOST = 4 * 1024 * 1024;       // a file no market comes near is not read into the page; the engine and the table have their own, smaller limits
// `players()`: those at the table; `open(id)`: the storefront of a shop.
// `mine`: the markets of this device, { docs() , brought(id) }: read afresh when they are asked for, and told when one is sent to the game.
export function initShopsDM({ mount, act, state, isDM, players, open, mine = null }) {
  let ed = null;       // the shop being edited: { id, tab, line: the one open, adding, pick: { item } or { own }, sure: { k, id }, f: what is typed and not sent yet, by field, bad: { at, words } }
  let sureAll = null;       // { id, at }: "show all the hidden lines" asked about, and where on the card: 'show', 'card' or 'shelf'
  let ask = null, picks = new Set(), typed = '', said = null, wait = null, sent = 0, answered = true, turn = 0, look = null, kept = null;       // ask: { kind: 'show' | 'close' | 'remove', id }
  mount.innerHTML = `<h3>Shops</h3><div id="sd-body"></div><input type="file" id="sd-file" accept=".json,application/json" aria-label="Market file" hidden>`;
  const body = mount.querySelector('#sd-body'), file = mount.querySelector('#sd-file');
  const btn = (k, words, { id = '', cls = '', off = false, more = '' } = {}) => `<button type="button" data-sd="${k}"${id !== '' ? ` data-id="${esc(id)}"` : ''}${cls ? ` class="${cls}"` : ''}${off ? ' disabled' : ''}${more}>${esc(words)}</button>`;

  // The one control that shows everything hidden (`revealAll`), or the question it asks first, where it was tapped.
  function offer(r, at) {
    const all = revealAll(state(), shopsOf(state()).find((x) => x.id === r.id)); if (!all) return '';
    if (sureAll?.id !== r.id || sureAll.at !== at) return `<div class="row">${btn('reveal', all.words, { id: r.id, cls: r.empty ? 'sd-go' : '', more: ` data-at="${at}"` })}</div>`;
    return `<div class="sd-ask sd-all" role="alertdialog" aria-label="Show every hidden line?"><p>${esc(all.asks)}</p>${all.note ? `<p class="note">${esc(all.note)}</p>` : ''}<div class="row">${btn('revealYes', all.yes, { id: r.id, cls: 'sd-go' })}${btn('revealNo', 'Not yet')}</div></div>`;
  }
  function shopCard(r, ps, fight) {
    const on = (k) => (k === 'edit' ? ed?.id === r.id : ask?.kind === k && ask.id === r.id), there = [...ps, ...[...picks].filter((u) => !ps.some((p) => p.id === u)).map((id) => ({ id, name: 'Someone not at the table' }))], go = on('show') ? showPicked(r.id, picks, ps) : null;
    return `<li class="sd-shop${r.shown ? '' : ' hid'}" data-shop-row="${esc(r.id)}"><p class="sd-head"><b tabindex="-1">${esc(r.name)}</b> <small>${r.kind}</small> <em class="${r.shown ? 'sd-on' : 'sh-tag'}">${esc(r.who)}</em></p>
      ${r.place ? `<p class="note">${esc(r.place)}</p>` : ''}
      <div class="row">${btn('look', 'Look', { id: r.id, off: fight })}${btn('show', 'Show to…', { id: r.id, more: ` aria-expanded="${on('show')}"` })}${r.shown ? btn('hide', 'Hide', { id: r.id }) : ''}${btn('edit', on('edit') ? 'Done' : 'Edit', { id: r.id, more: ` aria-expanded="${on('edit')}"` })}${btn('close', 'Close…', { id: r.id, more: ` aria-expanded="${on('close')}"` })}</div>
      ${!go && r.shown && r.empty && !on('edit') ? `<p class="sd-bad">Players see an empty shelf.</p>${offer(r, 'card')}` : ''}
      ${go ? `<div class="sd-ask" role="group" aria-label="Who sees ${esc(theShop(r.name))}"><p${r.empty ? ' class="sd-bad"' : ''}>${esc(r.sees)}</p>${offer(r, 'show')}
        <div class="row">${btn('all', 'Show to everyone', { id: r.id, cls: r.empty ? '' : 'sd-go' })}</div>
        ${there.length ? `<div class="sd-who">${there.map((p) => `<label><input type="checkbox" data-pick="${esc(p.id)}"${picks.has(p.id) ? ' checked' : ''}> ${esc(p.name)}</label>`).join('')}</div><div class="row">${btn('picked', go.words, { id: r.id, off: !!go.why })}</div>` : '<p class="note">No players are at the table yet. Shown to everyone, it is there for each who sits down.</p>'}</div>` : ''}
      ${on('close') ? `<div class="sd-ask" role="alertdialog" aria-label="Close it?"><p>${esc(closeAsks(r))}</p><div class="row">${btn('closeYes', 'Yes, close it', { id: r.id, cls: 'leave' })}${btn('no', 'Keep it')}</div></div>` : ''}${on('edit') ? editor(r) : ''}</li>`;
  }
  // The Edit panel. What is typed is kept in `ed.f` until it is sent, so an update from the table never takes it away.
  const bad = (at) => (ed.bad?.at === at ? `<p class="sd-bad" role="alert">${esc(ed.bad.words)}</p>` : '');
  function editor(r) {
    const s = state(), shop = shopsOf(s).find((x) => x.id === r.id);
    return `<div class="sd-edit" role="group" aria-label="Edit ${esc(theShop(r.name))}"><div class="row sd-tabs">${[['shelf', shop.kind === 'store' ? 'Shelf' : 'Contents'], ['place', 'Place'], ['set', 'Details']].map(([t, w]) => btn('tab', w, { id: t, more: ` aria-pressed="${ed.tab === t}"` })).join('')}</div>
      ${ed.tab === 'place' ? placeForm(s, shop) : ed.tab === 'set' ? setForm(shop) : shelfForm(s, shop)}</div>`;
  }
  const field = (key, label, { value = '', ph = '', num = false, most = 0, hidden = false } = {}) => `<label class="sd-f${most >= 120 ? ' wide' : ''}"><span>${esc(label)}${hidden ? ' <em class="sh-tag">Hidden from players</em>' : ''}</span><input data-f="${esc(key)}" autocomplete="off"${num ? ' inputmode="numeric"' : ''}${most ? ` maxlength="${most}"` : ''}${ph ? ` placeholder="${esc(ph)}"` : ''} value="${esc(ed.f[key] ?? value)}"></label>`;
  const select = (key, label, options) => `<label class="sd-f"><span>${esc(label)}</span><select data-f="${esc(key)}">${options.map(([v, w]) => `<option value="${esc(v)}"${(ed.f[key] ?? '') === v ? ' selected' : ''}>${esc(w)}</option>`).join('')}</select></label>`;
  const setForm = (shop) => `<div data-form><div class="sd-grid">${settingsOf(shop).map((f) => field(`set:${f.key}`, f.label, f)).join('')}</div>${bad('set')}<div class="row">${btn('set', 'Save', { cls: 'sd-go' })}</div></div>`;
  const sure = (s, shop, id) => (ed.sure?.id === id && seenAtOnce(s, shop, ed.sure.k, id) ? `<div class="sd-ask" role="alertdialog" aria-label="Show it to players?"><p>${esc(seenAtOnce(s, shop, ed.sure.k, id))}</p><div class="row">${btn('sure', 'Yes, show it', { cls: 'sd-go' })}${btn('no', 'Not yet')}</div></div>` : '');
  function shelfForm(s, shop) {
    const all = shelfLines(s, shop), on = all.filter((l) => !l.off), off = all.filter((l) => l.off), store = shop.kind === 'store';
    const line = (l) => {
      const at = ed.line === l.id;
      return `<li class="sd-line${l.hidden ? ' hid' : ''}" data-row="${esc(l.id)}" data-name="${esc(l.name)}" data-kind="${esc(l.kind)}"><button type="button" class="sd-what" data-sd="line" data-id="${esc(l.id)}" aria-expanded="${at}"><b>${esc(l.name)}</b> <small>${esc(l.says)}</small>${l.hidden ? ' <em class="sh-tag">Hidden from players</em>' : ''}</button>
        ${at ? `<div data-form>${l.unseen ? `<p class="note">${esc(l.unseen)}</p>` : ''}<div class="sd-grid">${store ? field('line:price', 'Price', { value: l.price, ph: l.price0 }) : ''}${field('line:qty', 'How many', { value: l.qty, ph: l.qty0, num: true })}</div><p class="note">Empty: as it came${store ? ` (${esc(l.price0)}; ${esc(l.qty0.toLowerCase())})` : ` (${esc(l.qty0)})`}.</p>${bad('line')}
        <div class="row">${btn('save', 'Save', { cls: 'sd-go' })}${store && l.own ? btn('flip', l.hidden ? 'Show it to players' : 'Hide it from players', { id: l.id }) : ''}${btn('off', 'Take it off the shelf', { id: l.id })}</div>${sure(s, shop, l.id)}</div>` : ''}</li>`;
    };
    return `${store ? '' : `<div data-form><div class="sd-grid sd-coins">${[...COINS].reverse().map((k) => field(`coin:${k}`, k.toUpperCase(), { value: text(shop.coins?.[k]), ph: '0', num: true })).join('')}</div>${bad('coins')}<div class="row">${btn('coins', 'Save the coins', { cls: 'sd-go' })}</div></div>`}
      <div class="row">${btn('adding', ed.adding ? 'Stop adding' : 'Add something…', { more: ` aria-expanded="${!!ed.adding}"` })}</div>${offer({ id: shop.id }, 'shelf')}${ed.adding ? addForm(s, shop) : ''}
      ${findable(on) ? field('find', `Find among ${on.length}`) : ''}<ul class="sd-lines">${on.map(line).join('') || '<li class="note">Nothing here yet.</li>'}</ul>
      ${off.length ? `<p class="sd-of">Taken off <em class="sh-tag">Hidden from players</em></p><ul class="sd-lines">${off.map((l) => `<li class="sd-line hid" data-off="${esc(l.id)}"><p class="sd-head"><b>${esc(l.name)}</b> <small>${esc(l.says)}</small></p><div class="row">${btn('back', 'Bring it back', { id: l.id })}${l.own ? btn('drop', 'Remove it for good', { id: l.id }) : ''}</div>${sure(s, shop, l.id)}${ed.bad?.id === l.id ? bad('off') : ''}</li>`).join('')}</ul>` : ''}`;
  }
  // Adding: a name typed, one of the pack's goods picked under it (or the name kept as a thing of its own), then what that needs.
  const goods = () => { const t = (ed.f['add:q'] ?? '').trim(); return t ? `${findGoods(t).map((g) => btn('pick', `${g.name}: ${g.says}`, { id: g.id })).join('')}${btn('pick', `"${t}", a thing of its own`)}` : ''; };
  const addTyped = (shop) => ({ ...Object.fromEntries(Object.entries(ed.f).filter(([k]) => k.startsWith('add:')).map(([k, v]) => [k.slice(4), v])), hide: ed.f['add:hide'] ?? isShown(shop), ...(ed.pick?.item ? { item: ed.pick.item } : { name: ed.f['add:q'] }) });
  function addForm(s, shop) {
    const store = shop.kind === 'store', f = addTyped(shop), item = ed.pick?.item, open = item ? choicesFor(item).some((n) => n.key !== 'damageType' && !f[n.key]) : false, v = item && !open ? unitValue({ item, ...(f.base ? { base: f.base } : {}), ...(f.spell ? { spell: f.spell } : {}) }, marketEnv()) : null;
    return `<div class="sd-add" data-form>${field('add:q', 'What is it?', { most: 60, ph: 'Longsword, Potion, Old map' })}
      ${!ed.pick ? `<div class="sd-goods" id="sd-goods">${goods()}</div>` : `<div class="sd-grid">${item ? choicesFor(item).map((n) => select(`add:${n.key}`, n.label, [['', 'Choose…'], ...n.options])).join('') : select('add:kind', 'Kind', LINE_KINDS.map((k) => [k, kindWord(k)]))}
        ${store ? field('add:price', 'Price', { ph: item ? (v === null ? 'By what it is' : formatCp(Math.max(1, Math.ceil((v * (shop.markup ?? 100)) / 100)))) : '5 GP' }) : ''}${field('add:qty', 'How many', { ph: store ? 'No limit' : '1', num: true })}${field('add:note', 'A line about it', { most: 120 })}</div>
        <label class="sd-tick"><input type="checkbox" data-f="add:hide"${f.hide ? ' checked' : ''}> ${store ? 'Hidden from players for now' : 'Kept off the shelf for now: hidden from players'}</label>
        ${bad('add')}<div class="row">${btn('add', f.hide ? 'Add it, hidden from players' : isShown(shop) ? 'Add it: players see it at once' : 'Add it', { cls: 'sd-go' })}</div>`}</div>`;
  }
  const filter = () => { const t = ed?.f.find ?? ''; for (const li of body.querySelectorAll('[data-row]')) li.hidden = !wanted({ name: li.dataset.name, kind: li.dataset.kind }, { text: t }); };
  function placeForm(s, shop) {
    const t = placeTool(s, shop), at = ed.f.at ?? t.now;
    const draw = t.draw ? `<div class="row">${btn('draw', 'Open the map editor', { cls: 'sd-go' })}</div>` : '';
    if (t.none && !t.now) return `<p class="note">${esc(t.none)}</p>${draw}`;
    return `<label class="sd-f"><span>Where it is</span><select data-f="at"><option value="">${esc(t.nowhere)}</option>${t.lost ? `<option value="${esc(t.now)}"${at === t.now ? ' selected' : ''}>A place that is not on this map</option>` : ''}${t.choices.map((c) => `<option value="${esc(c.id)}"${c.id === at ? ' selected' : ''}>${esc(c.name)}</option>`).join('')}</select></label>
      ${t.none ? `<p class="note">${esc(t.none)}</p>` : ''}${draw}${at !== t.now ? `<div class="row">${btn('place', at ? 'Put it there' : 'Take it off the map', { cls: 'sd-go' })}</div>` : ''}${bad('place')}`;
  }
  const market = (m) => `<li class="sd-market"><p class="sd-head"><b>${esc(m.name)}</b> <small>version ${esc(m.version)}, ${esc(m.holds)}</small></p>
      ${[['stores', 'Open a store'], ['loot', 'Open a loot package']].map(([k, w]) => (m[k].length ? `<p class="sd-of">${w}</p><div class="row">${m[k].map((t) => btn('open', t.name, { more: ` data-act="${esc(JSON.stringify(t.action))}"` })).join('')}</div>` : '')).join('')}
      <div class="row">${btn('remove', 'Remove this market…', { id: m.id, off: !!m.remove.why, more: ` aria-expanded="${ask?.kind === 'remove' && ask.id === m.id}"` })}</div>${m.remove.why ? `<p class="note">${esc(m.remove.why)}</p>` : ''}
      ${ask?.kind === 'remove' && ask.id === m.id ? `<div class="sd-ask" role="alertdialog" aria-label="Remove it?"><p>Take ${esc(m.name)} out of the game? Your file stays as it is.</p><div class="row">${btn('removeYes', 'Yes, remove it', { id: m.id, cls: 'leave' })}${btn('no', 'Keep it')}</div></div>` : ''}</li>`;

  let last = '';
  function draw(force = false) {
    const s = state(); if (!s || !isDM()) return;
    if (ask && !(ask.kind === 'remove' ? marketsOf(s) : shopsOf(s)).some((x) => x.id === ask.id)) ask = null;
    if (ed && !shopsOf(s).some((x) => x.id === ed.id)) ed = null;
    const ps = players(), fight = !!s.encounter;
    const sig = JSON.stringify([shopsOf(s), marketsOf(s).map((m) => [m.id, m.hash]), ps, fight, s.map?.areas, pileRows(s), !!s.map?.holding, !!s.scene?.open, ed && shopsOf(s).find((x) => x.id === ed.id).kind === 'loot' ? s.map?.objects : 0]);
    if (!force && sig === last) return;
    last = sig;
    const rows = shopRows(s, ps), ms = marketRows(s), piles = pileRows(s);
    const html = `${said ? `<div class="sd-said${said.bad ? ' bad' : ''}" role="status"><p><b>${esc(said.words)}</b></p>${said.list ? `<ul>${said.list.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>` : ''}</div>` : ''}
      ${wait ? `<div class="sd-ask" role="alertdialog" aria-label="Replace the market?"><p>${esc(wait.sure)}</p><div class="row">${btn('replace', 'Replace it', { cls: 'sd-go' })}${btn('no', 'Leave it as it is')}</div></div>` : ''}
      ${rows.length ? `${fight ? '<p class="note">The storefront is shut while a fight goes on.</p>' : ''}<ul class="sd-list">${rows.map((r) => shopCard(r, ps, fight)).join('')}</ul>` : '<p class="note">No shop is open. A shop you open is hidden from players until you show it.</p>'}
      ${piles.length ? `<h4>Lying on the ground</h4><ul class="sd-list">${piles.map((p) => `<li class="sd-market"><p class="sd-head"><b>A pile</b> <small>${esc(p.things)}</small></p><div class="row">${btn('open', 'Make a package of this', { more: ` data-act="${esc(JSON.stringify(p.action))}"` })}</div></li>`).join('')}</ul>` : ''}
      <h4>Open a shop</h4>
      <label class="sd-name">Name <input id="sd-name" maxlength="60" autocomplete="off" placeholder="${ms.length ? 'Leave empty for the market\'s own name' : 'The Outfitter'}" value="${esc(typed)}"></label>
      <ul class="sd-list">${ms.map(market).join('')}<li class="sd-market"><p class="sd-head"><b>From nothing</b> <small>needs a name</small></p><div class="row">${btn('open', 'Empty store', { more: ` data-act="${esc('{"type":"openShop","kind":"store"}')}"` })}${btn('open', 'Empty loot package', { more: ` data-act="${esc('{"type":"openShop","kind":"loot"}')}"` })}</div></li></ul>
      <div class="row">${mine ? btn('mine', 'From My markets…', { cls: ms.length ? '' : 'sd-go', more: ` aria-expanded="${!!kept}"` }) : ''}${btn('import', 'Import a market from a file…', { cls: ms.length || mine ? '' : 'sd-go' })}</div>
      ${kept ? `<div class="sd-ask" id="sd-mine" role="group" aria-label="My markets">${kept.length ? mineRows(s, kept).map((r) => `<div class="row">${btn('bring', r.words, { id: r.id, off: !!r.why })}</div>${r.why ? `<p class="note">${esc(r.why)}</p>` : ''}`).join('') : '<p>No market is kept on this device. Make one from the start page: Prep, then My markets.</p>'}</div>` : ''}`;
    const f = body.contains(document.activeElement) ? document.activeElement : null, caret = f?.matches('input:not([type=checkbox])') ? f.selectionStart : null;
    const sel = f?.id ? `#${f.id}` : f?.dataset.f ? `[data-f="${CSS.escape(f.dataset.f)}"]` : f?.dataset.pick ? `[data-pick="${CSS.escape(f.dataset.pick)}"]` : f?.dataset.act ? `[data-act="${CSS.escape(f.dataset.act)}"]` : f?.dataset.sd ? `[data-sd="${f.dataset.sd}"]${f.dataset.id ? `[data-id="${CSS.escape(f.dataset.id)}"]` : ''}` : null;
    body.innerHTML = html; filter();
    const back = sel && body.querySelector(sel);
    if (back && !back.disabled) { back.focus({ preventScroll: true }); if (caret !== null) back.setSelectionRange(caret, caret); }
    if (look) { const li = body.querySelector(`[data-shop-row="${CSS.escape(look)}"]`); look = null; if (li?.getClientRects().length) { li.scrollIntoView({ block: 'nearest' }); li.querySelector('b').focus({ preventScroll: true }); } }
  }
  const send = (action) => { const was = [sent, answered]; sent = Date.now(); answered = false; if (act(action)) return true; [sent, answered] = was; return false; };       // marked before it goes: a game in this tab answers inside `act`
  const say = (words, bad = false, list = null) => { said = { words, bad, list }; };
  const top = () => body.querySelector('.sd-said, .sd-ask')?.scrollIntoView({ block: 'nearest' });

  const forget = (what) => { for (const k of Object.keys(ed.f)) if (k === what || k.startsWith(`${what}:`)) delete ed.f[k]; };
  const typedFor = (what) => Object.fromEntries(Object.entries(ed.f).filter(([k]) => k.startsWith(`${what}:`)).map(([k, v]) => [k.slice(what.length + 1), v]));
  // What only turns a page of the Edit panel, and sends nothing.
  function turnTo(k, id) {
    ed.bad = null; ed.sure = null; sent = Date.now(); answered = true;
    if (k === 'tab') ed.tab = id;
    else if (k === 'line') { ed.line = ed.line === id ? null : id; forget('line'); }
    else if (k === 'adding') { ed.adding = !ed.adding; ed.pick = null; ed.line = null; forget('add'); forget('line'); }
    // What was chosen for the goods picked before is not this one's.
    else { for (const f of ['base', 'spell', 'damageType', 'kind']) delete ed.f[`add:${f}`]; ed.pick = id ? { item: id } : { own: true };  if (id) ed.f['add:q'] = findGoods(ed.f['add:q']).find((g) => g.id === id)?.name ?? ed.f['add:q']; }
  }
  // Sends one change to the shop being edited, or says beside its button why the engine would not take it; what was typed for it is let go when it is sent.
  function change(k, id) {
    const s = state(), shop = shopsOf(s).find((x) => x.id === ed.id), told = k === 'sure' ? ed.sure : null; if (!shop) return false;
    if (told) ({ k, id } = told);
    else if (['flip', 'back'].includes(k) && seenAtOnce(s, shop, k, id)) { ed.sure = { k, id }; ed.bad = null; return true; }
    const make = { place: () => [placeAction(s, shop, ed.f.at), 'at'], save: () => [saveLine(s, shop, ed.line, typedFor('line')), 'line'], add: () => [addLine(s, shop, addTyped(shop)), 'add'], coins: () => [saveCoins(s, shop, typedFor('coin')), 'coin'], set: () => [saveSettings(s, shop, typedFor('set')), 'set'],
      ...Object.fromEntries(['flip', 'off', 'back', 'drop'].map((x) => [x, () => [shelfButton(s, shop, x, id)]])) }[k];
    if (!make) return false;
    const [go, typedIn] = make(); ed.bad = go.why ? { at: ['save', 'flip', 'off'].includes(k) ? 'line' : ['back', 'drop'].includes(k) ? 'off' : k, id, words: go.why } : null; ed.sure = null;
    if (go.why || !send(go.action)) return true;
    if (typedIn) forget(typedIn);
    if (k === 'add') ed.pick = null; else if (k === 'off') ed.line = null;
    return true;
  }
  body.addEventListener('click', (ev) => {
    const b = ev.target.closest('[data-sd]'); if (!b || b.disabled) return;
    // Every tap here may move what is under the finger, so the second half of a double tap does nothing, whatever it lands on.
    if (sameTap(Date.now(), sent, answered)) return;
    const k = b.dataset.sd, id = b.dataset.id;
    if (!k.startsWith('reveal')) sureAll = null;       // a tap on anything else drops the question
    if (k === 'look') return open(id);
    if (k === 'import') { file.click(); return; }
    if (k === 'draw') return drawShopArea(document);
    if (k === 'mine') { kept = kept ? null : mine.docs(); sent = Date.now(); answered = true; draw(true); if (kept) body.querySelector('#sd-mine').scrollIntoView({ block: 'nearest' }); return; }
    if (k === 'bring') { const d = kept?.find((x) => x.id === id); if (d) take(readMarket(state(), JSON.stringify(d)), d.name, d.id); return; }
    if (k === 'open') {
      const go = openAction(state(), JSON.parse(b.dataset.act), typed);
      if (go.why) say(go.why, true); else if (send(go.action)) { if (!go.action.pile) typed = ''; said = null; } else return;
    } else if (k === 'show' || k === 'close' || k === 'remove') {
      const same = ask?.kind === k && ask.id === id, shop = shopsOf(state()).find((x) => x.id === id);
      ask = same ? null : { kind: k, id }; sent = Date.now(); answered = true;
      if (k === 'show') picks = new Set(Array.isArray(shop?.shown) ? shop.shown : []);
    } else if (k === 'reveal' || k === 'revealNo') { sureAll = k === 'reveal' ? { id, at: b.dataset.at } : null; sent = Date.now(); answered = true; }
    else if (k === 'revealYes') {
      const shop = shopsOf(state()).find((x) => x.id === id), all = shop && revealAll(state(), shop);
      if (!all || !send(all.action)) return;
      sureAll = null; said = null;
    } else if (k === 'edit') { ed = ed?.id === id ? null : { id, tab: 'shelf', f: {} }; ask = null; sent = Date.now(); answered = true; }
    else if (ed && ['tab', 'line', 'adding', 'pick'].includes(k)) turnTo(k, id);
    else if (ed && change(k, id)) { /* a change to the shop being edited */ }
    else if (k === 'no') { ask = null; wait = null; if (ed) ed.sure = null; }
    else {
      const action = k === 'all' ? showAll(id) : k === 'hide' ? hideAll(id) : k === 'picked' ? showPicked(id, picks, players()).action : k === 'closeYes' ? { type: 'closeShop', shop: id } : k === 'removeYes' ? { type: 'market', remove: id } : k === 'replace' ? wait?.action : null;
      if (!action || !send(action)) return;
      if (k === 'replace' && wait.id) { mine.brought(wait.id); kept = null; }
      ask = null; wait = null; said = null;
    }
    draw(true);
    if (said?.bad) top();
    else (body.querySelector('.sd-all') ?? body.querySelector('.sd-ask'))?.scrollIntoView({ block: 'nearest' });
  });
  body.addEventListener('change', (ev) => { const p = ev.target.dataset.pick; const key = ed && ev.target.dataset.f; if (key && ev.target.matches('select, [type=checkbox]')) { ed.f[key] = ev.target.matches('select') ? ev.target.value : ev.target.checked; ed.bad = null; draw(true); } if (!p) return; if (ev.target.checked) picks.add(p); else picks.delete(p); draw(true); });
  body.addEventListener('input', (ev) => { if (ev.target.id === 'sd-name') typed = ev.target.value;
    const key = ed && ev.target.matches('input:not([type=checkbox])') && ev.target.dataset.f; if (!key) return;
    ed.f[key] = ev.target.value;
    if (key === 'find') filter();       // no redraw while a word is being typed
    else if (key === 'add:q' && ed.pick?.item) { ed.pick = null; draw(true); } else if (key === 'add:q' && !ed.pick) body.querySelector('#sd-goods').innerHTML = goods(); });
  body.addEventListener('keydown', (ev) => { if (ev.key === 'Enter' && !ev.isComposing && ev.target.matches('input[data-f]:not([type=checkbox])')) ev.target.closest('[data-form]')?.querySelector('.sd-go')?.click(); });
  file.addEventListener('change', async () => {
    const f = file.files[0], mine = ++turn; file.value = ''; if (!f) return;
    let r; try { r = f.size > FILE_MOST ? { problems: ['That file is too large to be a market.'] } : await f.text(); } catch { r = { problems: ['The file could not be read.'] }; }
    if (mine !== turn || !isDM() || !state()) return;       // another file, or another table, since
    if (typeof r === 'string') r = readMarket(state(), r);
    take(r, f.name);
  });
  // A market read, from a file or from My markets: sent, or asked about first, or its problems listed.
  function take(r, name, id = null) {
    said = null; wait = null; ask = null;
    if (r.problems) say(`${name} was not imported.`, true, r.problems);
    else if (r.sure) wait = { ...r, id };
    else if (!send(r.action)) say(`${name} was not sent. Choose it again.`, true);
    else if (id) { mine.brought(id); kept = null; }
    draw(true); top();
  }
  // After every update, with its events, before `sync`.
  function events(evs) {
    if (!isDM()) return;
    for (const ev of evs ?? []) {
      if (['market', 'shopOpened', 'shopShown', 'shopHidden', 'shopEdited', 'shopChanged', 'goodsRevealed', 'shopClosed'].includes(ev.type)) answered = true;
      if (ev.type === 'shopOpened') look = ev.shop;
      if (ev.type === 'market') { say(ev.removed ? `${ev.name} is taken out of the game.` : `${ev.name} is in the game${ev.replaced ? `, version ${ev.version} in place of ${ev.replaced}` : ''}. Players are told nothing of it.`); last = ''; }
    }
  }
  function reset() { turn++; sureAll = null; ask = null; ed = null; wait = null; said = null; typed = ''; look = null; kept = null; picks = new Set(); answered = true; last = ''; body.innerHTML = ''; }
  return { events, sync: () => draw(), reset };
}
