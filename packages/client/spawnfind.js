// Finding a monster to add (#673): a search box, a CR filter and the last few monsters added at this table, above the DM's list of "Add ..."
// buttons (329 of them in the SRD, with a homebrew pack's on top). The pure parts (`crLabel`, `inBand`, `findMonsters`, `pushRecent`,
// `keepKnown`) take plain data and are tested in test/spawnfind.test.js; `initSpawnFind` draws them. Nothing here knows a rule: the entries
// it is given say a name, a creature type and a CR, and the engine's own `spawn` action does the rest.
import { el } from './pickui.js';

export const RECENT_MAX = 6;
// The CR bands, in the order the buttons show. `min` and `max` are inclusive; no `max` means no upper limit.
export const BANDS = [
  { id: 'all', label: 'All CRs' },
  { id: 'low', label: '0–1/4', min: 0, max: 0.25 },
  { id: 'mid', label: '1/2–1', min: 0.5, max: 1 },
  { id: 'two', label: '2–4', min: 2, max: 4 },
  { id: 'high', label: '5+', min: 5 },
];

const FRACTIONS = { 0.125: '1/8', 0.25: '1/4', 0.5: '1/2' };
// A CR as the books write it: 0.25 is "1/4". A creature with no CR (a baked summon) has none to show.
export const crLabel = (cr) => (typeof cr !== 'number' ? '' : FRACTIONS[cr] ?? String(cr));

// Is this CR inside the band? A creature with no CR is only in "all".
export function inBand(cr, band) {
  const b = typeof band === 'string' ? BANDS.find((x) => x.id === band) : band;
  if (!b || b.id === 'all' || (b.min === undefined && b.max === undefined)) return true;
  if (typeof cr !== 'number') return false;
  return cr >= (b.min ?? -Infinity) && cr <= (b.max ?? Infinity);
}

// The entries ({ id, name, type, cr }) that match, in the order given. Every word of the search must be found in the name or the type,
// whatever the case ("dire wolf", "undead", "und", "ghoul undead").
export function findMonsters(entries, { query = '', band = 'all' } = {}) {
  const words = String(query).toLowerCase().split(/\s+/).filter(Boolean);
  return entries.filter((m) => {
    if (!inBand(m.cr, band)) return false;
    const hay = `${m.name ?? ''} ${m.type ?? ''}`.toLowerCase();
    return words.every((w) => hay.includes(w));
  });
}

// The recent list with this id first, once, at most `max` long.
export const pushRecent = (list, id, max = RECENT_MAX) => [id, ...(Array.isArray(list) ? list : []).filter((x) => x !== id)].slice(0, max);
// What was saved, without what is not here now (a homebrew monster whose pack is gone, a saved value that is not a list).
export const keepKnown = (list, known) => (Array.isArray(list) ? list : []).filter((id) => typeof id === 'string' && known(id)).slice(0, RECENT_MAX);

// ---------- the Creatures screen's folds (#1735) ----------
// DM tools > Creatures held seven sections one under the other (about 390 controls, 2,700 px at a phone's width). Each section is now a short bar that
// opens it, one open at a time, none at first. A section stays where it is in the page (its id, its `hidden`, whatever redraws inside it are not touched):
// a bar is put before it, and CSS shows the open one only (drawer.css, `.fold-sec`). With "All tools on one page" every section is shown and no bar.
// `defs` are [{ id (the section's id), key, title, tip }]. Returns { open(key), toggle(key), get current, keys }.
export const FOLDS = [
  { id: 'dm-give', key: 'give', title: 'Give item', tip: 'An item or coins to a creature' },
  { id: 'dm-askroll', key: 'askroll', title: 'Ask for roll', tip: 'A save or a check, for the party or anyone' },
  { id: 'dm-creatures-box', key: 'creatures', title: 'Add monsters', tip: 'Search and add; place, hide, conditions, rests' },
  { id: 'dm-legendary-box', key: 'legendary', title: 'Legendary creatures', tip: 'Windows, resistance, who is legendary' },
  { id: 'dm-chars-box', key: 'chars', title: 'Who plays whom', tip: 'Seat a character with a player' },
  { id: 'dm-bring-box', key: 'bring', title: 'Characters people bring', tip: 'What players may bring, their level' },
  { id: 'dm-qe', key: 'qe', title: 'Characters', tip: 'Add, build, import, level up' },
];
// The key to open when `key` is not on screen (a section the DM's table has no use for is hidden): who plays whom is the page that seats, so its way in lands on Characters in solo play.
export const FOLD_FALLBACK = { chars: 'qe' };

