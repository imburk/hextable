// My markets (docs/specs/shops.md, Decisions 1, 2 and 8, stage P7; #2134): the DM's market documents, made and kept on this device, with or without a game. The start page's list
// (new, open, rename, copy, export, import, delete) and the editor: lists of goods, stores, loot packages, and a preview in the storefront's own cards.
// The top half is pure (no page) and tested in Node: every edit takes a document and gives a new one. Nothing here decides a rule: `lintMarket` says what is wrong, `market.js` what a
// thing costs, and the preview is made by the function that makes a player's shop. `initMarkets` at the foot draws it.
import { escStrict as esc } from './esc.js';
import { lineName, marketEnv } from './shared/engine.js';
import { CONTENT } from './shared/content/index.js';
import { COINS, LINE_KINDS, MARKET_FORMAT, MARKET_LIMITS, MARKET_V, formatCp, kindOf, lintMarket, listPrice, migrateMarket, parsePrice, unitValue } from './shared/market.js';
import { choicesFor, findGoods, lineFrom, newLineId, settingsOf, settingsSet } from './shops-dm.js';
import { cardOf, dmShop, findable, icon, kindWord, lootRows, rowsOf, sameTap, typedPrice, wanted } from './shop.js';
import { startBar } from './startflow.js';

export const KEY = 'hextable.markets';          // the list, in localStorage: [{ doc, out? }], `out`: this version has left the device (a file, or a game)
export const FILE_EXT = '.hextable-market.json';
export const LIMITS = { saved: 20, fileBytes: 2 * 1024 * 1024 };       // a file: 128 KB of lines and 1 MB of pictures, which take a third more as text
const isRec = (x) => !!x && typeof x === 'object' && !Array.isArray(x);
const count = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const capital = (t) => t.charAt(0).toUpperCase() + t.slice(1);
const freshId = (what) => newLineId().replace('own', what);

// ---------- a document ----------
export const newMarket = (name = 'New market', id = freshId('market')) => ({ format: MARKET_FORMAT, v: MARKET_V, id, name, version: 1,
  lists: [{ id: 'goods', name: 'Goods', lines: [] }], stores: [{ id: 'store', name: 'The shop', lists: ['goods'] }], loot: [] });
export const holds = (doc) => [count(doc.stores.length, 'store'), count(doc.lists.reduce((n, l) => n + l.lines.length, 0), 'line of goods', 'lines of goods'), ...(doc.loot.length ? [count(doc.loot.length, 'loot package')] : [])].join(', ');
export const fileName = (doc) => `${String(doc.name).trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'market'}${FILE_EXT}`;
export const fileText = (doc) => JSON.stringify(doc, null, 1);
// Whether the editor can open it: records where it reads records. What is wrong within them is the linter's to say, beside the thing.
export function openable(doc) {
  const has = (list, more = () => true) => Array.isArray(list) && list.every((x) => isRec(x) && typeof x.id === 'string' && more(x)) && new Set(list.map((x) => x.id)).size === list.length;
  return isRec(doc) && doc.format === MARKET_FORMAT && doc.v === MARKET_V && typeof doc.id === 'string' && typeof doc.name === 'string' && Number.isSafeInteger(doc.version)
    && has(doc.lists, (l) => has(l.lines)) && has(doc.stores, (s) => (s.special === undefined || has(s.special)) && (s.lists === undefined || Array.isArray(s.lists))) && has(doc.loot, (p) => p.lines === undefined || has(p.lines));
}
// The text of a file the DM chose: { doc } or { problems }, every sentence of the linter. Goods this device does not know (a homebrew pack's, which only a game holds) do not
// refuse it: the editor says so beside each, and the game checks them against its own packs.
export function readFile(text) {
  if (new TextEncoder().encode(String(text)).length > LIMITS.fileBytes) return { problems: ['That file is too large to be a market.'] };
  let doc; try { doc = migrateMarket(JSON.parse(String(text).replace(/^\uFEFF/, ''))); } catch { return { problems: ['That file is not a market: it is not JSON.'] }; }
  const problems = lintMarket(doc);
  return problems.length ? { problems } : openable(doc) ? { doc } : { problems: ['That file could not be read as a market.'] };
}

