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

export const KEY = 'hextable.markets';          // the list, in localStorage: [{ doc, out?, top? }], `out`: this version has left the device (a file, or a game); `top`: the highest number used, when it is not this one
export const FILE_EXT = '.hextable-market.json';
export const LIMITS = { saved: 20, fileBytes: 2 * 1024 * 1024 };       // a file: 128 KB of lines and 1 MB of pictures, which take a third more as text
const isRec = (x) => !!x && typeof x === 'object' && !Array.isArray(x);
const count = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const capital = (t) => t.charAt(0).toUpperCase() + t.slice(1);
const freshId = (what) => newLineId().replace('own', what);

// ---------- a document ----------
export const newMarket = (name = 'New market', id = freshId('market')) => ({ format: MARKET_FORMAT, v: MARKET_V, id, name, version: 1,
  lists: [{ id: 'goods', name: 'Standard goods', lines: [] }], stores: [{ id: 'store', name: 'The shop', lists: ['goods'] }], loot: [] });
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
  return swap(list, e, { doc: e.out ? { ...next, version: Math.max(e.doc.version, e.top ?? 0) + 1 } : next });
}
// The editor's save: `base` is the document's text as it was opened or last saved. Nothing changed here writes nothing; a stored one that is not `base` was changed (or deleted) in
// another window, and is never written over: { ok: false, clash }. `keepMine` is then the DM's choice to have both, or the deleted one back.
export function saveEdit(list, doc, base) {
  if (JSON.stringify(doc) === base) return { ok: true, list };
  const e = at(list, doc.id); return !e ? { ok: false, clash: 'gone' } : JSON.stringify(e.doc) !== base ? { ok: false, clash: 'changed' } : putMarket(list, doc);
}
export function keepMine(list, doc) {
  const r = at(list, doc.id) ? copyMarket(list, doc) : addMarket(list, { ...doc, version: doc.version + 1 }); return r.ok ? { ...r, id: r.list.at(-1).doc.id } : r;
}
// A file put in place of the one here. `top` keeps the highest number used, so an edit of an older file does not take a number that is out already.
export const replaceMarket = (list, doc) => { const e = at(list, doc.id), top = e ? Math.max(e.doc.version, e.top ?? 0) : 0; return e ? swap(list, e, { doc, out: true, ...(top > doc.version ? { top } : {}) }) : addMarket(list, doc, true); };
export function renameMarket(list, id, name) {
  const e = at(list, id), n = String(name ?? '').trim(); if (!e) return GONE;
  const doc = { ...e.doc, name: n }, bad = lintMarket(doc).find((x) => x.startsWith('name: '));
  return bad ? { ok: false, error: bad.slice(6) } : putMarket(list, doc);
}
const copyOf = (doc, id = freshId('market')) => { const end = ' (copy)'; return { ...structuredClone(doc), id, name: `${doc.name.slice(0, MARKET_LIMITS.name - end.length)}${end}`, version: 1 }; };
export const copyMarket = (list, doc, id) => addMarket(list, copyOf(doc, id));
export const removeMarket = (list, id) => ({ ok: true, list: list.filter((e) => e.doc.id !== id) });
export const leftDevice = (list, id) => { const e = at(list, id); return e ? swap(list, e, { ...e, out: true }) : GONE; };

