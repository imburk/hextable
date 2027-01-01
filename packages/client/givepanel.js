// The DM's "Give" control (issue #1708): hand the selected creature an item or coins, through the engine's own `give` action (engine/characters.js).
// Containers hold nothing in the engine ("what is inside is for the DM to hand out"), so this is the screen way to hand over the Keeper's key.
// The top of the file is pure (a state and a form in, plain data out) and decides no rule: the engine accepts, refuses and tells in its own words.
// `initGivePanel` draws the form into a host and is the only part that touches the page. It lives in the DM's tools, which players never get.
import { CONTENT } from './shared/content/index.js';
import { DAMAGE_TYPES } from './shared/content/schema.js';
import { itemBase } from './shared/derive.js';
import { esc } from './esc.js';
import { changeAction, changeForm, changeHtml, fewestAction, paintChange } from './changecoins.js';
import { formatCoins } from './shared/market.js';

export const MAX_COUNT = 20;            // copies of one item in one go (a sheet holds 60 magic items at most)
export const COIN_KINDS = ['cp', 'sp', 'ep', 'gp', 'pp'];
export const COIN_MOST = 10000000;      // what a purse holds of one kind (engine/characters.js)
export const MATCHES = 6;               // how many search results are listed
const NAME_MOST = 80;                   // the longest item name the engine takes
const nice = (s) => String(s).replace(/-/g, ' ').replace(/^./, (c) => c.toUpperCase());
const low = (s) => String(s ?? '').trim().toLowerCase();
const rarityWords = (r) => nice(r ?? '');

// A blank form. `who` is a creature id; `pack` the id of a magic item picked from the list ('' for a name typed as it is).
// `to` is who gets it: the selected creature, each hero (all of it, to every one) or the heroes sharing it out evenly.
export const blank = (who = null) => ({ mode: 'item', to: 'selected', who, q: '', pack: '', count: 1, base: '', damageType: '', spell: '', coins: {} });
export const GIVE_TO = [['selected', 'The selected creature'], ['each', 'Each hero, the whole amount'], ['split', 'The heroes, split evenly']];

// #2419: a hero is also picked by name, without selecting them on the map: the value is 'hero:<id>'. `aimed` is the form as the engine sees it (one creature).
export const HERO = 'hero:';
export const aimed = (f) => (String(f.to).startsWith(HERO) ? { ...f, to: 'selected', who: f.to.slice(HERO.length) } : f);
// The list of "Give to": the selected creature, each hero by name, each and the split.
export const giveOptions = (S, selected = '') => [['selected', selected ? `${GIVE_TO[0][1]}: ${selected}` : GIVE_TO[0][1]], ...heroes(S).map((e) => [HERO + e.id, e.name]), ...GIVE_TO.slice(1)];

// The heroes of the party, in marching order: a player's character that is not dead. Companions and summons are not heroes.
export function heroes(S) {
  return Object.values(S?.entities ?? {}).filter((e) => e.side === 'party' && e.kind === 'pc' && !e.dead)
    .map((e, i) => [e, i]).sort((a, b) => ((a[0].march ?? Infinity) - (b[0].march ?? Infinity)) || a[1] - b[1]).map(([e]) => e);
}
// `n` shared among `k`: each gets the whole part, and the first few one more of the rest (marching order, so the lead gets the odd coin).
const share = (n, k) => Array.from({ length: k }, (_, i) => Math.floor(n / k) + (i < n % k ? 1 : 0));
// Who is given what: [{ e, coins }] for coins, [{ e, count }] for items. Heroes who would get nothing are left out.
function plan(f, S, total, key) {
  const e = S?.entities?.[f.who], to = f.to ?? 'selected';
  if (to === 'selected') return e ? [{ e, [key]: total }] : [];
  const hs = heroes(S);
  if (to === 'each') return hs.map((h) => ({ e: h, [key]: total }));
  if (key === 'count') { const n = share(total, hs.length); return hs.map((h, i) => ({ e: h, count: n[i] })).filter((x) => x.count > 0); }
  const per = Object.fromEntries(Object.entries(total).map(([k, n]) => [k, share(n, hs.length)]));
  return hs.map((h, i) => ({ e: h, coins: Object.fromEntries(Object.keys(per).map((k) => [k, per[k][i]]).filter(([, n]) => n > 0)) })).filter((x) => Object.keys(x.coins).length);
}

