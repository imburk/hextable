// The menu and the sheet (docs/specs/menu.md, Decisions 1 to 5, stages M1 and M2; the levels, the pages and Arrange are one-token-menu.md's). Two handles, each with one job.
// The menu button, `#menu-open`, top left: everything that is not my character. It pulls out a list of names (the first level): Waiting for you, Pick who you play, my
// characters, Turns (Party while nobody fights), Dice, Log and chat, Setup, DM tools for the DM, About, Help and feedback, and the connection as a line at the foot. A row
// opens its page in the same panel, with Back and the title at the top. The die, `#btn-menu`: act now. It confirms what waits; otherwise it pulls out the sheet of my
// character, and puts it away. One panel holds both, so the two are never both out, and it takes its shape from its page (menu.md, stage M3): the sheet is a sheet that rises from the
// bottom below 900 px and a column on the right from 900 px; any other page is a panel from the left, a column 420 px wide from 900 px and the width of the screen less 44 px below it.
// A tap on the dimmed map or Escape closes it. It is a view over the page, not over the game: it reads the state it is given, to hide itself under a question and to say
// whose turn it is, and it changes nothing in it. The pages are the old drawer's panels with their ids; the rows are the old first level's, with theirs.
// The fan of symbols round the die (one-token-menu.md, Decision 4c) is a setting of this device, off unless turned on (menu.md, "Decided for the owner", 1). With it on, a tap on the
// die that has no job of the moment (nothing to confirm, no sheet to put away or bring back, not my turn) fans the places out round it; menuarc.js works out where.
//
//   const D = initDrawer({ prefs, state, isDM, selected, change, token, charName, pickChar, dieSheet });
//   D.open('sheet'); D.open('settings'); D.open(); D.close(); D.toggle(); D.back();   D.sync(S);   D.setFan(true);   (S is null before a table is joined)
//
// A place is a path: [] is the list, ['turns'] a page, ['sheet'] the sheet.
// A page with sections (M10: Setup, Log and chat, DM tools; a panel marked `data-acc`) is one accordion (accordion.js): ['dm', 'creatures'] is
// DM tools with Creatures open, ['dm'] with none open, and ['dm', 'all'] every section of DM tools one under the other (M5's last row). One
// section is open at a time, the bars before it stay at the top and those after it at the bottom, and a page remembers which was open.
// Old names still open their screens (`open('character')` is `open('sheet')`; a leading 'table', the list that held Setup and DM tools, is
// dropped; 'handouts', a place until M10, is that section of Log and chat; 'more', the old list of every place, is the list).
//
// Preferences it keeps (client only, through `prefs`): hextable.dmSection (the DM tools section last used, open at the next start), hextable.drawerSide ('left' | 'right': the side the menu comes from; the sheet's column is on the other one),
// hextable.menuMotion ('slide' | 'appear'), hextable.menuToken ('center' | 'left' | 'right': where the die sits; it sits there
// whatever is open), hextable.seen.ring (the note about the health ring was read), hextable.dieFan (true: the fan of symbols round the die, menuarc.js), hextable.menuLabels ('3s' | 'always': the words under the fan's symbols),
// hextable.menuOrder and hextable.menuHidden (M9, Arrange: the order of the rows and which are hidden; menuorder.js).
// Where the menu is open is in memory only, and a closed menu opens on its list.
import { mapTap } from './passtap.js';
import { current } from './shared/engine.js';
import { symbol, placeSymbol } from './symbols.js';
import { chipsUp, dieHome, menuHome, panelShape } from './menuplan.js';
import { arcLayout, arcShape } from './menuarc.js';
import { dieName } from './confirm.js';
import { dwellTimer } from './scrolltip.js';
import { mountAccordion } from './accordion.js';
import { GROUPS, FIXED, normalOrder, normalHidden, moveTo, moveBy, canMove, setHidden, rank, shows, slotOf } from './menuorder.js';
import { esc } from './esc.js';
import { currentK, pageRect } from './uiscale.js';       // #1848: rectangles in page pixels, and the size of text and panels (a root's own pixels are 1/k of them)

const $ = (id) => document.getElementById(id);
// A screen -> its panel, its row in the list, and its heading (a character's page is headed by the character's name).
export const TABS = {
  sheet: { panel: 'sheet', button: 'tab-sheet', title: 'Character' },
  turns: { panel: 'tracker', button: 'tab-turns', title: 'Turns' },
  dice: { panel: 'dicepanel', button: 'tab-dice', title: 'Dice' },
  log: { panel: 'log', button: 'tab-log', title: 'Log and chat' },
  settings: { panel: 'settings', button: 'tab-settings', title: 'Setup' },
  dm: { panel: 'dm', button: 'tab-dm', title: 'DM tools' },
  about: { panel: 'about', button: 'tab-about', title: 'About' },
};
const ROOT_TITLE = 'Menu';
const ALIAS = { character: 'sheet', party: 'turns', root: '', menu: '', table: '', more: '' };
const SIDES = ['left', 'right'], MOTIONS = ['slide', 'appear'], TOKENS = ['center', 'left', 'right'], LABELS = ['3s', 'always'];
const WIDE = '(min-width: 900px)';             // a wide screen (the column's side, #888: the menu is always modal)
const COLUMNS = `${WIDE}, (orientation: landscape) and (max-height: 500px)`;      // the shape with a column: a wide screen, or a phone on its side
const FLICK = 0.5, SWIPE = 60;                 // px per ms, px: how far or fast a drag on the handle must go to close
const CHIPS_ROOM = 160;                        // px beside the die for Say, Undo and Redo in a row (three of 44, their gaps, the gap to the die)
const SLIDE_MS = 720;                          // the longest slide (Decision 6, round 2); a panel stays drawn this long after it leaves

// What the note about the health ring says (#2080): the creature's Hit Points as they are now.
export const ringWords = (name, e) => `The ring round the die is ${name}'s health: ${e.hp} of ${e.maxHp} HP.`;