export function mountFolds(screen, defs = FOLDS, doc = screen.ownerDocument) {
  if (screen.classList.contains('folds')) return screen._folds;
  const bars = new Map(), secs = new Map();
  let at = '';
  const paint = () => {
    for (const [key, bar] of bars) { const on = key === at; bar.setAttribute('aria-expanded', String(on)); secs.get(key).classList.toggle('open', on); }
  };
  for (const d of defs) {
    const sec = screen.querySelector(`:scope > #${d.id}`);
    if (!sec) continue;
    const bar = doc.createElement('button'), t = doc.createElement('span'), tip = doc.createElement('small'), chev = doc.createElement('span');
    bar.type = 'button'; bar.className = 'fold-bar'; bar.id = `dm-fold-${d.key}`; bar.dataset.fold = d.key;
    bar.setAttribute('aria-expanded', 'false'); bar.setAttribute('aria-controls', d.id);
    t.className = 'fold-t'; t.textContent = d.title; tip.className = 'fold-tip'; tip.textContent = d.tip ?? ''; chev.className = 'fold-chev'; chev.setAttribute('aria-hidden', 'true'); chev.textContent = '›';
    bar.append(t, tip, chev);
    sec.classList.add('fold-sec'); sec.before(bar);
    bar.hidden = sec.hidden;
    if (typeof MutationObserver === 'function') new MutationObserver(() => { bar.hidden = sec.hidden; if (sec.hidden && at === d.key) { at = ''; paint(); } }).observe(sec, { attributes: true, attributeFilter: ['hidden'] });
    bars.set(d.key, bar); secs.set(d.key, sec);
    bar.onclick = () => api.toggle(d.key);
  }
  const api = {
    get keys() { return [...bars.keys()]; },
    get current() { return at; },
    // Opens a section (the one named, or the one that stands in for it when that is hidden); `''` shuts all. Returns the key that is open.
    open(key) {
      let k = key;
      while (k && secs.get(k)?.hidden) k = FOLD_FALLBACK[k];
      at = k && secs.has(k) ? k : '';
      paint();
      return at;
    },
    toggle(key) { return api.open(at === key ? '' : key); },
  };
  screen.classList.add('folds'); screen._folds = api; paint();
  return api;
}

// ---------- a finder's results above the keyboard (#1735) ----------
// On a phone the keyboard covers the bottom of the page, and a finder's results sit under it. `visualViewport` is what is left to see. Two pure sums
// (tested in test/spawnfind.test.js) and `keepAboveKeyboard`, which draws them: while a finder's box has the focus and a keyboard is up, its list is
// given the room from its top to the bottom of what is seen (`--kb-room`, class `kb-room`: it scrolls by itself) and the page is scrolled just enough
// to show a few rows. Nothing happens with no keyboard (a desktop, a tablet with a hardware one).
export const MIN_ROOM = 132;
// Is a keyboard up? The visible part of the window is clearly shorter than the window.
export const keyboardUp = ({ innerHeight, vvHeight }) => innerHeight - vvHeight > 80;
// The height the list may take: from its top to the bottom of the visible window, never under `min` (a short window scrolls the page instead).
export const listRoom = ({ listTop, viewTop, viewHeight, gap = 8, min = MIN_ROOM }) => Math.max(min, Math.floor(viewTop + viewHeight - listTop - gap));
// How far the page must scroll so that at least `min` px of the list are in the visible window, and never so far that the box goes off its top.
export const scrollNeed = ({ listTop, boxTop, viewTop, viewHeight, gap = 8, min = MIN_ROOM }) => {
  const need = Math.ceil(listTop + Math.min(min, viewHeight / 3) - (viewTop + viewHeight - gap));
  return need <= 0 ? 0 : Math.max(0, Math.min(need, Math.floor(boxTop - viewTop - 4)));
};
const scrollParent = (node) => { for (let n = node?.parentElement; n; n = n.parentElement) { const o = getComputedStyle(n).overflowY; if ((o === 'auto' || o === 'scroll') && n.scrollHeight > n.clientHeight) return n; } return null; };

