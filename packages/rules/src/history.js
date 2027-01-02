// Undo and redo for the DM.
//
//   const h = createHistory({ limit: 30 });
//   const before = mark(state);                // just before apply()
//   const res = apply(state, action, ctx);
//   if (res.ok && undoable(action)) h.record(before, state, describeStep(action, res.events, before, state));
//   h.undo(state)  -> { state, label, shown } or null     (state is changed in place and returned)
//                    with a reaction question waiting (`pending`) it goes back past every question the action asked, to before the action: one undo (#2026)
//   h.redo(state)  -> the same, the other way
//   h.list()       -> labels of what can be undone, newest first; h.listRedo() likewise
//   h.track(action, events, before, state)    // after a recorded action: keeps or drops the pins
//   h.rewind(state, 'fight' | 'rest') -> { state, label, shown } or null      (one undoable step)
//   h.pins()       -> { fight, rest }: whether each can be gone back to
//
// A caller that keeps something beside the game which must move with it (the table server's character histories) may hand each call a `ref`: any JSON
// value that says where that thing stands in the state the call starts from (record, undo, redo, rewind) or the states it pins (track, `{ before, after }`).
// The history keeps it with the step or pin that goes back to that state, returns it as `ref` when an undo, a redo or a rewind gets there, and lists what
// it still holds with `h.refs()`. Nothing here reads it.
//
// `shown` is what every player is told was taken back: the step's line, or `UNDO_PLAIN` where they were sent events of it and the line cannot be quoted, or null where they were sent nothing of it.
//
// Each step is kept as a reverse patch: the changes that turn the state after an action back into
// the state before it, down to the dice seed, the clock, the order of keys and the timeline entries
// the action added. Undoing gives back exactly the JSON the game had, so the same action taken
// again rolls the same dice. The history is not part of the game state: it is never saved with the
// game and never sent to players. Pure: no network, no clock, no randomness.
import { viewEvents, classify, seenName } from './view.js';
import { withPartyView } from './vision.js';
import { learnShops } from './shopids.js';
import { RESISTANCE } from './reactions.js';
import { objectDef, theName } from './walls.js';

export const UNDO_LIMIT = 30;
// What players are told was taken back where the step's line cannot be quoted to them (KT50; the client words it, logview.js `undoWords`).
export const UNDO_PLAIN = 'the last step';
export const UNDO_BYTES = 8 * 1024 * 1024;       // per game, both lists together

// Lobby changes are who sits where, not the game: they are never undone.
const LOBBY = new Set(['claim', 'release', 'ping', 'offer', 'decline']);      // a ping changes nothing to take back
// Nor is talk at the table: a line said (`say`, out of character or in) is a message, not a step of the game, so an Undo takes back the last real step and
// leaves the chat on the timeline (#1759). Steps recorded before this, with a `say` among them, are plain steps and still undo and redo as they were.
const TALK = new Set(['say']);
// Nor are what pairs with files the table keeps (docs/specs/adventure-module.md, Decision 7, "Undo"): a module added to the campaign,
// updated or removed (`campaign`, the table's own action) is outside the undo set, as a homebrew pack is.
const OUTSIDE = new Set(['campaign']);
export const undoable = (action) => !LOBBY.has(action?.type) && !OUTSIDE.has(action?.type) && !TALK.has(action?.type);

// What a state looked like, cheaply enough to take before every action. The timeline only ever
// grows, so only its length is kept; its place among the keys is kept with a null.
// The imported market packs (`markets`; docs/specs/shops.md) are held by reference, not copied: no action changes them in place (the
// `market` action puts a new list in whole, engine/trade.js), so the copy of before stays true, and a step that did not touch them finds
// the very same list after and costs nothing to compare. Up to 20 packs of 128 KB would otherwise be copied before every action.
export function mark(state) {
  const keep = Object.hasOwn(state, 'markets') && state.markets !== null && typeof state.markets === 'object';
  const tree = structuredClone({ ...state, timeline: null, ...(keep ? { markets: null } : {}) });
  if (keep) tree.markets = state.markets;
  return { tree, tl: state.timeline?.length ?? 0 };
}

const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const same = (a, b) => a === b || JSON.stringify(a) === JSON.stringify(b);

// The DM's to-do tray (`todo`, todo.js) is put back by card, not whole (DEBT T340). A `release` is never undone (`LOBBY`), yet it may add a card (the note
// that a seat left while its action waits); a step that changed the tray before it would, undone, put the tray back as it was before that step and take
// the card with it. So the tray's change is the op `{ p: ['todo'], k: { from, to } }`: `from` is the numbers of the cards the step left (the tray it
// turns back), `to` is the tray as it was. Undone, the cards the step knows (their numbers are in `from`) are replaced by `to`; a card it does not know,
// made since by an action outside history, stays, after `to`'s, and the counter `n` is never put back below a card that stays (no number is used twice).
// With none such it is exactly the tray `to`, or no tray, as before. The op that takes the step back is built by `flip` from what it did.
// A card of the tray that an outside note has counted on since (DEBT T381) is not replaced whole: `by` says, for each card of `from` (its number, its words as `ident` reads them, and `d` the change the step made to its count: 0 for a card it left alone, signed so that adding it to the count now turns the card back),
// and the card now keeps the outside notes counted on it: only `d` comes off (or goes on, for a redo). With no outside count since the card is replaced whole, as before.
const cardNs = (t) => (isObj(t) && Array.isArray(t.cards) ? t.cards.map((c) => c?.n).filter(Number.isInteger) : []);
function byOf(a, b) {
  const was = cardsOf(b), by = [];
  for (const c of cardsOf(a)) {
    const k = ident(c), p = was.find((x) => x.n === c.n && ident(x) === k), d = (p ? countOf(p) : 0) - countOf(c);
    if ((p || d !== 0) && Number.isInteger(c.n)) by.push({ n: c.n, k, d });
  }
  return by;
}
const trayOp = (a, b) => { const by = byOf(a, b); return { p: ['todo'], k: { from: cardNs(a), to: b === undefined ? null : b, ...(by.length ? { by } : {}) } }; };

// The offered characters (`offers`, a list of { user, sheet }, one for each player) are put back by player, not whole (#1746). `offer` and `decline` are never undone (`LOBBY`), so a player may offer
// after a step that took an offer away (an `admit`), and putting the whole list back with the step would drop that offer. A step's change to the list is told as what it did to each player's entry:
// { p: ['offers'], u: user, v: entry, i: where it stood } to put one back, { p: ['offers'], u: user, d: 1 } to take one away. Null where the lists are not plain lists of one offer a player (then the whole list
// is put back as any other value is), or only their order differs.
const offerOps = (a, b) => {
  const plainList = (l) => l.every((o) => isObj(o) && typeof o.user === 'string' && o.user) && new Set(l.map((o) => o.user)).size === l.length;
  if (!plainList(a) || !plainList(b)) return null;
  const ops = [];
  b.forEach((o, i) => { const was = a.find((x) => x.user === o.user); if (!was || !same(was, o)) ops.push({ p: ['offers'], u: o.user, v: o, i }); });
  for (const o of a) if (!b.some((x) => x.user === o.user)) ops.push({ p: ['offers'], u: o.user, d: 1 });
  return ops.length ? ops : null;
};
// One of those, applied: a list that is not one (or not there) is read as empty, as `offersOf` (engine/characters.js) reads it.
function applyOffer(state, op) {
  const list = (Array.isArray(state.offers) ? state.offers : []).filter((o) => isObj(o) && o.user !== op.u);
  if (!op.d) list.splice(Number.isInteger(op.i) ? Math.min(Math.max(op.i, 0), list.length) : list.length, 0, structuredClone(op.v));
  state.offers = list;
}

// A module's markets and shops (docs/specs/adventure-module.md, A10) come with `campaign`, which is outside the undo set, so a step recorded before
// knows nothing of them. A step that puts the list of markets or shops back whole says which ids it knew (`had`): a module's market (`<alias>/<id>`)
// or shop (`from.module`) that it did not know, and does not itself put back, stays.
const GOODS = { markets: (m) => typeof m?.id === 'string' && m.id.includes('/'), shops: (x) => typeof x?.from?.module === 'string' };
const goodsOf = (state, k) => (Array.isArray(state?.[k]) ? state[k].filter(GOODS[k]) : []);
const unknown = (now, had, to) => now.filter((x) => !had.includes(x.id) && !(Array.isArray(to) ? to : []).some((y) => y?.id === x.id));
const isGoods = (path, k) => !path.length && Object.hasOwn(GOODS, k);
const wholeGoods = (k, a, b) => ({ p: [k], ...(b === undefined ? { d: 1 } : { v: b }), had: Array.isArray(a) ? a.map((x) => x?.id).filter((id) => typeof id === 'string') : [] });