// ---------- the list on this device: each gives { ok, list } or { ok: false, error }, and changes nothing it was given ----------
const GONE = { ok: false, error: 'That market is not in the list any more.' };
const at = (list, id) => list.find((e) => e.doc.id === id);
const swap = (list, e, next) => ({ ok: true, list: list.map((x) => (x === e ? next : x)) });
export const fullWords = `My markets holds ${LIMITS.saved}. Delete one first.`;
export function addMarket(list, doc, out = false) {
  if (at(list, doc.id)) return { ok: false, had: true, error: `${at(list, doc.id).doc.name} is already in My markets.` };
  return list.length >= LIMITS.saved ? { ok: false, error: fullWords } : { ok: true, list: [...list, { doc, ...(out ? { out: true } : {}) }] };
}
// Keeps an edited document. A version that has left the device is not changed under its number: the edit makes the next one, so a game always takes it as newer.
export function putMarket(list, doc) {
  const e = at(list, doc.id);
  if (!e) return addMarket(list, doc);
  const next = { ...doc, version: e.doc.version };
  if (JSON.stringify(next) === JSON.stringify(e.doc)) return { ok: true, list };
  return swap(list, e, { doc: e.out ? { ...next, version: e.doc.version + 1 } : next });
}
export const replaceMarket = (list, doc) => { const e = at(list, doc.id); return e ? swap(list, e, { doc, out: true }) : addMarket(list, doc, true); };
export function renameMarket(list, id, name) {
  const e = at(list, id), n = String(name ?? '').trim(); if (!e) return GONE;
  const doc = { ...e.doc, name: n }, bad = lintMarket(doc).find((x) => x.startsWith('name: '));
  return bad ? { ok: false, error: bad.slice(6) } : putMarket(list, doc);
}
export function copyMarket(list, doc, id = freshId('market')) {
  const end = ' (copy)', name = `${doc.name.slice(0, MARKET_LIMITS.name - end.length)}${end}`;
  return addMarket(list, { ...structuredClone(doc), id, name, version: 1 });
}
export const removeMarket = (list, id) => ({ ok: true, list: list.filter((e) => e.doc.id !== id) });
export const leftDevice = (list, id) => { const e = at(list, id); return e ? swap(list, e, { ...e, out: true }) : GONE; };

// ---------- storage: every access may be empty or throw ----------
// { list, lost, error }: `lost` are the entries that could not be read; they are not shown, and are written back as they were, so a save loses nobody's work.
export function loadMarkets(storage) {
  const none = (error) => ({ list: [], lost: [], error }); let raw, all;
  try { raw = (storage ?? globalThis.localStorage).getItem(KEY); } catch { return none('This browser would not let the page read its saved markets. Export and Import still work.'); }
  if (raw === null || raw === undefined) return none('');
  try { all = JSON.parse(raw); } catch { all = null; }
  if (!Array.isArray(all)) return none('The saved markets could not be read, so the list is shown empty. It is left as it was until you save something.');
  const list = [], lost = [];
  for (const e of all) { const doc = migrateMarket(e?.doc); if (openable(doc) && !at(list, doc.id)) list.push({ doc, ...(e.out === true ? { out: true } : {}) }); else lost.push(e); }
  return { list, lost, error: lost.length ? `${count(lost.length, 'saved market')} could not be read and ${lost.length === 1 ? 'is' : 'are'} not shown.` : '' };
}
export function saveMarkets(list, lost = [], storage) {
  try { (storage ?? globalThis.localStorage).setItem(KEY, JSON.stringify([...list, ...lost])); return { ok: true }; }
  catch { return { ok: false, error: 'This browser would not keep the change: its storage is full or blocked. Export the market to keep it as a file.' }; }
}
// One change to the list as it is stored now (another window may have saved since). Returns { ok, list } or { ok: false, error, list: the stored one }.
export function change(op, storage) {
  const { list, lost } = loadMarkets(storage), r = op(list); if (!r.ok) return { ...r, list };
  const s = saveMarkets(r.list, lost, storage); return s.ok ? r : { ...s, list };
}

