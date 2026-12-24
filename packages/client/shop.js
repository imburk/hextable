// The storefront: the screen a player buys from (docs/specs/shops.md, Decisions 3, 4, 8 and 9; #2120, part 1: look and buy).
// The first half is pure (rows, words, which buttons), read from the shops a player is sent (`state.shops`, rules view-shops.js) and tested in
// Node; `initShop` at the foot draws it. Every price, coin and refusal is the engine's: prices come with the view, sums are written by its own
// `formatCp` and `formatCoins`, and whether Buy goes through is asked of `apply()` itself on a copy (`buyWhy`).
// Not here yet: Sell, loot packages, buying with help, haggling, and the DM's own storefront (parts 2 and 3 of the issue).
import { escStrict as esc } from './esc.js';
import { apply, ownerOf } from './shared/engine.js';
import { formatCoins, formatCp } from './shared/market.js';
import { col } from './shared/grid.js';
import { under } from './shared/space.js';
import { CONTENT } from './shared/content/index.js';

// ---------- pure ----------
// "the Outfitter", but a name with its own article or an owner as it is: the engine's rule (engine/trade.js `the`, which engine.js does not pass on).
export const theShop = (n) => (/^(the|a|an) /i.test(n) || /\S's\b/.test(n) ? n : `the ${n}`);
const capital = (t) => t.charAt(0).toUpperCase() + t.slice(1);
export const storesOf = (state) => (state?.shops ?? []).filter((x) => x.kind === 'store');
const KIND = { weapon: 'Weapon', armour: 'Armour', magic: 'Magic item', gear: 'Gear', trade: 'Trade goods', valuable: 'Valuable' };
export const kindWord = (k) => KIND[k] ?? KIND.gear;
const defOf = (line) => { for (const t of ['items', 'weapons', 'armour']) if (typeof line.item === 'string' && Object.hasOwn(CONTENT[t], line.item)) return CONTENT[t][line.item]; return null; };

// The characters this player may shop with: theirs, alive.
export const shoppers = (state, userId) => Object.values(state?.entities ?? {}).filter((e) => e.side === 'party' && e.abil && !e.dead && !!userId && ownerOf(state, e) === userId);

// The offer standing for this character on a line, if any (a quote to sell is another thing).
const offerFor = (shop, line, who) => (shop.quotes ?? []).find((q) => !q.sell && q.line === line.id && q.for === who);
// The cards of a store, in order: goods just revealed, then by kind, then by name. `fresh` holds the line ids revealed while this page was open.
export function rowsOf(shop, who = null, fresh = new Set()) {
  return (shop?.lines ?? []).map((l) => {
    const q = offerFor(shop, l, who), price = q ? q.price : l.price;
    return { id: l.id, name: l.name, kind: l.kind, price, priceText: formatCp(price), ...(q && q.price !== l.price ? { was: formatCp(l.price) } : {}),
      ...(l.qty !== undefined ? { left: l.qty } : {}), stock: l.qty === undefined ? '' : l.qty <= 0 ? 'Sold out' : `${l.qty} left`, out: l.qty !== undefined && l.qty <= 0, fresh: fresh.has(l.id),
      ...(l.art !== undefined ? { art: l.art } : {}), ...(l.note !== undefined ? { note: l.note } : {}) };
  }).sort((a, b) => Number(b.fresh) - Number(a.fresh) || kindWord(a.kind).localeCompare(kindWord(b.kind)) || a.name.localeCompare(b.name));
}
// What the detail says of a line beside its price: its kind, whether it needs Attunement, and the pack's own short text.
export function aboutLine(line) {
  const d = defOf(line);
  return { sub: [kindWord(line.kind), d?.attunement ? 'needs Attunement' : ''].filter(Boolean).join(', '), text: [line.note, d?.text].filter((t) => typeof t === 'string' && t).join(' ') };
}
export const purseText = (e) => formatCoins(e?.coins);
// Where the character stands, from the store's own `here` list; '' when the store has no area this player was sent.
export function placeWords(shop, e) {
  if (!shop?.area || !shop.here || !e) return '';
  return shop.here.includes(e.id) ? `${e.name} is in ${theShop(shop.name)}.` : `Walk ${e.name} into ${theShop(shop.name)}'s area to trade.`;
}

// Why this character may not buy this: the engine's own sentence, or '' when it would go through (or when a copy cannot tell; the table then
// says so when Buy is pressed). The view is not a state the engine can trade in (a player's shop has only what they may know), so the one
// line is laid out as a shop of its own, at the price the engine sent, on a copy of the state. Two things a player is not sent are left to the table:
// the shop's area when none of it was sent (it may have no place, or one not yet seen), and the damage type of an item that has one.
export function buyWhy(state, shop, line, who, qty, userId) {
  const me = state?.entities?.[who]; if (!me || !line) return '';
  const area = shop.area ?? (state.map && me.pos ? { level: under(state.map, me.pos)?.level.id, hexes: [col(me.pos)] } : null);
  const keep = line.item !== undefined && CONTENT.items[line.item]?.variant !== 'damageType';
  const probe = { id: 's1', kind: 'store', name: shop.name, from: null, lists: [], markup: 100, buys: {}, haggle: {}, shown: 'all', quotes: (shop.quotes ?? []).filter((q) => q.for === who && q.line === line.id), joint: [], waits: {}, seq: 0, at: { area: 'here' },
    lines: [{ id: line.id, name: line.name, kind: line.kind, ...(keep ? { item: line.item } : {}), ...(line.base !== undefined ? { base: line.base } : {}), ...(line.spell !== undefined ? { spell: line.spell } : {}) }],
    overrides: { [line.id]: { price: line.price, ...(line.qty !== undefined ? { qty: line.qty } : {}) } } };
  try {
    const s = structuredClone({ ...state, timeline: [], shops: [probe], shopAlias: ['s1'], markets: [] });
    if (s.map) s.map.areas = area ? [{ id: 'here', name: shop.name, ...area }] : [];
    const r = apply(s, { type: 'buy', actor: who, shop: 'sh1', line: line.id, qty }, { role: 'player', userId });
    return r.ok ? '' : r.error;
  } catch { return ''; }
}
// The Buy button for a line: its words, how many it is for, and why it is grey ('' when it is not).
export function buyButton(state, shop, lineId, who, qty, userId) {
  const line = shop?.lines?.find((l) => l.id === lineId); if (!line) return null;
  const row = rowsOf(shop, who).find((r) => r.id === lineId), most = Math.max(1, Math.min(99, line.qty ?? 99)), n = Math.max(1, Math.min(most, Math.trunc(qty) || 1));
  const why = who ? buyWhy(state, shop, line, who, n, userId) : 'You have no character to buy with.';
  return { qty: n, most, words: `Buy${n > 1 ? ` ${n}` : ''} for ${formatCp(row.price * n)}`, why, action: { type: 'buy', actor: who, shop: shop.id, line: line.id, qty: n } };
}
// The log line of a purchase (Decision 9). `n(id)`: a creature's name.
export function boughtWords(ev, n, shops = []) {
  const shop = shops.find((x) => x.id === ev.shop), at = shop ? ` at ${theShop(shop.name)}` : '';
  const said = `${n(ev.id)} buys ${ev.qty > 1 ? `${ev.name} x${ev.qty}` : ev.name}${at} for ${formatCp(ev.price)}`;
  if (ev.payers) return `${said}: ${ev.payers.map((p) => `${n(p.id)} ${formatCp(p.paid)}`).join(', ')}.`;
  return `${said}${ev.change && Object.keys(ev.change).length ? ` (paid ${formatCoins(ev.paid)}, ${formatCoins(ev.change)} back)` : ''}.`;
}
export const openWords = (name) => `${capital(theShop(name))} is open.`;

// ---------- the screen ----------
const ICON = {        // one drawing for each kind of goods, in the text colour
  weapon: '<path d="M19 3l2 0 0 2L10 16l-3-3zM5 13l6 6M8 16l-5 5"/>', armour: '<path d="M12 3l8 3v6c0 5-4 8-8 9-4-1-8-4-8-9V6z"/>', magic: '<path d="M12 2l2.5 7.500L22 12l-7.500 2.500L12 22l-2.500-7.500L2 12l7.500-2.500z"/>',
  gear: '<path d="M6 9h12l2 12H4zM9 9V6a3 3 0 016 0v3"/>', trade: '<path d="M3 8l9-5 9 5v9l-9 5-9-5zM3 8l9 5 9-5M12 13v9"/>', valuable: '<path d="M7 4h10l4 6-9 11L3 10zM3 10h18"/>',
};
const icon = (k) => `<svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round" stroke-linecap="round">${ICON[k] ?? ICON.gear}</svg>`;
const TOAST_MS = 12000, SENT_MS = 1200;        // SENT_MS: a second tap on Buy before the table has answered is the first one again, not a second purchase

// `row`: the menu's row; `foldMenu` puts the menu away; `busy()` is true when a tap only skipped what is playing (app.js `skippedBy`).
export function initShop({ act, state, me, isPlayer, selected, foldMenu, busy, assetUrl }) {
  const $ = (id) => document.getElementById(id), wrap = $('shop'), note = $('shop-toast'), row = $('menu-shops');
  let open = null, who = null, line = null, qty = 1, from = null, told = null, timer = null, sent = 0;
  const fresh = new Map();                                  // shop id -> Set of line ids revealed while this page was open
  const now = () => (isPlayer() ? storesOf(state()) : []);
  const shopNow = () => now().find((x) => x.id === open) ?? null;
  const hush = () => { clearTimeout(timer); told = null; note.hidden = true; };

  function pictures() {
    for (const img of wrap.querySelectorAll('img[data-art]:not([src])')) assetUrl(img.dataset.art).then((u) => { img.src = u; }, () => { img.outerHTML = icon(img.dataset.kind); });
  }
  const art = (r) => (r.art && !r.art.startsWith('icon:') ? `<img data-art="${esc(r.art)}" data-kind="${esc(r.kind)}" alt="">` : icon(r.kind));
  const price = (r) => `${r.was ? `<s>${esc(r.was)}</s> ` : ''}${esc(r.priceText)}`;

  function draw() {
    const shop = shopNow(); if (!shop) return close();
    const s = state(), mine = shoppers(s, me());
    if (!mine.some((e) => e.id === who)) who = (mine.find((e) => e.id === selected()) ?? mine[0])?.id ?? null;
    const e = s.entities[who], rows = rowsOf(shop, who, fresh.get(shop.id)), at = rows.find((r) => r.id === line);
    if (!at) line = null;
    const b = at ? buyButton(s, shop, line, who, qty, me()) : null, about = at ? aboutLine(shop.lines.find((l) => l.id === line)) : null;
    if (b) qty = b.qty;
    const html = `<div class="sh-card" role="dialog" aria-modal="true" aria-labelledby="sh-name">
      <header><h2 id="sh-name" tabindex="-1">${esc(shop.name)}</h2><button type="button" class="sh-x" data-sh="close" aria-label="Close">&times;</button></header>
      ${shop.blurb ? `<p class="sh-blurb">${esc(shop.blurb)}</p>` : ''}
      <div class="sh-purse">${mine.length > 1 ? `<select id="sh-who" aria-label="Who is buying">${mine.map((x) => `<option value="${esc(x.id)}"${x.id === who ? ' selected' : ''}>${esc(x.name)}</option>`).join('')}</select>` : `<b>${esc(e?.name ?? 'No character')}</b>`}
        ${e ? `<span id="sh-coins">${esc(purseText(e))}</span>` : ''}</div>
      ${placeWords(shop, e) ? `<p class="sh-place">${esc(placeWords(shop, e))}</p>` : ''}
      <ul class="sh-grid">${rows.map((r) => `<li><button type="button" class="sh-item${r.out ? ' out' : ''}" data-line="${esc(r.id)}" aria-pressed="${r.id === line}"><span class="sh-art">${art(r)}</span><b>${esc(r.name)}</b><span class="sh-price">${price(r)}</span>${r.fresh || r.stock ? `<small>${[r.fresh ? 'New' : '', r.stock].filter(Boolean).join(', ')}</small>` : ''}</button></li>`).join('') || '<li class="note">Nothing is on the shelf.</li>'}</ul>
      ${b ? `<section class="sh-detail" aria-label="${esc(at.name)}"><div class="sh-dhead"><span class="sh-art">${art(at)}</span><div><h3>${esc(at.name)}</h3><small>${esc(about.sub)}</small></div><button type="button" class="sh-x" data-sh="back" aria-label="Back to the shelf">&times;</button></div>
        ${about.text ? `<p class="sh-text">${esc(about.text)}</p>` : ''}
        <div class="sh-buy"><span class="sh-step" role="group" aria-label="How many"><button type="button" data-sh="less" aria-label="One fewer"${b.qty <= 1 ? ' disabled' : ''}>&minus;</button><b aria-live="polite">${b.qty}</b><button type="button" data-sh="more" aria-label="One more"${b.qty >= b.most ? ' disabled' : ''}>+</button></span>
        <button type="button" class="sh-go" data-sh="buy"${b.why ? ' disabled aria-describedby="sh-why"' : ''}>${esc(b.words)}</button></div>
        ${b.why ? `<p id="sh-why" class="sh-why">${esc(b.why)}</p>` : ''}</section>` : ''}</div>`;
    if (wrap.dataset.sig === html) return;
    // Drawn again under a finger or a reader: the scroll and the focus stay where they were.
    const f = wrap.contains(document.activeElement) ? document.activeElement : null, sel = f?.id ? `#${f.id}` : f?.dataset.line ? `[data-line="${CSS.escape(f.dataset.line)}"]` : f?.dataset.sh ? `[data-sh="${f.dataset.sh}"]` : null;
    const top = wrap.querySelector('.sh-grid')?.scrollTop ?? 0;
    wrap.dataset.sig = html; wrap.innerHTML = html; wrap.querySelector('.sh-grid').scrollTop = top;
    if (f) { const back = sel && wrap.querySelector(sel); (back && !back.disabled ? back : $('sh-name')).focus({ preventScroll: true }); }
    pictures();
  }
  function show(id) {
    if (!now().some((x) => x.id === id) || state().encounter) return;
    from = document.activeElement; hush(); foldMenu();
    open = id; line = null; qty = 1; who = null; wrap.hidden = false;
    draw(); $('sh-name')?.focus({ preventScroll: true });
  }
  function close() {
    if (open === null) return;
    open = null; line = null; wrap.hidden = true; wrap.innerHTML = ''; delete wrap.dataset.sig;
    if (from?.isConnected && from.getClientRects().length) from.focus({ preventScroll: true });
    from = null;
  }
  const back = () => { const was = line; line = null; qty = 1; draw(); wrap.querySelector(`[data-line="${CSS.escape(was)}"]`)?.focus({ preventScroll: true }); };

  wrap.addEventListener('click', (ev) => {
    if (ev.target === wrap) return close();
    const item = ev.target.closest('[data-line]'), b = ev.target.closest('[data-sh]');
    if (item) { line = item.dataset.line; qty = 1; draw(); wrap.querySelector(`[data-line="${CSS.escape(line)}"]`)?.scrollIntoView({ block: 'nearest' }); return; }
    if (!b) return;
    if (b.dataset.sh === 'close') close();
    else if (b.dataset.sh === 'back') back();
    else if (b.dataset.sh === 'less' || b.dataset.sh === 'more') { qty += b.dataset.sh === 'more' ? 1 : -1; draw(); }
    else if (b.dataset.sh === 'buy') { if (Date.now() - sent < SENT_MS || busy()) return; const go = buyButton(state(), shopNow(), line, who, qty, me()); if (go && !go.why && act(go.action)) sent = Date.now(); }
  });
  wrap.addEventListener('change', (ev) => { if (ev.target.id === 'sh-who') { who = ev.target.value; draw(); } });
  wrap.addEventListener('keydown', (ev) => {
    ev.stopPropagation();                                   // the map's keys do not walk the party behind the counter
    if (ev.key === 'Escape') { ev.preventDefault(); if (line) back(); else close(); }
    if (ev.key !== 'Tab') return;
    const all = [...wrap.querySelectorAll('button, select')].filter((x) => !x.disabled), first = all[0], last = all.at(-1);
    if (ev.shiftKey && (ev.target === first || ev.target.id === 'sh-name')) { ev.preventDefault(); last.focus(); } else if (!ev.shiftKey && ev.target === last) { ev.preventDefault(); first.focus(); }
  });
  row.addEventListener('click', (ev) => { const b = ev.target.closest('[data-shop]'); if (b) show(b.dataset.shop); });
  $('shop-look').onclick = () => { if (told) show(told); };
  $('shop-later').onclick = hush;

  // After every update, with its events.
  function events(evs) {
    if (!isPlayer()) return;
    for (const ev of evs ?? []) {
      if (ev.type === 'goodsRevealed') { if (!fresh.has(ev.shop)) fresh.set(ev.shop, new Set()); fresh.get(ev.shop).add(ev.line); }
      if (ev.type !== 'shopShown' || open !== null || state().encounter || !now().some((x) => x.id === ev.shop)) continue;
      told = ev.shop; $('shop-says').textContent = openWords(ev.name); note.hidden = false;
      clearTimeout(timer); timer = setTimeout(hush, TOAST_MS);
    }
    if ((evs ?? []).some((ev) => ev.type === 'bought' && ev.id === who)) { sent = 0; qty = 1; }
  }
  function refresh() {
    const s = state(), fight = !!s?.encounter, list = fight ? [] : now();
    const html = list.map((x) => `<button type="button" class="menu-row" data-shop="${esc(x.id)}"><span class="mr-sym" aria-hidden="true">${icon('gear')}</span><span class="mr-name">${esc(x.name)}</span><span class="mr-sum">Shop</span><span class="mr-chev" aria-hidden="true">&rsaquo;</span></button>`).join('');
    if (row.dataset.sig !== html) { row.dataset.sig = html; row.innerHTML = html; }
    row.hidden = !list.length;
    if (told && !list.some((x) => x.id === told)) hush();
    if (open !== null) { if (fight) close(); else draw(); }       // a fight closes it (Decision 8); a shop taken back closes itself in `draw`
  }
  function reset() { fresh.clear(); hush(); close(); }
  return { events, refresh, reset, open: show, close };
}