// ---------- storage: every access may be empty or throw ----------
const UNSAVED = 'This browser would not save your last changes: its storage is full or blocked. They are kept only until this page is closed or reloaded. Export the market to keep it as a file.';
const SHUT = 'This browser does not let the page save anything. You can make, import and export markets here and bring them into a game, but they last only until this page is closed or reloaded. Export the ones you want to keep.';
// { list, lost, error, shut? }: `shut` when the browser lets nothing be read; `lost` are the entries that could not be read; they are not shown, and are written back as they were, so a save loses nobody's work.
export function loadMarkets(storage) {
  const none = (error) => ({ list: [], lost: [], error }); let raw, all;
  try { raw = (storage ?? globalThis.localStorage).getItem(KEY); } catch { return { ...none(SHUT), shut: true }; }
  if (raw === null || raw === undefined) return none('');
  try { all = JSON.parse(raw); } catch { all = null; }
  if (!Array.isArray(all)) return none('The saved markets could not be read, so the list is shown empty. It is left as it was until you save something.');
  const list = [], lost = [];
  for (const e of all) { const doc = migrateMarket(e?.doc); if (openable(doc) && !at(list, doc.id)) list.push({ doc, ...(e.out === true ? { out: true } : {}), ...(Number.isSafeInteger(e.top) ? { top: e.top } : {}) }); else lost.push(e); }
  return { list, lost, error: lost.length ? `${count(lost.length, 'saved market')} could not be read and ${lost.length === 1 ? 'is' : 'are'} not shown.` : '' };
}
export function saveMarkets(list, lost = [], storage) {
  try { (storage ?? globalThis.localStorage).setItem(KEY, JSON.stringify([...list, ...lost])); return { ok: true }; }
  catch { return { ok: false, error: UNSAVED }; }
}
// The list as this page has it. What the browser would not save is held here until the page goes (`held`: id -> { entry, or null when deleted; base: the stored entry it was made
// from }) and laid over what is stored, so an export, a game and the next edit all see it; the next save that goes through writes it. An entry another window has saved since is
// left as it is there, and what was held for it becomes a copy.
export function marketStore(storage) {
  const held = new Map(), sign = (e) => (e ? JSON.stringify(e) : ''); let last = [];
  function read() {
    const r = loadMarkets(storage), kept = r.shut ? last : r.list; let list = last = kept;
    for (const [id, h] of [...held]) {
      const now = at(kept, id);
      if (sign(now) === h.base) { list = !h.entry ? list.filter((e) => e !== now) : now ? list.map((e) => (e === now ? h.entry : e)) : [...list, h.entry]; continue; }
      held.delete(id); if (!h.entry) continue;
      const mine = { doc: copyOf(h.entry.doc) }; held.set(mine.doc.id, { entry: mine, base: '' }); list = [...list, mine];
    }
    return { list, lost: r.lost, shut: !!r.shut, error: held.size && !r.shut ? UNSAVED : r.error };
  }
  // One change: { ok, list }, with `unsaved` (words) when it is only held here; or { ok: false, error, list }.
  function change(op) {
    const { list, lost, shut } = read(), r = op(list); if (!r.ok || (r.list === list && !held.size)) return { ...r, list };
    if (!shut && saveMarkets(r.list, lost, storage).ok) { held.clear(); last = r.list; return r; }
    held.clear();
    for (const e of r.list) { const base = sign(at(last, e.doc.id)); if (base !== sign(e)) held.set(e.doc.id, { entry: e, base }); }
    for (const e of last) if (!at(r.list, e.doc.id)) held.set(e.doc.id, { entry: null, base: sign(e) });
    return { ...r, unsaved: UNSAVED };
  }
  return { read, change };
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

// ---------- the screen ----------
const SAVE_MS = 400;
const WHERE = { goods: 'list', stores: 'store', loot: 'loot' };       // a page of the editor, and the kind of part it edits
// `twoTap(button, armed, note, go)` is the app's own: a second tap within three seconds. Returns what DM tools' Shops needs: { docs(), brought(id) }.
export function initMarkets({ twoTap }) {
  const opener = document.getElementById('markets-open'), panel = document.createElement('aside');
  panel.id = 'mymarkets'; panel.className = 'panel mc mk'; panel.hidden = true; panel.setAttribute('aria-label', 'My markets'); document.body.append(panel);
  const make = (tag, props = {}, ...kids) => { const e = Object.assign(document.createElement(tag), Object.fromEntries(Object.entries(props).filter(([k]) => k !== 'class'))); if (props.class) e.className = props.class; e.append(...kids); return e; };
  const bar = startBar(make, { backId: 'mk-close', titleId: 'mk-title', onBack: () => back() });
  const body = make('div', { id: 'mk-body' }), file = make('input', { type: 'file', id: 'mk-file', accept: `${FILE_EXT},.json,application/json`, hidden: true });
  file.setAttribute('aria-label', 'Market file'); panel.append(bar.bar, body, file);
  const wide = window.matchMedia('(min-width: 900px)');
  const store = marketStore();
  let list = [], error = '', msg = null, wait = null, renaming = null, sent = 0, timer = null;       // msg: { words, bad, list }; wait: a file whose market is here already
  // The market being edited: { doc, tab, at: the part open on each page, line: the one open, add: the form's fields, find, deep: details open, undo: the document before, said, base: its text as opened or last saved, unsaved: words, clash: 'changed' | 'gone' in another window }
  let ed = null;

  const btn = (k, words, { id = '', cls = '', off = false, more = '' } = {}) => `<button type="button" data-mk="${k}"${id !== '' ? ` data-id="${esc(id)}"` : ''}${cls ? ` class="${cls}"` : ''}${off ? ' disabled' : ''}${more}>${esc(words)}</button>`;
  const field = (key, label, { value = '', ph = '', num = false, most = 0, hidden = false, wide: across = most >= 120 } = {}) => `<label class="sd-f${across ? ' wide' : ''}"><span>${esc(label)}${hidden ? ' <em class="sh-tag">Hidden from players</em>' : ''}</span><input data-f="${esc(key)}" autocomplete="off"${num ? ' inputmode="numeric"' : ''}${most ? ` maxlength="${most}"` : ''}${ph ? ` placeholder="${esc(ph)}"` : ''} value="${esc(value)}"></label>`;
  const select = (key, label, value, options) => `<label class="sd-f"><span>${esc(label)}</span><select data-f="${esc(key)}">${options.map(([v, w]) => `<option value="${esc(v)}"${value === v ? ' selected' : ''}>${esc(w)}</option>`).join('')}</select></label>`;
  const tick = (key, label, on) => `<label class="sd-tick"><input type="checkbox" data-f="${esc(key)}"${on ? ' checked' : ''}> ${esc(label)}</label>`;
  const bad = (path) => `<div class="mk-bad" data-bad="${esc(path)}" hidden></div>`;       // filled by `check`, without a redraw, while the DM types

  // ----- the list -----
  function read() { const r = store.read(); list = r.list; error = r.error; opener.textContent = `My markets (${list.length})`; }
  function apply(op) { const r = store.change(op); read(); return r; }
  const tell = (words, isBad = false, all = null) => { msg = { words, bad: isBad, list: all }; };
  function download(doc) {
    const url = URL.createObjectURL(new Blob([fileText(doc)], { type: 'application/json' })), a = make('a', { href: url, download: fileName(doc) });
    document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 10000); apply((l) => leftDevice(l, doc.id));
  }
  function listHTML() {
    const full = list.length >= LIMITS.saved;
    return `<p class="note">Shops you make here, before a game or without one, and bring into any game from DM tools, Shops. ${error ? `There are ${list.length} of ${LIMITS.saved}.` : `They are kept in this browser on this device (${list.length} of ${LIMITS.saved}); clearing the browser's site data deletes them, so Export the ones you care about.`}</p>
      ${error ? `<p class="mk-bad" id="mk-store">${esc(error)}</p>` : ''}
      <div class="row">${btn('new', 'New market', { cls: 'sd-go', off: full })}${btn('import', 'Import a file', { off: full && !list.length })}</div>${full ? `<p class="note">${esc(fullWords)}</p>` : ''}
      <div id="mk-msg" role="status">${msg ? `<div class="sd-said${msg.bad ? ' bad' : ''}"><p><b>${esc(msg.words)}</b></p>${msg.list ? `<ul>${msg.list.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>` : ''}</div>` : ''}</div>
      ${wait ? `<div class="sd-ask" role="alertdialog" aria-label="Replace the market?"><p>${esc(wait.words)}</p><div class="row">${btn('replace', 'Replace mine', { cls: 'sd-go' })}${btn('both', 'Keep both', { off: full })}${btn('no', 'Leave it')}</div></div>` : ''}
      ${list.length ? `<ul class="mc-list">${list.map(({ doc }) => `<li class="mc-row" data-market="${esc(doc.id)}">${renaming === doc.id
        ? `<form class="mc-rename" data-rename="${esc(doc.id)}"><input type="text" name="name" value="${esc(doc.name)}" maxlength="${MARKET_LIMITS.name}" aria-label="New name for ${esc(doc.name)}" autocomplete="off"><button type="submit">Save name</button>${btn('no', 'Cancel', { cls: 'quiet' })}</form>` : `<strong>${esc(doc.name)}</strong>`}
        <small class="note">Version ${esc(doc.version)}: ${esc(holds(doc))}</small><div class="row">${btn('open', 'Open', { id: doc.id, cls: 'sd-go' })}${btn('rename', 'Rename', { id: doc.id })}${btn('copy', 'Copy', { id: doc.id, off: full })}${btn('export', 'Export', { id: doc.id })}${btn('delete', 'Delete', { id: doc.id })}</div></li>`).join('')}</ul>`
        : '<p class="note" id="mk-empty">Nothing here yet. New market starts with one list of goods and one store.</p>'}`;
  }

  // ----- the editor -----
  const page = () => (ed.tab === 'see' && wide.matches ? 'goods' : ed.tab);       // on a wide screen the preview is always beside the page
  const partsOf = (tab) => ed.doc[tab === 'goods' ? 'lists' : tab];
  const partId = (tab) => { const all = partsOf(tab); if (!all.some((x) => x.id === ed.at[tab])) ed.at[tab] = all[0]?.id ?? null; return ed.at[tab]; };
  const placeNow = (tab = page()) => ({ kind: tab === 'goods' ? 'list' : tab === 'stores' ? 'special' : 'loot', id: partId(tab) });
  const seen = () => { const [k, id] = (ed.see ?? '').split(':'); if (ed.doc[PART[k]]?.some((x) => x.id === id)) return [k, id]; return ed.doc.stores.length ? ['store', ed.doc.stores[0].id] : ed.doc.loot.length ? ['loot', ed.doc.loot[0].id] : [null, null]; };
  const named = (t, what) => (String(t.name).trim() ? t.name : `A ${what} with no name`);

  const goods = () => {
    const t = (ed.add.q ?? '').trim(), w = placeNow(), had = new Set(linesAt(ed.doc, w).map((l) => l.item)); if (!t) return '';
    return findGoods(t).map((g) => { const again = had.has(g.id) && !choicesFor(g.id).length; return btn('pick', again ? `${g.name}: here already` : `${g.name}: ${g.says || 'choose what it is'}`, { id: g.id, off: again }); }).join('') + btn('own', `"${t}", a thing of its own`);
  };
  function addHTML(w) {
    const f = ed.add, store = w.kind !== 'loot', open = f.item ? choicesFor(f.item).some((n) => n.key !== 'damageType' && !f[n.key]) : false, v = f.item && !open ? unitValue({ item: f.item, base: f.base, spell: f.spell }, marketEnv()) : null;
    return `<div class="sd-add" data-form="add">${field('add:q', w.kind === 'list' ? 'Add goods: type a name' : w.kind === 'special' ? 'Add something only this store has' : 'Add what lies in it', { value: f.q ?? '', most: MARKET_LIMITS.name, ph: 'Longsword, Potion, Old map' })}
      ${f.item || f.own ? `<div class="sd-grid">${f.item ? choicesFor(f.item).map((n) => select(`add:${n.key}`, n.label, f[n.key] ?? '', [['', 'Choose…'], ...n.options])).join('') : select('add:kind', 'Kind', f.kind ?? 'gear', LINE_KINDS.map((k) => [k, kindWord(k)]))}
        ${store ? field('add:price', 'Price', { value: f.price ?? '', ph: f.item ? (v === null ? 'By what it is' : formatCp(v)) : '5 GP' }) : ''}${w.kind === 'list' ? '' : field('add:qty', 'How many', { value: f.qty ?? '', ph: store ? 'No limit' : '1', num: true })}${field('add:note', 'A line about it', { value: f.note ?? '', most: MARKET_LIMITS.note })}</div>
        ${w.kind === 'special' ? tick('add:hide', 'Hidden from players until you reveal it', !!f.hide) : ''}<div class="row">${btn('add', 'Add it', { cls: 'sd-go' })}${btn('drop-form', 'Never mind')}</div>` : `<div class="sd-goods" id="mk-goods">${goods()}</div>`}
      ${f.why ? `<p class="sd-bad" role="alert">${esc(f.why)}</p>` : ''}</div>`;
  }
  const what = (r) => `<b>${esc(r.name)}</b> <small>${esc(r.says)}</small>${r.hidden ? ' <em class="sh-tag">Hidden from players</em>' : ''}`;
  function lineHTML(l, w) {
    const r = lineRow(l, w), open = ed.line === l.id, store = w.kind !== 'loot';
    return `<li class="sd-line${r.hidden ? ' hid' : ''}" data-row="${esc(l.id)}" data-name="${esc(r.name)}" data-kind="${esc(r.kind)}"><button type="button" class="sd-what" data-mk="line" data-id="${esc(l.id)}" aria-expanded="${open}">${what(r)}</button>
      ${open ? `<div data-form="line"><div class="sd-grid">${l.item ? choicesFor(l.item).map((n) => select(`line:${n.key}`, n.label, l[n.key === 'damageType' ? 'type' : n.key] ?? '', [['', 'Choose…'], ...n.options])).join('') : `${field('line:name', 'Name', { value: l.name ?? '', most: MARKET_LIMITS.name })}${select('line:kind', 'Kind', l.kind ?? 'gear', LINE_KINDS.map((k) => [k, kindWord(k)]))}`}
        ${store ? field('line:price', 'Price', { value: l.price ?? '', ph: r.value === null ? '5 GP' : formatCp(r.value) }) : ''}${w.kind === 'list' ? '' : field('line:qty', 'How many', { value: l.qty ?? '', ph: store ? 'No limit' : '1', num: true })}${field('line:note', 'A line about it', { value: l.note ?? '', most: MARKET_LIMITS.note })}</div>
        ${w.kind === 'special' ? tick('line:hidden', 'Hidden from players until you reveal it', r.hidden) : ''}<div class="row">${btn('drop', 'Take it out', { id: l.id })}</div></div>` : ''}${bad(pathOf(w, l.id))}</li>`;
  }
  function linesHTML(w, none) {
    const all = linesAt(ed.doc, w);
    return `${findable(all) ? field('find', `Find among ${all.length}`, { value: ed.find }) : ''}<ul class="sd-lines" id="mk-lines">${all.map((l) => lineHTML(l, w)).join('') || `<li class="note">${none}</li>`}</ul>`;
  }
  function pageHTML(tab) {
    const kind = WHERE[tab], id = partId(tab), all = partsOf(tab), word = { list: 'list', store: 'store', loot: 'loot package' }[kind], part = all.find((x) => x.id === id), w = placeNow(tab), key = PART[kind];
    const most = MARKET_LIMITS[key], head = `<div class="row mk-parts" role="group" aria-label="${capital(word)}s">${all.map((x) => btn('part', named(x, word), { id: x.id, more: ` aria-pressed="${x.id === id}"` })).join('')}${btn('new-part', `New ${word}`, { off: all.length >= most })}</div>`;
    if (!part) return `${head}<p class="note">${kind === 'loot' ? 'A loot package is what lies in a chest: goods and coins, for you to put on the map.' : `No ${word} yet.`}</p>`;
    const fields = partFields(ed.doc, kind, id), plain = fields.filter((f) => ['name', 'blurb'].includes(f.key)), deep = fields.filter((f) => !plain.includes(f));
    const lists = kind !== 'store' ? '' : `<fieldset class="mk-lists"><legend>It sells what is on</legend>${ed.doc.lists.map((l) => tick(`uses:${l.id}`, `${named(l, 'list')} (${l.lines.length})`, (part.lists ?? []).includes(l.id))).join('') || '<p class="note">There is no list of goods.</p>'}${bad(`stores/${id}/lists`)}</fieldset>`;
    const coins = kind !== 'loot' ? '' : `<div class="sd-grid sd-coins">${[...COINS].reverse().map((k) => field(`coin:${k}`, k.toUpperCase(), { value: part.coins?.[k] ?? '', ph: '0', num: true })).join('')}</div>${bad(`loot/${id}/coins`)}`;
    const top = `<div class="sd-grid">${plain.map((f) => field(`part:${f.key}`, f.label, { ...f, wide: true })).join('')}</div>${bad(`${key}/${id}`)}`;       // a list's name comes last: the goods are what it is opened for
    return `${head}${kind === 'list' ? '' : top}${lists}${coins}${addHTML(w)}
      ${kind === 'list' ? `<div class="row">${btn('srd', 'Start from the SRD prices')}</div><p class="note">Adds every SRD weapon and suit of armor this list has not, at its price.</p>` : ''}
      ${linesHTML(w, kind === 'list' ? 'Nothing here yet. Type a name above.' : kind === 'store' ? 'Nothing of its own yet: the lists above are its shelf.' : 'Nothing in it yet.')}
      ${deep.length ? `<details class="mk-deep"${ed.deep ? ' open' : ''}><summary>Prices, what it pays, and haggling</summary><div class="sd-grid">${deep.map((f) => field(`part:${f.key}`, f.label, f)).join('')}</div></details>${['markup', 'buys', 'haggle'].map((k) => bad(`stores/${id}/${k}`)).join('')}` : ''}
      ${kind === 'list' ? top : ''}<div class="row">${btn('drop-part', `Delete this ${word}`, { id })}</div>`;
  }
  function seeHTML() {
    const [kind, id] = seen(); if (!kind) return '<h3>As players will see it</h3><p class="note">Make a store, and it is shown here.</p>';
    const p = previewOf(ed.doc, kind, id), all = [...ed.doc.stores.map((s) => [`store:${s.id}`, named(s, 'store')]), ...ed.doc.loot.map((s) => [`loot:${s.id}`, named(s, 'loot package')])];
    const out = [p.hidden ? `${count(p.hidden, 'thing')} ${p.hidden === 1 ? 'stays' : 'stay'} hidden until you reveal ${p.hidden === 1 ? 'it' : 'them'}.` : '', p.unpriced ? `${count(p.unpriced, 'thing')} with no price ${p.unpriced === 1 ? 'is' : 'are'} not shown.` : ''].filter(Boolean).join(' ');
    return `<h3>As players will see it</h3>${all.length > 1 ? select('see', 'Showing', `${kind}:${id}`, all) : ''}<div class="mk-shop"><h2>${esc(p.name)}</h2>${p.blurb ? `<p class="sh-blurb">${esc(p.blurb)}</p>` : ''}
      <ul class="sh-grid">${p.rows.map((r) => cardOf(r, icon(r.kind))).join('') || `<li class="note">${kind === 'loot' ? 'Empty' : 'Nothing is on the shelf.'}</li>`}</ul></div>${out ? `<p class="note">${esc(out)}</p>` : ''}<p class="note">Tap a card to change it.${Object.keys(ed.doc.assets ?? {}).length ? ' The pictures in this market stay in its file: a game does not show them yet.' : ''}</p>`;
  }
  const TABS = [['goods', 'Goods'], ['stores', 'Stores'], ['loot', 'Loot'], ['see', 'Preview']];
  function editorHTML() {
    const tab = page();
    return `<div class="mk-two"><div class="mk-edit">${field('name', 'Name of the market (players never see it)', { value: ed.doc.name, most: MARKET_LIMITS.name })}${bad('name')}
        <div id="mk-state" role="status"></div>
        <div class="row sd-tabs mk-tabs">${TABS.filter(([t]) => t !== 'see' || !wide.matches).map(([t, w]) => btn('tab', w, { id: t, more: ` aria-pressed="${tab === t}"` })).join('')}</div>
        <div id="mk-said" role="status">${ed.said ? `<p class="mk-saidline"><span>${esc(ed.said)}</span>${ed.undo ? btn('undo', 'Put it back') : ''}</p>` : ''}</div>
        ${tab === 'see' ? `<div id="mk-see">${seeHTML()}</div>` : pageHTML(tab)}
        <div class="row mk-foot">${btn('export-this', 'Export')}</div></div>${wide.matches ? `<div class="mk-side" id="mk-see">${seeHTML()}</div>` : ''}</div>`;
  }
  // The linter's sentences, each beside the deepest thing on the page it is about; those about what is not on the page are listed at the top, and lead there.
  function check() {
    const slots = [...body.querySelectorAll('[data-bad]')], byLength = [...slots].sort((a, b) => b.dataset.bad.length - a.dataset.bad.length), put = new Map(), far = [], all = problemsOf(ed.doc);
    for (const p of all) { const s = byLength.find((x) => p.at === x.dataset.bad || p.at.startsWith(`${x.dataset.bad}/`)); if (s && (s.dataset.bad.split('/').length > 2 || p.at.split('/').length < 4)) put.set(s, [...(put.get(s) ?? []), p.words]); else far.push(p); }
    for (const s of slots) { const w = put.get(s) ?? [], html = w.map((x) => `<p>${esc(x)}</p>`).join(''); s.hidden = !w.length; if (s.innerHTML !== html) s.innerHTML = html; }
    const asks = !ed.clash ? '' : `<div class="sd-ask" id="mk-clash" role="alertdialog" aria-label="Changed in another window"><p>${ed.clash === 'gone' ? 'This market was deleted in another window. What you have here is not saved.' : 'This market was changed in another window after you opened it. What you changed here is not saved.'}</p>
      <div class="row">${btn('mine', ed.clash === 'gone' ? 'Keep this one' : 'Keep both', { cls: 'sd-go' })}${btn('theirs', ed.clash === 'gone' ? 'Let it go' : 'Use the other one')}</div></div>`;
    const html = `${asks}${ed.unsaved ? `<p class="mk-bad" id="mk-unsaved">${esc(ed.unsaved)}</p>` : ''}${all.length ? `<p class="mk-sum">${count(all.length, 'thing')} to put right before a game takes it.</p>` : `<p class="note">${ed.unsaved || ed.clash ? '' : 'Saved on this device. '}Ready for a game.</p>`}
      ${far.map((p) => (p.at.includes('/') && !p.at.startsWith('assets') ? btn('go', `${p.where}: ${p.words}`, { id: p.at, cls: 'mk-far' }) : `<p class="mk-bad">${esc(p.words)}</p>`)).join('')}`;
    const top = body.querySelector('#mk-state'); if (top.innerHTML !== html) top.innerHTML = html;
  }
  const filter = () => { for (const li of body.querySelectorAll('[data-row]')) li.hidden = findable(linesAt(ed.doc, placeNow())) && !wanted({ name: li.dataset.name, kind: li.dataset.kind }, { text: ed.find }); };
  const lookAgain = () => { const see = body.querySelector('#mk-see'), top = see?.querySelector('.sh-grid')?.scrollTop ?? 0; if (!see) return; see.innerHTML = seeHTML(); const g = see.querySelector('.sh-grid'); if (g) g.scrollTop = top; };

  function draw() {
    const f = panel.contains(document.activeElement) ? document.activeElement : null, sel = f?.dataset.f ? `[data-f="${CSS.escape(f.dataset.f)}"]` : f?.dataset.mk ? `[data-mk="${f.dataset.mk}"]${f.dataset.id ? `[data-id="${CSS.escape(f.dataset.id)}"]` : ''}` : null, caret = f?.matches('input[data-f]:not([type=checkbox])') ? f.selectionStart : null;
    const grid = body.querySelector('.mk-side .sh-grid')?.scrollTop ?? 0;
    bar.show(ed ? ['My markets', ed.doc.name.trim() || 'A market with no name'] : ['Start page', 'My markets']);
    panel.classList.toggle('mk-open', !!ed); body.innerHTML = ed ? editorHTML() : listHTML();
    if (ed) { check(); filter(); const g = body.querySelector('.mk-side .sh-grid'); if (g) g.scrollTop = grid; }
    const to = sel && body.querySelector(sel); if (to && !to.disabled) { to.focus({ preventScroll: true }); if (caret !== null) to.setSelectionRange(caret, caret); }
  }
  // Writes the edited market now, if anything was changed. False when another window changed it too: then the top of the page asks (`ed.clash`), and nothing is written.
  function save() {
    clearTimeout(timer); timer = null; if (!ed) return true;
    if (JSON.stringify(ed.doc) === ed.base) { if (ed.clash) { ed.clash = null; check(); } return true; }
    const { doc, base, unsaved, clash } = ed, r = apply((l) => saveEdit(l, doc, base)); ed.clash = r.clash ?? null; ed.unsaved = r.unsaved ?? '';
    if (r.ok) hold(at(r.list, doc.id).doc);
    if (unsaved !== ed.unsaved || clash !== ed.clash) check();
    return r.ok;
  }
  const hold = (doc) => { ed.doc = doc; ed.base = JSON.stringify(doc); };
  const asked = () => { panel.scrollTop = 0; body.querySelector('#mk-clash button')?.focus({ preventScroll: true }); };
  // Another window saved: the list is read again, and an open market nothing was changed in follows it.
  function follow() {
    if (!ed) { read(); if (!panel.hidden && !renaming && !wait) draw(); return; }
    read(); const e = at(list, ed.doc.id); if (e && JSON.stringify(ed.doc) === ed.base && JSON.stringify(e.doc) !== ed.base) { hold(e.doc); ed.undo = null; draw(); }
  }
  // The market as edited: shown at once, written a moment later. `again`: the page is drawn anew (not while a field is typed in).
  function edit(doc, again = true) { ed.doc = doc; clearTimeout(timer); timer = setTimeout(save, SAVE_MS); if (again) draw(); else { check(); lookAgain(); } }
  const openMarket = (id) => { const e = list.find((x) => x.doc.id === id); if (!e) return; ed = { doc: e.doc, base: JSON.stringify(e.doc), clash: null, tab: 'goods', at: {}, line: null, add: {}, find: '', see: null, deep: false, undo: null, said: '', unsaved: '' }; msg = null; renaming = null; wait = null; draw(); panel.scrollTop = 0; document.getElementById('mk-close').focus({ preventScroll: true }); };
  const focus = (key) => { const f = body.querySelector(`[data-f="${key}"]`); f?.focus({ preventScroll: true }); f?.scrollIntoView({ block: 'nearest' }); };
  function back() {
    if (ed) {
      const id = ed.doc.id;
      if (!save()) return asked();
      ed = null; clearTimeout(timer); draw(); panel.scrollTop = 0; body.querySelector(`[data-mk="open"][data-id="${CSS.escape(id)}"]`)?.focus({ preventScroll: true }); return;
    }
    panel.hidden = true; msg = null; wait = null; renaming = null; opener.focus({ preventScroll: true });
  }
  // Adds what the form holds, or says beside it why the linter would not have it.
  function add(f) {
    const w = placeNow(), r = addLine(ed.doc, w, { ...f, ...(f.item ? {} : { name: f.q }) });
    if (r.why) { ed.add = { ...f, why: r.why }; draw(); return; }
    const row = lineRow(linesAt(r.doc, w).find((l) => l.id === r.id), w);
    ed.add = {}; ed.line = null; ed.find = ''; ed.undo = null; ed.said = `${row.name} is added${row.says ? `: ${row.says}` : ''}.`; sent = Date.now(); edit(r.doc); focus('add:q');
  }
  const pick = (id) => { const g = findGoods(ed.add.q).find((x) => x.id === id); if (!choicesFor(id).length && placeNow().kind === 'list') return add({ item: id }); ed.add = { q: g?.name ?? ed.add.q, item: id }; draw(); focus(choicesFor(id)[0] ? `add:${choicesFor(id)[0].key}` : placeNow().kind === 'loot' ? 'add:qty' : 'add:price'); };
  const own = () => { ed.add = { q: ed.add.q, own: true }; draw(); focus(placeNow().kind === 'loot' ? 'add:qty' : 'add:price'); };
  const removed = (doc, words) => { ed.undo = ed.doc; ed.said = words; ed.line = null; sent = Date.now(); edit(doc); };
  // To the thing a path names: its page, its part, its line open.
  function goTo(path) {
    const [key, id, , line] = path.split('/'); ed.tab = key === 'lists' ? 'goods' : key; ed.at[ed.tab] = id; ed.line = line ?? null; ed.add = {}; ed.find = ''; if (['markup', 'buys', 'haggle'].includes(path.split('/')[2])) ed.deep = true;
    draw(); (line ? body.querySelector(`[data-row="${CSS.escape(line)}"]`) : body.querySelector('.mk-parts'))?.scrollIntoView({ block: 'center' });
  }
  function toCard(id) {
    const [kind, part] = seen(); if (kind === 'loot') return goTo(linesAt(ed.doc, { kind: 'loot', id: part }).some((l) => l.id === id) ? `loot/${part}/lines/${id}` : `loot/${part}`);
    if (linesAt(ed.doc, { kind: 'special', id: part }).some((l) => l.id === id)) return goTo(`stores/${part}/special/${id}`);
    const l = ed.doc.lists.find((x) => x.lines.some((y) => y.id === id)); if (l) goTo(`lists/${l.id}/lines/${id}`);
  }

  const ofList = {
    new: () => { const doc = newMarket(), r = apply((l) => addMarket(l, doc)); if (!r.ok) { tell(r.error, true); return draw(); } openMarket(doc.id); const n = body.querySelector('[data-f="name"]'); n.focus({ preventScroll: true }); n.select(); },
    import: () => file.click(), open: openMarket,
    rename: (id) => { renaming = id; draw(); body.querySelector('.mc-rename input').focus(); },
    copy: (id) => { read(); const e = at(list, id), r = apply((l) => (e ? copyMarket(l, e.doc) : GONE)); tell(r.ok ? `A copy of ${e.doc.name} was made.` : r.error, !r.ok); draw(); },
    export: (id) => { read(); const e = at(list, id); if (e) download(e.doc); draw(); },
    replace: () => { const { doc } = wait, r = apply((l) => replaceMarket(l, doc)); wait = null; tell(r.ok ? `${doc.name} was imported.` : r.error, !r.ok); draw(); },
    both: () => { const { doc } = wait, r = apply((l) => copyMarket(l, doc)); wait = null; tell(r.ok ? `${doc.name} was imported as a copy.` : r.error, !r.ok); draw(); },
    no: () => { wait = null; renaming = null; draw(); },
  };
  const ofEditor = {
    tab: (id) => { if (id === 'see' && page() !== 'see') { const tab = page(); if (tab !== 'goods' && partId(tab)) ed.see = `${WHERE[tab]}:${partId(tab)}`; } ed.tab = id; ed.line = null; ed.add = {}; ed.find = ''; ed.said = ''; if (id !== 'see' && id !== 'goods' && partId(id)) ed.see = `${WHERE[id]}:${partId(id)}`; draw(); },
    part: (id) => { const tab = page(); ed.at[tab] = id; ed.line = null; ed.add = {}; ed.find = ''; if (tab !== 'goods') ed.see = `${WHERE[tab]}:${id}`; draw(); },
    'new-part': () => { const tab = page(), r = addPart(ed.doc, WHERE[tab]); ed.at[tab] = r.id; ed.line = null; ed.add = {}; ed.undo = null; ed.said = ''; if (tab !== 'goods') ed.see = `${WHERE[tab]}:${r.id}`; edit(r.doc); focus('part:name'); body.querySelector('[data-f="part:name"]').select(); },
    line: (id) => { ed.line = ed.line === id ? null : id; draw(); }, pick, own, add: () => add(ed.add), 'drop-form': () => { ed.add = {}; draw(); focus('add:q'); },
    drop: (id) => { const w = placeNow(), l = linesAt(ed.doc, w).find((x) => x.id === id); removed(dropLine(ed.doc, w, id), `${lineRow(l, w).name} is taken out.`); },
    undo: () => { const doc = ed.undo; ed.undo = null; ed.said = ''; edit(doc); },
    srd: () => { const id = partId('goods'), r = srdLines(ed.doc, id); if (!r.added) { ed.undo = null; ed.said = 'Every SRD weapon and suit of armor is in this list already.'; return draw(); } removed(r.doc, `${r.added} things are added at the SRD's prices.`); },
    go: goTo, 'export-this': () => { if (save()) download(ed.doc); else asked(); },
    mine: () => { const doc = ed.doc, r = apply((l) => keepMine(l, doc)); if (!r.ok) { ed.unsaved = r.error; return check(); } ed.clash = null; ed.unsaved = r.unsaved ?? ''; hold(at(r.list, r.id).doc); draw(); },
    theirs: () => { read(); const e = at(list, ed.doc.id); ed.clash = null; ed.unsaved = ''; if (e) { hold(e.doc); ed.undo = null; } else ed = null; draw(); },
  };
  panel.addEventListener('click', (ev) => {
    const card = ed && ev.target.closest('#mk-see [data-line]'); if (card) return toCard(card.dataset.line);
    const b = ev.target.closest('[data-mk]'); if (!b || b.disabled) return;
    const k = b.dataset.mk, id = b.dataset.id;
    if (sameTap(Date.now(), sent, true)) return;       // the page moved under the finger: the second half of a double tap does nothing
    if (['delete', 'drop-part'].includes(k) && !b.classList.contains('sure')) sent = Date.now();       // nor is the tap that arms it and the one that deletes one double tap
    if (k === 'delete') return twoTap(b, 'Tap again to delete', '', () => { const name = list.find((e) => e.doc.id === id)?.doc.name, r = apply((l) => removeMarket(l, id)); tell(r.ok ? `${name} was deleted.` : r.error, !r.ok); sent = Date.now(); draw(); });
    if (k === 'drop-part') return twoTap(b, 'Tap again to delete', '', () => { const kind = WHERE[page()], part = partsOf(page()).find((x) => x.id === id); removed(dropPart(ed.doc, kind, id), `${named(part, 'part')} is deleted.`); });
    (ed ? ofEditor : ofList)[k]?.(id);
  });
  panel.addEventListener('submit', (ev) => { ev.preventDefault(); const id = ev.target.dataset.rename, name = ev.target.elements.name.value, r = apply((l) => renameMarket(l, id, name)); if (r.ok) renaming = null; msg = r.ok ? null : { words: r.error, bad: true }; draw(); });
  panel.addEventListener('toggle', (ev) => { if (ed && ev.target.matches('.mk-deep')) ed.deep = ev.target.open; }, true);
  // A field: typed in, or chosen. What is typed changes the market at once; the page around the field stays as it is.
  function typed(el, value) {
    const [what_, ...rest] = el.dataset.f.split(':'), key = rest.join(':'), pressed = el.matches('select, [type=checkbox]');
    if (what_ === 'see') { ed.see = value; return lookAgain(); }
    if (what_ === 'find') { ed.find = value; return filter(); }
    if (what_ === 'add') {
      const picked = ed.add.item || ed.add.own; ed.add = { ...ed.add, [key]: value, why: '' };
      if (key === 'q' && ed.add.item) { ed.add = { q: value }; draw(); } else if (key === 'q' && !picked) body.querySelector('#mk-goods').innerHTML = goods(); else if (pressed) draw();
      return;
    }
    const tab = page(), w = placeNow(), id = w.id;
    if (what_ === 'name') { edit({ ...ed.doc, name: value }, false); bar.show(['My markets', value.trim() || 'A market with no name']); }
    else if (what_ === 'part') { edit(setPart(ed.doc, WHERE[tab], id, key, value), false); if (key === 'name') body.querySelector(`.mk-parts [data-id="${CSS.escape(id)}"]`).textContent = named({ name: value }, { list: 'list', store: 'store', loot: 'loot package' }[WHERE[tab]]); }
    else if (what_ === 'uses') edit(useList(ed.doc, id, key, value), false);
    else if (what_ === 'coin') edit(setCoin(ed.doc, id, key, value), false);
    else if (what_ === 'line') { edit(setLine(ed.doc, w, ed.line, key, value), pressed); const l = linesAt(ed.doc, w).find((x) => x.id === ed.line), at_ = body.querySelector(`[data-row="${CSS.escape(ed.line)}"] .sd-what`); if (l && at_) at_.innerHTML = what(lineRow(l, w)); }
  }
  panel.addEventListener('input', (ev) => { const el = ev.target; if (ed && el.dataset.f && el.matches('input:not([type=checkbox])')) typed(el, el.value); });
  panel.addEventListener('change', (ev) => { const el = ev.target; if (ed && el.dataset.f && el.matches('select, [type=checkbox]')) typed(el, el.matches('select') ? el.value : el.checked); });
  panel.addEventListener('keydown', (ev) => {
    ev.stopPropagation();
    if (ev.key === 'Escape') { ev.preventDefault(); if (renaming || wait) ofList.no(); else if (ed && (ed.add.item || ed.add.own)) ofEditor['drop-form'](); else back(); return; }
    if (ev.key !== 'Enter' || ev.isComposing || !ed || !ev.target.matches('[data-form="add"] input:not([type=checkbox])')) return;
    ev.preventDefault();
    if (ed.add.item || ed.add.own) return add(ed.add);
    const t = (ed.add.q ?? '').trim().toLowerCase(), same = findGoods(t).find((g) => g.name.toLowerCase() === t); if (!t) return;       // Enter takes the pack's goods of that very name, or a thing of its own
    if (!same) own(); else if (!body.querySelector(`#mk-goods [data-id="${CSS.escape(same.id)}"]`)?.disabled) pick(same.id);
  });
  file.addEventListener('change', async () => {
    const f = file.files[0]; file.value = ''; if (!f) return;
    let r; try { r = f.size > LIMITS.fileBytes ? { problems: ['That file is too large to be a market.'] } : readFile(await f.text()); } catch { r = { problems: ['The file could not be read.'] }; }
    if (ed || panel.hidden) return;
    wait = null; msg = null;
    if (r.problems) tell(`${f.name} was not imported.`, true, r.problems);
    else {
      const had = list.find((e) => e.doc.id === r.doc.id)?.doc, a = had ? null : apply((l) => addMarket(l, r.doc, true));
      if (had) wait = { doc: r.doc, words: `${had.name} is in My markets already, as version ${had.version}. The file is version ${r.doc.version}.` }; else tell(a.ok ? `${r.doc.name} was imported.` : a.error, !a.ok);
    }
    draw(); body.querySelector('.sd-ask, .sd-said')?.scrollIntoView({ block: 'nearest' });
  });
  wide.addEventListener('change', () => { if (ed) draw(); });
  document.addEventListener('visibilitychange', () => { if (ed && timer) save(); });
  window.addEventListener('pagehide', () => { if (ed && !save()) ofEditor.mine(); });       // nobody is left to ask: both are kept
  window.addEventListener('storage', (ev) => { if (ev.key === KEY || ev.key === null) follow(); });
  opener.addEventListener('click', () => { read(); msg = null; draw(); panel.hidden = false; panel.scrollTop = 0; document.getElementById('mk-close').focus({ preventScroll: true }); });
  read();
  return { docs: () => { read(); return list.map((e) => e.doc); }, brought: (id) => { apply((l) => leftDevice(l, id)); } };
}