// `finders`: [[input selector, list selector], ...], looked up when a box takes the focus (the boxes are made at different times). One listener pair for the document.
export function keepAboveKeyboard(finders, win = window) {
  const doc = win.document;
  let cur = null, off = 0;
  const timers = [];
  const clear = (c) => { if (!c) return; c.list.classList.remove('kb-room'); c.list.style.removeProperty('--kb-room'); };
  // Takes the room away without moving what is in view: the page keeps its place.
  const release = (c) => { const sp = scrollParent(c.list), y = sp?.scrollTop; clear(c); if (sp) sp.scrollTop = y; };
  const apply = () => {
    if (!cur || doc.activeElement !== cur.input || !cur.list.isConnected) return;
    const { input, list, vv } = cur;
    if (!keyboardUp({ innerHeight: win.innerHeight, vvHeight: vv.height })) { if (list.classList.contains('kb-room')) release(cur); return; }
    const v = { viewTop: vv.offsetTop, viewHeight: vv.height }, top = () => list.getBoundingClientRect().top;
    list.classList.add('kb-room');
    list.style.setProperty('--kb-room', `${listRoom({ listTop: top(), ...v })}px`);
    const need = scrollNeed({ listTop: top(), boxTop: input.getBoundingClientRect().top, ...v });
    if (need) { const sp = scrollParent(list) ?? doc.scrollingElement; if (sp) sp.scrollTop += need; list.style.setProperty('--kb-room', `${listRoom({ listTop: top(), ...v })}px`); }
  };
  const stop = (c) => { c.vv.removeEventListener('resize', apply); c.vv.removeEventListener('scroll', apply); };
  const focusin = (ev) => {
    const input = ev.target?.closest?.('input'), vv = win.visualViewport; if (!input || !vv) return;
    const pair = finders.find(([q]) => input.matches(q)); if (!pair) return;
    const list = doc.querySelector(pair[1]); if (!list) return;
    clearTimeout(off);
    if (cur) { stop(cur); if (cur.list !== list) clear(cur); }
    cur = { input, list, vv };
    vv.addEventListener('resize', apply); vv.addEventListener('scroll', apply);
    for (const ms of [0, 300, 800]) timers.push(setTimeout(apply, ms));      // the keyboard arrives after the focus
  };
  // After the focus has gone the list keeps its room a moment, so a tap on a result is not moved out from under the finger while the keyboard closes.
  const focusout = () => {
    const c = cur; clearTimeout(off);
    off = setTimeout(() => { if (!c || cur !== c || doc.activeElement === c.input) return; stop(c); release(c); cur = null; }, 450);
  };
  doc.addEventListener('focusin', focusin); doc.addEventListener('focusout', focusout);
  return () => { doc.removeEventListener('focusin', focusin); doc.removeEventListener('focusout', focusout); clearTimeout(off); timers.forEach(clearTimeout); if (cur) { stop(cur); clear(cur); cur = null; } };
}

