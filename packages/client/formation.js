// The formation popup (docs/specs/table-ui.md, "E22: formations, client"): when someone leads, the party can be arranged behind them.
// Presets, and a small grid on which a token is dragged (or tapped, then a cell tapped) into a place. OK sends the engine's own action
// (`formation { leader, shape }` or `formation { leader, slots }`), Cancel sends nothing. Pure helpers first (the test lays this file
// beside the rules, as actionpanel.test.js does), then the popup.
//
// Nothing here decides what the rules allow. Who can be placed is the engine's own list (a living member of the party that follows
// the leader and is not hidden, in marching order), the presets' places are `presetSlots` and the current ones `slotsFor`, both from
// engine.js. The popup only offers what those say, and the engine checks again on every action.
import { presetSlots, slotsFor, SLOT_MAX, ownerOf, up } from './shared/engine.js';
import { noteAsked } from './groupmove.js';
import { gridOf, key as cellKey } from './shared/grid.js';
import { escStrict as esc } from './esc.js';

// The presets in the order they are shown. `held` is "as they stand": the leader's capture of where the party is.
export const PRESETS = [
  { shape: 'held', label: 'Keep as they stand', short: 'As we stand' },
  { shape: 'column', label: 'Column', short: 'Column' },
  { shape: 'pairs', label: 'Two abreast', short: 'Two abreast' },
  { shape: 'line', label: 'Four across', short: 'Four across' },
  { shape: 'wedge', label: 'Wedge', short: 'Wedge' },
];
// #1828: the shape last used at this table in this browser. "Lead the party" sends it with `partyFollow`, so the party falls in at once in it and the
// sheet is one further tap, not a step. Only a name from this list is believed (a stale or mangled stored value is the engine's own default), and
// 'custom' is remembered too, as "no shape": the leader keeps the places it has. `store` is { get(key), set(key, value) } (the page's own, which never throws).
export const REMEMBERED = ['held', 'column', 'pairs', 'line', 'wedge', 'custom'];
export const leadKey = (table) => `hextable.leadShape.${String(table || 'solo')}`;
export const lastShape = (store, table) => { let v = null; try { v = store?.get?.(leadKey(table)); } catch { v = null; } return REMEMBERED.includes(v) ? v : null; };
export const rememberShape = (store, table, shape) => { if (!REMEMBERED.includes(shape)) return false; try { return store?.set?.(leadKey(table), shape) !== false; } catch { return false; } };
// What "Lead the party" sends: the engine's own `partyFollow`, with the remembered preset when there is one (never one for 'custom': the engine keeps those places).
export const leadAction = (leaderId, last = null) => ({ type: 'partyFollow', leader: leaderId, ...(last && last !== 'custom' && REMEMBERED.includes(last) ? { shape: last } : {}) });

export const shapeLabel = (shape) => PRESETS.find((p) => p.shape === shape)?.short ?? (shape === 'custom' ? 'Your own places' : 'Column');

const byMarch = (a, b) => (a.march ?? Infinity) - (b.march ?? Infinity);
// Those the engine would give a place: alive, of the party, following this leader, and not hidden (a hidden one is refused a slot).
export const followersOf = (S, leaderId) => Object.values(S.entities)
  .filter((x) => x.side === 'party' && !x.dead && !x.hidden && x.follow === leaderId && x.id !== leaderId).sort(byMarch);

