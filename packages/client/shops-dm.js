// The DM's shop controls (docs/specs/shops.md, Decision 8, stage P6; #2123): the "Shops" part of DM tools' "Scenes and handouts" screen. The shops in the game and who has been
// shown each, the markets, opening a shop, showing it and closing it. The first half is pure and tested in Node on what `apply()` makes; `initShopsDM` at the foot draws it.
// It sends only the engine's own actions (`market`, `openShop`, `showShop`, `shopEdit`, `closeShop`), and every refusal is the engine's or its linter's sentence, asked of `apply()` on a copy.
// A shop opens shown to nobody, and showing it is always two taps: "Show to…", then to whom.
import { escStrict as esc } from './esc.js';
import { apply, marketEnv, objectName, placeProblem } from './shared/engine.js';
import { col } from './shared/grid.js';
import { CONTENT } from './shared/content/index.js';
import { lintMarket, migrateMarket } from './shared/market.js';
import { dmShop, hasCoins, sameTap, shopsOf, theShop } from './shop.js';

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
  const action = { type: 'market', add: doc }, r = ask(state, action);
  if (!r.ok) {
    let all = []; try { all = lintMarket(migrateMarket(structuredClone(doc)), marketEnv()); } catch { /* the engine's own sentence is enough */ }
    return { problems: all.length ? all : [r.error] };
  }
  const had = marketsOf(state).find((m) => m.id === doc.id), seen = had ? shopsOf(state).filter((x) => x.from?.market === had.id && isShown(x)) : [];
  return { action, ...(seen.length ? { sure: `${had.name} is in the game as version ${had.version}; this is version ${doc.version}. Players have been shown ${namesOf(seen.map((x) => theShop(x.name)))}, and would see what changes there at once.` } : {}) };
}
export function marketRows(state) {
  return marketsOf(state).map((m) => ({ id: m.id, name: m.name, version: m.version, holds: [count(m.stores?.length ?? 0, 'store'), count(m.loot?.length ?? 0, 'loot package')].join(', '),
    stores: (m.stores ?? []).map((t) => opener('store', m, t)), loot: (m.loot ?? []).map((t) => opener('loot', m, t)), remove: button(state, 'Remove', { type: 'market', remove: m.id }) }));
}
// ---------- opening ----------
const opener = (kind, m, t) => ({ name: t.name, action: { type: 'openShop', kind, market: m.id, template: t.id } });
// The action of an opener with the name typed, if any: a template keeps its own name when none is; a shop from nothing needs one, which the engine says.
export function openAction(state, action, name = '') {
  const a = { ...action, ...(String(name).trim() ? { name: String(name).trim() } : {}) };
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
    return { id: x.id, name: x.name, kind: x.kind === 'loot' ? 'Loot package' : 'Store', shown: isShown(x), who: shownTo(x, players), ...(why ? { place: `${why} Players shown it can look, but not buy or sell.` } : {}),
      sees: `Players shown it see ${open || !coins ? count(open, x.kind === 'loot' ? 'thing' : 'line of goods', x.kind === 'loot' ? 'things' : 'lines of goods') : ''}${coins ? `${open ? ' and ' : ''}the coins` : ''}.${hidden ? ` ${hidden} more ${hidden === 1 ? 'stays' : 'stay'} hidden.` : ''}` };
  });
}
// Showing it: to everyone, or to those ticked. `picks`: a Set of player ids.
export const showAll = (id) => ({ type: 'showShop', shop: id, to: 'all' });
export const hideAll = (id) => ({ type: 'showShop', shop: id, to: 'none' });
export function showPicked(id, picks, players) {
  const to = [...picks];
  return { words: to.length ? `Show to ${namesOf(to.map((u) => players.find((p) => p.id === u)?.name ?? 'someone not here'))} only` : 'Tick who sees it', why: to.length ? '' : 'Nobody is ticked.', action: { type: 'showShop', shop: id, to } };
}
// ---------- where a shop is (Decision 4) ----------
// A store stands in one of the map's shop areas, a loot package lies at one of its objects (chests and the like first), and either may be nowhere. `now` is the id it has ('' for none);
// `lost` says it has one that is not on the map in play. `none`: what to do when there is nothing to choose from.
export function placeTool(state, shop) {
  const store = shop.kind === 'store', map = state.map, now = (store ? shop.at?.area : shop.at?.object) ?? '', level = (id) => ((map?.levels?.length ?? 0) > 1 ? map.levels.find((l) => l.id === id)?.name ?? '' : '');
  const words = (name, ...more) => [name, ...more].filter(Boolean).join(', ');
  const kindOf = (o) => (Object.hasOwn(CONTENT.objects, o.def) ? CONTENT.objects[o.def].kind : null);
  const all = store ? (map?.areas ?? []).map((a) => ({ id: a.id, name: words(a.name, level(a.level)) }))
    : (map?.objects ?? []).filter((o) => kindOf(o) && kindOf(o) !== 'door').map((o) => ({ id: o.id, name: words(objectName(o), level(o.level), `at ${col(o.at)}`), first: ['chest', 'crate', 'pile'].includes(o.def) })).sort((a, b) => Number(b.first) - Number(a.first) || a.name.localeCompare(b.name));
  return { now, choices: all.map(({ id, name }) => ({ id, name })), lost: !!now && !all.some((x) => x.id === now), nowhere: store ? 'No place on the map' : 'No place: taken from anywhere',
    none: all.length ? '' : store ? 'This map has no shop areas. One is drawn in the map editor.' : 'This map has no objects to put it at.' };
}
export const placeAction = (state, shop, id) => button(state, 'Put it there', { type: 'shopEdit', shop: shop.id, set: { at: id ? (shop.kind === 'store' ? { area: id } : { object: id }) : null } });
export const closeAsks = (row) => `Close ${theShop(row.name)}? ${row.shown ? 'Players lose sight of it, and its' : 'Its'} shelf, prices and offers go. Undo brings it back.`;

