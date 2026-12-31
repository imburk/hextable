// The owner's side of the pop-out windows (#626, docs/specs/popout-windows.md): the window that holds the game keeps the channel id, forwards what `received()` was
// given, takes a pop-out's action to its own `act()`, and opens the windows. Nothing here reads the engine or the page's state: app.js hands it what it needs.
// Decision 9: what crosses is the owner's own view. The engine's dice seed (`rng`) and the timeline (the record a save is made of) are left out, and of `you` only
// the role, the user id, the name and, in solo, which save's game it is go: never the token, the session, the table's code or a save.
import { ownerEnd, newId, isChannelId, popHash } from './popchannel.js';

export const ID_KEY = 'hextable.popout-channel';       // sessionStorage: this window's channel id
export const sizeKey = (panel) => `hextable.popout.${panel}`;       // localStorage: a pop-out's last size, and nothing else
export const BLOCKED = 'Your browser may have blocked the window. Allow pop-ups for this site and try again.';
export const OPEN_ALREADY = 'That is already open in its own window.';
export const PAST = 30;       // the throws kept for a dice window opened later (#2299): as many as it lists

export const forwarded = (state) => { const { rng, timeline, ...seen } = state; return seen; };
const youOf = (you) => ({ role: you?.role, userId: you?.userId, name: you?.name, ...(you?.save !== undefined && { save: you.save }) });

// Decision 7: a fine pointer and a screen wide enough (no phone, no touch tablet yet), and the browser has what it takes.
export const WIDE_DESK = '(pointer: fine) and (min-width: 900px)';
export function canPopOut(win = globalThis) {
  try { return typeof win.BroadcastChannel === 'function' && typeof win.open === 'function' && win.matchMedia(WIDE_DESK).matches; } catch { return false; }
}

// The id is taken out of storage while this window runs and put back as it goes, so a reload keeps it and a duplicated tab does not copy it.
export function takeId(storage) {
  try { const id = storage.getItem(ID_KEY); storage.removeItem(ID_KEY); return isChannelId(id) ? id : null; } catch { return null; }
}
export const keepId = (storage, id) => { try { storage.setItem(ID_KEY, id); } catch { /* storage off: a reload makes a new id */ } };

export function popSize(storage, panel) {
  let s = null; try { s = JSON.parse(storage.getItem(sizeKey(panel))); } catch { /* none kept */ }
  const fit = (v, lo, hi, usual) => (Number.isFinite(v) ? Math.min(hi, Math.max(lo, Math.round(v))) : usual);
  return { w: fit(s?.w, 320, 1200, 440), h: fit(s?.h, 320, 1600, 640) };
}

// `ui(state)` is what a panel follows besides the view; `packs()` the owner's homebrew documents; `known`, `act`, `focus`, `older` as `ownerEnd`; `log()` the owner's own
// log as it stands; `told(words)` says one thing.
export function createPopOwner({ win = globalThis, ui, packs, known, act, focus, log = () => null, older = () => {}, told = () => {}, waitMs = 3000 }) {
  let id = takeId(win.sessionStorage), end = null, last = null, logDue = false;
  const kept = [];       // the throws this window has had since the table was joined, the oldest first; in memory only, so a reload starts with none
  const current = () => (last ? { you: last.you, state: forwarded(last.state), packs: packs() } : null);
  const channel = () => {
    if (end) return end;
    id ??= newId(win.crypto);
    return (end = ownerEnd({ BC: win.BroadcastChannel, id, known, current, who: () => last?.you, ui: () => (last ? ui(last.state) : {}), act, focus, older, past: () => kept,
      log: () => (last ? log() : null) }));
  };
  if (id && typeof win.BroadcastChannel === 'function') channel();       // a reload: the pop-outs of before are waiting
  win.addEventListener?.('pagehide', () => { if (end) { end.bye(false); keepId(win.sessionStorage, id); } });
  win.addEventListener?.('pageshow', (ev) => { if (ev.persisted && end) takeId(win.sessionStorage); });
  return {
    can: () => canPopOut(win),
    // What `received()` was given, whole.
    // The channel is open from the first view on, with no pop-out asked for: one left from a window that was closed finds this one (#2317).
    update(you, state, events, fresh = false) {
      last = { you: youOf(you), state };
      if (typeof win.BroadcastChannel === 'function') channel();
      end?.update(events, fresh);
    },
    // The dice of an update, as this window was sent them: kept for a dice window opened later, and sent to one that is open.
    throws(groups) { kept.push(...groups.map((g) => ({ ...g }))); kept.splice(0, Math.max(0, kept.length - PAST)); end?.throws(groups); },
    has: (panel) => !!end?.has(panel),
    // The log has changed: it is sent once, however many lines this turn of the event loop wrote.
    log() { if (logDue || !end?.has('log')) return; logDue = true; queueMicrotask(() => { logDue = false; end.log(); }); },
    ui() { if (last) end?.ui(); },
    // The table is left: the pop-outs close, and nothing of it is served again.
    leave() { last = null; kept.length = 0; end?.bye(true); },
    reset() { last = null; kept.length = 0; },       // a new game or table
    open(panel) {
      if (!canPopOut(win)) return false;
      const e = channel();
      if (e.has(panel)) { e.raise(panel); told(OPEN_ALREADY); return false; }
      const { w, h } = popSize(win.localStorage, panel);
      // `noopener`: neither window has a handle on the other, and this one's sessionStorage (its seat) is not copied in. It also returns null either way, so a
      // blocked window is known by its silence.
      // popout.html beside this page, wherever the site is served from (a sub-path on GitHub Pages).
      win.open(`${win.location.pathname.replace(/[^/]*$/, '')}popout.html${popHash(id, panel)}`, `hextable-pop-${panel}`, `popup,noopener,width=${w},height=${h}`);
      win.setTimeout(() => { if (!e.has(panel)) told(BLOCKED); }, waitMs);
      return true;
    },
  };
}