// Why the leader's Lead or Formation control is greyed, or '' when it works. `dm`: the viewer is the DM; `mine`: the viewer controls `e`.
export function formationWhy(S, e, { dm = false, mine = false } = {}) {
  if (!e || e.side !== 'party' || e.dead) return 'Only a member of the party can lead.';
  if (!dm && !mine) return `Only the DM or ${e.name}'s player can lead with ${e.name}.`;
  if (S.encounter) return 'Nobody falls into line in a fight.';
  const others = Object.values(S.entities).filter((x) => x.side === 'party' && !x.dead && x.id !== e.id && x.hp > 0);
  if (!others.length) return 'Nobody else in the party can follow.';
  return '';
}
// Whether the party is following `e` now (the Formation control needs someone to place; a player is refused otherwise).
export const leads = (S, e) => !!e && followersOf(S, e.id).length > 0;
// Who leads, as `e` sees it (Decision 6 of docs/specs/player-screen.md, "Pip leads · Take the lead"): the creature `e` follows, else another of the party the others follow; null when nobody leads.
export function leaderOf(S, e) {
  if (!e) return null;
  const f = e.follow && S.entities[e.follow];
  if (f && !f.dead && f.id !== e.id) return f;
  return Object.values(S.entities).find((x) => x.id !== e.id && x.side === 'party' && !x.dead && leads(S, x)) ?? null;
}
export const whyNoFormation = (S, e, o) => formationWhy(S, e, o) || (leads(S, e) ? '' : `${e.name} isn't leading anyone.`);

// The places to draw for `shape` behind `leader`: { slots, known }. Presets are dealt in marching order, the column is single file, held
// and custom are what the leader keeps. `known` is false for a held shape the leader does not keep yet: the engine captures it where
// everyone stands when it is chosen, and the client cannot know it before.
export function shownSlots(S, leader, shape, followers = followersOf(S, leader.id)) {
  const ids = followers.map((x) => x.id), out = {};
  if (shape === 'column') { ids.forEach((id, i) => { out[id] = { back: i + 1, side: 0 }; }); return { slots: out, known: true }; }
  if (shape === 'pairs' || shape === 'line' || shape === 'wedge') return { slots: presetSlots(shape, ids), known: true };
  const f = leader.formation;
  const mine = f && (f.shape === 'held' || f.shape === 'custom') ? f.slots ?? {} : null;
  if (!mine && shape === 'held') {
    // Not kept yet. Single file in marching order stands in for them, and the popup says so.
    ids.forEach((id, i) => { out[id] = { back: i + 1, side: 0 }; });
    return { slots: out, known: false };
  }
  // Held or custom, as kept. A follower without a place (one who joined after) is put in the first free place at the back, to be seen.
  const taken = new Set();
  for (const id of ids) if (mine?.[id]) { out[id] = { back: mine[id].back, side: mine[id].side }; taken.add(`${mine[id].back},${mine[id].side}`); }
  let back = 1;
  for (const id of ids) if (!out[id]) { while (taken.has(`${back},0`)) back++; out[id] = { back, side: 0 }; taken.add(`${back},0`); }
  return { slots: out, known: true };
}
// The shape in force on the leader now: what the engine keeps, and `column` when it keeps none (and walks the column).
export const currentShape = (leader) => leader.formation?.shape ?? 'column';

// A token dropped on a cell: the new places for everyone shown, `null` when it cannot go there. The leader's own cell is not a place
// and nothing goes ahead of the leader; a token dropped on another's place swaps with it.
export function place(slots, id, back, side) {
  if (!slots[id] || !Number.isInteger(back) || !Number.isInteger(side)) return null;
  if (back < 0 || back > SLOT_MAX || Math.abs(side) > SLOT_MAX) return null;
  if (back === 0 && side === 0) return null;
  const out = structuredClone(slots), from = slots[id];
  const other = Object.keys(slots).find((o) => o !== id && slots[o].back === back && slots[o].side === side);
  if (other) out[other] = { back: from.back, side: from.side };
  out[id] = { back, side };
  return out;
}
// The size of the board that shows these places: rows behind the leader and columns to each side, never less than a small default.
export function extents(slots) {
  let back = 0, side = 0;
  for (const s of Object.values(slots)) { back = Math.max(back, Math.ceil(s.back)); side = Math.max(side, Math.ceil(Math.abs(s.side))); }
  return { rows: Math.min(SLOT_MAX, Math.max(4, back + 1)), cols: Math.min(SLOT_MAX, Math.max(3, side + (side >= 3 ? 1 : 0))) };
}
// What OK sends: nothing when nothing changed, `{ shape }` for a preset picked, `{ slots }` for places moved by hand.
export function sendFor(leader, draft) {
  if (draft.edited) return { type: 'formation', leader: leader.id, slots: draft.slots };
  if (draft.shape !== currentShape(leader) || (draft.shape === 'held' && !leader.formation)) return { type: 'formation', leader: leader.id, shape: draft.shape };
  return null;
}