// ---------- the screen ----------
const FILE_MOST = 4 * 1024 * 1024;       // a file no market comes near is not read into the page; the engine and the table have their own, smaller limits
// `players()`: those at the table; `open(id)`: the storefront of a shop.
export function initShopsDM({ mount, act, state, isDM, players, open }) {
  let ed = null;       // the shop being edited: { id, tab, f: what is typed and not sent yet, by field, bad: { at, words } }
  let ask = null, picks = new Set(), typed = '', said = null, wait = null, sent = 0, answered = true, turn = 0, look = null;       // ask: { kind: 'show' | 'close' | 'remove', id }
  mount.innerHTML = `<h3>Shops</h3><div id="sd-body"></div><input type="file" id="sd-file" accept=".json,application/json" aria-label="Market file" hidden>`;
  const body = mount.querySelector('#sd-body'), file = mount.querySelector('#sd-file');
  const btn = (k, words, { id = '', cls = '', off = false, more = '' } = {}) => `<button type="button" data-sd="${k}"${id !== '' ? ` data-id="${esc(id)}"` : ''}${cls ? ` class="${cls}"` : ''}${off ? ' disabled' : ''}${more}>${esc(words)}</button>`;

  function shopCard(r, ps, fight) {
    const on = (k) => (k === 'edit' ? ed?.id === r.id : ask?.kind === k && ask.id === r.id), there = [...ps, ...[...picks].filter((u) => !ps.some((p) => p.id === u)).map((id) => ({ id, name: 'Someone not at the table' }))], go = on('show') ? showPicked(r.id, picks, ps) : null;
    return `<li class="sd-shop${r.shown ? '' : ' hid'}" data-shop-row="${esc(r.id)}"><p class="sd-head"><b tabindex="-1">${esc(r.name)}</b> <small>${r.kind}</small> <em class="${r.shown ? 'sd-on' : 'sh-tag'}">${esc(r.who)}</em></p>
      ${r.place ? `<p class="note">${esc(r.place)}</p>` : ''}
      <div class="row">${btn('look', 'Look', { id: r.id, off: fight })}${btn('show', 'Show to…', { id: r.id, more: ` aria-expanded="${on('show')}"` })}${r.shown ? btn('hide', 'Hide', { id: r.id }) : ''}${btn('edit', on('edit') ? 'Done' : 'Edit', { id: r.id, more: ` aria-expanded="${on('edit')}"` })}${btn('close', 'Close…', { id: r.id, more: ` aria-expanded="${on('close')}"` })}</div>
      ${go ? `<div class="sd-ask" role="group" aria-label="Who sees ${esc(theShop(r.name))}"><p>${esc(r.sees)}</p>
        <div class="row">${btn('all', 'Show to everyone', { id: r.id, cls: 'sd-go' })}</div>
        ${there.length ? `<div class="sd-who">${there.map((p) => `<label><input type="checkbox" data-pick="${esc(p.id)}"${picks.has(p.id) ? ' checked' : ''}> ${esc(p.name)}</label>`).join('')}</div><div class="row">${btn('picked', go.words, { id: r.id, off: !!go.why })}</div>` : '<p class="note">No players are at the table yet. Shown to everyone, it is there for each who sits down.</p>'}</div>` : ''}
      ${on('close') ? `<div class="sd-ask" role="alertdialog" aria-label="Close it?"><p>${esc(closeAsks(r))}</p><div class="row">${btn('closeYes', 'Yes, close it', { id: r.id, cls: 'leave' })}${btn('no', 'Keep it')}</div></div>` : ''}${on('edit') ? editor(r) : ''}</li>`;
  }
  // The Edit panel. What is typed is kept in `ed.f` until it is sent, so an update from the table never takes it away.
  const bad = (at) => (ed.bad?.at === at ? `<p class="sd-bad" role="alert">${esc(ed.bad.words)}</p>` : '');
  function editor(r) {
    const s = state(), shop = shopsOf(s).find((x) => x.id === r.id);
    return `<div class="sd-edit" role="group" aria-label="Edit ${esc(theShop(r.name))}">${placeForm(s, shop)}</div>`;
  }
  function placeForm(s, shop) {
    const t = placeTool(s, shop), at = ed.f.at ?? t.now;
    if (t.none && !t.now) return `<p class="note">${esc(t.none)}</p>`;
    return `<label class="sd-f"><span>Where it is</span><select data-f="at"><option value="">${esc(t.nowhere)}</option>${t.lost ? `<option value="${esc(t.now)}"${at === t.now ? ' selected' : ''}>A place that is not on this map</option>` : ''}${t.choices.map((c) => `<option value="${esc(c.id)}"${c.id === at ? ' selected' : ''}>${esc(c.name)}</option>`).join('')}</select></label>
      ${t.none ? `<p class="note">${esc(t.none)}</p>` : ''}${at !== t.now ? `<div class="row">${btn('place', at ? 'Put it there' : 'Take it off the map', { cls: 'sd-go' })}</div>` : ''}${bad('place')}`;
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
    const sig = JSON.stringify([shopsOf(s), marketsOf(s).map((m) => [m.id, m.hash]), ps, fight, s.map?.areas, !!s.map?.holding, !!s.scene?.open, ed && shopsOf(s).find((x) => x.id === ed.id).kind === 'loot' ? s.map?.objects : 0]);
    if (!force && sig === last) return;
    last = sig;
    const rows = shopRows(s, ps), ms = marketRows(s);
    const html = `${said ? `<div class="sd-said${said.bad ? ' bad' : ''}" role="status"><p><b>${esc(said.words)}</b></p>${said.list ? `<ul>${said.list.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>` : ''}</div>` : ''}
      ${wait ? `<div class="sd-ask" role="alertdialog" aria-label="Replace the market?"><p>${esc(wait.sure)}</p><div class="row">${btn('replace', 'Replace it', { cls: 'sd-go' })}${btn('no', 'Leave it as it is')}</div></div>` : ''}
      ${rows.length ? `${fight ? '<p class="note">The storefront is shut while a fight goes on.</p>' : ''}<ul class="sd-list">${rows.map((r) => shopCard(r, ps, fight)).join('')}</ul>` : '<p class="note">No shop is open. A shop you open is hidden from players until you show it.</p>'}
      <h4>Open a shop</h4>
      <label class="sd-name">Name <input id="sd-name" maxlength="60" autocomplete="off" placeholder="${ms.length ? 'Leave empty for the market\'s own name' : 'The Outfitter'}" value="${esc(typed)}"></label>
      <ul class="sd-list">${ms.map(market).join('')}<li class="sd-market"><p class="sd-head"><b>From nothing</b> <small>needs a name</small></p><div class="row">${btn('open', 'Empty store', { more: ` data-act="${esc('{"type":"openShop","kind":"store"}')}"` })}${btn('open', 'Empty loot package', { more: ` data-act="${esc('{"type":"openShop","kind":"loot"}')}"` })}</div></li></ul>
      <div class="row">${btn('import', 'Import a market from a file…', { cls: ms.length ? '' : 'sd-go' })}</div>`;
    const f = body.contains(document.activeElement) ? document.activeElement : null, caret = f?.matches('input:not([type=checkbox])') ? f.selectionStart : null;
    const sel = f?.id ? `#${f.id}` : f?.dataset.f ? `[data-f="${CSS.escape(f.dataset.f)}"]` : f?.dataset.pick ? `[data-pick="${CSS.escape(f.dataset.pick)}"]` : f?.dataset.act ? `[data-act="${CSS.escape(f.dataset.act)}"]` : f?.dataset.sd ? `[data-sd="${f.dataset.sd}"]${f.dataset.id ? `[data-id="${CSS.escape(f.dataset.id)}"]` : ''}` : null;
    body.innerHTML = html;
    const back = sel && body.querySelector(sel);
    if (back && !back.disabled) { back.focus({ preventScroll: true }); if (caret !== null) back.setSelectionRange(caret, caret); }
    if (look) { const li = body.querySelector(`[data-shop-row="${CSS.escape(look)}"]`); look = null; if (li?.getClientRects().length) { li.scrollIntoView({ block: 'nearest' }); li.querySelector('b').focus({ preventScroll: true }); } }
  }
  const send = (action) => { if (!act(action)) return false; sent = Date.now(); answered = false; return true; };
  const say = (words, bad = false, list = null) => { said = { words, bad, list }; };
  const top = () => body.querySelector('.sd-said, .sd-ask')?.scrollIntoView({ block: 'nearest' });

  // Sends one change to the shop being edited, or says beside its button why the engine would not take it; what was typed for it is let go when it is sent.
  function change(k) {
    const s = state(), shop = shopsOf(s).find((x) => x.id === ed.id), make = { place: () => [placeAction(s, shop, ed.f.at), 'at'] }[k];
    if (!shop || !make) return false;
    const [go, ...typedIn] = make(); ed.bad = go.why ? { at: k, words: go.why } : null;
    if (!go.why && send(go.action)) for (const x of typedIn) delete ed.f[x];
    return true;
  }
  body.addEventListener('click', (ev) => {
    const b = ev.target.closest('[data-sd]'); if (!b || b.disabled) return;
    // Every tap here may move what is under the finger, so the second half of a double tap does nothing, whatever it lands on.
    if (sameTap(Date.now(), sent, answered)) return;
    const k = b.dataset.sd, id = b.dataset.id;
    if (k === 'look') return open(id);
    if (k === 'import') { file.click(); return; }
    if (k === 'open') {
      const go = openAction(state(), JSON.parse(b.dataset.act), typed);
      if (go.why) say(go.why, true); else if (send(go.action)) { typed = ''; said = null; } else return;
    } else if (k === 'show' || k === 'close' || k === 'remove') {
      const same = ask?.kind === k && ask.id === id, shop = shopsOf(state()).find((x) => x.id === id);
      ask = same ? null : { kind: k, id }; sent = Date.now(); answered = true;
      if (k === 'show') picks = new Set(Array.isArray(shop?.shown) ? shop.shown : []);
    } else if (k === 'edit') { ed = ed?.id === id ? null : { id, f: {}, bad: null }; ask = null; sent = Date.now(); answered = true; }
    else if (ed && change(k, id)) { /* a change to the shop being edited */ }
    else if (k === 'no') { ask = null; wait = null; }
    else {
      const action = k === 'all' ? showAll(id) : k === 'hide' ? hideAll(id) : k === 'picked' ? showPicked(id, picks, players()).action : k === 'closeYes' ? { type: 'closeShop', shop: id } : k === 'removeYes' ? { type: 'market', remove: id } : k === 'replace' ? wait?.action : null;
      if (!action || !send(action)) return;
      ask = null; wait = null; said = null;
    }
    draw(true);
    if (said?.bad) top();
    else body.querySelector('.sd-ask')?.scrollIntoView({ block: 'nearest' });
  });
  body.addEventListener('change', (ev) => { const p = ev.target.dataset.pick; if (ed && ev.target.dataset.f === 'at') { ed.f.at = ev.target.value; ed.bad = null; draw(true); } if (!p) return; if (ev.target.checked) picks.add(p); else picks.delete(p); draw(true); });
  body.addEventListener('input', (ev) => { if (ev.target.id === 'sd-name') typed = ev.target.value; });
  file.addEventListener('change', async () => {
    const f = file.files[0], mine = ++turn; file.value = ''; if (!f) return;
    let r; try { r = f.size > FILE_MOST ? { problems: ['That file is too large to be a market.'] } : await f.text(); } catch { r = { problems: ['The file could not be read.'] }; }
    if (mine !== turn || !isDM() || !state()) return;       // another file, or another table, since
    if (typeof r === 'string') r = readMarket(state(), r);
    said = null; wait = null; ask = null;
    if (r.problems) say(`${f.name} was not imported.`, true, r.problems);
    else if (r.sure) wait = r;
    else if (!send(r.action)) say(`${f.name} was not sent. Choose it again.`, true);
    draw(true); top();
  });
  // After every update, with its events, before `sync`.
  function events(evs) {
    if (!isDM()) return;
    for (const ev of evs ?? []) {
      if (['market', 'shopOpened', 'shopShown', 'shopHidden', 'shopEdited', 'shopClosed'].includes(ev.type)) answered = true;
      if (ev.type === 'shopOpened') look = ev.shop;
      if (ev.type === 'market') { say(ev.removed ? `${ev.name} is taken out of the game.` : `${ev.name} is in the game${ev.replaced ? `, version ${ev.version} in place of ${ev.replaced}` : ''}. Players are told nothing of it.`); last = ''; }
    }
  }
  function reset() { turn++; ask = null; ed = null; wait = null; said = null; typed = ''; look = null; picks = new Set(); answered = true; last = ''; body.innerHTML = ''; }
  return { events, sync: () => draw(), reset };
}