// The magic items of the game that match what was typed: names that start with it first, then those that hold it. Nothing typed, nothing listed.
export function search(q, limit = MATCHES) {
  const t = low(q);
  if (!t) return [];
  const all = Object.values(CONTENT.items).map((d) => ({ id: d.id, name: d.name, category: d.category, rarity: d.rarity, hay: low(d.name) }));
  const words = t.split(/\s+/);
  const hit = all.filter((x) => words.every((w) => x.hay.includes(w)));
  hit.sort((a, b) => (b.hay.startsWith(t) - a.hay.startsWith(t)) || (a.hay < b.hay ? -1 : a.hay > b.hay ? 1 : 0));
  return hit.slice(0, limit).map(({ hay, ...x }) => x);        // eslint-disable-line no-unused-vars
}

// The magic item the form means: the one picked, else the one whose name was typed out in full, else null (a plain name).
export function resolve(f) {
  if (f.pack && Object.hasOwn(CONTENT.items, f.pack)) return CONTENT.items[f.pack];
  const t = low(f.q);
  return t ? Object.values(CONTENT.items).find((d) => low(d.name) === t || d.id === t) ?? null : null;
}

// What an item asks the DM to choose before it can be given: what it is made from, a damage type, a spell. Each is { key, label, options: [[value, label]] }.
export function needs(def) {
  const out = [];
  if (def?.base) {
    const weapon = def.base.weapon !== undefined, pool = weapon ? CONTENT.weapons : CONTENT.armour;
    const fits = Object.entries(pool).filter(([id]) => itemBase(def, { base: id })).map(([id, d]) => [id, d.name ?? nice(id)]);
    if (!(fits.length === 1 && itemBase(def, {}))) out.push({ key: 'base', label: weapon ? 'Which weapon' : 'Which armour', options: fits });
  }
  if (def?.variant === 'damageType') out.push({ key: 'damageType', label: 'Damage type', options: DAMAGE_TYPES.map((t) => [t, nice(t)]) });
  if (def?.variant === 'spell') out.push({ key: 'spell', label: 'Which spell', options: Object.values(CONTENT.spells).map((s) => [s.id, s.name]).sort((a, b) => (a[1] < b[1] ? -1 : 1)) });
  return out;
}
const NEED_ARG = { base: 'base', damageType: 'damageType', spell: 'spell' };      // the form's field is the action's field

// The coins the form holds as the engine wants them: only the kinds typed, whole numbers.
export function purse(coins) {
  const out = {};
  for (const k of COIN_KINDS) { const raw = coins?.[k]; if (raw === undefined || raw === '' || Number(raw) === 0) continue; out[k] = Number(raw); }
  return out;
}

// The action(s) a form means: { actions: [...] } or { error: words }. Nothing is sent from here.
export function build(form, S) {
  const f = aimed(form);
  const to = f.to ?? 'selected', e = S?.entities?.[f.who];
  if (to === 'selected' ? !e : !heroes(S).length) return { error: to === 'selected' ? 'Select a creature first.' : 'There are no heroes to give to.' };
  if (f.mode === 'coins') {
    const want = purse(f.coins);
    if (!Object.keys(want).length) return { error: 'Type how many coins.' };
    if (!Object.values(want).every((n) => Number.isInteger(n) && n >= 1 && n <= COIN_MOST)) return { error: `Coins are whole numbers, up to ${COIN_MOST.toLocaleString('en')} of a kind.` };
    return { actions: plan(f, S, want, 'coins').map((x) => ({ type: 'give', actor: x.e.id, coins: x.coins })) };
  }
  const count = Number(f.count);
  if (!Number.isInteger(count) || count < 1 || count > MAX_COUNT) return { error: `How many is a whole number from 1 to ${MAX_COUNT}.` };
  const def = resolve(f);
  let a;
  if (def) {
    a = { item: def.id };
    for (const n of needs(def)) {
      const v = f[n.key];
      if (!v || !n.options.some(([o]) => o === v)) return { error: `Choose: ${n.label.toLowerCase()}.` };
      a[NEED_ARG[n.key]] = v;
    }
  } else {
    const name = String(f.q ?? '').trim();
    if (!name) return { error: 'Name the item.' };
    if (name.length > NAME_MOST) return { error: `An item's name is up to ${NAME_MOST} letters.` };
    a = { item: name };
  }
  return { actions: plan(f, S, count, 'count').flatMap((x) => Array.from({ length: x.count }, () => ({ type: 'give', actor: x.e.id, ...a }))) };
}