// The cells the map can show as ghosts for these places: the cell nearest each place's point in the leader's frame. Needs the way the
// leader faces (`formation.face`); with none yet (it has not walked), there is nothing to draw and the list is empty.
export function ghostCells(S, leader, slots) {
  const face = leader.formation?.face;
  if (!Number.isInteger(face) || !slots) return [];
  const G = gridOf(S.map), nb = G.neighbors({ q: 0, r: 0 })[face];
  if (!nb) return [];
  const o = G.toWorld({ q: 0, r: 0 }), n = G.toWorld(nb), u = { x: n.x - o.x, z: n.z - o.z }, v = { x: -u.z, z: u.x }, w = G.toWorld(leader.pos);
  const out = new Set();
  for (const s of Object.values(slots)) {
    const c = G.fromWorld(w.x - s.back * u.x + s.side * v.x, w.z - s.back * u.z + s.side * v.z);
    out.add(cellKey({ q: c.q, r: c.r, z: leader.pos.z }));
  }
  return [...out];
}

// ---------- the popup ----------
const initial = (name) => ([...String(name).trim()][0] ?? '?').toUpperCase();

// ctx: { state(), act(action), isDM(), mine(e), remember?(shape), refresh() (redraw the map so its ghosts follow) }. Returns { open(leaderId), close(), cancel(),
// isOpen(), ghosts() }. The popup builds its own element and loads its own stylesheet, so index.html does not change.
export function initFormation(ctx) {
  if (!document.getElementById('fm-css')) {
    const l = document.createElement('link'); l.id = 'fm-css'; l.rel = 'stylesheet'; l.href = './formation.css'; document.head.append(l);
  }
  const root = document.createElement('div');
  root.id = 'fm'; root.hidden = true; root.setAttribute('role', 'dialog'); root.setAttribute('aria-modal', 'true'); root.setAttribute('aria-labelledby', 'fm-title');
  root.innerHTML = `<div class="fm-card"><h2 id="fm-title"></h2><div class="fm-presets" role="radiogroup" aria-label="Formation"></div><p class="fm-note" id="fm-note"></p>
    <div class="fm-board" id="fm-board" role="group" aria-label="Places behind the leader"></div>
    <div class="row fm-actions"><button type="button" id="fm-cancel">Cancel</button><button type="button" id="fm-ok" class="fm-ok">OK</button></div></div>`;
  document.body.append(root);
  const q = (s) => root.querySelector(s);
  let leaderId = null, draft = null, picked = null, ghost = [];

  const leader = () => ctx.state()?.entities[leaderId];
  const close = () => { root.hidden = true; leaderId = null; draft = null; picked = null; ghost = []; ctx.refresh(); };
  const stillValid = (id = leaderId) => { const S = ctx.state(), l = S?.entities[id]; return !!S && !!l && !S.encounter && !l.dead && (ctx.isDM() || ctx.mine(l)); };

  function setGhosts() { const S = ctx.state(), l = leader(); ghost = S && l && draft ? ghostCells(S, l, draft.known ? draft.slots : null) : []; ctx.refresh(); }

  function draw() {
    const S = ctx.state(), l = leader();
    if (!S || !l || !stillValid()) return close();
    const followers = followersOf(S, l.id), ids = followers.map((x) => x.id);
    // The state moved under the popup (someone left, someone joined): keep what was dragged, drop who is gone, add who came to a free place.
    for (const id of Object.keys(draft.slots)) if (!ids.includes(id)) delete draft.slots[id];
    for (const id of ids) if (!draft.slots[id]) { let b = 1; while (Object.values(draft.slots).some((s) => s.back === b && s.side === 0)) b++; draft.slots[id] = { back: b, side: 0 }; }
    if (picked && !ids.includes(picked)) picked = null;
    q('#fm-title').textContent = `Formation behind ${l.name}`;
    q('.fm-presets').innerHTML = PRESETS.map((p) => `<button type="button" role="radio" class="fm-preset" data-shape="${p.shape}" aria-checked="${!draft.edited && draft.shape === p.shape}">${esc(p.label)}</button>`).join('');
    const { rows, cols } = extents(draft.slots), grid = gridOf(S.map), hex = grid.kind === 'hex';
    const board = q('#fm-board');
    board.dataset.grid = grid.kind; board.style.setProperty('--fm-cols', 2 * cols + 1); board.style.setProperty('--fm-rows', rows); board.style.setProperty('--fm-row', hex ? 0.9 : 1);
    let html = '';
    for (let b = 0; b < rows; b++) for (let s = -cols; s <= cols; s++) {
      const here = b === 0 && s === 0;
      html += `<button type="button" class="fm-cell" data-back="${b}" data-side="${s}" style="left:calc((${s + cols} + .5) * var(--fm-p));top:calc((${b} + .5) * var(--fm-p) * var(--fm-row))" ${here ? 'disabled aria-label="Leader"' : `aria-label="${b} behind, ${Math.abs(s)} ${s < 0 ? 'left' : s > 0 ? 'right' : 'centre'}"`}></button>`;
    }
    const tok = (x, sl, lead) => `<button type="button" class="fm-tok${lead ? ' lead' : ''}${picked === x.id ? ' picked' : ''}" data-id="${esc(x.id)}" style="left:calc((${sl.side + cols} + .5) * var(--fm-p));top:calc((${sl.back} + .5) * var(--fm-p) * var(--fm-row));--c:${esc(x.look?.color || '#888')}" ${lead ? 'disabled' : `aria-pressed="${picked === x.id}"`} aria-label="${esc(x.name)}${lead ? ', the leader' : `, ${sl.back} behind, ${Math.abs(sl.side)} ${sl.side < 0 ? 'left' : sl.side > 0 ? 'right' : 'centre'}`}">${esc(initial(x.name))}</button>`;
    html += tok(l, { back: 0, side: 0 }, true);
    for (const x of followers) html += tok(x, draft.slots[x.id], false);
    board.innerHTML = html;
    q('#fm-note').textContent = followers.length === 0 ? `Nobody follows ${l.name} yet.`
      : !draft.known && !draft.edited ? 'The party stays as it stands now. Tap a shape to change it.'
        : picked ? `Tap a place for ${S.entities[picked].name}.` : 'Drag a token to a place, or tap a token and then a place. The leader stays in front.';
    q('#fm-ok').disabled = followers.length === 0;
    q('#fm-ok').textContent = sendFor(l, draft) ? 'OK' : 'Done';
  }

  function choose(shape) {
    const S = ctx.state(), l = leader(); if (!S || !l) return;
    const { slots, known } = shownSlots(S, l, shape);
    draft = { shape, slots, known, edited: false }; picked = null; draw(); setGhosts();
  }
  function drop(id, back, side) {
    const next = place(draft.slots, id, back, side);
    if (!next) { picked = null; return draw(); }
    draft.slots = next; draft.edited = true; draft.known = true; picked = null; draw(); setGhosts();
  }

  // Presets, cells and tokens. A token is dragged by a pointer (mouse or finger); a press that does not travel selects it, and the next cell tapped is its place.
  q('.fm-presets').addEventListener('click', (ev) => { const b = ev.target.closest('[data-shape]'); if (b) choose(b.dataset.shape); });
  const board = q('#fm-board');
  board.addEventListener('click', (ev) => {
    const c = ev.target.closest('.fm-cell'); if (!c || !picked || c.disabled) return;
    drop(picked, Number(c.dataset.back), Number(c.dataset.side));
  });
  let drag = null;
  board.addEventListener('pointerdown', (ev) => {
    const t = ev.target.closest('.fm-tok'); if (!t || t.disabled || ev.button > 0) return;
    drag = { id: t.dataset.id, el: t, x: ev.clientX, y: ev.clientY, moved: false };
    t.setPointerCapture?.(ev.pointerId); ev.preventDefault();
  });
  board.addEventListener('pointermove', (ev) => {
    if (!drag) return;
    const dx = ev.clientX - drag.x, dy = ev.clientY - drag.y;
    if (!drag.moved && Math.hypot(dx, dy) < 8) return;
    drag.moved = true; drag.el.classList.add('drag'); drag.el.style.translate = `${dx}px ${dy}px`;
  });
  const end = (ev, cancelled) => {
    if (!drag) return;
    const d = drag; drag = null; d.el.classList.remove('drag'); d.el.style.translate = '';
    if (cancelled) return;
    if (!d.moved) { picked = picked === d.id ? null : d.id; return draw(); }
    // The cell under the finger: the board's own arithmetic, the same as where the cells were laid.
    const r = board.getBoundingClientRect(), { rows, cols } = extents(draft.slots);
    const back = Math.floor((ev.clientY - r.top) / (r.height / rows)), side = Math.floor((ev.clientX - r.left) / (r.width / (2 * cols + 1))) - cols;
    drop(d.id, back, side);
  };
  board.addEventListener('pointerup', (ev) => end(ev, false));
  board.addEventListener('pointercancel', (ev) => end(ev, true));

  q('#fm-cancel').onclick = close;
  q('#fm-ok').onclick = () => {
    const l = leader(); if (!l || !draft) return close();
    const a = sendFor(l, draft);
    const send = a && stillValid() ? a : null;
    ctx.remember?.(draft.edited ? 'custom' : draft.shape);      // what Lead the party uses next time
    close();
    if (send) ctx.act(send);
  };
  root.addEventListener('click', (ev) => { if (ev.target === root) close(); });
  root.addEventListener('keydown', (ev) => { if (ev.key === 'Escape') { ev.stopPropagation(); close(); } });

  return {
    isOpen: () => !root.hidden,
    // Open for a leader that someone follows. The preset shown as chosen is the one the engine keeps.
    open(id) {
      const S = ctx.state(), l = S?.entities[id];
      if (!l || !stillValid(id) || !followersOf(S, id).length) return false;
      leaderId = id; root.hidden = false;
      choose(currentShape(l) === 'custom' ? 'custom' : currentShape(l) === 'column' && !l.formation ? 'held' : currentShape(l));
      q('.fm-preset[aria-checked="true"]')?.focus?.({ preventScroll: true });
      return true;
    },
    close,
    // The state changed under an open popup: redraw it, or close it when it is not valid any more.
    sync() { if (!root.hidden && !drag) draw(); },
    ghosts: () => ghost,
  };
}