// Draws the controls just above `list` (the element that holds the "Add ..." buttons) and fills `list`. `store` is prefs (get/set that never
// throw); `key()` is the saved list's key, which names the table. `pick(id, name)` is what a button does: `name` is what the DM typed in the name box ('' for
// none, #2138). The box is emptied as it is read, so the name goes with these placements and never with the next monster picked.
export function initSpawnFind({ list, store, key, pick }) {
  let entries = [], query = '', band = 'all';
  const input = el('input', { type: 'search', id: 'dm-monster-search', class: 'sf-q', placeholder: 'Search by name or type, e.g. undead', 'aria-label': 'Search monsters to add', autocomplete: 'off', autocapitalize: 'off', spellcheck: false, enterKeyHint: 'search' });
  const bands = el('div', { class: 'sf-bands', role: 'group', 'aria-label': 'Challenge rating' }, ...BANDS.map((b) => el('button', { type: 'button', class: 'sf-band', 'data-band': b.id, text: b.label })));
  const recentRow = el('div', { class: 'sf-recent', hidden: true });
  const count = el('p', { class: 'note sf-count', 'aria-live': 'polite' });
  // A label of its own (#1738): the DM's tools hold two boxes that say "Search" (this one and the Give panel's item search), and a screen reader or a script
  // must not mix them up. The label is for this box by its id, whatever the placeholder says.
  const label = el('label', { class: 'sf-label-q', for: 'dm-monster-search', text: 'Monster to add' });
  const called = el('input', { type: 'text', id: 'dm-monster-name', class: 'sf-name', placeholder: 'e.g. The Ferryman', maxLength: 40, autocomplete: 'off', spellcheck: false, enterKeyHint: 'done' });
  called.onkeydown = (ev) => { if (ev.key === 'Enter') { ev.preventDefault(); called.blur(); } };
  const calledLabel = el('label', { class: 'sf-label-q', for: 'dm-monster-name', text: 'Name players see (optional)' });
  const choose = (id) => { const name = called.value.trim(); called.value = ''; pick(id, name); };
  const box = el('div', { class: 'spawn-find' }, calledLabel, called, label, input, bands, recentRow, count);
  list.before(box);
  list.classList.add('spawn-list');
  const byId = () => new Map(entries.map((m) => [m.id, m]));
  const button = (m) => el('button', { type: 'button', 'data-monster': m.id, text: `Add ${m.name}`, onclick: () => { typing(false); choose(m.id); } });
  const recent = () => keepKnown(store.get(key()), (id) => byId().has(id));
  function draw() {
    const shown = findMonsters(entries, { query, band }), map = byId(), rec = recent();
    list.replaceChildren(...shown.map(button));
    for (const b of bands.children) b.setAttribute('aria-pressed', String(b.dataset.band === band));
    recentRow.replaceChildren(el('span', { class: 'sf-label', text: 'Recent' }), ...rec.map((id) => el('button', { type: 'button', class: 'sf-recent-btn', 'data-recent': id, text: map.get(id).name, title: `Add ${map.get(id).name}`, onclick: () => { typing(false); choose(id); } })));
    recentRow.hidden = !rec.length;
    const filtered = query.trim() || band !== 'all';
    count.textContent = !shown.length ? 'No monster matches. Try fewer letters or All CRs.' : filtered ? `${shown.length} of ${entries.length} monsters` : `${entries.length} monsters`;
  }
  input.oninput = () => { query = input.value; draw(); };
  // A phone's keyboard takes half the screen and the menu's window stops above the dock, so the results would sit behind the dock. While the box
  // has the focus the menu reaches down over the dock (body.sf-typing, pickui.css) and the box is brought to the top of its window. The class goes
  // a moment after the focus does, so a tap on a result is not moved out from under the finger by the menu changing size.
  let off = 0;
  const typing = (on) => { clearTimeout(off); if (on) document.body.classList.add('sf-typing'); else off = setTimeout(() => document.body.classList.remove('sf-typing'), 450); };
  // The keyboard arrives after the focus and resizes the window, and a scroll made before that has nowhere to go: the box stays low and the
  // first result sits where the menu's token is. So the box is brought to the top again whenever the window changes size while it has the focus.
  let bring = 0;
  const onSize = () => { clearTimeout(bring); bring = setTimeout(() => { if (document.activeElement === input) input.scrollIntoView({ block: 'start', behavior: 'auto' }); }, 120); };
  // A smooth scroll can be cut short when the menu changes size under it (the class above), and with no keyboard resize after it (a tablet with
  // a keyboard, or one that came up first) nothing brings the box up again: so once it has settled, it is brought to the top once more, at once.
  input.onfocus = () => { typing(true); setTimeout(() => input.scrollIntoView({ block: 'start', behavior: 'smooth' }), 250); setTimeout(() => { if (document.activeElement === input) input.scrollIntoView({ block: 'start', behavior: 'auto' }); }, 800); window.addEventListener('resize', onSize); window.visualViewport?.addEventListener('resize', onSize); };
  input.onblur = () => { typing(false); clearTimeout(bring); window.removeEventListener('resize', onSize); window.visualViewport?.removeEventListener('resize', onSize); };
  input.onkeydown = (ev) => { if (ev.key === 'Enter') { ev.preventDefault(); input.blur(); } };      // Enter shuts a phone's keyboard
  bands.onclick = (ev) => { const b = ev.target.closest('.sf-band'); if (!b) return; band = b.dataset.band; draw(); };
  return {
    // The monsters the page knows now ([id, template] pairs from MONSTERS) with each one's entry in CONTENT.monsters, which has the type and CR.
    set(pairs, content) { entries = pairs.map(([id, m]) => ({ id, name: m.name, type: content[id]?.type ?? '', cr: content[id]?.cr })); draw(); },
    note(id) { store.set(key(), pushRecent(store.get(key()), id)); draw(); },
  };
}