const coinWords = (p) => COIN_KINDS.filter((k) => p[k]).map((k) => `${p[k].toLocaleString('en')} ${k.toUpperCase()}`).join(', ');
// What pressing the button will do, in plain words: the line under the form.
export function words(form, S) {
  const f = aimed(form);
  const to = f.to ?? 'selected', e = S?.entities?.[f.who], hs = to === 'selected' ? [] : heroes(S), n = hs.length;
  if (to === 'selected' ? !e : !n) return to === 'selected' ? 'Select a creature on the map or in the list, then say what they get.' : 'There are no heroes to give to.';
  const who = to === 'selected' ? e.name : `each of the ${n} heroes`;
  if (f.mode === 'coins') {
    const p = purse(f.coins);
    if (!Object.keys(p).length) return to === 'selected' ? `Type the coins ${e.name} gets.` : `Type the coins ${to === 'each' ? 'each hero gets' : 'the heroes share'}.`;
    if (to === 'selected') return `Give ${e.name} ${coinWords(p)}.`;
    if (to === 'each') return `Give ${who} ${coinWords(p)}.`;
    if (!Object.values(p).every((x) => Number.isInteger(x) && x > 0)) return 'Coins are whole numbers.';
    const got = plan(f, S, p, 'coins');
    const even = got.length === n && got.every((x) => coinWords(x.coins) === coinWords(got[0].coins));
    return got.length ? `Split ${coinWords(p)} among the ${n} heroes: ${even ? `${coinWords(got[0].coins)} each` : got.map((x) => `${x.e.name} ${coinWords(x.coins)}`).join(', ')}.` : 'Nothing to share out.';
  }
  const def = resolve(f), name = String(f.q ?? '').trim(), c = Number(f.count), many = c > 1 ? `${c} × ` : '';
  if (!name) return to === 'selected' ? `Search for a magic item, or type any name, to give ${e.name}.` : `Search for a magic item, or type any name, to give the heroes.`;
  const what = def ? def.name : `“${name}”`;
  if (to === 'split') {
    const got = plan(f, S, c, 'count');
    return `Share out ${many}${what} among the ${n} heroes: ${got.map((x) => `${x.e.name}${x.count > 1 ? ` ${x.count}` : ''}`).join(', ')}.`;
  }
  const who1 = to === 'selected' ? e : hs[0];
  if (def) return `Give ${who} ${many}${def.name}${who1.sheet ? ': it joins their items, carried' : ': it goes on their gear list by name'}.`;
  return `Give ${who} ${many}“${name}”. It is not a magic item of the game, so it goes on their gear list as typed.`;
}

// The words of the Creatures page: the hint while the DM taps hexes to add a creature (the mode stays on until Cancel), and the question before a removal.
// `as` is the DM's own name for it (#2138): the kind stays in brackets, for the DM alone.
export const spawnHint = (name, as = '', where = '') => `Tap hexes to add ${as ? `${as} (${name})` : name}${where}. Cancel when done`;
// #2413: on a navigation map, where the creature will be (" at Bridgewick"): a new one (no `id`) gets the party's pin where all of the party there stand at one (#2409); a placed one keeps its own.
export function pinWords(s, id = null) {
  const node = s?.map?.holding && !s.journey ? s.world?.nodes?.[s.place] : null;
  if (node?.kind !== 'nav') return '';
  const pins = id ? [s.world.at?.[id]] : [...new Set(Object.values(s.entities).filter((e) => e.side === 'party').map((e) => s.world.at?.[e.id]))];
  const pin = pins.length === 1 ? node.pins?.find((p) => p.id === pins[0]) : null;
  return pin ? ` at ${pin.name}` : '';
}
// The rename on the Creatures page (#2138): offered for a creature picked on the map that is not a player's character; the action, or null when the box says nothing new.
export const canRename = (e) => !!e && e.kind !== 'pc';
export const renameAction = (e, typed) => { const name = String(typed ?? '').trim(); return canRename(e) && name && name !== e.name ? { type: 'rename', actor: e.id, name } : null; };
export const removeAsk = (e) => `Remove ${e.name} from the game?`;