export function initDrawer({ prefs, state, isDM, selected = () => null, change = () => {}, token: tokenOf = () => null, confirm = () => false, dieSheet = () => false, hasChar = () => true, myTurn = () => false, plan = () => null, charName = () => null, pickChar = () => {}, theirs = () => false, passTap = () => false, tapMap = () => {} }) {
  const el = $('drawer'), scrim = $('drawer-scrim'), token = $('btn-menu'), menuBtn = $('menu-open'), title = $('drawer-title'), live = $('drawer-live');
  const rootList = $('menu-root'), body = $('drawer-body');
  const mqWide = matchMedia(WIDE), mqCols = matchMedia(COLUMNS);
  const savedSide = prefs.get('hextable.drawerSide');
  let side = SIDES.includes(savedSide) ? savedSide : 'left';
  const savedMotion = prefs.get('hextable.menuMotion'), savedToken = prefs.get('hextable.menuToken'), savedLabels = prefs.get('hextable.menuLabels');
  let motion = MOTIONS.includes(savedMotion) ? savedMotion : 'slide';
  let tokenAt = TOKENS.includes(savedToken) ? savedToken : 'center';
  let labels = LABELS.includes(savedLabels) ? savedLabels : '3s';
  let order = normalOrder(prefs.get('hextable.menuOrder')), hiddenPl = normalHidden(prefs.get('hextable.menuHidden'));      // Arrange (M9)
  let path = [], isOpen = false, held = false, opener = null, hideTimer = null, drag = null;
  let folded = null;                // the place the menu was at when a prompt or a card folded it away (Decision 2): one tap on the token puts it back there; nothing else does
  let changedAt = -Infinity;          // #1812: when the menu last opened or closed, or its sheet went up or down (performance.now()); app.js sends no guessed attack just after
  let drawerUp = false;               // the panel is up: the list, a page of the menu, or the sheet
  let standing = false;               // #2345: Turns, opened by itself at a fight's start: it stands beside the map, with no dimmed map under it, until the DM closes it or goes to another place
  let fan = prefs.get('hextable.dieFan') === true;       // the setting: a tap on the die fans the symbols round it
  let fanned = false;                 // the fan is out (the menu is open at no page, and the panel stays down)
  let arcEl = null, arc = null, arcUp = false, labelsUp = false;       // the fan's own elements (made at the first fan, gone with the setting), its symbols grown out, their words up
  let shownLeaf = null;               // the screen whose panel is drawn: it stays drawn while the sheet slides it away
  let shapeKey = '';                  // the shape the panel last had (its shape, its side, its kind): a change of it while the panel is out is not slid
  let shownKey = '';                  // that screen and the screen inside it, 'dm/creatures': what a kept scroll belongs to
  let wantScroll = null;              // a screen's kept scroll, put back again once the app has drawn the screen (an empty panel cannot be scrolled)
  const scrolls = new Map();          // a screen's scroll, kept while another is shown (Decision 4a)
  let announced;                      // the turn last spoken, so a turn is spoken once; undefined until the first look at a table
  const reduced = () => { try { return matchMedia('(prefers-reduced-motion: reduce)').matches; } catch { return false; } };
  const still = () => reduced() || motion === 'appear';       // no movement at all (Decision 6)
  const wide = () => mqWide.matches;
  const columns = () => mqCols.matches;
  // The fan's words come up after 3 s with no choice (the same wait as the scroll card's, scrolltip.js), or at once when the setting says Always.
  const dwell = dwellTimer({ hold: () => { labelsUp = true; arcEl?.classList.add('labels'); } });
  // The rows of the list get their symbols (a name is never alone a picture: the symbol stands before the words).
  for (const b of rootList.querySelectorAll('.menu-row[data-go], .menu-row[data-menu-open]')) {
    const k = b.dataset.go ? placeSymbol(b.dataset.go) : 'help', i = document.createElement('span'), c = document.createElement('span');
    i.className = 'mr-sym'; i.setAttribute('aria-hidden', 'true'); i.dataset.sym = k ?? ''; i.innerHTML = symbol(k);
    if (b.dataset.go) b.dataset.place = b.dataset.go;       // the place a row opens, by the name the arc's symbols had (a character's row is `c:<id>`, app.js): what finds a row by its place still does
    c.className = 'mr-chev'; c.setAttribute('aria-hidden', 'true'); c.textContent = '\u203a';
    b.prepend(i); b.append(c);
  }

  // ---- the tree ----
  const keyOf = (w) => { const k = String(w ?? '').toLowerCase(); return k in ALIAS ? ALIAS[k] : k; };
  // A name, a path array or 'a/b' as a path. An unknown name is the list.
  // (An old name is read only until a place is named: what follows a place is one of its sections, and Setup has one called `menu`.)
  const pathOf = (which) => { const out = []; for (const w of (Array.isArray(which) ? which : String(which ?? '').split('/'))) { const k = out.length ? String(w ?? '').toLowerCase() : keyOf(w); if (k) out.push(...(!out.length && k === 'handouts' ? ['log', 'handouts'] : [k])); } return out; };
  const leafOf = (p) => (p[0] in TABS ? p[0] : null);
  const subOf = (p) => (leafOf(p) && p.length > 1 ? p[1] : null);
  // The pages with sections, each one accordion: { leaf: [section ids] }, made from the page as it is written. `mem` is the section a page had open
  // last ('' for none; not set until the page was looked at, when the panel's `data-acc-first` opens).
  const ACC = {}, mem = {};
  for (const [id, t] of Object.entries(TABS)) if ($(t.panel).hasAttribute('data-acc')) ACC[id] = mountAccordion($(t.panel), id);
  const panelOf = (leaf) => $(TABS[leaf].panel);
  const secEl = (leaf, sec) => panelOf(leaf).querySelector(`:scope > .acc-sec[data-sec="${CSS.escape(sec)}"]`);
  // A page marked `data-flat` (DM tools, #2021) is one page with one scroll: its sections expand in place, any number at once, and it is never pinned.
  // `opened[leaf]` holds the ones that are open; the path's section is the one last opened.
  const opened = {};
  const isFlat = (leaf) => !!leaf && !!ACC[leaf] && panelOf(leaf).hasAttribute('data-flat');
  const openSet = (leaf) => (opened[leaf] ??= new Set());
  // #2039: any number of sections stay open at once, except the two that can run to thousands of pixels (Creatures with its folds, Map with the lists of every room and object):
  // opening one shuts the other, so the page does not grow to twenty screens. The small ones (Table rules, Party and time, Scenes) stack as before.
  const HEAVY = new Set(['creatures', 'map']);
  const oneHeavy = (set, sec) => { if (HEAVY.has(sec)) for (const h of HEAVY) if (h !== sec) set.delete(h); };
  let noReveal = false;               // a section opened by its own bar is under the finger already: the page does not move to it
  // #2098: DM tools starts with every section folded but the one last used on this device (`hextable.dmSection`; `prefs` never throws).
  const used = (leaf, sec) => { if (leaf === 'dm' && ACC.dm?.includes(sec)) prefs.set('hextable.dmSection', sec); };
  const unused = (leaf, sec) => { if (leaf === 'dm' && prefs.get('hextable.dmSection') === sec) prefs.set('hextable.dmSection', ''); };
  { const last = prefs.get('hextable.dmSection'); if (isFlat('dm') && ACC.dm.includes(last)) openSet('dm').add(last); }
  const allRow = (leaf) => panelOf(leaf).querySelector(':scope > .acc-all [data-sec="all"]');
  // #2098: on a map of an adventure module with places, the section that holds the module's Places ("Scenes and handouts") is the first of DM tools; otherwise it stands where the page has it, before "Table file".
  function placesFirst() {
    const scenes = ACC.dm && secEl('dm', 'scenes'); if (!scenes) return;
    const box = $('dm-adventure'), up = !!box && !box.hidden && String(state()?.map?.from ?? '').includes('/') && !!box.querySelector('.ap-tab[data-part="places"]');
    const before = secEl('dm', up ? 'fight' : 'file');
    if (before && scenes.nextElementSibling !== before) before.before(scenes);
  }
  // A screen under a page (a real next step, Decision 4a): a `.sub-screen[data-sec]` of its panel with its own heading (Arrange, under Setup), or "all on one page".
  const subEl = (leaf, sec) => (leaf && sec ? panelOf(leaf).querySelector(`:scope > .sub-screen[data-sec="${CSS.escape(sec)}"]`) : null);
  const under = (leaf, sec) => !!sec && (sec === 'all' || !!subEl(leaf, sec));
  const secOk = (leaf, sec) => !!ACC[leaf] && (sec === 'all' ? !!allRow(leaf) : !!subEl(leaf, sec) || (ACC[leaf].includes(sec) && !secEl(leaf, sec).hidden));
  // A page reached by its name alone opens on the section it had open last.
  const land = (p) => { if (p.length !== 1 || !ACC[p[0]]) return p; const sec = mem[p[0]] ?? panelOf(p[0]).dataset.accFirst ?? ''; return sec && secOk(p[0], sec) ? [p[0], sec] : p; };
  // What scrolls: the open section of a pinned page, otherwise the screen.
  const scroller = () => (shownLeaf && ACC[shownLeaf] && !isFlat(shownLeaf) ? panelOf(shownLeaf).querySelector(':scope > .acc-sec.open > .acc-body') : null) ?? body;
  // What can be reached now. Before a table is joined there is only Setup and About (and no die and no menu button, so no list).
  function reach() {
    const S = state();
    if (!S) return ['settings', 'about'];
    return ['sheet', 'turns', 'dice', 'log', 'settings', ...(isDM() ? ['dm'] : []), 'about'];
  }
  // The longest part of a path that can be reached.
  function valid(p, ok) {
    if (!p.length || !ok.includes(p[0])) return [];
    return p.length > 1 && secOk(p[0], p[1]) ? [p[0], p[1]] : [p[0]];
  }
  // Every screen says what it is (Decision 4c): a character's page is the character's name, Turns is Party while nobody fights.
  const nameOfPlace = (seg) => (seg === 'sheet' ? charName() || TABS.sheet.title : seg === 'turns' && !state()?.encounter ? 'Party' : seg in TABS ? TABS[seg].title : '');

  // ---- painting ----
  const word = (b, text) => { const x = b.querySelector('.mr-sum'); if (x && x.dataset.text !== text) { x.dataset.text = text; x.firstChild?.nodeType === 3 ? (x.firstChild.textContent = text) : x.prepend(document.createTextNode(text)); } };
  function summaries(S) {
    if (!S) return;
    const e = selected(), P = plan() ?? { rows: [] }, of = (id) => P.rows.find((r) => r.id === id);
    word($('tab-sheet'), e?.abil ? `${e.name} \u00b7 ${e.hp} / ${e.maxHp} HP` : 'None selected');
    const enc = S.encounter, turns = $('tab-turns');
    turns.querySelector('.mr-name').textContent = of('turns')?.name ?? (enc ? 'Turns' : 'Party');
    const k = placeSymbol('turns', { fight: !!enc }), i = turns.querySelector('.mr-sym');
    if (i.dataset.sym !== k) { i.dataset.sym = k; i.innerHTML = symbol(k); }
    for (const id of ['turns', 'dice', 'log', 'dm']) word($(TABS[id].button), of(id)?.sum ?? '');
  }

  // The die's states (Decision 7; M6): the arc round it is the selected character's Hit Points (the good colour, the bad one at half or less), the ring is lit on a turn of the
  // viewer's and pulses once when it starts, a flat bar lies across the die when the character is down, and the token is grey when it is dead or the link is lost (then crossed too).
  let wasTurn = false;
  function paintToken(S) {
    const t = S ? tokenOf() : null, c = token.classList;
    c.toggle('has-hp', t?.hp != null); c.toggle('low', !!t?.low); c.toggle('down', !!t?.down); c.toggle('dead', !!t?.dead); c.toggle('offline', !!t?.offline); c.toggle('turn', !!t?.turn); c.toggle('waiting', !!t?.wait);
    token.style.setProperty('--hp', String(Math.round((t?.hp ?? 0) * 100)));
    if (t?.turn && !wasTurn && !still()) { c.remove('pulse'); void token.offsetWidth; c.add('pulse'); }
    if (!t?.turn) c.remove('pulse');
    wasTurn = !!t?.turn;
    // Its name is what it does (menu.md, Decision 2): "Your character", or the character's name; what it shows is its description, read after the name ("Wren. Your turn. Wren, 6 of 8 Hit Points.").
    // #750: while an action waits the die is the confirm button, and its spoken name says what waits ("Confirm Fire Bolt").
    const name = t?.wait ? dieName(t.wait) : fan && !t?.turn ? 'Places' : 'Your character';
    if (token.getAttribute('aria-label') !== name) token.setAttribute('aria-label', name);
    const says = t?.says ?? '';
    if ($('token-says').textContent !== says) $('token-says').textContent = says;
  }

  function applyPanels() {
    const open = !el.hidden && !held;
    for (const [id, t] of Object.entries(TABS)) $(t.panel).hidden = !(open && id === shownLeaf);   // a hidden panel is not drawn: the app only renders what is shown
  }

  // The rows, in order: one for each character this person plays (the app's rows, `#party .pr`), then the list's own rows that can be reached.
  // Each is { key, el (its button), char, name, sum (a line about it), badge, current, mark (its symbol's HTML) }.
  const preName = (st) => { const pre = st?.querySelector('.pr-pre')?.textContent ?? '', all = st?.textContent ?? ''; return { name: all.slice(pre.length), pre: pre.trim() }; };
  function places() {
    const out = [], leaf = leafOf(path);
    for (const b of $('party').querySelectorAll('.pr[data-id]')) {
      out.push({ key: `c:${b.dataset.id}`, el: b, char: true, ...preName(b.querySelector('strong')), sum: [b.querySelector('small')?.textContent, b.querySelector('.pr-state')?.textContent].filter(Boolean).join(' \u00b7 '),
        badge: 0, current: leaf === 'sheet' && b.classList.contains('sel'), mark: b.querySelector('.pr-sig')?.outerHTML ?? '' });
    }
    for (const b of rootList.querySelectorAll('.menu-row[data-go]')) {
      if (b.hidden) continue;
      const k = b.dataset.go, n = b.querySelector('.mr-sum b:not([hidden])');
      out.push({ key: k, el: b, char: false, name: b.querySelector('.mr-name').textContent, sum: b.querySelector('.mr-sum')?.dataset.text ?? '', badge: Number(n?.textContent) || 0, current: leaf === k, mark: b.querySelector('.mr-sym').innerHTML });
    }
    // Arrange (M9): the person's own order. The characters move as one and keep the order they have among themselves (the sort is stable).
    return out.map((p, i) => ({ p, i, r: rank(order, p.key) })).sort((a, b) => a.r - b.r || a.i - b.i).map((x) => x.p);
  }
  // The rows of the list as they stand on the screen, top to bottom (they are set in order by CSS `order`, not by moving them).
  const listRows = () => [...rootList.querySelectorAll('.menu-row, .pr')].map((b, i) => ({ b, i, r: b.dataset.go === 'dm' ? -1 : b.dataset.id || b.dataset.away ? rank(order, `c:${b.dataset.id ?? b.dataset.away}`) : b.dataset.go ? rank(order, b.dataset.go) : 99 })).sort((a, b) => a.r - b.r || a.i - b.i).map((x) => x.b);
  // The list: each row in the person's own order (Arrange), the characters as one block where 'chars' stands.
  function paintList() {
    for (const b of rootList.querySelectorAll('.menu-row[data-go]')) { const o = String(rank(order, b.dataset.go)); if (b.style.order !== o) b.style.order = o; }
    rootList.style.setProperty('--o-chars', String(rank(order, 'sheet')));
  }

  // The current row of the list is marked (a character's while its sheet is out).
  function markRows(list) {
    for (const b of rootList.querySelectorAll('.menu-row[aria-current="page"], .pr[aria-current="page"]')) if (!list.some((p) => p.current && p.el === b)) b.setAttribute('aria-current', 'false');
    for (const p of list) p.el.setAttribute('aria-current', p.current ? 'page' : 'false');
  }
  // The menu button (menu.md, Decisions 1 and 5): three lines and "Menu"; \u00d7 while a page of the menu is out (the same corner opens it and closes it); a "back" mark when a page folded away;
  // the triangle or the crossed square with its word when the link is shaky or lost (linkdot.js writes `#menu-link`); and the badge. What it shows is said after its name.
  function paintMenuBtn(S, menuOut) {
    const bar = $('topbar'); if (!bar) return;
    bar.hidden = !S;
    const backs = !menuOut && !held && menuHome({ folded, menuOut }) === 'back';
    menuBtn.classList.toggle('open', menuOut); menuBtn.classList.toggle('back', backs);
    $('menu-back').hidden = !backs;
    menuBtn.setAttribute('aria-expanded', String(menuOut));
    const name = menuOut ? 'Close the menu' : backs ? `Menu: back to ${nameOfPlace(folded[0])}` : 'Menu';
    if (menuBtn.getAttribute('aria-label') !== name) menuBtn.setAttribute('aria-label', name);
    const n = Number($('menu-badge').textContent) || 0, link = $('menu-link'), says = [!$('menu-badge').hidden && n ? `${n} waiting for you` : '', link && !link.hidden ? link.dataset.says ?? '' : ''].filter(Boolean).join('. ');
    if ($('menu-says').textContent !== says) $('menu-says').textContent = says;
  }

  // The fan: the places as round buttons on rings round the die (menuarc.js works out where). The words are in each button from the start, for a screen reader; on the screen they
  // come up after 3 s. With more places than slots the last slot is More, which opens the list. The page has no element of it until it is first fanned.
  function mountArc() {
    if (arcEl) return;
    arcEl = document.createElement('div'); arcEl.id = 'menu-arc'; arcEl.hidden = true;
    arc = document.createElement('nav'); arc.id = 'arc'; arc.setAttribute('aria-label', 'Places');
    arcEl.append(arc); document.body.append(arcEl);
    arcEl.addEventListener('click', (ev) => { const place = ev.target.closest('[data-place]'); if (place) choose(place.dataset.place); });
    arc.addEventListener('contextmenu', (ev) => { if (ev.target.closest('.arc-b')) ev.preventDefault(); });
  }
  function dropArc() { arcEl?.remove(); arcEl = arc = null; arcUp = false; labelsUp = false; dwell.reset(); }
  function paintArc(list, on) {
    if (!on) { if (arcEl) { arcUp = false; labelsUp = false; dwell.reset(); arcEl.classList.remove('out', 'labels'); arcEl.hidden = true; arc.dataset.sig = ''; arc.textContent = ''; } return; }      // a closed fan holds no words (#1737): its buttons were for the places as they were
    mountArc();
    const k = currentK(), t = pageRect(token), cx = t.left + t.width / 2, cy = t.top + t.height / 2;
    // #1848: the buttons are zoomed about the die (style.css), so the places are worked out in the buttons' own pixels: the screen's room divided by k
    const shape = arcShape({ w: innerWidth / k, h: innerHeight / k, x: cx / k });
    const lay = arcLayout(list.length, shape, (innerWidth / 2 - 30) / k);
    const items = lay.more ? [...list.slice(0, lay.slots.length - 1), { key: 'more', name: 'More', sum: 'Every place', badge: list.slice(lay.slots.length - 1).reduce((n, p) => n + p.badge, 0), mark: symbol('more') }] : list;
    const html = items.map((p, i) => `<button type="button" class="arc-b${p.char ? ' char' : ''}" data-place="${esc(p.key)}"${p.current ? ' aria-current="page"' : ''} style="--x:${lay.slots[i].x}px;--y:${lay.slots[i].y}px;--i:${i}"><span class="ab-mark" aria-hidden="true">${p.mark}</span><span class="ab-label${p.pre ? ' pre' : ''}">${p.pre ? `<span class="sr-only">${esc(p.pre)} </span>` : ''}${esc(p.name)}</span>${p.sum ? `<span class="sr-only">, ${esc(p.sum)}</span>` : ''}${p.badge ? `<b class="ab-badge">${p.badge}<span class="sr-only"> waiting</span></b>` : ''}</button>`).join('');
    if (arc.dataset.sig !== html) {
      const at = document.activeElement?.closest?.('#arc [data-place]')?.dataset.place;
      arc.dataset.sig = html; arc.innerHTML = html;
      if (at) arc.querySelector(`[data-place="${CSS.escape(at)}"]`)?.focus({ preventScroll: true });
    }
    arcEl.style.setProperty('--tx', `${cx}px`); arcEl.style.setProperty('--ty', `${cy}px`);
    arcEl.dataset.shape = shape;
    arcEl.hidden = false;
    if (!arcUp) {
      arcUp = true; labelsUp = false;
      void arcEl.offsetWidth; arcEl.classList.add('out');           // the symbols grow out of the die from where it is
      dwell.reset(); dwell.hover();
    }
    arcEl.classList.toggle('labels', labels === 'always' || labelsUp);
  }
  // A symbol of the fan: a character is the app's to select and open; More is the list; anything else is its page.
  function choose(key) {
    if (key.startsWith('c:')) pickChar(key.slice(2));
    else go(key === 'more' ? [] : land(valid([key], reach())));
  }

  // Arrange (Decision 4c; M9): each place a row with a six-dot handle to drag it within its group, ▲ and ▼ for keys and switches, and an eye to hide it from
  // the list. The characters (one row: they move as one) and Setup cannot be hidden, and their rows say why. Reset order puts everything back.
  const arrange = $('arrange');
  function paintArrange(list, on) {
    if (!arrange || !on) return;
    const chars = list.filter((p) => p.char), have = new Set(list.map((p) => slotOf(p.key)));
    for (const b of rootList.querySelectorAll('.menu-row[data-go]')) if (reach().includes(b.dataset.go) && b.dataset.go !== 'about' && b.dataset.go !== 'sheet') have.add(b.dataset.go);      // a hidden place has a row too: it is where it comes back
    const info = (k) => {
      if (k === 'chars') return { name: chars.length > 1 ? 'Your characters' : chars[0]?.name || 'Your character', mark: chars[0]?.mark ?? symbol('character') };
      const b = rootList.querySelector(`.menu-row[data-go="${k}"]`);
      return { name: b.querySelector('.mr-name').textContent, mark: b.querySelector('.mr-sym').innerHTML };
    };
    const row = (k) => {
      const { name, mark } = info(k), n = esc(name), off = hiddenPl.includes(k);
      const eye = k in FIXED ? '' : `<button type="button" class="arr-eye" data-eye aria-pressed="${off}" aria-label="${off ? `Show ${n} in the menu` : `Hide ${n} from the menu`}">${symbol(off ? 'eyeOff' : 'eye')}</button>`;
      return `<li class="arr-row${off ? ' off' : ''}" data-key="${k}"><button type="button" class="arr-grip" aria-label="Drag ${n} to another place in its group">${symbol('arrange')}</button><span class="arr-sym" aria-hidden="true">${mark}</span>` +
        `<span class="arr-name">${n}${k in FIXED ? `<small class="arr-why">${esc(FIXED[k])}</small>` : off ? '<small class="arr-why">Hidden</small>' : ''}</span>` +
        `<button type="button" class="arr-step" data-move="-1" aria-label="Move ${n} up"${canMoveIn(k, -1, have) ? '' : ' disabled'}>${symbol('up')}</button><button type="button" class="arr-step" data-move="1" aria-label="Move ${n} down"${canMoveIn(k, 1, have) ? '' : ' disabled'}>${symbol('down')}</button>${eye}</li>`;
    };
    const html = '<p class="note">Drag a row by its six dots, or use \u25b2 \u25bc. The eye hides a row from the menu. Kept on this device.</p>' +
      GROUPS.map((g) => { const keys = order.filter((k) => g.keys.includes(k) && have.has(k)); return keys.length ? `<h3 class="arr-cap" id="arr-cap-${g.id}">${g.name}</h3><ul class="arr-list" data-group="${g.id}" aria-labelledby="arr-cap-${g.id}">${keys.map(row).join('')}</ul>` : ''; }).join('') +
      '<div class="row"><button type="button" id="arr-reset">Reset order</button></div>';
    if (arrange.dataset.sig !== html) { arrange.dataset.sig = html; arrange.innerHTML = html; }
  }
  // A step is possible when a place this person has stands that way in the group (DM tools is not a player's, so Setup is alone in its group for them).
  const shownKeys = (key, have) => order.filter((k) => GROUPS.find((g) => g.keys.includes(key))?.keys.includes(k) && have.has(k));
  const canMoveIn = (key, d, have) => { const l = shownKeys(key, have), i = l.indexOf(key) + d; return i >= 0 && i < l.length && canMove(order, key, d); };
  const saveArrange = (say) => {
    prefs.set('hextable.menuOrder', order); prefs.set('hextable.menuHidden', hiddenPl);
    paint(); change('arrange');
    if (say) { live.textContent = ''; setTimeout(() => { live.textContent = say; }, 30); }
  };
  if (arrange) {
    const nameOf = (li) => li.querySelector('.arr-name').firstChild?.textContent ?? '';
    arrange.addEventListener('click', (ev) => {
      const li = ev.target.closest('.arr-row'), key = li?.dataset.key;
      if (ev.target.closest('#arr-reset')) { order = normalOrder(null); hiddenPl = []; saveArrange('The order is as it was at first, and every row shows.'); $('arr-reset')?.focus({ preventScroll: true }); return; }
      const step = ev.target.closest('[data-move]'), eye = ev.target.closest('[data-eye]');
      if (step && key) {
        const d = Number(step.dataset.move), list = [...li.parentElement.children], to = list.indexOf(li) + d, other = list[to]?.dataset.key;
        if (!other) return;
        order = moveTo(order, key, order.filter((k) => GROUPS.find((g) => g.keys.includes(key)).keys.includes(k)).indexOf(other));      // past the neighbour that is shown (a place this person has not got may lie between)
        saveArrange(`${nameOf(li)} moved ${d < 0 ? 'up' : 'down'}.`);
        const again = arrange.querySelector(`[data-key="${key}"] [data-move="${d}"]`), alt = arrange.querySelector(`[data-key="${key}"] [data-move="${-d}"]`);
        (again && !again.disabled ? again : alt)?.focus({ preventScroll: true });
      } else if (eye && key) {
        const on = !hiddenPl.includes(key);
        hiddenPl = setHidden(hiddenPl, key, on);
        saveArrange(`${nameOf(li)} is ${on ? 'hidden' : 'shown'}.`);
        arrange.querySelector(`[data-key="${key}"] [data-eye]`)?.focus({ preventScroll: true });
      }
    });
    // A drag by the six dots: the row follows the pointer among the rows of its own group, and is left where it is let go.
    let grab = null;
    const rowsOf = (ul) => [...ul.querySelectorAll(':scope > .arr-row')];
    arrange.addEventListener('pointerdown', (ev) => {
      const g = ev.target.closest('.arr-grip'), li = g?.closest('.arr-row'); if (!li) return;
      grab = { id: ev.pointerId, li, ul: li.parentElement, moved: false };
      try { g.setPointerCapture?.(ev.pointerId); } catch { /* a pointer that is already gone */ }
      li.classList.add('dragging'); ev.preventDefault();
    });
    arrange.addEventListener('pointermove', (ev) => {
      if (!grab || ev.pointerId !== grab.id) return;
      const others = rowsOf(grab.ul).filter((x) => x !== grab.li);
      const next = others.find((x) => { const r = pageRect(x); return ev.clientY < r.top + r.height / 2; }) ?? null;
      if (next !== grab.li.nextElementSibling) { grab.ul.insertBefore(grab.li, next); grab.moved = true; }
    });
    const drop = (ev, keep) => {
      if (!grab || ev.pointerId !== grab.id) return;
      const { li, ul, moved } = grab, key = li.dataset.key; grab = null;
      li.classList.remove('dragging');
      arrange.dataset.sig = '';                                      // the rows were moved by hand: draw them again from the order
      if (keep && moved) {
        const before = rowsOf(ul).map((x) => x.dataset.key), at = before.indexOf(key), prev = before[at - 1], g = GROUPS.find((x) => x.keys.includes(key));
        const mine = order.filter((k) => g.keys.includes(k) && k !== key);
        order = moveTo(order, key, prev ? mine.indexOf(prev) + 1 : 0);
        saveArrange(`${nameOf(li)} is now ${at + 1} of ${before.length}.`);
      } else paint();
      arrange.querySelector(`[data-key="${key}"] .arr-grip`)?.focus({ preventScroll: true });
    };
    arrange.addEventListener('pointerup', (ev) => drop(ev, true));
    arrange.addEventListener('pointercancel', (ev) => drop(ev, false));
  }

  function paint() {
    const S = state(), ok = reach(), cols = columns();
    const was = shownKey ? scroller().scrollTop : 0;                 // read before anything is redrawn: a section that shuts forgets its scroll
    path = valid(path, ok);
    // Before a table there is no die and no menu button; the lobby's links open Setup or About, and the list behind them (Back) holds those two rows, so one can be reached from the other.
    if (!fan || !S || path.length || !isOpen) fanned = false;
    const open = isOpen && !held, leaf = leafOf(path), sub = subOf(path), up = isOpen && !fanned, fanOn = open && fanned, menuOut = open && !fanOn && leaf !== 'sheet';
    if (!isOpen || leaf !== 'turns' || !cols) standing = false;
    const modal = open && !standing;       // what stands leaves the map to be tapped
    document.body.classList.toggle('fan-out', fanOn);
    // The shape is the page's (menu.md, Decision 3 and 5; M3). The sheet: a sheet from the bottom on a phone, a column on a wide screen, on the side away from the menu's. Any other page: a panel
    // from the menu's side (the left unless Setup says the right): a column on a wide screen, the width of the screen less 44 px on a phone. While closed the panel keeps the shape of the place it
    // was at, so it slides away the way it came. A change of shape is made at once, out or away: the panel does not fly across the screen.
    const { kind, shape, at } = panelShape({ leaf, cols, side });
    const shapeNow = `${shape}/${at}/${cols}`;
    const reshaped = !!shapeKey && shapeNow !== shapeKey;
    if (reshaped) el.style.transition = 'none';
    shapeKey = shapeNow;
    document.body.dataset.drawer = at;
    document.body.dataset.menuShape = shape;
    document.body.dataset.menuKind = kind;
    document.body.dataset.menuWide = cols ? 'yes' : 'no';
    if (reshaped) { void el.offsetWidth; if (!drag) el.style.transition = ''; }       // the panel is at its new place (out, or away at its new edge) before anything slides: it then comes out from the edge that is its own
    document.body.dataset.menuMotion = still() ? 'appear' : 'slide';
    document.body.dataset.menuLabels = labels;
    document.body.dataset.token = tokenAt;
    document.body.classList.toggle('drawer-open', modal);                // what stands counts as shut for notices and cards (#2345): nothing is held back for it, and no card closes
    document.body.classList.toggle('drawer-standing', open && standing);
    document.body.classList.toggle('menu-out', menuOut);                 // a page of the menu is out (not the sheet): the menu button is the way to close it
    document.body.classList.toggle('sheet-out', open && leaf === 'sheet');
    document.body.classList.toggle('drawer-modal', modal);
    document.body.classList.toggle('drawer-pretable', !S);
    el.dataset.path = path.join('/'); el.dataset.depth = String(sub ? 2 : path.length ? 1 : 0); el.dataset.leaf = leaf ?? '';
    // The panel is up while the list, a page or the sheet is out.
    if (up !== drawerUp) changedAt = performance.now();
    if (up && !drawerUp) { drawerUp = true; show(); } else if (!up && drawerUp) { drawerUp = false; hide(); }
    // The sheet's column takes its width from the map's edge (M3): Party, Fly, the camera buttons, the aim bar and the note over the die read --inset-l and --inset-r (drawer.css) and move in by it.
    // The map itself does not move (#749: the canvas, the camera and the renderer's inset are the same open or shut). The menu takes nothing: the map beside it is dimmed, and a tap there closes it.
    { const colW = open && kind === 'sheet' && shape === 'columns' ? `${el.offsetWidth}px` : '0px', bs = document.body.style;
      const l = at === 'left' ? colW : '0px', r = at === 'right' ? colW : '0px';
      if (bs.getPropertyValue('--inset-l') !== l) bs.setProperty('--inset-l', l);
      if (bs.getPropertyValue('--inset-r') !== r) bs.setProperty('--inset-r', r);
      // Say, Undo and Redo stand beside the die; with no room there before the sheet's column (a TV's or Large text, a narrow computer) they stand in a row above it (drawer.css).
      const k = currentK(), room = innerWidth - el.offsetWidth * k - pageRect(token).right;
      document.body.classList.toggle('chips-up', chipsUp({ column: r === '0px' ? null : 'right', token: tokenAt, room, need: CHIPS_ROOM * k })); }

    // The list's rows: which can be reached. A page with sections has one open (its bars pinned above and below it), none (every bar with its tip), or all.
    placesFirst();
    for (const [id, t] of Object.entries(TABS)) {
      $(t.button).hidden = !ok.includes(id) || !shows(hiddenPl, id, 'strip');      // a place hidden in Arrange is off the list (DM tools never is)
      if (id !== leaf || !ACC[id]) continue;
      const panel = $(t.panel), at = sub ?? '', all = at === 'all', scr = under(id, at), flat = isFlat(id), set = flat ? openSet(id) : null;
      if (!scr) mem[id] = at;
      if (flat && at && !scr) { oneHeavy(set, at); set.add(at); }
      panel.dataset.sec = at; panel.classList.toggle('pin', !!at && !scr && !flat);
      panel.toggleAttribute('data-sub', scr && !all);
      for (const x of panel.querySelectorAll(':scope > .sub-screen')) x.hidden = x.dataset.sec !== at;
      for (const x of panel.querySelectorAll(':scope > .acc-sec')) {
        const on = flat ? set.has(x.dataset.sec) : at === x.dataset.sec, b = x.querySelector(':scope > .acc-h > .acc-bar'), box = x.querySelector(':scope > .acc-body');
        x.classList.toggle('open', on);
        if (b.getAttribute('aria-expanded') !== String(on)) b.setAttribute('aria-expanded', String(on));
        if (box.hidden !== !(on || all)) box.hidden = !(on || all);
      }
      const rest = panel.querySelector(':scope > .acc-all'); if (rest) rest.hidden = flat ? all : !!at;
    }
    if ($('party').querySelector('.pr[data-id]')) $('tab-sheet').hidden = true;      // the characters are places of their own (Decision 4b); the one Character place is for a table with none
    $('tab-help').hidden = !ok.includes('settings');                     // Help and feedback: a section of Setup, and a row of the list (menu.md, Decision 5)
    summaries(S);
    // The badge: the menu button carries one (what waits is in the menu: menu.md, Decision 2), the sum of what waits. The app counts it (the lines of "Waiting for you" and the cards of the DM's to-do tray)
    // and says so on that box; before it has, the two old badges are the sum.
    const counted = $('menu-waiting')?.dataset.count;
    const n = !S ? 0 : counted !== undefined ? Number(counted) || 0 : ['dm-badge', 'ho-badge'].reduce((sum, id) => sum + ($(id).hidden ? 0 : Number($(id).textContent) || 0), 0);
    $('menu-badge').hidden = !n; $('menu-badge').textContent = n;
    // #2345: the standing column lies over the menu button, so the count is at its head too: one tap opens the list, where what waits is first.
    { const w = $('drawer-waiting'); w.hidden = !(open && standing && n); w.textContent = `${n} waiting`; w.setAttribute('aria-label', `${n} waiting for you: open the list`); }
    paintToken(S);

    // The levels: the list or a page. Switching places swaps the page where it is (R20): nothing slides but the panel itself.
    rootList.dataset.pos = leaf ? 'over' : 'here'; body.dataset.pos = leaf ? 'here' : 'over';
    $('drawer-handle').hidden = shape === 'columns';
    const list = places();
    paintList(); markRows(list);
    // The note about the health ring, once on a device: the first time the list is out with a creature whose health the die shows. Once written it is kept to the current Hit Points at every
    // paint, list out or not (#2080: a page over the list, or a menu put away, must not leave the old figure standing in it).
    const note = $('ring-note');
    if ((open && !fanOn && !leaf) || !note.hidden) {
      const tk = tokenOf(), e = selected();
      const say = tk?.hp != null && e && !theirs(e) && prefs.get('hextable.seen.ring') !== true ? ringWords(charName() || e.name, e) : '';
      note.hidden = !say; if ($('ring-note-text').textContent !== say) $('ring-note-text').textContent = say;
    }
    paintArc(list.filter((p) => shows(hiddenPl, p.key, 'arc') && p.key !== 'about'), fanOn);       // About is a row of the list; on the fan it is in Setup, as it was
    paintArrange(list, open && leaf === 'settings' && sub === 'arrange');

    // The heading is the screen's own name; a screen under another has a way back that names it ("‹ DM tools" over "Creatures").
    // A page with sections keeps its own name while one is open; only "all on one page" is a screen under it, with a way back.
    const here = path.length ? subEl(leaf, sub)?.dataset.title ?? nameOfPlace(path[0]) : ROOT_TITLE;
    if (title.textContent !== here && here) title.textContent = here;
    // A page of the menu goes back to the list (before a table too: Setup and About are its rows then); the sheet is the die's and has no list behind it.
    const toList = !!leaf && leaf !== 'sheet' && !under(leaf, sub);
    const back = $('drawer-back'), up1 = under(leaf, sub) ? nameOfPlace(leaf) : toList ? ROOT_TITLE : '';
    back.hidden = !up1;
    if (back.dataset.to !== up1) { back.dataset.to = up1; back.textContent = up1 ? `\u2039 ${up1}` : '\u2039'; back.setAttribute('aria-label', up1 ? `Back to ${up1}` : 'Back'); }

    // The screen: its panel is drawn while it is in view, and a moment longer while the sheet slides it out. A screen that was left keeps
    // its scroll, and gets it back.
    const want = open ? leaf : el.hidden ? null : shownLeaf;
    const key = want ? `${want}/${want === leaf ? (isFlat(leaf) && !under(leaf, sub) ? '' : sub ?? '') : shownKey.split('/')[1] ?? ''}` : '';      // a flat page has one scroll, whichever sections are open
         // a screen inside a screen keeps a scroll of its own
    if (key !== shownKey) {
      if (shownKey) scrolls.set(shownKey, was);
      shownLeaf = want; shownKey = key;
      applyPanels();
      if (want) { wantScroll = scrolls.get(key) ?? 0; scroller().scrollTop = wantScroll; }
    } else applyPanels();

    // The die does not move for the menu (round 6, R25): the sheet and the column keep their bottom strip empty for it (drawer.css).
    // Each handle says whether its own panel is out.
    token.setAttribute('aria-expanded', String(open && (leaf === 'sheet' || fanOn)));
    paintMenuBtn(S, menuOut);
    el.setAttribute('role', 'dialog'); el.setAttribute('aria-modal', String(!standing));      // it covers the map, unless it stands beside it (#2345)
    scrim.hidden = !modal;              // the dimmed map is the clear zone: one tap on it closes everything and does nothing else
    el.classList.toggle('held', held);
    el.inert = !open;
  }

  // #2413: once the menu has been shut, DM tools starts at its top; while it stays open its place is kept, as every page's is (#2021). (The monster search keeps its words in its own box.)
  const forgetDM = () => { for (const k of scrolls.keys()) if (k.startsWith('dm/')) scrolls.delete(k); };
  function show() {
    clearTimeout(hideTimer);
    el.hidden = false;
    if (standing) el.style.transition = 'none';       // #2345: there at once, so the camera's look at the fight measures it where it stands
    void el.offsetWidth;                     // so the slide starts from where it was
    el.classList.add('open');
    if (standing) { void el.offsetWidth; el.style.transition = ''; }
  }
  function hide() {
    el.classList.remove('open');
    clearTimeout(hideTimer);
    const done = () => { if (!drawerUp) { if (shownKey) scrolls.set(shownKey, scroller().scrollTop); forgetDM(); el.hidden = true; shownLeaf = null; shownKey = ''; applyPanels(); } };      // a hidden box forgets its scroll: it is kept here
    if (still()) done(); else hideTimer = setTimeout(done, SLIDE_MS);
  }

  // Brings a section's bar to the top of the page, once the page is drawn (a link from another place, not a tap on the bar).
  let revealAfter = null;
  const reveal = (leaf, sec) => requestAnimationFrame(() => {
    const bar = secEl(leaf, sec)?.querySelector(':scope > .acc-h > .acc-bar'); if (!bar || !bar.getClientRects().length) return;
    body.scrollTop += bar.getBoundingClientRect().top - body.getBoundingClientRect().top - 4;
  });
  const rescroll = () => { if (wantScroll != null) { if (wantScroll && !scroller().scrollTop) scroller().scrollTop = wantScroll; wantScroll = null; } };
  // Where the focus goes when a place opens: its heading.
  const focusHere = () => (fanned ? arc.querySelector('.arc-b') ?? token : title).focus({ preventScroll: true });
  // Go to a place. `focus`: where the focus goes (the heading by default; null leaves it).
  function go(next, { focus = 'title' } = {}) {
    const fresh = isFlat(next[0]) && next[1] && !under(next[0], next[1]) && !openSet(next[0]).has(next[1]);
    path = next; fanned = false; standing = false;       // a place chosen by hand is an ordinary one
    paint();
    if (fresh && !noReveal) reveal(next[0], next[1]);
    if (focus === 'title') focusHere();
    change('tab'); rescroll();
  }
  function open(which = null, from = null, quiet = false, asFan = false) {
    if (held) return;               // a question waits for this person: it is above the menu (Decision 2), and the menu does not wait under it to come back
    folded = null; standing = false;
    const wasOpen = isOpen;
    const want = which == null ? (wasOpen ? path : []) : land(pathOf(which));
    const changed = want.join('/') !== path.join('/');
    path = want; fanned = asFan;
    if (which != null && isFlat(want[0]) && want[1] && !under(want[0], want[1])) { const s = secEl(want[0], want[1]); if (s) { openSet(want[0]).add(want[1]); used(want[0], want[1]); revealAfter = [want[0], want[1]]; } }
    if (!wasOpen) {
      opener = from ?? (document.activeElement instanceof HTMLElement && document.activeElement !== document.body ? document.activeElement : token);
      isOpen = true; changedAt = performance.now();
      document.body.classList.toggle('drawer-over', !$('lobby').hidden || !$('splash').hidden || !state());     // above the lobby and the splash, which are the only things that can be under it
    }
    paint();
    change('open'); rescroll();
    if (revealAfter) { reveal(...revealAfter); revealAfter = null; }
    if (!quiet && (!wasOpen || changed)) focusHere();
  }
  // #2345: Turns by itself, when a fight starts (app.js; tracker.js `opensTurns` says when). Only from a shut menu and on a screen with a column; the focus stays where it is.
  function stand() {
    if (isOpen || held || !state() || !columns()) return false;
    folded = null; fanned = false; path = ['turns']; standing = true; isOpen = true; opener = menuBtn; changedAt = performance.now();
    paint();
    change('open'); rescroll();
    return true;
  }
  function close(returnFocus = true) {
    if (!isOpen) return;
    isOpen = false; fanned = false; changedAt = performance.now();
    paint();
    const to = opener && document.contains(opener) && !opener.hidden ? opener : token;
    opener = null;
    if (returnFocus) (to.offsetParent !== null || getComputedStyle(to).position === 'fixed' ? to : token).focus({ preventScroll: true });
    change('close');
  }
  // #2050: a menu button that has something NEW waiting since the menu was folded opens the list at "Waiting for you" (its first row), not the place the fold left: a DM whose menu was folded at the bottom of DM tools
  // found the list hundreds of pixels above the pane. What already waited when the fold came (#2050b: a to-do card or a join request lit while a question folded the menu) does not count, and that tap returns to the folded place.
  const waitN = () => (!$('menu-waiting') || $('menu-waiting').hidden ? 0 : Number($('menu-waiting').dataset.count) || 0);
  let foldedN = 0;                  // what waited when the menu was folded
  const menuOutNow = () => isOpen && !held && !fanned && leafOf(path) !== 'sheet', sheetOutNow = () => isOpen && !held && leafOf(path) === 'sheet';
  const fannedNow = () => isOpen && !held && fanned;
  // The menu button (menu.md, Decision 5; menuplan.js `menuHome`): it closes the menu while a page of it is out, brings back a page that folded, and otherwise opens the list (the sheet, if it is out, gives way: one overlay at a time).
  function menuTap(from = menuBtn) {
    const what = menuHome({ folded, menuOut: menuOutNow() });
    if (what === 'close') return close();
    const waits = what === 'back' && waitN() > foldedN;
    open(what === 'back' && !waits ? folded : [], from);
    if (isOpen && !leafOf(path)) rootList.scrollTop = 0;
  }
  // The die (menu.md, Decision 2; menuplan.js `dieHome`): it confirms what waits (#750); it puts the sheet away while it is out; it brings the sheet back after it folded for an aim;
  // otherwise it pulls out the sheet of my character (`dieSheet()` selects the creature and opens it; on a turn this person runs that is the creature up, looked at too).
  // With nobody to show (a player who has not picked a character) it opens the menu, where "Pick who you play" is.
  // With the fan turned on (`setFan`), a die with no job of the moment (nothing to confirm, no sheet to put away or bring back, not my turn) fans the places out round it, and a second tap puts them away.
  function dieTap() {
    if (tokenOf()?.wait && dieHome({ wait: true }) === 'confirm' && confirm()) return;
    const what = dieHome({ folded, sheetOut: sheetOutNow(), has: hasChar(), fan, turn: fan && myTurn(), fanOut: fannedNow(), menuOut: menuOutNow(), pick: !$('menu-pick').hidden });
    if (what === 'close') return close();
    if (what === 'back') return open(folded, token);
    if (what === 'arc') return open([], token, false, true);
    if (what === 'sheet' && dieSheet()) return;
    if (!menuOutNow()) menuTap(token);
  }
  // Key M: the menu, open or shut (whatever is out is closed by it, as before).
  const toggle = () => (isOpen ? close() : menuTap(menuBtn));
  // A prompt or a card arrived (Decision 2): the menu folds away, and it stays away. It remembers its place (and each section its scroll) for the next tap on its handle (the die for the sheet, the menu button for a page of the menu).
  function fold() {
    if (!isOpen) return false;
    folded = [...path]; foldedN = waitN(); close(false);
    return true;
  }
  // One level back: an open section shuts (the focus stays on its bar, so a keyboard keeps its place); "all on one page" goes back to the bars; a page of the menu goes back to the list
  // (the focus goes to its row). The sheet has no level behind it.
  function toList() {
    const leaf = leafOf(path); if (!leaf || leaf === 'sheet') return false;
    go([], { focus: null });
    const row = $(TABS[leaf].button);
    (row && !row.hidden && row.getClientRects().length ? row : title).focus({ preventScroll: true });
    return true;
  }
  function back() {
    const inner = isFlat(leafOf(path)) && !under(leafOf(path), subOf(path)) ? null : subOf(path);      // a flat page's sections shut by their own bars: there is no level to go back from
    if (!inner) return toList();
    const leaf = leafOf(path), scr = under(leaf, inner);
    go(scr ? land([leaf]) : [leaf], { focus: null });       // from a screen under a page, back to the page as it was (the section that held the way in)
    const row = inner === 'all' ? allRow(leaf) : scr ? panelOf(leaf).querySelector(`[data-menu-open="${leaf}/${inner}"]`) : secEl(leaf, inner)?.querySelector('.acc-bar');
    (row && !row.hidden && row.getClientRects().length && getComputedStyle(row).visibility !== 'hidden' ? row : title).focus({ preventScroll: true });
    return true;
  }

  // ---- a level that has more below its fold fades at the bottom ----
  const fade = (lv) => lv.classList.toggle('more', lv.getClientRects().length > 0 && lv.scrollTop + lv.clientHeight < lv.scrollHeight - 4);
  const fadeAll = () => { for (const lv of el.querySelectorAll('.menu-level')) fade(lv); };
  for (const lv of el.querySelectorAll('.menu-level')) lv.addEventListener('scroll', () => fade(lv), { passive: true });
  addEventListener('resize', fadeAll);
  new MutationObserver(() => requestAnimationFrame(fadeAll)).observe(el, { subtree: true, childList: true, attributes: true, attributeFilter: ['hidden', 'class'] });

  // ---- places, rows and the way back ----
  el.addEventListener('click', (ev) => {
    const row = ev.target.closest('.menu-row[data-go]');
    if (row && el.contains(row)) { go(land(valid([row.dataset.go], reach()))); return; }
    const bar = ev.target.closest('.acc-bar');                // a section's bar opens it; the open one shuts by a second tap
    if (bar && body.contains(bar) && isFlat(leafOf(path))) {    // flat: each bar opens or shuts its own section in place and the page keeps its scroll
      const at0 = leafOf(path), sec = bar.dataset.sec, set = openSet(at0);
      if (set.has(sec) && subOf(path) !== 'all') { set.delete(sec); unused(at0, sec); go(subOf(path) === sec ? [at0] : path, { focus: null }); }
      else { oneHeavy(set, sec); noReveal = true; used(at0, sec); try { go([at0, sec], { focus: null }); } finally { noReveal = false; } }
      bar.focus({ preventScroll: true }); return;
    }
    if (bar && body.contains(bar) && leafOf(path) && ACC[leafOf(path)]) { const at0 = leafOf(path); if (subOf(path) !== bar.dataset.sec) scrolls.delete(`${at0}/${bar.dataset.sec}`); /* #1858: a section opened by its bar starts at its first row, not where it was left (a row half under the header) */ go(subOf(path) === bar.dataset.sec ? [at0] : [at0, bar.dataset.sec], { focus: null }); bar.focus({ preventScroll: true }); return; }
    const sec = ev.target.closest('.sec-index .menu-row[data-sec]'), at = leafOf(path);
    if (sec && el.contains(sec) && at) { go([at, sec.dataset.sec]); return; }
    const jump = ev.target.closest('[data-menu-open]');     // a button of a screen that opens another place (Setup's rows to the Dice screen, DM tools, About)
    if (jump && el.contains(jump)) {
      go(land(valid(pathOf(jump.dataset.menuOpen), reach())));
      // #2402: a row that names a part of the screen it opens (DM tools' "Shops and loot") brings that part to the top, after the screen's own reveal
      const part = jump.dataset.menuPart;
      if (part) requestAnimationFrame(() => { const p = $(part); if (p?.getClientRects().length) body.scrollTop += p.getBoundingClientRect().top - body.getBoundingClientRect().top - 4; });
    }
  });
  $('ring-ok').addEventListener('click', () => { prefs.set('hextable.seen.ring', true); paint(); focusHere(); });
  $('drawer-back').addEventListener('click', () => { if (under(leafOf(path), subOf(path))) back(); else toList(); });       // \u2039 Menu goes to the list whatever section is open
  addEventListener('resize', () => { if (isOpen) paint(); });
  addEventListener('hextable-ui', () => { if (isOpen) paint(); });       // the size of text and panels changed: the column's width with it

  // ---- buttons ----
  token.addEventListener('click', dieTap);
  menuBtn.addEventListener('click', () => menuTap(menuBtn));
  $('drawer-close').addEventListener('click', () => close());
  $('drawer-waiting').addEventListener('click', () => { open([]); rootList.scrollTop = 0; });
  // #793: where the finger went down on the dimmed map, so its click can be told from a drag; when the app says this tap is also the map's (passTap), it is passed on after the menu closes
  let scrimDown = null;
  scrim.addEventListener('pointerdown', (e) => { scrimDown = { x: e.clientX, y: e.clientY, t: performance.now(), type: e.pointerType }; });
  scrim.addEventListener('click', (e) => {
    const tap = mapTap(scrimDown, { x: e.clientX, y: e.clientY, t: performance.now() }, passTap());
    scrimDown = null; close();
    if (tap) tapMap(tap.x, tap.y, tap.type);
  });

  // ---- keys: m toggles (not while typing); Escape closes whatever is out. In a list Up and Down move between rows and Right or Enter opens one (on the menu's own list Left and
  // Right move too, and Enter opens); Left or Backspace goes back a level (a page of the menu to the list). Tab stays inside while it covers the map ----
  const seen = (b) => !b.hidden && b.getClientRects().length > 0;
  addEventListener('keydown', (ev) => {
    const typing = /^(INPUT|TEXTAREA|SELECT)$/.test(ev.target.tagName) || ev.target.isContentEditable;
    const onArc = fannedNow(), box = onArc ? arcEl : el;
    if (ev.key === 'Escape' && isOpen && !held) {
      if ($('rp') && !$('rp').hidden) return;
      ev.preventDefault(); ev.stopImmediatePropagation(); close(); return;
    }
    if (ev.key === 'Tab' && isOpen && !held && !standing && box.contains(ev.target)) {
      const f = [...box.querySelectorAll('button, input, select, textarea, a[href], summary, [tabindex="0"], h2[tabindex]')].filter((x) => !x.disabled && !x.hidden && x.tabIndex >= -1 && x.getClientRects().length && !x.closest('[hidden], [inert]') && getComputedStyle(x).visibility !== 'hidden' && !(x.tabIndex < 0 && x !== title));
      if (!f.length) return;
      const first = f[0], last = f.at(-1);
      if (ev.shiftKey && (ev.target === first || ev.target === title)) { ev.preventDefault(); last.focus(); }
      else if (!ev.shiftKey && ev.target === last) { ev.preventDefault(); first.focus(); }
      return;
    }
    // Round the fan the arrow keys move in order and Enter opens; behind it they do not walk the party.
    if (onArc && !typing && !ev.ctrlKey && !ev.metaKey && !ev.altKey && box.contains(ev.target) && /^(ArrowUp|ArrowDown|ArrowLeft|ArrowRight|Home|End|Backspace)$/.test(ev.key)) {
      ev.preventDefault(); ev.stopImmediatePropagation();
      const all = [...arc.querySelectorAll('.arc-b')], i = all.indexOf(ev.target.closest('.arc-b')), d = /^(ArrowRight|ArrowDown)$/.test(ev.key) ? 1 : -1;
      const next = ev.key === 'Home' ? all[0] : ev.key === 'End' ? all.at(-1) : ev.key === 'Backspace' ? null : all[Math.max(0, Math.min(all.length - 1, i + d))];
      next?.focus({ preventScroll: true }); return;
    }
    const onFilter = /^(ArrowUp|ArrowDown|ArrowLeft|ArrowRight|Home|End)$/.test(ev.key) && !!ev.target.closest?.('#ap-rail');       // the sheet's filters move by their own arrows (actionpanel.js)
    if (isOpen && !held && !typing && !onFilter && !ev.ctrlKey && !ev.metaKey && !ev.altKey && box.contains(ev.target)) {
      const eat = () => { ev.preventDefault(); ev.stopImmediatePropagation(); };
      const onList = !leafOf(path);
      const row = ev.target.closest?.('#menu-root .menu-row, #menu-root .pr, #drawer-body .menu-row, #drawer-body .acc-bar');
      if (onList && ev.target === title && ev.key === 'ArrowDown') { const first = listRows().find(seen); if (first) { eat(); first.focus({ preventScroll: true }); return; } }      // from the heading, Down reaches the list
      // On the list itself Left and Right move between the rows as Up and Down do (they moved round the arc and along the strip, and the list has no level to go back to or sideways); Enter opens a row.
      const inList = !!row && rootList.contains(row);
      if (row && (/^(ArrowUp|ArrowDown|Home|End)$/.test(ev.key) || (inList && /^(ArrowLeft|ArrowRight)$/.test(ev.key)))) {
        const acc = row.closest('.tabpanel.acc');             // a page's bars, and the row under them, are one list for the arrow keys
        const rows = (rootList.contains(row) ? listRows() : [...(acc ? acc.querySelectorAll(':scope > .acc-sec > .acc-h > .acc-bar, :scope > .acc-all .menu-row, :scope > #dm-travel-ul .menu-row') : row.closest('ul').querySelectorAll('.menu-row'))]).filter(seen);
        const i = rows.indexOf(row), next = ev.key === 'Home' ? rows[0] : ev.key === 'End' ? rows.at(-1) : rows[Math.max(0, Math.min(rows.length - 1, i + (/^(ArrowDown|ArrowRight)$/.test(ev.key) ? 1 : -1)))];
        eat(); next?.focus({ preventScroll: true }); if (inList) next?.scrollIntoView?.({ block: 'nearest' }); return;
      }
      if (onList && !row && /^(ArrowUp|ArrowDown|ArrowRight)$/.test(ev.key)) { eat(); return; }      // behind the list the arrow keys walk the party: not while it is up
      if (row && ev.key === 'ArrowRight') { eat(); if (row.getAttribute('aria-expanded') !== 'true') row.click(); return; }
      if ((ev.key === 'ArrowLeft' || ev.key === 'Backspace') && row?.classList.contains('acc-bar') && isFlat(leafOf(path)) && row.getAttribute('aria-expanded') === 'true') { eat(); row.click(); return; }      // flat: Left shuts the section whose bar has the focus
      if ((ev.key === 'ArrowLeft' || ev.key === 'Backspace') && back()) { eat(); return; }
      // With no level to go back to, the key must still not reach the game (ArrowLeft walks the party or turns the camera behind the menu).
      if ((ev.key === 'ArrowLeft' || ev.key === 'Backspace')) { eat(); return; }
    }
    // M: the menu, by the keys. The focus goes to the first row of the list (as it went to the first symbol of the arc), so the arrow keys and Enter are at once the list's.
    if (!typing && !ev.ctrlKey && !ev.metaKey && !ev.altKey && ev.key.toLowerCase() === 'm' && $('lobby').hidden) { ev.preventDefault(); toggle(); if (isOpen && !held && !leafOf(path)) listRows().find(seen)?.focus({ preventScroll: true }); }
  }, true);

  // ---- a drag on the handle (a sheet: down) or on the header (columns: toward the edge they came from) closes it; a tap on the handle does too ----
  let dragged = false;
  const handle = $('drawer-handle'), head = $('drawer-head');
  function start(ev) {
    dragged = false;      // a new press is a new gesture: the click after an earlier drag (60 ms below) has come and gone, so a tap now is a tap (#1618)
    if (ev.target.closest('button:not(#drawer-handle)') || !isOpen) return;
    drag = { id: ev.pointerId, x: ev.clientX, y: ev.clientY, t: performance.now(), d: 0, el: ev.currentTarget };
    try { ev.currentTarget.setPointerCapture?.(ev.pointerId); } catch { /* a pointer that is already gone */ }
  }
  function move(ev) {
    if (!drag || ev.pointerId !== drag.id) return;
    const sheet = document.body.dataset.menuShape === 'sheet', right = document.body.dataset.drawer === 'right';       // the shape and the side the panel has now (its page's, M3)
    drag.d = sheet ? ev.clientY - drag.y : (ev.clientX - drag.x) * (right ? 1 : -1);
    if (drag.d > 6) dragged = true;
    if (drag.d > 0) { el.style.transition = 'none'; const own = drag.d / currentK(); el.style.transform = sheet ? `translateY(${own}px)` : `translateX(${own * (right ? 1 : -1)}px)`; }       // #1848: the drawer is zoomed, and a transform in its own style is multiplied by the zoom: the finger's page pixels are divided
  }
  function end(ev) {
    if (!drag || ev.pointerId !== drag.id) return;
    const { d, t } = drag, ms = Math.max(1, performance.now() - t);
    drag = null; el.style.transition = ''; el.style.transform = '';
    if (d > SWIPE || (d > 20 && d / ms > FLICK)) { dragged = true; close(); }
    if (dragged) setTimeout(() => { dragged = false; }, 60);     // the click that follows a drag is not a tap
  }
  for (const h of [handle, head]) { h.addEventListener('pointerdown', start); h.addEventListener('pointermove', move); h.addEventListener('pointerup', end); h.addEventListener('pointercancel', end); }
  handle.addEventListener('click', () => { if (!dragged) close(); });

  // ---- preferences ----
  function setSide(s) {
    if (!SIDES.includes(s)) return;
    side = s; prefs.set('hextable.drawerSide', s); paint(); change('side');
  }
  function setMotion(m) {
    if (!MOTIONS.includes(m)) return;
    motion = m; prefs.set('hextable.menuMotion', m); paint(); change('motion');
  }
  function setLabels(l) {
    if (!LABELS.includes(l)) return;
    labels = l; prefs.set('hextable.menuLabels', l); paint(); change('labels');
  }
  function setFan(on) {
    fan = !!on; prefs.set('hextable.dieFan', fan);
    if (!fan) { if (fanned) close(false); dropArc(); }
    paint(); change('fan');
  }
  function setToken(t) {
    if (!TOKENS.includes(t)) return;
    tokenAt = t; prefs.set('hextable.menuToken', t); paint(); change('token');
  }
  mqCols.addEventListener?.('change', () => { paint(); change('size'); });
  mqWide.addEventListener?.('change', () => { paint(); change('size'); });
  try { matchMedia('(prefers-reduced-motion: reduce)').addEventListener?.('change', () => paint()); } catch { /* no media queries */ }

  // ---- the table's state: hide under a question, announce a turn, keep the place ----
  function sync(S) {
    const was = held;
    held = !!(S && (S.prompt || S.pending)) && !standing && !document.querySelector?.('#di.di-folded');       // #2430: a dice question folded to its line holds nothing       // a reaction question is above the menu and is answered first; what stands beside the map stays, and the card stands clear of it (#2345)
    if (held && !was) fold();                      // it folds, and does not come back by itself once the question is answered
    if (standing && S && !S.encounter) close(false);      // #2345: what opened by itself for the fight goes with it
    paint();
    const enc = S?.encounter;
    if (!enc) { if (S) announced = null; return; }
    const now = enc.order[enc.turn], key = `${enc.id ?? ''}/${enc.round}/${enc.turn}`;
    if (key === announced) return;
    const first = announced === undefined;
    announced = key;
    if (first) return;                              // joining a table says nothing: the turn is not news
    const who = now?.someone ? 'Something moves unseen' : now ? `${S.entities[now.id]?.name ?? 'Someone'}'s turn` : '';
    if (who) { live.textContent = ''; setTimeout(() => { live.textContent = `Round ${enc.round}. ${who}.`; }, 30); }
  }
  // A table was left or replaced: what was said belongs to the old one.
  const reset = () => { folded = null; announced = undefined; live.textContent = ''; for (const k of Object.keys(mem)) delete mem[k]; if (!isOpen) path = []; };
  paint();

  return {
    open, close, toggle, back, sync, reset, paint, fold, stand,
    get standing() { return standing; },
    get fan() { return fan; }, setFan,
    get fanned() { return fannedNow(); },
    get folded() { return folded ? [...folded] : null; },
    get isOpen() { return isOpen && !held; },
    get changedAt() { return changedAt; },
    get tab() { return leafOf(path) ?? 'turns'; },
    get section() { return subOf(path); },
    get path() { return [...path]; },
    get side() { return side; }, setSide,
    get motion() { return motion; }, setMotion,
    get token() { return tokenAt; }, setToken,
    get labels() { return labels; }, setLabels,
    get order() { return [...order]; }, get hiddenPlaces() { return [...hiddenPl]; },
    get arc() { return isOpen && !held && !fanned && !path.length; },      // the list is up (the name is the arc's, which the list replaced: smoke passes and app.js read it; `fanned` is the fan)
    get list() { return isOpen && !held && !fanned && !path.length; }, get sheetOut() { return sheetOutNow(); }, get menuOut() { return menuOutNow(); },
    menuTap, dieTap,
    get wide() { return wide(); },
    get columns() { return columns(); },
    current: () => (state() ? current(state()) : null),
  };
}