// ---------- the map's rooms and the foes in them (#1738) ----------
// The DM's list of the map's regions with the foes standing in each, and the foes in none. It reads the game state it is given and nothing else (the DM is sent all of
// it: no engine change, no view change): a region is `map.regions` (its level and its hexes), a foe is a creature that is not on the party's side, and where it stands is
// the region that holds its hex on the level `under` it (`under` and `regionAt` are space.js's, handed in: this file is read by tests that have no `./shared`). A creature with no place on the map (gone, carried off) is left out. Pure; tested in test/spawnfind.test.js.
// -> { rooms: [{ id, name, revealed, foes: [{ id, name, dead, hidden }] }], elsewhere: [{ ... }] }, the foes in the order the state keeps them.
export function roomsAndFoes(S, { under, regionAt }) {
  const map = S?.map, regions = Array.isArray(map?.regions) ? map.regions : [];
  const rooms = regions.map((r) => ({ id: r.id, name: r.name ?? r.id, revealed: !!r.revealed, foes: [] })), by = new Map(rooms.map((r) => [r.id, r]));
  const elsewhere = [];
  for (const e of Object.values(S?.entities ?? {})) {
    if (!e || e.side === 'party' || !e.pos) continue;
    const foe = { id: e.id, name: String(e.name ?? e.id), dead: !!e.dead, hidden: !!e.hidden };
    const sf = regions.length && map.levels ? under(map, e.pos) : null, r = sf ? regionAt(map, sf.level.id, e.pos) : null;
    (r && by.get(r.id) ? by.get(r.id).foes : elsewhere).push(foe);
  }
  return { rooms, elsewhere };
}
// A line for a list of foes: "Goblin 1, Wolf 1 (hidden), Skeleton 2 (dead)", or `none` when there is nobody.
export const foesLine = (foes, none = 'no foes') => (foes.length ? foes.map((f) => `${f.name}${f.dead ? ' (dead)' : f.hidden ? ' (hidden)' : ''}`).join(', ') : none);

// The question when party members stand outside a fight (#1738): it names who, and the button says whom it brings ("Bring Pip in", "Bring them in" for several).
// -> { ask, yes, who }: `who` is the names as a list in words ("Pip", "Pip and Tam", "Pip, Tam and Brenna").
export function joinWords(names) {
  const list = names.map(String), who = list.length < 2 ? list.join('') : `${list.slice(0, -1).join(', ')} and ${list[list.length - 1]}`;
  return { ask: `Bring ${who} into the fight?`, yes: list.length === 1 ? `Bring ${list[0]} in` : 'Bring them in', who };
}
