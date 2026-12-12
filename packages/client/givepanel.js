// The DM's "Give" control (issue #1708): hand the selected creature an item or coins, through the engine's own `give` action (engine/characters.js).
// Containers hold nothing in the engine ("what is inside is for the DM to hand out"), so this is the screen way to hand over the Keeper's key.
// The top of the file is pure (a state and a form in, plain data out) and decides no rule: the engine accepts, refuses and tells in its own words.
// `initGivePanel` draws the form into a host and is the only part that touches the page. It lives in the DM's tools, which players never get.
import { CONTENT } from './shared/content/index.js';
import { DAMAGE_TYPES } from './shared/content/schema.js';
import { itemBase } from './shared/derive.js';
import { esc } from './esc.js';

export const MAX_COUNT = 20;            // copies of one item in one go (a sheet holds 60 magic items at most)
export const COIN_KINDS = ['cp', 'sp', 'ep', 'gp', 'pp'];
export const COIN_MOST = 10000000;      // what a purse holds of one kind (engine/characters.js)
export const MATCHES = 6;               // how many search results are listed
const NAME_MOST = 80;                   // the longest item name the engine takes
const nice = (s) => String(s).replace(/-/g, ' ').replace(/^./, (c) => c.toUpperCase());
const low = (s) => String(s ?? '').trim().toLowerCase();
const rarityWords = (r) => nice(r ?? '');

// A blank form. `who` is a creature id; `pack` the id of a magic item picked from the list ('' for a name typed as it is).
export const blank = (who = null) => ({ mode: 'item', who, q: '', pack: '', count: 1, base: '', damageType: '', spell: '', coins: {} });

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
export function build(f, S) {
  const e = S?.entities?.[f.who];
  if (!e) return { error: 'Select a creature first.' };
  if (f.mode === 'coins') {
    const want = purse(f.coins);
    if (!Object.keys(want).length) return { error: 'Type how many coins.' };
    if (!Object.values(want).every((n) => Number.isInteger(n) && n >= 1 && n <= COIN_MOST)) return { error: `Coins are whole numbers, up to ${COIN_MOST.toLocaleString('en')} of a kind.` };
    return { actions: [{ type: 'give', actor: e.id, coins: want }] };
  }
  const count = Number(f.count);
  if (!Number.isInteger(count) || count < 1 || count > MAX_COUNT) return { error: `How many is a whole number from 1 to ${MAX_COUNT}.` };
  const def = resolve(f);
  let a;
  if (def) {
    a = { type: 'give', actor: e.id, item: def.id };
    for (const n of needs(def)) {
      const v = f[n.key];
      if (!v || !n.options.some(([o]) => o === v)) return { error: `Choose: ${n.label.toLowerCase()}.` };
      a[NEED_ARG[n.key]] = v;
    }
  } else {
    const name = String(f.q ?? '').trim();
    if (!name) return { error: 'Name the item.' };
    if (name.length > NAME_MOST) return { error: `An item's name is up to ${NAME_MOST} letters.` };
    a = { type: 'give', actor: e.id, item: name };
  }
  return { actions: Array.from({ length: count }, () => ({ ...a })) };
}

const coinWords = (p) => COIN_KINDS.filter((k) => p[k]).map((k) => `${p[k].toLocaleString('en')} ${k.toUpperCase()}`).join(', ');
// What pressing the button will do, in plain words: the line under the form.
export function words(f, S) {
  const e = S?.entities?.[f.who];
  if (!e) return 'Select a creature on the map or in the list, then say what they get.';
  if (f.mode === 'coins') {
    const p = purse(f.coins);
    return Object.keys(p).length ? `Give ${e.name} ${coinWords(p)}.` : `Type the coins ${e.name} gets.`;
  }
  const def = resolve(f), name = String(f.q ?? '').trim(), many = Number(f.count) > 1 ? `${Number(f.count)} × ` : '';
  if (!name) return `Search for a magic item, or type any name, to give ${e.name}.`;
  if (def) return `Give ${e.name} ${many}${def.name}${e.sheet ? ': it joins their items, carried' : ': it goes on their gear list by name'}.`;
  return `Give ${e.name} ${many}“${name}”. It is not a magic item of the game, so it goes on their gear list as typed.`;
}

// ---------- the form ----------
const MODES = [['item', 'Item'], ['coins', 'Coins']];

export function initGivePanel({ host, state, act, selected, toast }) {
  const f = blank();
  const $ = (id) => host.querySelector(`#${id}`);
  host.innerHTML = `
    <h3>Give</h3>
    <p class="note" id="gv-who" role="status"></p>
    <div class="gv-seg" role="group" aria-label="What to give">${MODES.map(([v, l]) => `<button type="button" class="gv-opt" data-mode="${v}" aria-pressed="false">${l}</button>`).join('')}</div>
    <div id="gv-item" class="gv-block">
      <label class="assign">Item <input type="search" id="gv-q" placeholder="Search magic items, or type a name" autocomplete="off" autocapitalize="off" spellcheck="false" enterkeyhint="done" aria-controls="gv-results"></label>
      <div id="gv-results" class="gv-results" role="group" aria-label="Matching magic items"></div>
      <div id="gv-needs" class="gv-block"></div>
      <label class="assign">How many <input type="number" id="gv-count" min="1" max="${MAX_COUNT}" step="1" inputmode="numeric" value="1"></label>
    </div>
    <div id="gv-coins" class="gv-block" hidden>
      ${COIN_KINDS.map((k) => `<label class="assign gv-coin">${k.toUpperCase()} <input type="number" data-coin="${k}" min="0" max="${COIN_MOST}" step="1" inputmode="numeric" placeholder="0"></label>`).join('')}
    </div>
    <p class="note gv-says" id="gv-says" role="status"></p>
    <div class="row"><button type="button" id="gv-go" class="primary">Give</button></div>`;

  const whoName = () => state()?.entities?.[f.who]?.name ?? '';
  const says = () => {
    const S = state(), has = !!S?.entities?.[f.who];
    $('gv-says').textContent = words(f, S);
    $('gv-go').disabled = !has;
    $('gv-who').textContent = has ? `Giving to ${whoName()}. Select someone else on the map to change.` : 'Select a creature first.';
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
  });
  host.addEventListener('change', (ev) => {
    const t = ev.target;
    if (t.dataset.need) { f[t.dataset.need] = t.value; says(); }
  });
  host.addEventListener('keydown', (ev) => { if (ev.key === 'Enter' && ev.target.id === 'gv-q') { ev.preventDefault(); ev.target.blur(); } });
  host.addEventListener('click', (ev) => {
    const b = ev.target.closest('button'); if (!b || !host.contains(b)) return;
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
    // Called with every update: the form gives to whoever is selected, and keeps what the DM typed.
    sync() { const id = selected(), S = state(); f.who = id && S?.entities?.[id] ? id : null; says(); },
  };
}