// The changes that turn `a` into `b`, as a list of { p: path, v } (set), { p, d: 1 } (delete) and
// { p, o: keys } (put an object's keys back in this order). Objects are followed key by key and
// arrays of the same length item by item; anything else is replaced whole. Values come from `b`,
// which is always a private copy here. The timeline at the top is left to the caller.
// A field that was `undefined` in `b` was not there (#2242): it is written as a delete, since JSON would drop a `v: undefined` and leave a step that cannot be read back.
const put = (p, v) => (v === undefined ? { p, d: 1 } : { p, v });
function changes(a, b, path = [], ops = []) {
  if (isObj(a) && isObj(b)) {
    const ka = Object.keys(a), kb = Object.keys(b);
    for (const k of kb) {
      if (!path.length && k === 'timeline') continue;
      if (!path.length && k === 'todo') { if (!Object.hasOwn(a, k) || !same(plain(a[k]), plain(b[k]))) ops.push(trayOp(a[k], b[k])); continue; }
      if (!path.length && k === 'offers' && Array.isArray(a[k]) && Array.isArray(b[k]) && !same(a[k], b[k])) { const by = offerOps(a[k], b[k]); if (by) { ops.push(...by); continue; } }
      if (!Object.hasOwn(a, k)) ops.push(isGoods(path, k) ? wholeGoods(k, undefined, b[k]) : put([...path, k], b[k]));
      // The market packs (`markets`) are an atom: put back whole, never edited item by item, since `mark()` and the pins share the list
      // with the state by reference and nothing may change it in place (docs/specs/shops.md, build notes P3).
      else if (!same(a[k], b[k])) { if (isGoods(path, k) && (k === 'markets' || a[k]?.length !== b[k]?.length)) ops.push(wholeGoods(k, a[k], b[k])); else changes(a[k], b[k], [...path, k], ops); }
    }
    for (const k of ka) if (!Object.hasOwn(b, k)) ops.push(!path.length && k === 'todo' ? trayOp(a[k], undefined) : isGoods(path, k) ? wholeGoods(k, a[k], undefined) : { p: [...path, k], d: 1 });
    const after = [...ka.filter((k) => Object.hasOwn(b, k)), ...kb.filter((k) => !Object.hasOwn(a, k))];
    if (after.some((k, i) => k !== kb[i])) ops.push({ p: path, o: kb });
  } else if (Array.isArray(a) && Array.isArray(b) && a.length === b.length) {
    for (let i = 0; i < a.length; i++) if (!same(a[i], b[i])) changes(a[i], b[i], [...path, i], ops);
  } else ops.push(put(path, b));
  return ops;
}

// Who made a card (DEBT T347). The history keeps, for each open card, the share of the card's count that its own steps made (`h`): a card its step made has all of its
// count, a card made outside history (the leave note) has none, and a note made again on a card adds to the share only when the history made it again. The share is
// kept in the history, never in the game: `reg` lists it for the cards in the tray now (by number and words), and every step that changes the tray and every pin holds
// it on the cards of the tray it keeps (`h`), so that it goes where a card goes: through Done, an undo, a redo, a rewind, a renumbering. It is stripped from a card when the
// card goes back into the state (the state is the same with a history or without one, and the tray is not sent to a player). A card with no share (a history dumped
// before this, or one that never read the tray) is read by its number, as #1607 did.
const countOf = (c) => (Number.isInteger(c?.count) && c.count > 1 ? c.count : 1);
// A card without the numbers and the count it came up under: two open cards never say the same, so this names a card across a count.
const ident = (c) => { const { n, up, t, count, h, ...rest } = c; return JSON.stringify(rest); };
// A tray as a step compares it: the history's shares are not the game's.
const plain = (t) => (isObj(t) && Array.isArray(t.cards) ? { ...t, cards: t.cards.map((c) => { if (!isObj(c) || !('h' in c)) return c; const { h, ...rest } = c; return rest; }) } : t);
const cardsOf = (t) => (isObj(t) && Array.isArray(t.cards) ? t.cards.filter(isObj) : []);

// Cards that stay (made outside history) are put after `to`'s cards: `to` is a tray the caller owns (or null, no tray: an empty one is made). A card whose number a card of `to`
// has (made while the step was undone, then the step redone) is renumbered, above every number there is, and the counter is set above all. Returns the tray and the cards kept.
function mergeTray(to, stay) {
  const t = to ?? { n: 0, cards: [] };
  const num = (x) => (Number.isInteger(x) ? x : 0);
  const taken = new Set(t.cards.map((c) => c?.n));
  let top = Math.max(num(t.n), ...t.cards.map((c) => Math.max(num(c?.n), num(c?.up))), ...stay.map((c) => Math.max(num(c.n), num(c.up))));
  const kept = stay.map((c) => { if (!taken.has(c.n)) return c; const m = ++top; return { ...c, n: m, up: m }; });
  t.cards = [...t.cards, ...kept];
  t.n = top;
  return { tray: t, kept };
}

const at = (root, path) => path.reduce((o, k) => o[k], root);
function applyChanges(state, ops) {
  for (const op of ops) {
    if (op.o) {
      const o = at(state, op.p), was = { ...o };
      for (const k of Object.keys(o)) delete o[k];
      // The DM's notebook may be there when a step's order of keys knows nothing of it (a note passed over by `undo`, below): it stays, and none is made up.
      for (const k of op.o) if (op.p.length || k !== 'notebook' || Object.hasOwn(was, k)) o[k] = was[k];
      if (!op.p.length && !op.o.includes('notebook') && Object.hasOwn(was, 'notebook')) o.notebook = was.notebook;
      if (!op.p.length && !op.o.includes('todo') && Object.hasOwn(was, 'todo')) o.todo = was.todo;      // only a tray that stays (below) is kept, at the end; every other key goes as the step says
      for (const k of Object.keys(GOODS)) if (!op.p.length && !op.o.includes(k) && goodsOf(was, k).length) o[k] = was[k];      // and a module's goods that stay
      continue;
    }
    if (op.u !== undefined) { applyOffer(state, op); continue; }      // an offered character, by player (above)
    if (op.k) {                                          // the to-do tray, by card (above)
      const gone = new Set(op.k.from), now = state.todo, by = op.k.by ?? [];
      const base = op.k.to === null ? null : structuredClone(op.k.to);      // a copy: `to` may be shared with a pin's tree
      const stay = [];
      for (const c of isObj(now) && Array.isArray(now.cards) ? now.cards : []) {
        if (!(isObj(c) && gone.has(c.n))) { stay.push(c); continue; }
        // A card the step knows: replaced whole, unless a note was counted on it since (more than the step left), when only the step's share of the count is taken off.
        const e = by.find((x) => x.n === c.n && x.k === ident(c)), i = e && Array.isArray(base?.cards) ? base.cards.findIndex((x) => isObj(x) && x.n === c.n && ident(x) === e.k) : -1;
        const count = e ? countOf(c) + e.d : 0;
        if (!e || count < 1 || countOf(c) <= (i >= 0 ? countOf(base.cards[i]) : 0) - e.d) continue;
        const kept = structuredClone(c);
        if (count > 1) kept.count = count; else delete kept.count;
        if (Number.isInteger(kept.h)) kept.h = Math.min(Math.max(kept.h + e.d, 0), count);
        if (i >= 0) base.cards.splice(i, 1);
        stay.push(kept);
      }
      if (!stay.length) { if (base === null) delete state.todo; else state.todo = base; }
      else ({ tray: state.todo } = mergeTray(isObj(base) && Array.isArray(base.cards) ? base : null, stay));
      continue;
    }
    if (op.had) {
      const [g] = op.p, now = goodsOf(state, g), stay = unknown(now, op.had, op.v);
      // A module's market is changed by `campaign` alone, so one that a step puts back is as it is now (the edition updated since), not as the step knew it.
      const put = g === 'markets' && Array.isArray(op.v) ? op.v.map((m) => now.find((x) => x.id === m?.id) ?? m) : op.v;
      if (stay.length || (Array.isArray(put) && put.some((x, i) => x !== op.v[i]))) { state[g] = [...(put ?? []), ...stay]; continue; }
    }
    const parent = at(state, op.p.slice(0, -1)), k = op.p.at(-1);
    if (op.d) delete parent[k]; else parent[k] = op.v;
  }
}

// A step's timeline part is a list of splices { at, remove, insert } applied in order (older steps,
// and those saved by older servers, hold a single splice instead of a list).
const splicesOf = (tl) => (Array.isArray(tl) ? tl : [tl]);

// Apply a step and return the step that takes it back.
function flip(state, step, ref) {
  const before = mark(state);
  applyChanges(state, step.ops);
  const back = [];
  for (const { at: i, remove, insert } of splicesOf(step.tl)) {
    const removed = state.timeline ? state.timeline.splice(i, remove, ...insert) : [];
    back.unshift({ at: i, remove: insert.length, insert: removed });      // undone in the opposite order
  }
  const undo = { label: step.label, shown: step.shown, ops: changes(state, before.tree), tl: back.length === 1 ? back[0] : back };
  if (step.h) undo.h = 1;      // players were sent events of the step, and its line cannot be quoted to them
  if (step.q) undo.q = 1;      // the step still says it left a question waiting, whichever way it is taken
  if (ref !== undefined) undo.ref = ref;      // where the caller's own record stood in the state this takes back (above)
  undo.bytes = JSON.stringify(undo).length;
  return undo;
}

