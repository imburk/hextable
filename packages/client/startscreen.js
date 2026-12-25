// The start page's folded parts (#2146, start-page.md Layout B): Host's options ("What are you running?", #2019) and the Map and party sheet. Play with others, Play alone and
// Tools are always on the page. Every control keeps its element id; this file only says which part holds which, and opens and closes them. It decides no rule.
//
// The top half is pure (no page, no storage), so a test can run it and so can the smoke helper (scripts/smoke/lib.mjs asks `panelFor` which part a lobby id is in,
// and opens it before it taps). The bottom half wires the page.

import { sessionKeeper } from './windowseat.js';
import { tryAgainFor } from './startflow.js';

export const IDS = ['host', 'setup'];

// Which part holds an element, by id. An id not named here (and not matching a prefix below) is on the page itself.
const HOME = {
  'host-module': 'host', 'host-module-last': 'host', 'lobby-host': 'host', 'host-mill': 'host', 'lobby-open': 'host', 'lobby-open-note': 'host', 'lobby-pair': 'host', 'lobby-rescue': 'host',
  'lobby-map': 'setup', 'lobby-map-grid': 'setup', 'lobby-grid': 'setup', 'lobby-party': 'setup', 'lobby-party-sum': 'setup',
};
// By prefix: the solo party's slots and notes are the sheet's; a pairing code and the rescue list are Host's.
const PREFIX = [['lobby-slot-', 'setup'], ['lobby-party-', 'setup'], ['host-', 'host'], ['pair-', 'host'], ['rescue-', 'host'], ['lobby-map-', 'setup']];

// "#lobby-grid label:first-child" is in the part of #lobby-grid; a bare "lobby-grid" is an id; anything else (a class, a tag, two words) is not a lobby control.
const idOf = (sel) => {
  const t = String(sel ?? '').trim();
  const m = t.startsWith('#') ? /^#([A-Za-z][\w-]*)(?![\w-])/.exec(t) : /^([A-Za-z][\w-]*)$/.exec(t);
  return m ? m[1] : null;
};

/** The folded part an element is in: 'host', 'setup', or null when it is on the page itself (or is not a start-page element). */
export function homeOf(sel) {
  const id = idOf(sel);
  if (!id) return null;
  if (HOME[id]) return HOME[id];
  for (const [p, h] of PREFIX) if (id.startsWith(p)) return h;
  return null;
}

/** Which part to open to reach `sel`, given those open now: null when it is open already, or `sel` is not in one. */
export function panelFor(sel, open = []) {
  const home = homeOf(sel);
  return home && !open.includes(home) ? home : null;
}

// ---------- the page ----------
/**
 * Wires `#start-host` and `#start-setup` (each with `data-choice`) to their parts `#start-<id>-panel`; the sheet has a second way in from Host's starter valley, and is
 * put under whichever was tapped. Returns the controls the page uses. `onChange(open)` is told after each change. Pass `doc` only in a test with a document.
 */
export function initStartScreen({ onChange = () => {}, doc = globalThis.document } = {}) {
  const get = (id) => doc.getElementById(id);
  const btn = Object.fromEntries(IDS.map((id) => [id, get(`start-${id}`)]));
  const panel = Object.fromEntries(IDS.map((id) => [id, get(`start-${id}-panel`)]));
  const second = get('start-setup-host');
  let opener = btn.setup;
  // #2104: a DM whose table the server refused is offered it again where he hosts. The button does what Rejoin does, and shows only while Rejoin does.
  const keeper = sessionKeeper(), box = doc.createElement('div'), note = doc.createElement('p'), row = doc.createElement('div'), again = doc.createElement('button');
  box.id = 'host-tryagain-box'; box.hidden = true; note.id = 'host-tryagain-note'; note.className = 'note'; row.className = 'row'; again.id = 'host-tryagain'; again.type = 'button';
  again.addEventListener('click', () => get('lobby-rejoin').click());
  row.append(again); box.append(note, row); get('start-again').append(box);
  const offer = () => {
    const o = get('lobby-remember').hidden ? null : tryAgainFor(keeper.mine() ?? keeper.suggestion());
    box.hidden = !o; if (o) { note.textContent = o.note; again.textContent = o.button; }
  };
  const Watch = doc.defaultView?.MutationObserver;
  if (Watch) {            // the page says Rejoin or not, then its message (app.js showLobby)
    const w = new Watch(offer);
    w.observe(get('lobby-remember'), { attributes: true, attributeFilter: ['hidden'] }); w.observe(get('lobby-msg'), { childList: true });
  }
  const isOpen = (id) => !panel[id].hidden;
  function set(id, on) {
    if (!IDS.includes(id)) return;
    panel[id].hidden = !on;
    for (const b of id === 'setup' ? [btn.setup, second] : [btn[id]]) { b.setAttribute('aria-expanded', String(on && (id !== 'setup' || b === opener))); b.classList.toggle('open', on); }
    offer();
    onChange(id, on);
  }
  function sheet(from) {
    const on = !(isOpen('setup') && opener === from);
    opener = from;
    if (on) from.parentNode.after(panel.setup);
    set('setup', on);
    if (on) panel.setup.querySelector('h4')?.focus?.({ preventScroll: true });
  }
  const done = () => { set('setup', false); opener.focus?.({ preventScroll: true }); };
  btn.host.addEventListener('click', () => { set('host', !isOpen('host')); if (isOpen('host')) btn.host.scrollIntoView?.({ block: 'nearest' }); });
  btn.setup.addEventListener('click', () => sheet(btn.setup));
  second.addEventListener('click', () => sheet(second));
  get('start-setup-done').addEventListener('click', done);
  panel.setup.addEventListener('keydown', (ev) => { if (ev.key === 'Escape') { ev.preventDefault(); ev.stopPropagation(); done(); } });
  return { open: (id) => set(id, true), close: (id) => set(id, false), isOpen };
}