// ---------- the form ----------
const MODES = [['item', 'Item'], ['coins', 'Coins']];

export function initGivePanel({ host, state, act, selected, toast }) {
  const f = blank();
  const $ = (id) => host.querySelector(`#${id}`);
  host.innerHTML = `
    <h3>Give</h3>
    <label class="assign">Give to <select id="gv-to"></select></label>
    <p class="note" id="gv-who" role="status"></p>
    <div class="gv-seg" role="group" aria-label="What to give">${MODES.map(([v, l]) => `<button type="button" class="gv-opt" data-mode="${v}" aria-pressed="false">${l}</button>`).join('')}</div>
    <div id="gv-item" class="gv-block">
      <label class="assign">Item <input type="search" id="gv-q" placeholder="Search magic items, or type a name" aria-label="Item to give: search magic items, or type a name" autocomplete="off" autocapitalize="off" spellcheck="false" enterkeyhint="done" aria-controls="gv-results"></label>
      <div id="gv-results" class="gv-results" role="group" aria-label="Matching magic items"></div>
      <div id="gv-needs" class="gv-block"></div>
      <label class="assign">How many <input type="number" id="gv-count" min="1" max="${MAX_COUNT}" step="1" inputmode="numeric" value="1"></label>
    </div>
    <div id="gv-coins" class="gv-block" hidden>
      ${COIN_KINDS.map((k) => `<label class="assign gv-coin">${k.toUpperCase()} <input type="number" data-coin="${k}" min="0" max="${COIN_MOST}" step="1" inputmode="numeric" placeholder="0"></label>`).join('')}
    </div>
    <p class="note gv-says" id="gv-says" role="status"></p>
    <div class="row"><button type="button" id="gv-go" class="primary">Give</button></div>
    <div id="gv-change" class="gv-block" hidden></div>`;

  const whoName = () => state()?.entities?.[aimed(f).who]?.name ?? '';
  // Change coins (#2417): the selected hero's own purse, under what is given. `cc` is the open line's form, null when it is shut; `ccFor` whose it is.
  let cc = null, ccFor = null, ccDrawn = '';
  const hero = () => { const a = aimed(f), e = state()?.entities?.[a.who]; return f.mode === 'coins' && a.to === 'selected' && e && heroes(state()).includes(e) ? e : null; };
  const changer = () => {
    const box = $('gv-change'), e = hero();
    if (ccFor !== (e?.id ?? null)) { cc = null; ccFor = e?.id ?? null; }
    box.hidden = !e;
    const html = !e ? '' : `<button type="button" id="gv-xc-open" aria-expanded="${!!cc}">Change coins</button>${cc ? `<p class="note">${esc(e.name)} has ${esc(formatCoins(e.coins))}.</p>${changeHtml('gv', e.coins, cc)}` : ''}`;
    if (html === ccDrawn) return;
    const had = box.contains(document.activeElement) ? document.activeElement.id : '';
    box.innerHTML = ccDrawn = html;
    if (had) box.querySelector(`#${had}`)?.focus({ preventScroll: true });
  };
  const says = () => {
    const S = state(), list = giveOptions(S, S?.entities?.[f.who]?.name);
    if (!list.some(([v]) => v === f.to)) f.to = 'selected';      // a hero named here who is gone
    // Written only when it changes, so an open list is never touched by an update.
    const opts = list.map(([v, l]) => `<option value="${esc(v)}">${esc(l)}</option>`).join(''), pick = $('gv-to');
    if (pick.dataset.opts !== opts) { pick.dataset.opts = opts; pick.innerHTML = opts; }
    pick.value = f.to;
    const a = aimed(f), has = !!S?.entities?.[a.who], hs = heroes(S), sel = a.to === 'selected';
    $('gv-says').textContent = words(f, S);
    $('gv-go').disabled = sel ? !has : !hs.length;
    // The words are set only when they change, so a field being typed in (or a list being opened) is never touched by an update.
    const put = (el, t) => { if (el.textContent !== t) el.textContent = t; };
    put($('gv-who'), sel ? (has ? `Giving to ${whoName()}.${f.to === 'selected' ? ' Select someone else on the map to change.' : ''}` : 'Select a creature first.') : hs.length ? `Giving to ${hs.map((h) => h.name).join(', ')}.` : 'There are no heroes to give to.');
    changer();
  };
  const results = () => {
    const box = $('gv-results'), list = f.pack ? [] : search(f.q).filter((x) => low(x.name) !== low(f.q));
    box.innerHTML = list.map((x) => `<button type="button" class="gv-hit" data-pick="${esc(x.id)}">${esc(x.name)}<small>${esc(rarityWords(x.rarity))} ${esc(x.category ?? '')}</small></button>`).join('');
    box.hidden = !list.length;
  };
  const needsDraw = () => {
    const def = resolve(f), list = def ? needs(def) : [];
    for (const n of list) if (f[n.key] && !n.options.some(([o]) => o === f[n.key])) f[n.key] = '';
    $('gv-needs').innerHTML = list.map((n) => `<label class="assign">${esc(n.label)} <select data-need="${n.key}"><option value="">Choose…</option>${n.options.map(([v, l]) => `<option value="${esc(v)}"${f[n.key] === v ? ' selected' : ''}>${esc(l)}</option>`).join('')}</select></label>`).join('');
    $('gv-needs').hidden = !list.length;
  };
  const modes = () => {
    host.querySelectorAll('.gv-opt').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.mode === f.mode)));
    $('gv-item').hidden = f.mode !== 'item'; $('gv-coins').hidden = f.mode !== 'coins';
  };
  const redraw = () => { modes(); results(); needsDraw(); says(); };

  host.addEventListener('input', (ev) => {
    const t = ev.target;
    if (t.id === 'gv-q') { f.q = t.value; f.pack = ''; results(); needsDraw(); says(); }
    else if (t.id === 'gv-count') { f.count = t.value === '' ? '' : Number(t.value); says(); }
    else if (t.dataset.coin) { f.coins[t.dataset.coin] = t.value; says(); }
    else if (t.dataset.xc === 'n') { cc.n = t.value; paintChange($('gv-change'), hero().coins, cc); ccDrawn = ''; }       // the box typed in is not drawn again
  });
  host.addEventListener('change', (ev) => {
    const t = ev.target;
    if (t.dataset.need) { f[t.dataset.need] = t.value; says(); }
    else if (t.dataset.xc === 'from') { cc = { from: t.value, to: cc.to }; changer(); }
    else if (t.dataset.xc === 'to') { cc.to = t.value; changer(); }
    else if (t.id === 'gv-to') { f.to = t.value; says(); }
  });
  host.addEventListener('keydown', (ev) => { if (ev.key === 'Enter' && ev.target.id === 'gv-q') { ev.preventDefault(); ev.target.blur(); } });
  host.addEventListener('click', (ev) => {
    const b = ev.target.closest('button'); if (!b || !host.contains(b)) return;
    if (b.id === 'gv-xc-open') { cc = cc ? null : {}; return changer(); }
    if (b.dataset.xc) {
      const e = hero(); if (!e) return;
      if (act(b.dataset.xc === 'fewest' ? fewestAction(e.id) : changeAction(e.id, changeForm(e.coins, cc)))) { cc = null; changer(); }     // done: the line closes
      return;
    }
    if (b.dataset.mode) { f.mode = b.dataset.mode; return redraw(); }
    if (b.dataset.pick) { const d = CONTENT.items[b.dataset.pick]; if (d) { f.pack = d.id; f.q = d.name; $('gv-q').value = d.name; f.base = f.damageType = f.spell = ''; redraw(); } return; }
    if (b.id === 'gv-go') {
      const S = state(), r = build(f, S);
      if (r.error) return toast(r.error);
      for (const a of r.actions) act(a);
      // The form is cleared for the next gift; the engine's words about what it did come back in the log, or as a refusal.
      if (f.mode === 'coins') { f.coins = {}; host.querySelectorAll('[data-coin]').forEach((i) => { i.value = ''; }); }
      else { f.q = ''; f.pack = ''; f.count = 1; f.base = f.damageType = f.spell = ''; $('gv-q').value = ''; $('gv-count').value = '1'; }
      redraw();
    }
  });
  redraw();
  return {
    // #2439: the opened-chest card's Give item: the form is aimed at that hero.
    aim(id) { f.to = HERO + id; says(); },
    // Called with every update: the form gives to whoever is selected, and keeps what the DM typed.
    sync() { const id = selected(), S = state(); f.who = id && S?.entities?.[id] ? id : null; says(); },
  };
}