// Reading a history back from a file. Anything that is not exactly the shape this module writes is
// refused whole, so that a damaged file can never leave a step that breaks when it is undone.
const BAD_KEY = new Set(['__proto__', 'constructor', 'prototype']);
// A step's change to one player's offered character (`offerOps`): about the offers list alone, naming the player, with the entry to put back (or `d: 1`) and where it stood.
const offerShape = (o) => !('u' in o) || (typeof o.u === 'string' && o.p.length === 1 && o.p[0] === 'offers' && (o.d === 1 || (isObj(o.v) && o.v.user === o.u)) && (!('i' in o) || Number.isInteger(o.i)));
const isStep = (s) => isObj(s) && typeof s.label === 'string' && (s.shown === null || typeof s.shown === 'string')
  && Array.isArray(s.ops) && s.ops.every((o) => isObj(o) && Array.isArray(o.p) && o.p.every((k) => (typeof k === 'string' && !BAD_KEY.has(k)) || Number.isInteger(k))
    && ('d' in o || 'o' in o || 'v' in o || 'k' in o) && offerShape(o) && (!('had' in o) || (o.p.length === 1 && Object.hasOwn(GOODS, o.p[0]) && Array.isArray(o.had) && o.had.every((id) => typeof id === 'string') && ('d' in o || Array.isArray(o.v) || o.v === null))) && (!('k' in o) || (o.p.length === 1 && o.p[0] === 'todo' && isObj(o.k) && Array.isArray(o.k.from) && o.k.from.every(Number.isInteger) && (o.k.to === null || isObj(o.k.to)) && (!('by' in o.k) || (Array.isArray(o.k.by) && o.k.by.every((e) => isObj(e) && Number.isInteger(e.n) && typeof e.k === 'string' && Number.isInteger(e.d))))))
    && (!('o' in o) || (Array.isArray(o.o) && o.o.every((k) => typeof k === 'string' && !BAD_KEY.has(k)))))
  && splicesOf(s.tl).length > 0 && splicesOf(s.tl).every((t) => isObj(t) && Number.isInteger(t.at) && t.at >= 0 && Number.isInteger(t.remove) && t.remove >= 0 && Array.isArray(t.insert));
// A file written before #2242 may hold `{ p }` alone for a field that was not there (`v: undefined`, dropped by JSON): read as the delete it means. Nothing else is mended.
const dropped = (o) => isObj(o) && Object.keys(o).length === 1 && Array.isArray(o.p) && typeof o.p.at(-1) === 'string';
const mended = (s) => (isObj(s) && Array.isArray(s.ops) && s.ops.some(dropped) ? { ...s, ops: s.ops.map((o) => (dropped(o) ? { p: o.p, d: 1 } : o)) } : s);
const rebuild = (s) => { const step = { label: s.label, shown: s.shown, ops: s.ops, tl: Array.isArray(s.tl) ? s.tl.map((t) => ({ at: t.at, remove: t.remove, insert: t.insert })) : { at: s.tl.at, remove: s.tl.remove, insert: s.tl.insert } }; if (s.q === 1) step.q = 1; if (s.h === 1) step.h = 1; if (s.ref !== undefined) step.ref = s.ref; step.bytes = JSON.stringify(step).length; return step; };

// Pins (docs/specs/table-ui.md, Decision 1): a whole copy of the state, as mark() takes it, from just
// before a fight began and from just after the last rest, so the DM can go back further than the undo
// list reaches. They share the byte budget but are never trimmed to make room; steps are.
const PIN_KINDS = ['fight', 'rest'];
const isPin = (p) => isObj(p) && isObj(p.tree) && Number.isInteger(p.tl) && p.tl >= 0 && isObj(p.tree.entities) && Number.isInteger(p.tree.version);
const withRef = (ref) => (ref === undefined ? {} : { ref });
const pinOf = (m, ref) => ({ tree: m.tree, tl: m.tl, ...withRef(ref), bytes: JSON.stringify(m.tree).length });
export const REWIND_LABELS = { fight: 'The table went back to the start of the fight', rest: 'The table went back to the last rest' };