// ---------- "Follow X?" (#1811; one ask a screen, #2083) ----------
// A player's Lead takes only the heroes that player controls and asks the rest (engine `partyFollow`, one `followAsked` event naming them). The page of whoever
// controls asked heroes (the DM for those nobody plays) shows ONE card for all of them: All follow sends the engine's own `follow` for each, Choose unticks
// those who stay, Not now only puts the card away. Nothing is kept in the game, and the card does not lapse with time: it stays until it is answered or the
// leader stops leading (the leader follows someone, is down or gone, a fight starts, a newer lead asks, or the DM undoes a lead), and a hero drops off it once it follows or cannot.

// Who answers for an asked hero on this page: its player, or the DM when nobody plays it. `dm`: the viewer is the DM; `mine(e)`: the viewer controls `e`.
export const answers = (S, e, { dm = false, mine = () => false } = {}) => !!S && !!e && (dm ? !ownerOf(S, e) : mine(e));
// The asks in one event that this page answers: [{ leader, id }].
export function asksIn(S, ev, who) {
  if (!S || !ev || ev.type !== 'followAsked' || !Array.isArray(ev.ids)) return [];
  const l = S.entities[ev.leader];
  if (!l || l.side !== 'party') return [];
  return ev.ids.filter((id) => typeof id === 'string' && answers(S, S.entities[id], who)).map((id) => ({ leader: ev.leader, id }));
}
// Whether an ask still stands for a hero: one that follows already or rides, a fight, either of them gone or down, or a leader who now follows someone ends it.
export function askStands(S, ask) {
  const l = S?.entities[ask.leader], x = S?.entities[ask.id];
  return !!l && !!x && !S.encounter && l.side === 'party' && x.side === 'party' && !l.dead && !x.dead && up(x) && up(l) && !l.follow && !x.riding && x.follow !== l.id;
}
// The line of an undo step (history.js) that took back a lead which asked. Undo goes newest first, so that lead is the one the card is for.
const UNDONE_LEAD = /\basked .+ to follow$/;
// This page's one card: { leader, ids (marching order, as asked), choosing, off (ids unticked) } or null. A `followAsked` replaces it: the newest lead is the one
// that stands, and it names everyone it asks. The same leader asking again keeps what was unticked.
export function nextAsk(S, ask, ev, who) {
  if (ev?.type === 'undone' && UNDONE_LEAD.test(ev.label)) return null;      // the DM took back a lead that asked: as Not now
  if (ev?.type !== 'followAsked') return ask;
  const ids = asksIn(S, ev, who).map((a) => a.id), same = ask?.leader === ev.leader;
  return ids.length ? { leader: ev.leader, ids, choosing: same && ask.choosing, off: same ? ask.off : [] } : null;
}
// The card as the state has it now; null when nobody on it is left to answer for. It holds only heroes this page still answers for (`answers`): one claimed since
// the ask drops off the DM's card, one that is no longer the player's drops off theirs.
export function stillAsked(S, ask, { dm = false, mine = () => false } = {}) {
  if (!ask) return null;
  const ids = ask.ids.filter((id) => askStands(S, { leader: ask.leader, id }) && answers(S, S.entities[id], { dm, mine }));
  return ids.length ? { ...ask, ids } : null;
}
// What the card's main button sends: the engine's own `follow`, one for each hero ticked, in the order asked.
export const followSends = (ask) => ask.ids.filter((id) => !ask.off.includes(id)).map((id) => ({ type: 'follow', actor: id, leader: ask.leader }));
const listOf = (names) => (names.length < 2 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`);
export const askedWords = (names) => `Asked ${listOf(names)} to follow.`;
// #2344: the leader reads who was asked, by who answers: each hero's player once, and the DM for those nobody plays, last. A player whose name the screen
// does not hold is told by the hero's name.
export function askedWho(S, ids, name) {
  const all = Object.values(S.entities), who = new Set();
  let dm = false;
  for (const x of ids.map((id) => S.entities[id]).filter(Boolean)) {
    const owner = ownerOf(S, x);
    if (owner) who.add(all.find((e) => e.owner === owner && e.ownerName)?.ownerName ?? name(x)); else dm = true;
  }
  return dm ? [...who, 'the DM'] : [...who];
}
// Under the names: the DM is told why it is asked, and everyone that `follow` moves nobody (the engine walks a follower only behind its leader's next step).
export const askNotes = (leader, dm) => [...(dm ? ['Nobody plays them: you answer.'] : []), `They set off when ${leader} next walks.`];
export const askWords = (leader) => `Follow ${leader}?`;
export const followLabel = (ask) => {
  if (ask.ids.length === 1) return 'Follow';
  return ask.choosing ? `Follow (${followSends(ask).length})` : 'All follow';
};

// ctx: { state(), act(action), isDM(), mine(e), name(e), toast(text, quiet), skipping(), asked(ev) (called for an event whose leader this viewer controls) }.
// Returns { feed(events, fresh), sync(), asked (Map: leader id -> Set of ids this page was told of), card() }.
export function initLeadAsks(ctx) {
  if (!document.getElementById('fm-css')) {
    const l = document.createElement('link'); l.id = 'fm-css'; l.rel = 'stylesheet'; l.href = './formation.css'; document.head.append(l);
  }
  const root = document.createElement('div');
  root.id = 'lead-asks'; root.hidden = true; root.setAttribute('role', 'region'); root.setAttribute('aria-label', 'Asked to follow'); root.setAttribute('aria-live', 'polite');
  document.body.append(root);
  const asked = new Map();
  let ask = null, drawn = '';
  const who = () => ({ dm: ctx.isDM(), mine: ctx.mine });

  function draw() {
    const S = ctx.state();
    ask = stillAsked(S, ask, who());
    let html = '';
    if (ask) {
      const many = ask.ids.length > 1, choosing = many && ask.choosing, name = (id) => esc(ctx.name(S.entities[id]));
      html = `<div class="la-card"><p class="la-text">${esc(askWords(ctx.name(S.entities[ask.leader])))}</p>`
        + (choosing
          ? `<div class="la-pick" role="group" aria-label="Who follows">${ask.ids.map((id) => `<button type="button" class="la-who" data-who="${esc(id)}" aria-pressed="${!ask.off.includes(id)}">${name(id)}</button>`).join('')}</div>`
          : `<p class="la-names">${ask.ids.map(name).join(', ')}</p>`)
        + askNotes(ctx.name(S.entities[ask.leader]), ctx.isDM()).map((t) => `<p class="la-note">${esc(t)}</p>`).join('')
        + `<div class="la-acts"><button type="button" class="la-yes" data-follow${followSends(ask).length ? '' : ' disabled'}>${followLabel(ask)}</button>`
        + (many ? `<button type="button" class="la-choose" data-choose aria-expanded="${choosing}">Choose</button>` : '')
        + '<button type="button" class="la-no" data-no>Not now</button></div></div>';
    }
    root.hidden = !ask;
    if (html === drawn) return;                           // an update that changes nothing here keeps the focus, and is not read out again
    drawn = html; root.innerHTML = html;
  }

  function follow() {
    if (ctx.skipping?.()) return;                         // the beats are playing: the card stays, for a tap that counts
    const card = stillAsked(ctx.state(), ask, who());
    if (!card) return draw();
    const sends = followSends(card);
    if (!sends.length) return;
    ask = null;                                           // before sending: an update may come back inside `act`
    for (let i = 0; i < sends.length; i++) {
      if (!ctx.act(sends[i])) { ask = { ...card, ids: sends.slice(i).map((a) => a.actor), off: [] }; break; }      // not sent (the link is down): those left stay on the card
    }
    draw();
  }

  root.addEventListener('click', (ev) => {
    const b = ev.target.closest('button');
    if (!b || !ask) return;
    if (b.dataset.who !== undefined) {
      const id = b.dataset.who;
      ask = { ...ask, off: ask.off.includes(id) ? ask.off.filter((x) => x !== id) : [...ask.off, id] };
      draw(); root.querySelector?.(`[data-who="${CSS.escape(id)}"]`)?.focus({ preventScroll: true });
    } else if (b.dataset.choose !== undefined) {
      ask = { ...ask, choosing: !ask.choosing, off: [] };
      draw(); root.querySelector?.('[data-choose]')?.focus({ preventScroll: true });
    } else if (b.dataset.follow !== undefined) follow();
    else if (b.dataset.no !== undefined) { ask = null; draw(); }
  });

  return {
    asked,
    card: () => ask && { ...ask },
    // The events of an update. A page that was only just opened is not told what happened before it.
    feed(events, fresh) {
      const S = ctx.state();
      if (fresh) { asked.clear(); ask = null; drawn = ''; root.hidden = true; root.innerHTML = ''; }      // a table that was just opened (or opened again) has asked nobody
      if (!S || fresh) return;
      for (const ev of events) {
        if (ev?.type !== 'followAsked') { ask = nextAsk(S, ask, ev, who()); continue; }
        noteAsked(asked, ev);
        const l = S.entities[ev.leader];
        if (l && !ctx.isDM() && ctx.mine(l)) {
          ctx.toast(askedWords(askedWho(S, ev.ids, (x) => ctx.name(x))), true, 3600);
          ctx.asked?.(ev);
        }
        ask = nextAsk(S, ask, ev, who());
      }
      draw();
    },
    // The state changed: what no longer stands goes. A fight also forgets who was asked.
    sync() { if (ctx.state()?.encounter) asked.clear(); if (ask || !root.hidden) draw(); },
  };
}