// ---------- the edits of a market ----------
// Where lines are: { kind: 'list' | 'special' | 'loot', id }: a list's, a store's own, a package's.
const PLACE = { list: ['lists', 'lines'], special: ['stores', 'special'], loot: ['loot', 'lines'] };
const PART = { list: 'lists', store: 'stores', loot: 'loot' };
const mapped = (doc, key, id, fn) => ({ ...doc, [key]: doc[key].map((x) => (x.id === id ? fn(x) : x)) });
const without = (o, k) => { const { [k]: _gone, ...rest } = o; return rest; };
export const linesAt = (doc, w) => doc[PLACE[w.kind][0]].find((x) => x.id === w.id)?.[PLACE[w.kind][1]] ?? [];
export const pathOf = (w, line) => `${PLACE[w.kind][0]}/${w.id}/${PLACE[w.kind][1]}${line ? `/${line}` : ''}`;
const withLines = (doc, w, fn) => mapped(doc, PLACE[w.kind][0], w.id, (x) => ({ ...x, [PLACE[w.kind][1]]: fn(x[PLACE[w.kind][1]] ?? []) }));
// A price as typed: kept as it was typed when the engine reads it; "12 GP 5 SP" is added up; anything else stays for the linter to speak of.
const priceText = (t) => { const s = String(t).trim(), cp = parsePrice(s) === null ? typedPrice(s) : null; return cp === null ? s : `${cp} CP`; };
const numberOr = (t) => { const s = String(t).trim(); return s !== '' && Number.isFinite(Number(s)) ? Number(s) : s; };       // what is no number stays as typed, for the linter
// Adds what a filled-in form means (`f`, shops-dm.js `lineFrom`): { doc, id }, or { why }, the linter's sentence about that line.
export function addLine(doc, w, f, id = newLineId()) {
  const missing = choicesFor(f.item).find((n) => !n.options.some(([o]) => o === f[n.key])); if (missing) return { why: `Choose: ${missing.label.toLowerCase()}.` };
  const line = lineFrom(f, w.kind !== 'loot', id);
  if (line.price !== undefined) line.price = priceText(f.price);
  if (w.kind === 'list') { delete line.qty; delete line.hidden; }
  const next = withLines(doc, w, (all) => [line, ...all]), why = problemsOf(next).filter((p) => p.at === pathOf(w, id) || p.at === pathOf(w));
  return why.length ? { why: why[0].words } : { doc: next, id };
}
// One field of a line, as typed. Empty takes the field away (its own price gone, it has the list price again), but a name stays empty for the linter to say so.
export function setLine(doc, w, id, key, value) {
  const k = key === 'damageType' ? 'type' : key, empty = typeof value === 'string' && value.trim() === '';
  return withLines(doc, w, (all) => all.map((l) => (l.id !== id ? l : value === false || (empty && k !== 'name') ? without(l, k) : { ...l, [k]: value === true ? true : k === 'price' ? priceText(value) : k === 'qty' ? numberOr(value) : value })));
}
export const dropLine = (doc, w, id) => withLines(doc, w, (all) => all.filter((l) => l.id !== id));
// A new list, store or package: a store sells from the only list there is, and is asked which when there are several.
export function addPart(doc, kind, id = freshId(kind)) {
  const part = kind === 'list' ? { id, name: 'New list', lines: [] } : kind === 'store' ? { id, name: 'New store', lists: doc.lists.length === 1 ? [doc.lists[0].id] : [] } : { id, name: 'New loot package', lines: [] };
  return { doc: { ...doc, [PART[kind]]: [...doc[PART[kind]], part] }, id };
}
// A list that goes is taken off every store that sold from it.
export function dropPart(doc, kind, id) {
  const next = { ...doc, [PART[kind]]: doc[PART[kind]].filter((x) => x.id !== id) };
  return kind === 'list' ? { ...next, stores: next.stores.map((s) => (s.lists ? { ...s, lists: s.lists.filter((x) => x !== id) } : s)) } : next;
}
export const useList = (doc, store, id, on) => mapped(doc, 'stores', store, (s) => ({ ...s, lists: doc.lists.map((l) => l.id).filter((x) => (x === id ? on : (s.lists ?? []).includes(x))) }));
// A store or a package as the shop it would become, for what works on shops: its settings, its shelf.
const asShop = (doc, kind, t) => (kind === 'store' ? { ...t, kind, lists: t.lists ?? [], lines: t.special ?? [] } : { ...t, kind: 'loot', lines: t.lines ?? [], coins: t.coins ?? {} });
// Its settings, those of a shop but the notes, which a template has none of.
export const partFields = (doc, kind, id) => { const t = doc[PART[kind]].find((x) => x.id === id); return !t ? [] : kind === 'list' ? [{ key: 'name', label: 'Name of the list', value: t.name, most: MARKET_LIMITS.name }] : settingsOf(asShop(doc, kind, t)).filter((f) => f.key !== 'notes'); };
export function setPart(doc, kind, id, key, text) {
  return mapped(doc, PART[kind], id, (t) => {
    if (key === 'name') return { ...t, name: text };
    const set = settingsSet(asShop(doc, kind, t), { [key]: text }), [k, part] = key.split('.'); if (!Object.hasOwn(set, k)) return t;
    let v = set[k];
    if (part && Number.isNaN(v[part])) v = String(text).trim() === '' ? without(v, part) : { ...v, [part]: String(text) };       // empty: as stores do; no number: as typed, for the linter
    else if (!part && Number.isNaN(v)) v = String(text).trim() === '' ? null : String(text);
    return v === null ? without(t, k) : { ...t, [k]: v };
  });
}
export const setCoin = (doc, id, k, text) => mapped(doc, 'loot', id, (p) => { const coins = String(text).trim() === '' ? without(p.coins ?? {}, k) : { ...p.coins, [k]: numberOr(text) }; return Object.keys(coins).length ? { ...p, coins } : without(p, 'coins'); });
// "Start from the SRD prices": every weapon and suit of armour the SRD prices that the list has not, as far as a list goes.
export function srdLines(doc, id, mk = newLineId) {
  const w = { kind: 'list', id }, had = new Set(linesAt(doc, w).map((l) => l.item)), more = [...Object.values(CONTENT.weapons), ...Object.values(CONTENT.armour)].filter((d) => d.cost && !had.has(d.id)).slice(0, MARKET_LIMITS.lines - had.size);
  return { added: more.length, doc: withLines(doc, w, (all) => [...all, ...more.map((d) => ({ id: mk(), item: d.id }))]) };
}