export function createHistory({ limit = UNDO_LIMIT, maxBytes = UNDO_BYTES } = {}) {
  let undos = [], redos = [], pins = { fight: null, rest: null };
  // What the history reads of the to-do tray (DEBT T346): `tray` is the numbers of the cards as of the last time it saw the state (a record, an undo, a redo, a rewind),
  // or null before that; a card in the tray now that is not among them was made since by an action outside history, and `outside` keeps those it has found, by number.
  // A rewind carries them across (below). A history that never saw the tray (null; one dumped before this) finds none, and a rewind replaces the tray whole, as it did.
  let tray = null, outside = [];
  // The history's share of each card of the tray now: [{ n, k: the card's words, h }], or null before the history has read the tray with it (then a card is read by number).
  let reg = null;
  const legacyShare = (c) => (outside.includes(c.n) || (tray !== null && !tray.includes(c.n)) ? 0 : countOf(c));
  const shareOf = (c) => {
    if (reg === null) return legacyShare(c);
    const r = reg.find((e) => e.n === c.n && e.k === ident(c));
    return r ? Math.min(Math.max(r.h, 0), countOf(c)) : 0;               // a card the history has no share of was made outside it
  };
  // Put each card's share on it (in a copy of the tray a step or a pin keeps, or on the state's own just for a step's length, taken off by `adopt`).
  const stampTray = (t) => { for (const c of cardsOf(t)) if (!Number.isInteger(c.h)) c.h = shareOf(c); };
  // Read the shares off the cards of the tray in the state, take them off, and keep them as the history's reading.
  const adopt = (state) => {
    const was = reg;
    reg = cardsOf(state.todo).map((c) => { const h = Number.isInteger(c.h) ? c.h : was === null ? legacyShare(c) : countOf(c); delete c.h; return { n: c.n, k: ident(c), h: Math.min(Math.max(h, 0), countOf(c)) }; });
    tray = cardNs(state.todo); outside = [];
  };
  // The reading of `after` given the stamped tray it came from: what the step made is the history's.
  const readAfter = (stamped, after) => {
    const was = cardsOf(stamped);
    return cardsOf(after.todo).map((c) => {
      const prev = was.find((p) => p.n === c.n && ident(p) === ident(c));
      return { n: c.n, k: ident(c), h: prev ? Math.min(countOf(c), prev.h + Math.max(0, countOf(c) - countOf(prev))) : countOf(c) };
    });
  };
  const bytes = () => [...undos, ...redos].reduce((n, s) => n + s.bytes, 0) + PIN_KINDS.reduce((n, k) => n + (pins[k]?.bytes ?? 0), 0);
  const trim = () => { while (undos.length && (undos.length > limit || bytes() > maxBytes)) undos.shift(); };
  const step = (list, other, state, ref) => {
    const s = list.pop();
    if (!s) return null;
    stampTray(state.todo);
    other.push(flip(state, s, ref));
    adopt(state);
    trim();
    // An undo is told to players who were sent anything of the step, in plain words where its line cannot be; a redo as ever.
    return { state, label: s.label, shown: s.shown ?? (list === undos && s.h ? UNDO_PLAIN : null), ...withRef(s.ref) };
  };
  // A pin's tray says who made each of its cards too: a card made outside since the history last read the tray is marked so.
  const pinTree = (m) => { stampTray(m.tree.todo); return m; };
  const pushStep = (m, after, label, dropped = [], asks = false, ref) => {
    const { label: text, shown, heard } = typeof label === 'string' ? { label, shown: label } : label;
    const added = (after.timeline?.length ?? 0) + dropped.length - m.tl;     // as it was before anything was dropped
    const last = { at: m.tl, remove: Math.max(0, added), insert: [] };
    // Undoing runs the action backwards: first the dropped entries go back where they were (lowest
    // place first), then the ones the action added come off the end.
    const tl = dropped.length ? [...dropped.map((d) => ({ at: d.i, remove: 0, insert: [d.e] })), last] : last;
    const s = { label: text, shown: shown ?? null, ops: changes(after, m.tree), tl };
    if (asks) s.q = 1;
    if (heard && !shown) s.h = 1;
    if (ref !== undefined) s.ref = ref;
    s.bytes = JSON.stringify(s).length;
    undos.push(s); redos = [];
    trim();
  };
  // A step that leaves the waiting question as it found it (it touches nothing under `pending`, and asked nothing): one made while a question waited, as a handout of the DM's.
  const idle = (s) => !s.q && !s.ops.some((o) => o.p[0] === 'pending');
  // A step that changed the DM's notebook and nothing else (handouts.js): a note written, changed or deleted.
  const noteStep = (s) => s.ops.some((o) => o.p[0] === 'notebook') && s.ops.every((o) => o.p[0] === 'notebook' || (!!o.o && !o.p.length));
  // Where the nearest step that asked a question stands in the undo list, looking down from the newest past the idle ones only; -1 when another kind of step comes first, or none does.
  const lastAsk = () => { let i = undos.length - 1; while (i >= 0 && idle(undos[i])) i--; return i >= 0 && undos[i].q ? i : -1; };
  return {
    // `before` is mark(state) taken before the action, or a whole copy of that state.
    // `label` is a string, or { label, shown } where `shown` is what players may be told (null: nothing).
    // `dropped` is what capTimeline took out of the timeline after the action (see timeline.js): those
    // entries are kept in the step, so that undoing it puts the timeline back exactly as it was.
    record(before, after, label, dropped = [], ref) {
      const m = before && 'tree' in before && 'tl' in before ? before : mark(before);
      // The cards the step left carry their shares into it (`to` of its tray op), and the reading moves on to the cards after it.
      stampTray(m.tree.todo);
      const next = readAfter(m.tree.todo, after);
      // A step that left a question waiting that was not waiting before it, or another one in its place (an answer that was followed by a second question): `q`, so that Undo can go back past it (below).
      pushStep(m, after, label, dropped, !!after.pending && m.tree.pending?.n !== after.pending.n, ref);
      reg = next; tray = cardNs(after.todo); outside = [];
    },
    // Undo, with one addition: an action that stopped to ask a player for a reaction (`pending`) is undone as a whole. Where a question is waiting and the step undone is the one that asked it, Undo goes on back past
    // every question that action asked in turn (an answer that was followed by a second question) and ends before the action, as one undo that says what that action was: the table is not left on the earlier
    // question, to be answered again, and the answers given are not replayed. The same holds from the far end: with no question waiting, the Undo of the answer that finished the action lands on a question
    // (the one it answered), and goes on from there past the questions to before the action (#2026, the dress rehearsal: a DM who pressed Undo after a fall was left on the question, with the table held shut).
    // A DM who wants to change only the answer goes Undo, then Redo (once for each question the action asked, redo being a step at a time as ever): that is the question waiting again, as it was.
    // A step of another kind that changes the question (or anything but leaves it alone) is one undo of its own; a step that leaves it alone (a handout made while it waited) is gone back through, from the far end, when a step that asked lies below it. A note in the DM's notebook is the exception: it stays.
    undo(state, ref) {
      const waiting = !!state.pending, asked = !!undos.at(-1)?.q;
      let out = step(undos, redos, state, ref);
      // A question for dice (docs/specs/outside-dice.md, Decisions 4 and 7) is the exception: Undo of its answer gives the question back, waiting, and stops there (Redo puts the same answer
      // back), since that is how the DM overrules an entered roll after the fact. Undo again takes back the step that asked it.
      if (out && (asked || !waiting) && state.pending && state.pending.ask?.kind !== 'dice' && lastAsk() >= 0) {
        // Back to before the action, through the steps made while the question waited that left it alone (a handout of the DM's; they come back one at a time with Redo, as every step does).
        // They are passed only where a step that asked lies below them: with the front of the chain trimmed away, the Undo stops on the question as it always did, and leaves them.
        // The players' line is that of the newest step of the chain that has one (the step that asked has none of its own: the answer's says what happened).
        const lines = [out.shown];
        // The DM's notes are no part of the action: their steps are lifted out on the way down and put back on top, still the next things an Undo takes back.
        const notes = [];
        while (state.pending && lastAsk() >= 0) {
          const to = lastAsk();
          for (let i = undos.length - 1; i > to; i--) if (noteStep(undos[i])) notes.unshift(...undos.splice(i, 1));
          while (undos.length > to) { out = step(undos, redos, state, out.ref); lines.push(out.shown); }
        }
        for (const { ref: had, bytes: was, ...n } of notes) {
          if (out.ref !== undefined) n.ref = out.ref;      // the caller's record stands where the last step taken back left it
          undos.push({ ...n, bytes: JSON.stringify(n).length });
        }
        trim();
        const shown = lines.find((x) => x && x !== UNDO_PLAIN) ?? lines.find(Boolean) ?? null;
        out = { ...out, shown, label: out.label.replace(/ \(waiting for .*'s (?:reaction|dice)\)$/, '') };      // the action is undone whole: it is not "waiting" any more
      }
      return out;
    },
    redo: (state, ref) => step(redos, undos, state, ref),
    refs: () => [...undos, ...redos, pins.fight, pins.rest].map((x) => x?.ref).filter((x) => x !== undefined),
    list: () => undos.map((s) => s.label).reverse(),
    listRedo: () => redos.map((s) => s.label).reverse(),
    clear() { undos = []; redos = []; pins = { fight: null, rest: null }; tray = null; outside = []; reg = null; },
    // After an action that was recorded: a fight that began pins the state from before the action
    // (`before`, its mark); a rest pins the state after it and drops the fight pin; a new map drops both. Going to a place
    // of a world (`loadMap { node }` and the travel actions) drops neither: the place left is kept in the state, so a
    // rewind to the last rest crosses it like anything else (docs/specs/travel.md, Decision 11).
    // Taking an action back with undo leaves the pins as they are.
    track(action, events, before, after, refs) {
      // Returns whether the pins changed, so a caller that keeps them elsewhere knows to write them.
      const was = pins;
      if (action?.type === 'loadMap' && action.node === undefined) pins = { fight: null, rest: null };
      else {
        const started = events.some((e) => e.type === 'encounterStart'), rested = events.some((e) => e.type === 'rest');
        if (!started && !rested) return false;
        pins = { ...pins };
        if (started) {
          // A fight that a typed die began is pinned without the question that was waiting then: a rewind withdraws it (outside-dice.md, Decision 7).
          let m = before && 'tree' in before && 'tl' in before ? before : mark(before);
          if (m.tree.pending?.ask?.kind === 'dice') { const { pending, ...tree } = m.tree; m = { tree, tl: m.tl }; }
          pins.fight = pinOf(pinTree(m), refs?.before);
        }
        if (rested) { pins.rest = pinOf(pinTree(mark(after)), refs?.after); pins.fight = null; }
      }
      trim();
      return pins.fight !== was.fight || pins.rest !== was.rest;
    },
    pins: () => ({ fight: !!pins.fight, rest: !!pins.rest }),
    // Put the state back as it was at a pin, as one undoable step. Kept from now, not from the pin:
    // the dice stream (`rng`, so the same choices do not roll the same results), the id counter
    // (`seq`, so a fight fought again has a new id), the timeline (the record keeps what happened,
    // the lost fight too), the DM's notebook and who holds which character (as undo never changes it).
    rewind(state, kind, ref) {
      const p = pins[kind];
      if (!p) return null;
      stampTray(state.todo);                                   // the shares go on the cards before the copy, so an undo of the rewind puts the cards back with them
      const before = mark(state), was = state, tl = state.timeline;
      const keep = Object.hasOwn(p.tree, 'markets') && p.tree.markets !== null && typeof p.tree.markets === 'object';
      const tree = structuredClone(keep ? { ...p.tree, markets: null } : p.tree), owners = {};
      if (keep) tree.markets = p.tree.markets;                 // the market list as pinned, shared and never edited (see mark)
      for (const [id, e] of Object.entries(was.entities ?? {})) owners[id] = { owner: e.owner, ownerName: e.ownerName };
      // What the history did not make is carried across, as the owners are, by the share of each card's count that it did not make (the mark `h`); the cards the history made go with the rest.
      // A history that never read the tray (null; one dumped before #1607) carries nothing.
      const left = tray === null ? [] : cardsOf(was.todo).map((c) => ({ c: structuredClone(c), o: countOf(c) - c.h })).filter((x) => x.o > 0);
      const rng = state.rng, seq = state.seq, fights = state.fightSeq, shopSeq = state.shopSeq, aliases = state.shopAlias, notebook = state.notebook;
      for (const k of Object.keys(state)) delete state[k];
      for (const [k, v] of Object.entries(tree)) state[k] = k === 'timeline' ? tl : v;
      state.rng = rng;
      if (notebook) state.notebook = notebook; else delete state.notebook;      // the DM's own notes are no part of the fight or the day gone back over
      if (Number.isInteger(seq)) state.seq = Math.max(seq, state.seq ?? 0);
      if (Number.isInteger(shopSeq)) state.shopSeq = Math.max(shopSeq, state.shopSeq ?? 0);                      // a shop opened again has a new id
      if (Array.isArray(aliases) && aliases.length > (state.shopAlias?.length ?? 0)) state.shopAlias = [...aliases];      // a number given never comes to mean another shop
      learnShops(state);                                                                                          // a pin from before version 29 has no list: the shops shown are numbered now
      if (Number.isInteger(fights)) state.fightSeq = Math.max(fights, state.fightSeq ?? 0);      // a fight fought again has a new number too
      for (const [id, e] of Object.entries(state.entities)) {
        if (!owners[id]) continue;
        for (const k of ['owner', 'ownerName']) { if (owners[id][k] === undefined) delete e[k]; else e[k] = owners[id][k]; }
      }
      // A module's markets and shops that came since the pin stay, as its record does (below); its markets are as now (an edition update is not undone).
      const newMarkets = goodsOf(before.tree, 'markets'), newShops = unknown(goodsOf(before.tree, 'shops'), [], state.shops);
      if (newMarkets.length) state.markets = [...(state.markets ?? []).filter((m) => !newMarkets.some((x) => x.id === m.id)), ...newMarkets];
      if (newShops.length) state.shops = [...(state.shops ?? []), ...structuredClone(newShops)];
      // A module added to the campaign since the pin stays (it is outside the undo set, and its files are the table's): its record as now.
      const now = before.tree;                  // the state as it was just now (`was` is `state` itself, already put back to the pin)
      if (now.campaign?.modules && typeof now.campaign.modules === 'object') {
        if (!state.campaign || typeof state.campaign !== 'object' || !state.campaign.modules) state.campaign = { order: [], current: null, modules: {} };
        for (const alias of Array.isArray(now.campaign.order) ? now.campaign.order : []) {
          if (Object.hasOwn(state.campaign.modules, alias) || !Object.hasOwn(now.campaign.modules, alias)) continue;
          state.campaign.modules[alias] = structuredClone(now.campaign.modules[alias]);
          state.campaign.order.push(alias);
        }
      }
      // A note made before the pin is in the pin's tray already: the same card (the same number and words) is not carried a second time; only what was made outside it since the pin is
      // added to its count. A different card on its number is renumbered, as an undo does.
      const pinned = cardsOf(state.todo), carry = [];
      for (const { c, o } of left) {
        const p = pinned.find((q) => q.n === c.n && ident(q) === ident(c));
        if (!p) { const x = { ...c, h: 0 }; if (o > 1) x.count = o; else delete x.count; carry.push(x); continue; }
        const more = o - (countOf(p) - (Number.isInteger(p.h) ? Math.min(p.h, countOf(p)) : 0));
        if (more > 0) { p.count = countOf(p) + more; p.up = c.up; p.t = c.t; state.todo.n = Math.max(state.todo.n ?? 0, c.up ?? 0); }
      }
      if (carry.length) state.todo = mergeTray(isObj(state.todo) && Array.isArray(state.todo.cards) ? state.todo : null, carry).tray;      // renumbered on a clash with the pin's cards
      const label = REWIND_LABELS[kind];
      const read = cardsOf(state.todo).map((c) => ({ n: c.n, k: ident(c), h: Math.min(Number.isInteger(c.h) ? c.h : countOf(c), countOf(c)) }));      // a pin that holds no share (an older one) reads as the history's, as before
      for (const c of cardsOf(state.todo)) delete c.h;
      pushStep(before, state, { label, shown: label }, [], false, ref);
      reg = read; tray = cardNs(state.todo); outside = [];
      return { state, label, shown: label, ...withRef(p.ref) };
    },
    // The whole history as plain JSON, to be kept beside the game it belongs to.
    dump: () => ({ v: 2, undos, redos, ...(tray === null ? {} : { todo: { tray, outside, ...(reg === null ? {} : { reg }) } }), pins: { fight: pins.fight && { tree: pins.fight.tree, tl: pins.fight.tl, ...withRef(pins.fight.ref) }, rest: pins.rest && { tree: pins.rest.tree, tl: pins.rest.tl, ...withRef(pins.rest.ref) } } }),
    // Take a dump back. Returns false, and leaves the history empty, if it is not a history this
    // module wrote. The limits apply as they do to a live history. A dump from before pins (v 1) has none.
    restore(data) {
      undos = []; redos = []; pins = { fight: null, rest: null }; tray = null; outside = []; reg = null;
      if (!isObj(data) || (data.v !== 1 && data.v !== 2) || !Array.isArray(data.undos) || !Array.isArray(data.redos)) return false;
      const read = { undos: data.undos.map(mended), redos: data.redos.map(mended) };
      if (![...read.undos, ...read.redos].every(isStep)) return false;
      const saved = data.v === 2 && isObj(data.pins) ? data.pins : {};
      if (PIN_KINDS.some((k) => saved[k] !== undefined && saved[k] !== null && !isPin(saved[k]))) return false;
      undos = read.undos.map(rebuild); redos = read.redos.map(rebuild);
      const t = data.v === 2 ? data.todo : null;                  // what the history read of the tray; one that is damaged is not kept (the history then finds no card made outside it)
      if (isObj(t) && [t.tray, t.outside].every((l) => Array.isArray(l) && l.every(Number.isInteger))) {
        tray = [...t.tray]; outside = [...t.outside];
        if (Array.isArray(t.reg) && t.reg.every((e) => isObj(e) && Number.isInteger(e.n) && typeof e.k === 'string' && Number.isInteger(e.h))) reg = t.reg.map((e) => ({ n: e.n, k: e.k, h: e.h }));
      }
      for (const k of PIN_KINDS) if (saved[k]) pins[k] = pinOf(saved[k], saved[k].ref);
      trim();
      return true;
    },
    get bytes() { return bytes(); },
  };
}

// ---------- labels ----------
// A step is named in plain words from the action and what it did. Players are told only about
// steps they could see: every creature the action names must be one they know of, and at least
// one event must have reached them. Otherwise `shown` is null and they are told nothing.
const ACTS = { dash: 'took the Dash action', disengage: 'took the Disengage action', dodge: 'took the Dodge action', secondWind: 'used Second Wind', reactions: 'set standing instructions for reactions', hitChoices: 'set standing instructions for what to do after a hit',
  endTurn: 'ended their turn', use: 'used something', check: 'made a check', search: 'searched', setSpeed: 'had their speed changed',
  editCharacter: 'was edited', setSize: 'changed size', give: 'had their gear changed', setHp: 'had their hit points set', harm: 'took damage', mend: 'was healed', setAc: 'had their Armor Class set', inspire: 'had Heroic Inspiration given or taken',
  condition: 'had a condition changed', place: 'was placed', remove: 'was removed', setLight: 'had their light changed', hide: 'tried to hide',
  feature: 'used a feature', stand: 'stood up', shortRest: 'took a Short Rest', setSheet: 'had their sheet set', rollHp: 'rolled Hit Points', rerollHp: 'rolled a Hit Point die again', rollAbilityScores: 'rolled ability scores', rerollAbilityScore: 'rolled an ability score again', levelUp: 'levelled up', respell: 'changed their spells', equip: 'put on or took off an item', shield: 'put a Shield away or took it up', wield: 'drew or stowed a weapon', attune: 'chose an item to attune to',
  diceFrom: 'chose which dice they roll themselves',
  forgoMove: 'gave up their movement', exchange: 'changed coins', drop: 'dropped something', pickUp: 'picked something up', escape: 'tried to escape a grapple', stabilize: 'tried to stabilize a creature', help: 'took the Help action' };

// How a formation reads in a step's label (engine/world.js, SHAPES).
const SHAPE_WORDS = { column: 'in single file', pairs: 'two abreast', line: 'four across', wedge: 'in a wedge', held: 'as they stand' };

// Under the los and light sight rules `classify` and `viewEvents` ask for the party's sight of `after`: described under `withPartyView`,
// as a view is built, a step works it out once, not once for each creature it names and each viewer it asks (#1401, DEBT T180).
export function describeStep(action, events, before, after) {
  return withPartyView(after, () => describeStepOf(action, events, before, after));
}
function describeStepOf(action, events, before, after) {
  const prior = before?.tree ?? before;
  // A familiar in a pocket dimension (stage C5c) is in its master's record, not among the creatures.
  const pocketed = (st, id) => { const m = st?.entities?.[action.actor]; return m?.pocket && Object.hasOwn(m.pocket, id) ? m.pocket[id] : null; };
  const find = (id) => after.entities[id] ?? prior?.entities?.[id] ?? pocketed(after, id) ?? pocketed(prior, id);
  const real = (id) => find(id)?.name ?? 'Someone';
  // Players are told a creature's name as they see it: one not of the party in a form is the Beast (view.js, seenName).
  const seen = (id) => { const e = find(id); return e ? seenName(e) : 'Someone'; };
  const ev = (type) => events.find((e) => e.type === type);
  if (action.type === 'roll' || action.type === 'diceOk') {
    // An answer to a question for dice (docs/specs/outside-dice.md, "Actions"): named after the action that waited for it, with how the dice were got. Where the question still
    // waits after it (the answer is held for the DM, the DM asked again, a lapse handed it to the DM), nothing has happened yet and players are told nothing.
    const p = prior?.pending;
    if (!p || p.ask?.kind !== 'dice') return finish('Dice were entered');
    const who = real(p.ask.roller), what = p.ask.label, said = ev('diceAnswered'), lapsed = ev('diceLapsed');
    if (after.pending?.n === p.n) return { label: lapsed ? `${who}'s roll for ${what} lapsed: the DM decides` : action.type === 'diceOk' ? `The DM asked ${who} to roll again for ${what}` : `${who} sent dice for ${what} (waiting for the DM)`, shown: null };
    const inner = describeStep(p.action, events, { tree: { ...prior, pending: undefined } }, after);
    const how = lapsed ? `${who}'s roll lapsed: the game's dice` : action.game === true || action.take === 'game' ? `${said?.by === 'dm' || action.type === 'diceOk' ? 'The DM' : who} used the game's dice for ${who}'s roll` : `${who} rolled for ${what} (outside)`;
    return { ...inner, label: `${inner.label} (${how})` };
  }
  if (action.type === 'react') {
    // An answer to a reaction carries on the action that waited for it, and is named after that.
    const p = prior?.pending;
    if (!p) return finish('A reaction was answered');
    const inner = describeStep(p.action, events, { tree: { ...prior, pending: undefined } }, after);
    // Legendary Resistance (docs/specs/legendary.md, Decision 9): the DM's record says what was answered; players are told nothing of it, only what the action did.
    if (p.ask?.trigger === 'save' && p.ask.options?.some((o) => o.reaction === RESISTANCE)) {
      return { ...inner, label: `${inner.label} (${real(p.ask.reactor)}'s Legendary Resistance ${action.take === RESISTANCE ? 'spent' : 'declined'})` };
    }
    return { ...inner, label: `${inner.label} (after ${real(p.ask.reactor)}'s reaction)`, shown: inner.shown && `${inner.shown}, after a reaction` };
  }
  const text = phrase(real), shown = phrase(seen);
  return finish({ label: typeof text === 'string' ? text : text.label, shown: typeof shown === 'string' ? shown : shown.shown });

  // The creatures of a move, by name. For players (`party`), only those of the party they know of, before the move or after
  // it (view.js, classify: one now in a parked place is in neither, and is not named); none of those: null, and players are
  // told nothing of the step (review of #580, L2).
  function shownIds(ids) {
    const party = (Array.isArray(ids) ? ids : []).filter((id) => find(id)?.side === 'party');
    const now = new Set(party.filter((id) => classify(after, id) === 'open'));
    // Before the move is another state: its sight is pinned for these asks together, then `after`'s is the pinned one again.
    const was = prior?.entities ? withPartyView(prior, () => new Set(party.filter((id) => !now.has(id) && classify(prior, id) === 'open'))) : new Set();
    return party.filter((id) => now.has(id) || was.has(id));
  }
  function names(ids, name, party = false) {
    const list = (party ? shownIds(ids) : Array.isArray(ids) ? ids : []).map(name);
    if (!list.length) return party ? null : 'Nobody';
    return list.length === 1 ? list[0] : `${list.slice(0, -1).join(', ')} and ${list.at(-1)}`;
  }
  function told(who, words) { return who === null ? null : `${who} ${words}`; }
  // `harm` or `mend` of several (`who`, #2371). The DM's line is of all of them. A player's is of those they may know of and no others, so that neither a name nor a count tells of
  // one hidden from them: as with `actor`, a creature that is not hidden after the step, or one that vanished in it where they could see. None: null, and they are told nothing.
  function several(type, ids) {
    const line = (list) => {
      if (!list.length) return null;
      const who = list.length > 3 ? `${list.length} creatures` : list.length === 1 ? list[0] : `${list.slice(0, -1).join(', ')} and ${list.at(-1)}`;
      return `${who} ${type === 'harm' ? 'took damage' : list.length === 1 ? 'was healed' : 'were healed'}`;
    };
    const gone = goneSeen();
    return { label: line(ids.map(real)), shown: line(ids.filter((id) => gone.has(id) || classify(after, id) !== 'hidden').map(seen)) };
  }
  // A companion that vanished in this step where the party could see it is one players knew of (view.js, viewEvents).
  function goneSeen() { return new Set(events.filter((e) => (e.type === 'vanished' || e.type === 'pocketed') && e.seen === true).map((e) => e.id)); }
  // A shop by the action's id, as it is after the step or was before it (closed, it is only in the state before).
  function shopName() {
    const id = events.find((e) => typeof e.shop === 'string')?.shop ?? action.shop;      // the events carry the shop's own id; a player's action, the number they were given
    const sh = (after.shops ?? []).find((x) => x.id === id) ?? (prior?.shops ?? []).find((x) => x.id === id);
    return sh?.name ?? 'A shop';
  }
  function place(e) { return e?.name ?? 'a place'; }
  // #2439: a use of an object says what was done, for the DM's own list alone; players' words stay `used something`. `byDM` (client/app.js): the DM's own tap is credited to no hero, to players neither (#2441).
  function used(a, who) {
    const shown = a.byDM === true ? 'Something on the map was changed' : `${who} ${ACTS.use}`;
    const now = after.map?.objects?.find((x) => x.id === a.object), was = prior?.map?.objects?.find((x) => x.id === a.object), o = now ?? was;
    const done = { open: 'opened', close: 'closed', unlock: 'unlocked', lock: 'locked' }[a.verb];
    if (!o || !done) return shown;
    const it = theName(o, o.name ?? objectDef(o).name), changed = !was || !now || was.state !== now.state;
    const label = !changed ? `${a.byDM === true ? 'The DM' : who} tried to ${a.verb} ${it}` : a.byDM === true ? `${it[0].toUpperCase()}${it.slice(1)} was ${done}` : `${who} ${done} ${it}`;
    return { label, shown };
  }

  function phrase(name) {
  const a = action, who = name(a.actor);
  let label;
  switch (a.type) {
    case 'move': label = `${who} moved`; break;
    case 'leap': label = `${who} leaped`; break;
    case 'harm': case 'mend': label = Array.isArray(a.who) ? several(a.type, a.who) : `${who} ${ACTS[a.type]}`; break;
    case 'shield': label = ev('shield')?.on === false ? 'Shield away' : 'Shield up'; break;
    case 'wield': { const h = ev('hands'); label = h?.dropped !== undefined ? `${who} dropped a weapon` : h?.stowed !== undefined ? `${who} stowed a weapon` : h?.picked ? `${who} picked up a weapon` : `${who} drew a weapon`; break; }
    // An Unarmed Strike's Grapple and Shove options are named for what they are (docs/specs/grapple-shove.md).
    case 'attack': label = `${who} ${a.option === 'grapple' ? 'grappled' : a.option === 'shove' ? 'shoved' : 'attacked'} ${name(a.target)}`; break;
    case 'use': label = a.shake !== undefined ? `${who} shook ${name(a.shake)} awake` : used(a, who); break;      // `use` with `shake` (#1614); the creature shaken is named, so players are told only if they know of it
    case 'hitWall': label = `${who} attacked a wall`; break;
    case 'letGo': label = `${who} let go of ${name(a.target)}`; break;
    case 'cast': {
      // Its own cast, not a reaction cast against it (Counterspell). A spell that was countered
      // is named only for the DM: players are told whose spell failed, not which.
      const own = events.find((e) => e.type === 'cast' && e.actor === a.actor && !e.reaction), lost = ev('countered');
      if (lost) { label = { label: `${who}'s ${lost.name} was countered`, shown: `${who}'s spell was countered` }; break; }
      label = `${who} cast ${own?.name ?? 'a spell'}${own?.ritual ? ' as a Ritual' : ''}`; break;
    }
    case 'spawn': label = `${name(ev('spawned')?.id)} was added`; break;
    case 'addCharacter': label = `${name(ev('spawned')?.id ?? ev('placed')?.id)} joined the party`; break;
    case 'reveal': label = `${who} was ${a.hidden ? 'hidden' : 'revealed'}`; break;
    case 'revealRegion': label = `${(after.map.regions.find((r) => r.id === a.region) ?? {}).name ?? 'A place'} was ${a.revealed === false ? 'hidden' : 'revealed'}`; break;
    case 'setObject': label = 'Something on the map was changed'; break;
    case 'refresh': label = 'Refreshed from sheet'; break;
    case 'mapEdit': label = 'The map was edited'; break;
    case 'water': label = a.stop ? 'A tide was stopped' : a.rise ? 'A tide was set' : 'The water changed'; break;
    case 'loadMap': label = a.node === undefined ? 'A new map was loaded' : { label: `${names(ev('arrived')?.ids, name)} went to ${place(ev('arrived'))}`, shown: told(names(ev('arrived')?.ids, name, true), 'moved on') }; break;
    // Places of a world (docs/specs/travel.md, W2). A place is named for the DM only: players are told who went, never where.
    case 'enter': label = { label: `${names(ev('arrived')?.ids, name)} went into ${place(ev('arrived'))}`, shown: told(names(ev('arrived')?.ids, name, true), 'went in') }; break;
    case 'leave': label = { label: `${names(ev('arrived')?.ids, name)} went out to ${place(ev('arrived'))}`, shown: told(names(ev('arrived')?.ids, name, true), 'went out') }; break;
    case 'jump': label = { label: `${names(ev('jumped')?.ids, name)} went to ${ev('jumped')?.name ?? 'another pin'}`, shown: told(names(ev('jumped')?.ids, name, true), 'moved on') }; break;
    // Journeys (W6). Where the road goes is named for the DM only.
    case 'journey': label = { label: `The party set out for ${ev('journeyBegan')?.place ?? 'another place'}`, shown: 'The party set out' }; break;
    case 'journeyStep': label = ev('arrived') ? { label: `The party arrived at ${place(ev('arrived'))}`, shown: 'The party arrived' } : 'The party travelled on'; break;
    case 'journeyEnd': label = ev('arrived') ? { label: `The party arrived at ${place(ev('arrived'))}`, shown: 'The party arrived' } : 'The party stopped on the way'; break;
    // A fight on the way and back again (W7): a player is told that they left the road and came back, never a map's or a foe's name.
    case 'journeyFight': label = { label: 'A fight on the way was called', shown: ev('arrived') ? 'The party left the road' : null }; break;
    case 'journeyResume': label = { label: 'The party went back to its journey', shown: 'The party went on' }; break;
    case 'goTo': label = { label: `The table cut to ${place(ev('cut'))}`, shown: 'The table cut to another place' }; break;
    case 'forgetPlace': label = { label: `${place(ev('placeForgotten'))} was let go`, shown: null }; break;
    case 'keepPlace': label = { label: `${place(ev('placeKept'))} was kept as it was left`, shown: null }; break;
    case 'resetPlace': label = { label: `${place(ev('placeReset'))} was put back as prepared`, shown: null }; break;
    case 'sigil': { const g = ev('sigilGiven') ?? ev('sigilTaken'); label = { label: `${g?.name ?? 'Someone'} ${g?.type === 'sigilTaken' ? 'lost' : 'learned'} the sigil of ${g?.circle ?? 'a circle'} at ${g?.place ?? 'a place'}`, shown: null }; break; }       // the DM's; players are told nothing, and no sigil, place or circle is in the label
    // Studying a circle for a minute (C4 decision 7): the DM sees the place, the circle and who; players are told a creature of the party studied a circle (no place, no circle, no sigil), and nothing of any other.
    case 'study': { const g = ev('studied'); label = { label: `${g?.name ?? 'Someone'} studied the circle ${g?.circle ?? ''} at ${g?.place ?? 'a place'} for a minute`, shown: told(names([g?.who], name, true), 'studied a circle for a minute') }; break; }
    case 'rename': label = { label: `${who} was renamed`, shown: null }; break;       // the DM's; the old name is in the label, so players are shown no step (#2138)
    case 'atlasEdit': label = { label: ev('atlasEdited')?.text ?? 'The atlas was changed', shown: null }; break;       // the DM's: what is drawn is told to players only as they come to know it
    case 'nodeAdd': label = ev('nodeAdded')?.site ? { label: `The party went to fight at ${place(ev('nodeAdded'))}`, shown: 'The party moved on' } : { label: `A place was added: ${place(ev('nodeAdded'))}`, shown: null }; break;
    case 'startEncounter': label = 'The fight began'; break;
    case 'endEncounter': label = 'The fight was ended'; break;
    case 'again': label = `${who} used ${(events.find((e) => e.type === 'act' && e.actor === a.actor)?.name) ?? 'a spell'} again`; break;
    case 'endEffect': label = 'A lasting effect was ended'; break;
    case 'effectTime': label = 'A lasting effect was given a new time'; break;
    case 'unmeld': label = `${who} left the stone`; break;
    case 'moveZone': label = a.drift === true ? `${who} moved a drifting cloud to ${a.to && Number.isInteger(a.to.q) ? `${a.to.q},${a.to.r}` : 'a new place'}` : `${who} rolled a lasting area to ${a.to && Number.isInteger(a.to.q) ? `${a.to.q},${a.to.r}` : 'a new place'}`; break;
    case 'rest': label = 'The long rest'; break;
    case 'spendHitDie': label = `${who} spent a Hit Point Die`; break;
    case 'closeRest': label = 'The Short Rest was closed'; break;
    case 'advanceTime': label = `${a.minutes} minutes passed`; break;
    case 'chronicle': label = `Chronicle: ${String(a.title ?? '').trim().slice(0, 40)}`; break;
    case 'setting': label = 'A table rule was changed'; break;
    case 'setPacks': label = { label: "The table's homebrew packs were set", shown: null }; break;
    case 'worldIndex': label = { label: 'A world was loaded', shown: null }; break;
    // Adventure modules (docs/specs/adventure-module.md, Decisions 8 and 11): the DM's. A label shown to a player never names a module, an
    // encounter or an item of one (what the module holds is the DM's until it is shown); the events say what a player may know.
    case 'campaign': { const c = ev('campaign'); label = { label: c?.text ?? 'The campaign was changed', shown: null }; break; }
    case 'stage': {
      const b = ev('begun'), st = ev('staged');
      if (ev('forgot')) { label = { label: 'The DM let go of how a map was left', shown: null }; break; }     // the DM's: no module or map is named to a player
      label = b ? { label: `The party went to ${b.title}`, shown: 'The party moved on' } : { label: `The DM placed ${st?.name ?? 'an encounter'}`, shown: 'Creatures were added' };
      break;
    }
    case 'prep': label = { label: `The DM edited ${typeof a.item === 'string' ? a.item.slice(0, 60) : 'something'} of a module`, shown: null }; break;
    case 'retire': label = { label: a.back === true ? `${ev('retired')?.title ?? 'A module'} was brought back` : `${ev('retired')?.title ?? 'A module'} was retired`, shown: null }; break;     // the server's, recording the DM's world pack (travel W3); players are told nothing, and no world id or name is in the label     // the DM's; players are told nothing, and no pack id is in the label
    case 'conclusion': label = a.package ? { label: 'The loot was made a package', shown: null } : a.publish ? 'The rewards were given out' : a.skip ? 'The rewards were skipped' : 'The rewards were changed'; break;
    // A called save (docs/specs/prompts.md): the DM's, and players are told nothing of the step (the save events say what they may know).
    case 'save': label = { label: `A ${a.ability ?? ''} saving throw was called`.replace('  ', ' '), shown: null }; break;
    case 'act': label = `${who} used ${after.entities[a.actor]?.actions?.find((x) => x.id === a.action)?.name ?? prior?.entities?.[a.actor]?.actions?.find((x) => x.id === a.action)?.name ?? (a.action === 'reload' ? 'Reload' : 'an action')}`; break;      // a character's `reload` is no action of a stat block (#2089)
    case 'joinFight': { const ids = events.filter((e) => e.type === 'joined').map((e) => e.id); label = ids.length ? `${who} brought ${names(ids, name)} into the fight` : `${who} tried to bring the others into the fight`; break; }
    case 'follow': label = a.leader === null || a.leader === undefined ? `${who} stopped following` : `${who} started following ${name(a.leader)}`; break;
    case 'partyFollow': {
      const asked = ev('followAsked'), fell = events.some((e) => e.type === 'follow');      // a player leads those who agreed and asks the rest (#1811)
      label = asked ? `${name(a.leader)} ${fell ? 'led and ' : ''}asked ${names(asked.ids, name)} to follow` : `The party fell in behind ${name(a.leader)}${SHAPE_WORDS[a.shape] ? ` ${SHAPE_WORDS[a.shape]}` : ''}`;
      break;
    }
    case 'formation': label = a.slots ? `The places behind ${name(a.leader)} were changed` : `The party walks behind ${name(a.leader)} ${SHAPE_WORDS[a.shape] ?? 'in a formation'}`; break;
    case 'marchingOrder': label = 'The marching order was set'; break;
    // Handouts and notes name no creature. Their titles and words are left out: a step is shown to
    // players who may not hold that handout.
    case 'handout': label = ev('handout')?.edited ? 'A handout was changed' : 'A handout was made'; break;
    case 'showHandout': label = 'A handout was shown'; break;
    case 'hideHandout': label = 'A handout was taken back'; break;
    case 'removeHandout': label = 'A handout was removed'; break;
    // The DM's notebook (handouts.js): the DM's alone, and it makes no event, so players are told nothing of the step.
    case 'notebook': label = { label: `A note of yours was ${a.op === 'add' ? 'written' : a.op === 'delete' ? 'deleted' : 'changed'}`, shown: null }; break;
    case 'todoDone': label = { label: a.all === true ? 'Every to-do card was done' : 'A to-do card was done', shown: null }; break;     // the DM's alone (todo.js)
    // Shops (docs/specs/shops.md, Decision 9). The DM's steps are the DM's: players are told nothing of them, and no label shown to a
    // player names a shop, a line or a price (a player the shop is not shown to hears the step too; the gear and coins events say what
    // changed hands to those who may know).
    case 'market': label = { label: a.remove !== undefined ? `A market was removed: ${ev('market')?.name ?? 'a market'}` : `A market was imported: ${ev('market')?.name ?? 'a market'}`, shown: null }; break;
    case 'openShop': label = { label: `${shopName()} was opened`, shown: null }; break;
    case 'shopEdit': label = { label: `${shopName()} was changed`, shown: null }; break;
    case 'showShop': label = { label: a.to === 'none' ? `The DM hid ${shopName()} from everyone` : a.to === 'all' ? `The DM showed ${shopName()} to everyone` : `The DM showed ${shopName()} to some players`, shown: null }; break;
    case 'revealGoods': label = { label: `${ev('goodsRevealed')?.name ?? 'Something'} was ${a.hide === true ? 'hidden again' : 'revealed'} at ${shopName()}`, shown: null }; break;
    case 'closeShop': label = { label: `${shopName()} was closed`, shown: null }; break;
    case 'quote': { const q = ev('quoted'); label = { label: q?.withdrawn ? `The offer to ${name(a.for)} was withdrawn` : `${shopName()} quoted ${name(a.for)} ${q?.price ?? '?'} CP for ${q?.name ?? 'something'}`, shown: null }; break; }
    case 'buy': {
      const b = ev('bought'), j = ev('jointOpened');
      label = b ? { label: `${who} bought ${b.qty > 1 ? `${b.name} x${b.qty}` : b.name}${b.payers ? ' with help' : ''}`, shown: `${who} bought something` }
        : j ? { label: `${who} began buying ${j.name} with help`, shown: `${who} began a purchase with help` }
          : { label: `${who} called off a purchase with help`, shown: `${who} called off a purchase` };
      break;
    }
    case 'chipIn': label = { label: a.share ? `${who} pledged ${a.share} CP towards a purchase` : `${who} took back a pledge`, shown: `${who} changed a pledge` }; break;
    case 'sell': { const x = ev('sold'); label = { label: `${who} sold ${x ? (x.qty > 1 ? `${x.name} x${x.qty}` : x.name) : 'something'}`, shown: `${who} sold something` }; break; }
    case 'take': {
      const x = ev('took');
      label = a.split !== undefined ? { label: `The DM shared out ${shopName()}`, shown: 'Coins were shared out' }
        : { label: `${who} took ${x?.coins ? 'coins' : x?.name ?? 'something'} from ${shopName()}`, shown: `${who} took something` };
      break;
    }
    // Scenes. A label never holds what was said, nor anything of an NPC but whether they came or went.
    case 'scene': label = ev('sceneEdit') ? 'The scene was changed' : `A scene began: ${String(ev('sceneStart')?.title ?? '').slice(0, 40)}`; break;
    case 'endScene': label = 'The scene ended'; break;
    case 'sceneNpc': { const c = ev('sceneNpc')?.change; label = c === 'added' ? `${ev('sceneNpc').name} joined the scene` : c === 'removed' ? `${ev('sceneNpc').name} left the scene` : 'Someone in the scene was changed'; break; }
    case 'ping': label = 'A spot was pointed out'; break;
    case 'say': { const e = ev('say'); label = e?.as === null ? 'Something was said out of character' : `${e?.name ?? 'Someone'} spoke`; break; }
    case 'askCheck': label = 'A check was asked for'; break;
    case 'sceneChronicle': label = `Chronicle: ${String(a.title ?? '').trim().slice(0, 40)}`; break;
    case 'claim': label = `${name(a.entity)} was taken by ${a.userName ?? 'a player'}`; break;
    // An offered character is the DM's business until it is let in: players are told nothing of an offer or a refusal, and of an admission only what `claim` says.
    case 'offer': label = { label: `${ev('offered')?.name ?? 'A character'} was offered`, shown: null }; break;
    case 'decline': label = { label: 'An offered character was declined', shown: null }; break;
    case 'admit': label = `${real(ev('admitted')?.id)} was admitted to the table`; break;
    case 'release': label = `${name(a.entity)} was given up by their player`; break;
    case 'note': label = 'A note was sent'; break;
    // Stepping away (E20). Players are told of a party creature's; of another's only that the order changed.
    case 'stepAway': case 'stepBack': {
      const back = a.type === 'stepBack', asked = ev('away')?.asked || ev('back')?.asked;
      const text = back ? (asked ? `${who} took back asking to step away` : `${who} came back`) : asked ? `${who} asked to step away` : `${who} stepped away`;
      label = classify(after, a.actor) === 'open' ? text : { label: `${who} was ${back ? 'brought back' : 'set aside'}`, shown: 'The turn order was changed' };
      break;
    }
    // Items between creatures (E17): never what was handed over; the gear events say that to those who may know.
    case 'pass': label = `${who} handed something to ${name(a.to)}`; break;
    // Companions (docs/specs/companions.md). Players are told only of the party's own (the events say so).
    case 'bond': label = a.to === null || a.to === undefined ? `${who} was freed from ${name(ev('unbonded')?.from)}` : `${who} became ${name(a.to)}'s companion`; break;
    case 'companionOrder': label = `${name(a.id)} will act ${a.order === 'before' ? 'before' : 'after'} ${who}`; break;
    case 'command': { const n = Array.isArray(a.ids) ? a.ids.length : 0; label = n === 1 ? `${who} commanded ${name(a.ids[0])}` : `${who} commanded ${n} companions`; break; }
    // The pocket dimension (stage C5c): a familiar sent there, sent away for good, or brought back; a summon dismissed.
    case 'dismiss': label = ev('pocketed') ? `${who} dismissed ${name(a.id)} to a pocket dimension` : `${who} dismissed ${name(a.id)}${a.forever === true ? ' forever' : ''}`; break;
    case 'recall': label = `${who} called ${name(a.id)} back`; break;
    // Riding (stage C6a).
    case 'mount': label = `${who} mounted ${name(a.mount)}`; break;
    case 'place': if (a.node !== undefined) { const r = ev('relocated'), ids = r?.ids ?? []; label = { label: `${names(ids, name)} ${ids.length === 1 ? 'was' : 'were'} placed at ${place(r)}`, shown: told(names(ids, name, true), shownIds(ids).length === 1 ? 'was placed' : 'were placed') }; break; }
      label = `${who} ${ACTS.place}`; break;
    // The legendary window (engine/legendary.js): the DM's; players are told nothing of a skip, of closing it or of setting a creature's counters.
    case 'legendary':
      if (a.option !== undefined && !a.skip && !a.done) { const opt = (after.entities[a.actor] ?? prior?.entities?.[a.actor])?.legendary?.actions?.options?.find((x) => x.id === a.option); label = `${who}: ${opt?.name ?? 'a legendary action'}`; break; }     // an option taken (L1c): "Verdigris: Pounce", the name read from the creature as `act`'s is
      label = { label: a.done ? 'The legendary window was closed' : `Skipped ${who}'s legendary action`, shown: null }; break;
    case 'legendarySet': label = { label: `${who}'s legendary counters were set`, shown: null }; break;
    case 'dismount': label = `${who} dismounted`; break;
    case 'companion': label = a.auto ? `${who} was left to the engine to play` : `${who} waits for its player again`; break;
    case 'search': label = `${who} ${a.mode === 'study' ? 'studied what lay about' : ACTS.search}`; break;      // the Study action is a `search` with a mode (#1540)
    default: label = ACTS[a.type] ? `${who} ${ACTS[a.type]}` : `${a.type} (an action)`;
  }
  return label;
  }

  function finish(label) {
  const a = action;
  const named = ['actor', 'target', 'entity', ...(a.type === 'pass' || a.type === 'bond' ? ['to'] : []), ...(a.type === 'mount' ? ['mount'] : []), ...(a.type === 'use' && a.shake !== undefined ? ['shake'] : [])].map((k) => a[k]).filter((id) => typeof id === 'string');      // `pass` names its taker in `to`, `bond` the master
  const gone = goneSeen();
  const known = named.every((id) => gone.has(id) || classify(after, id) !== 'hidden');
  // Heard by some player: by any, or by the one who runs a homebrew creature the step is about (an event stamped `hb`, engine.js), who
  // is told what no other player is.
  const runners = [...new Set(events.flatMap((e) => (e.hb ? Object.values(e.hb) : [])).filter((u) => typeof u === 'string'))];
  const sent = [{ role: 'player' }, ...runners.map((userId) => ({ role: 'player', userId }))].map((v) => viewEvents(events, after, v));
  const heard = sent.some((v) => v.length > 0);
  const { label: text, shown: line } = typeof label === 'string' ? { label, shown: label } : label;
  // A fall of the creature that acted is part of the line players are told was taken back (KT50), with the distance they were sent.
  const falls = sent[0].filter((e) => e.type === 'fell' && (e.id === a.actor || (Array.isArray(a.who) && a.who.includes(e.id))));
  const shown = line && falls.length ? `${line} and ${falls.map((e) => `${Array.isArray(a.who) ? `${seen(e.id)} ` : ''}fell ${e.feet} ft`).join(' and ')}` : line;
  const told = (words) => ({ shown: words, ...(heard && !words ? { heard: true } : {}) });      // `heard` without words: an Undo says `UNDO_PLAIN`
  // An action that stopped to ask about a reaction did nothing yet: players are told nothing of it.
  const asked = events.find((e) => e.type === 'reactionAsked');
  if (asked) return { label: `${text} (waiting for ${real(asked.id)}'s reaction)`, ...told(null) };
  // The same for an action that stopped to ask for dice (outside dice, Decision 4).
  const dice = events.find((e) => e.type === 'diceAsked');
  if (dice) return { label: `${text} (waiting for ${real(dice.id)}'s dice)`, ...told(null) };
  return { label: text, ...told(known && heard ? shown ?? null : null) };
  }
}
