// The start screen's three choices (issue #1235): Play, Host and Prep. Each opens its own panel of options, one at a time (an accordion), and nothing shows below
// the three choices until one is picked. A remembered table (Rejoin) and a message stay above them. Every control keeps its element id; this file only says which
// panel holds which, and opens and closes them. It decides no rule: each item still does what it did before.
//
// The top half is pure (no page, no storage), so a test can run it and so can the smoke helper (scripts/smoke/lib.mjs asks `panelFor` which panel a lobby id is in,
// and opens it before it taps). The bottom half wires the page.

import { sessionKeeper } from './windowseat.js';
import { tryAgainFor } from './startflow.js';

export const CHOICES = [
  { id: 'play', label: 'Play', note: 'Join a game, or play on your own' },
  { id: 'host', label: 'Host', note: 'Run a table as the DM' },
  { id: 'prep', label: 'Prep', note: 'Characters, modules and homebrew' },
];
export const IDS = CHOICES.map((c) => c.id);

// Which panel holds an element, by id. An id not named here (and not matching a prefix below) is outside the panels: the bar, a remembered table, the message.
const HOME = {
  'lobby-mill': 'play', 'lobby-solo': 'play', 'lobby-new': 'play', 'lobby-party': 'play', 'lobby-party-sum': 'play', 'lobby-code': 'play', 'lobby-join': 'play', 'lobby-seat': 'play',
  'lobby-host': 'host', 'host-module': 'host', 'host-module-last': 'host', 'lobby-open': 'host', 'lobby-open-note': 'host', 'lobby-map': 'host', 'lobby-map-grid': 'host', 'lobby-grid': 'host', 'lobby-desk': 'host', 'lobby-pair': 'host', 'lobby-rescue': 'host',
  'lobby-mychars': 'prep', 'lobby-module': 'prep',
};
// By prefix: the solo party's slots and notes and the seat code are Play's; My tables' tools, a pairing code and the rescue list are Host's.
const PREFIX = [['lobby-slot-', 'play'], ['lobby-party-', 'play'], ['seat-', 'play'], ['desk-', 'host'], ['host-', 'host'], ['pair-', 'host'], ['rescue-', 'host'], ['lobby-desk-', 'host'], ['lobby-map-', 'host']];
// What is only shown once a panel is open (the draft note and its Start over), and the name, which is needed in two panels.
const ANY = new Set(['lobby-draft', 'lobby-startover', 'lobby-draft-note']);
const NAME = 'lobby-name';

// "#lobby-grid label:first-child" is in the panel of #lobby-grid; a bare "lobby-grid" is an id; anything else (a class, a tag, two words) is not a lobby control.
const idOf = (sel) => {
  const t = String(sel ?? '').trim();
  const m = t.startsWith('#') ? /^#([A-Za-z][\w-]*)(?![\w-])/.exec(t) : /^([A-Za-z][\w-]*)$/.exec(t);
  return m ? m[1] : null;
};

/** The panel an element belongs in: 'play', 'host' or 'prep', or null when it sits outside them (or is not a start-screen element). */
export function homeOf(sel) {
  const id = idOf(sel);
  if (!id) return null;
  if (HOME[id]) return HOME[id];
  for (const [p, h] of PREFIX) if (id.startsWith(p)) return h;
  return null;
}

/** Which panel to open to reach `sel`, given the one open now (null when none): null when `sel` is in the open panel already, or is not in a panel at all.
 * The name is in Play and in Host: whichever is open will do, and with none open it is Play. The draft's Start over shows with any panel open. */
export function panelFor(sel, open = null) {
  const id = idOf(sel);
  if (!id) return null;
  if (id === NAME) return open === 'play' || open === 'host' ? null : 'play';
  if (ANY.has(id)) return open ? null : 'play';
  const home = homeOf(id);
  return home && home !== open ? home : null;
}

/** What a tap on a choice does: the panel it opens, or null when it was the one already open (it folds). One open at a time. */
export const toggled = (open, id) => (IDS.includes(id) && id !== open ? id : null);

/** The name box is shown in Play and in Host, where it is needed, and not in Prep. */
export const nameWhere = (open) => (open === 'play' || open === 'host' ? open : null);

/** The accessible name of a choice's button: its label and what is inside. */
export const choiceText = (c) => `${c.label}. ${c.note}`;

// ---------- the page ----------
/**
 * Wires the markup of index.html's `#lobby-card`: the three buttons `#start-play`, `#start-host`, `#start-prep` (each with `data-choice`), their panels
 * `#start-<id>-panel`, and the name box `#start-name`, which moves into whichever of Play and Host is open. Returns the controls the page uses.
 * `onChange(open)` is told after each change. Pass `doc` only in a test with a document.
 */
export function initStartScreen({ onChange = () => {}, doc = globalThis.document } = {}) {
  const get = (id) => doc.getElementById(id);
  const card = get('lobby-card'), name = get('start-name');
  const btn = Object.fromEntries(IDS.map((id) => [id, get(`start-${id}`)]));
  const panel = Object.fromEntries(IDS.map((id) => [id, get(`start-${id}-panel`)]));
  let current = null;
  // #2104: a DM whose table the server refused is offered it again where he hosts. The button does what Rejoin does, and shows only while Rejoin does.
  const keeper = sessionKeeper(), box = doc.createElement('div'), note = doc.createElement('p'), row = doc.createElement('div'), again = doc.createElement('button');
  box.id = 'host-tryagain-box'; box.hidden = true; note.id = 'host-tryagain-note'; note.className = 'note'; row.className = 'row'; again.id = 'host-tryagain'; again.type = 'button';
  again.addEventListener('click', () => get('lobby-rejoin').click());
  row.append(again); box.append(note, row); panel.host.prepend(box);
  const offer = () => {
    const o = get('lobby-remember').hidden ? null : tryAgainFor(keeper.mine() ?? keeper.suggestion());
    box.hidden = !o; if (o) { note.textContent = o.note; again.textContent = o.button; }
  };
  const Watch = doc.defaultView?.MutationObserver;
  if (Watch) {            // the page says Rejoin or not, then its message (app.js showLobby)
    const w = new Watch(offer);
    w.observe(get('lobby-remember'), { attributes: true, attributeFilter: ['hidden'] }); w.observe(get('lobby-msg'), { childList: true });
  }
  function show(id) {
    current = IDS.includes(id) ? id : null;
    for (const c of IDS) {
      const on = c === current;
      btn[c].setAttribute('aria-expanded', String(on));
      btn[c].classList.toggle('open', on);
      panel[c].hidden = !on;
    }
    const where = nameWhere(current);
    if (where && name.parentNode !== panel[where]) panel[where].prepend(name);
    card.classList.toggle('start-open', !!current);
    offer();
    onChange(current);
    return current;
  }
  for (const c of IDS) btn[c].addEventListener('click', () => {
    show(toggled(current, c));
    if (current === c) btn[c].scrollIntoView?.({ block: 'nearest' });
  });
  return {
    current: () => current,
    open: (id) => show(id),
    close: () => show(null),
    /** Opens the panel that holds `sel`, if it is not the open one. */
    reveal: (sel) => { const p = panelFor(sel, current); if (p) show(p); return current; },
    /** The first thing to focus on the start screen: the open panel's own button, or Play's. */
    focus: () => (btn[current] ?? btn.play).focus?.({ preventScroll: true }),
  };
}