// ---------- what the linter says, and where ----------
// Each problem as { at, words, where }: `at` the path of the thing (`lists/goods/lines/own-x`; '' for the market itself), `where` the same in the DM's own names.
export function problemsOf(doc, env = marketEnv()) {
  return lintMarket(doc, env).map((t) => { const m = /^((?:name|notes|version|assets|lists|stores|loot)(?:\/[^:\s]+)*): ([\s\S]+)$/.exec(t), p = m?.[1] ?? ''; return { at: p, words: capital(m?.[2] ?? t), where: whereOf(doc, p) }; });
}
function whereOf(doc, path) {
  const [key, id, , line] = path.split('/'), kind = Object.keys(PART).find((k) => PART[k] === key), part = kind && doc[key].find((x) => x.id === id); if (!part) return 'The market';
  const l = line && [...(part.lines ?? []), ...(part.special ?? [])].find((x) => x.id === line);
  return [part.name, l && lineName(l)].filter((x) => typeof x === 'string' && x.trim()).join(', ') || 'Something with no name';
}
// The line of a list, a store or a package as the editor shows it: its name, its kind, and its price and count in words.
export function lineRow(l, w, env = marketEnv()) {
  const own = l.price === undefined ? null : parsePrice(l.price), value = l.price === undefined && l.item ? unitValue(l, env) : null, cp = own ?? value;
  return { id: l.id, name: lineName(l) || 'No name yet', kind: kindOf(l, env), hidden: l.hidden === true, value: l.item ? unitValue(l, env) : null,
    says: [w.kind === 'loot' ? '' : cp === null ? 'no price' : formatCp(cp), l.qty === undefined ? '' : w.kind === 'loot' ? `${l.qty} here` : `${l.qty} left`].filter(Boolean).join(', ') };
}

// ---------- the preview: what a player shown the store would see, made by the function that makes a player's shop ----------
export function previewOf(doc, kind, id) {
  const t = doc[PART[kind]]?.find((x) => x.id === id); if (!t) return null;
  const real = asShop(doc, kind, t), whole = (n) => Number.isSafeInteger(n);
  // What is half typed is left out of the picture, not drawn as a price of nothing.
  if (!whole(real.markup)) delete real.markup;
  if (kind === 'loot') real.coins = Object.fromEntries(Object.entries(real.coins).filter(([k, n]) => COINS.includes(k) && whole(n) && n > 0));
  real.lines = real.lines.map((l) => (l.qty === undefined || whole(l.qty) ? l : without(l, 'qty')));
  const shop = { ...real, id: 'preview', from: { market: doc.id, template: id }, shown: 'all' };
  const seen = dmShop({ entities: {}, markets: [doc], shops: [shop] }, shop), hidden = seen.lines.filter((l) => l.hidden).length, open = { ...seen, lines: seen.lines.filter((l) => !l.hidden) };
  const env = marketEnv(), unpriced = kind !== 'store' ? 0 : [...shop.lines, ...doc.lists.filter((l) => shop.lists.includes(l.id)).flatMap((l) => l.lines)].filter((l) => listPrice(l, shop, doc, env) === null).length;
  return { name: t.name, blurb: t.blurb ?? '', rows: kind === 'loot' ? lootRows(open) : rowsOf(open), hidden, unpriced };
}
// The picture a line's `art` names among the document's own, as an address for an image; null for none (then the icon of its kind).
export const pictureOf = (doc, r) => { const a = r.art && Object.hasOwn(doc.assets ?? {}, r.art) ? doc.assets[r.art] : null; return a && /^image\/(png|jpeg|webp)$/.test(a.type) && /^[A-Za-z0-9+/=]+$/.test(a.data) ? `data:${a.type};base64,${a.data}` : null; };
