// The spell card (#787): the whole of a spell in one small card, where a spell is named as a row or a chip.
//
// A node that carries `data-spellcard="<spell id>"` opens it: by hover on a computer (after HOVER_MS), by a long press on a phone (PRESS_MS, which never
// casts: the lift after it is not a tap), or by focus plus the I key or the ? key. Escape, a tap elsewhere, a scroll or leaving the node closes it.
// One listener on the document does it all, so a row drawn again by innerHTML keeps working; a caller only adds `spellAttrs(id)` to its markup.
//
// Everything on the card is built from content this page already has (the pack's entry for the spell and the content reader, packages/rules/src/content/
// reader.js) and nothing is asked of the table: a spell this page does not have says so, and shows no more than its name.
//   model     cardModel(id) -> what the card says, as plain data (no page); tested
//   place     placeClear(): where the card goes, inside the screen and clear of the die's confirm (#750)
//   page      initSpellCards(), openSpellCard(anchor, id), closeSpellCard(), spellAttrs(id), decorateLine()
// Clarifications (packages/rules/src/content/clarifications.js: not SRD text and not rules) are shown last, each line under its label; a common reading is never shown as a rule.
// Other community notes (unofficial, the DM first) are a later job: there is a place for them in the model (`notes`, always empty here) and none on the card.
import { SPELLS, CONTENT } from './shared/content/index.js';
import { readEntry } from './shared/content/reader.js';
import { CLARIFICATIONS } from './shared/content/clarifications.js';
import { materialsFor, materialWords, coverWords } from './shared/materials.js';
import { tableRule } from './shared/tablerules.js';
import { dwellTimer, placeCard, PRESS_MS } from './scrolltip.js';
import { esc } from './esc.js';
import { pageRect, currentK, edgeNow } from './uiscale.js';

export const HOVER_MS = 400;           // a computer: the mouse rests on a spell this long (the scroll card's own 3 s is for text that is not a spell)
export const CARD_KEYS = ['i', '?'];   // focus plus one of these
const ID = 'spellcard';

// ---------- the model (pure) ----------
const SCHOOL = (s) => (s ? s[0].toUpperCase() + s.slice(1) : '');
const CAST = { action: '1 action', bonus: '1 bonus action', reaction: '1 reaction', minute: '1 minute', hour: '1 hour' };
export const castWords = (t) => CAST[t] ?? String(t ?? '');
export function rangeWords(r) {
  if (r === 'self' || r === 0) return 'Self';
  if (r === 'touch') return 'Touch';                  // a 5-foot range is 5 feet, not Touch
  if (typeof r !== 'number') return String(r ?? '');
  if (r >= 5280 && r % 5280 === 0) return `${(r / 5280).toLocaleString('en-US')} mile${r === 5280 ? '' : 's'}`;
  return `${r} feet`;
}
const COMP = { v: 'V', s: 'S', m: 'M' };
export const componentWords = (c) => (c ?? []).map((x) => COMP[x] ?? String(x).toUpperCase()).join(', ');
export function durationWords(d, conc) {
  const w = d === 'instant' ? 'Instantaneous' : d === 'special' ? 'Special' : d ? SCHOOL(String(d)) : '';
  return conc && d && d !== 'instant' ? `Concentration, up to ${d}` : w;
}

// The pack's entry for an id, or null. A homebrew spell is here when its pack is loaded on this page, as for the action panel's own rows.
export const defOf = (id) => SPELLS[id]?.def ?? CONTENT.spells?.[id] ?? null;

// The reader's lines that are the card's own header (it says them in its own way) or the reader's talk about the author's data.
const HEADER = [/^"/, /^Components:/, /^On the spell lists of/, /^Sorted under/, /^Tier:/, /^Marked as checked/, /^When it is cast, the DM is shown/, /^The engine does not do this/];
const HIGHER = /^(Cast with a higher slot|As the caster gains levels|The (damage|healing) grows|At higher)/i;
const GENERIC = 'Whatever the description says beyond the steps above.';
const TIER_WORDS = { auto: 'The game applies all of it.', assist: 'The game applies most', manual: 'The DM applies it.' };
// The three labels of a clarification, in the order the card shows them. A common reading is labelled as one; only `official` is called a ruling.
export const CLARIFY_LABELS = { official: 'Official ruling', common: 'Common reading, not a rule', open: 'Tables differ, the DM decides' };
const CLARIFY_ORDER = Object.keys(CLARIFY_LABELS);
// The lines for a spell of the SRD pack (a homebrew spell with the same id has none), official first, then common, then open; the file's own order within each.
export function clarificationsOf(id, def = defOf(id)) {
  if (!def || SPELLS[id]?.def !== def) return [];
  return CLARIFY_ORDER.flatMap((by) => (CLARIFICATIONS[id] ?? []).filter((c) => c.by === by).map((c) => ({ by, label: CLARIFY_LABELS[by], text: String(c.text) })));
}
const cap = (s, n) => (s.length > n ? `${s.slice(0, n - 1).trimEnd()}…` : s);

// A hand-over in plain words: without the reader's "Step effects.0:" and without the spell's own name at its head.
const plainStep = (t, name) => { const s = String(t).replace(/^Step [\w.[\]]+:\s*/, '').replace(new RegExp(`^${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}:\\s*`), ''); return s.charAt(0).toUpperCase() + s.slice(1); };
// Every text the entry's steps hand to the DM (`manual`), whole, each once.
function handOvers(def) {
  const out = [], walk = (v) => { if (Array.isArray(v)) v.forEach(walk); else if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) { if (k === 'manual' && typeof x === 'string') { const s = plainStep(x, def.name); if (!out.includes(s)) out.push(s); } else walk(x); } };
  walk(def.effects); walk(def.again); walk(def.higher);
  return out;
}

// What the card says. `lines` are {text, depth}; `dm` is what the DM applies by hand (assist and manual), each in full.
const cache = new WeakMap();
export function cardModel(id) {
  const def = defOf(id);
  if (!def) return { id, name: String(id), known: false, meta: '', tags: [], facts: [], text: '', tier: null, tierText: '', lines: [], dm: [], higher: [], clarifications: [], notes: [] };
  if (cache.has(def)) return cache.get(def);
  let r = null;
  try { r = readEntry('spell', def, { strict: false }); } catch { r = null; }
  const readable = !!r && r.title !== '(unreadable entry)' && r.tier;
  const tier = readable ? r.tier : def.tier ?? null;
  const all = (readable ? r.lines : []).map((l) => ({ text: l.trimStart(), depth: Math.floor((l.length - l.trimStart().length) / 2) }));
  const higher = all.filter((l) => HIGHER.test(l.text)).map((l) => l.text);
  const lines = tier === 'manual' ? [] : all.filter((l) => !HEADER.some((h) => h.test(l.text)) && !HIGHER.test(l.text) && !/^The engine does not do this; the DM does this:/.test(l.text)).map((l) => ({ text: cap(l.text, 400), depth: l.depth }));
  // What the DM does (#1813): every hand-over of the entry in full, as the DM needs it to act, and then what else the reader says the engine leaves (a hand-over it quotes is not said twice).
  const steps = handOvers(def), dm = [...steps, ...(readable ? r.doesNot ?? [] : []).filter((t) => t !== GENERIC).map((t) => plainStep(t, def.name)).filter((t) => !steps.some((s) => t.toLowerCase().includes(s.slice(0, 40).toLowerCase())))];
  const tierText = tier === 'assist' ? `${TIER_WORDS.assist}; the DM applies ${dm.length ? 'what is under "What the DM does"' : 'whatever the description says beyond these steps'}.` : (TIER_WORDS[tier] ?? 'The game does not read this spell; the DM applies it.');
  const m = {
    id, name: def.name, known: true,
    meta: def.level ? `Level ${def.level} ${SCHOOL(def.school)}` : `${SCHOOL(def.school)} cantrip`,
    tags: [def.concentration ? 'Concentration' : '', def.ritual ? 'Ritual' : ''].filter(Boolean),
    facts: [['Casting time', castWords(def.time)], ['Range', rangeWords(def.range)], ['Components', componentWords(def.components)], ['Duration', durationWords(def.duration, def.concentration)]].filter(([, v]) => v),
    text: String(def.text ?? ''), tier, tierText, lines, dm, higher, clarifications: clarificationsOf(id, def), notes: [],
  };
  cache.set(def, m);
  return m;
}

// What the spell needs of this hero and whether the hero has it (#2380), or null: the rule `spell-materials` is `ignore`, the creature is not one
// whose gear this page is sent, or nothing is asked. It asks the engine's own `materialsFor`.
export function materialLine(S, e, id) {
  const sp = SPELLS[id];
  if (!e || !Array.isArray(e.gear) || !sp || tableRule(S, 'spell-materials') === 'ignore') return null;
  const m = materialsFor(S, e, sp);
  if (!m.needs.length) {
    if (!m.ok) return m.why;
    const cover = m.by ? coverWords(e, sp) : null;
    return cover ? `Covered by ${cover}.` : null;
  }
  const said = materialWords(sp);
  const what = `Needs ${m.needs.map((n, i) => `${said[i].words}${n.consumed ? ', used up' : ''}`).join(' and ')}.`;
  if (m.needs.some((n) => n.have === null)) return `${what} The DM settles it.`;
  const many = m.needs.length > 1 || said[0].many;
  if (m.ok) return `${what} ${e.name} has ${said[0].stuff && !many ? 'enough' : many ? 'them' : 'one'}.`;
  const unpriced = /\((the .* carried: its price is not written)\)/.exec(m.why);
  return `${what} ${e.name} ${many || said[0].stuff ? 'does not have enough: ask the DM, or buy more' : 'has none: ask the DM, or buy one'}.${unpriced ? ` (${unpriced[1][0].toUpperCase()}${unpriced[1].slice(1)}.)` : ''}`;
}
// Whose card it is: a node inside one marked `data-spellhero="<id>"` (the character's screen, its sheet), in the state this page holds now.
let stateNow = null;
export const spellCardState = (fn) => { stateNow = fn; };

// ---------- where it goes (pure) ----------
// placeCard keeps the card inside the screen. `avoid` is a rect the card must not cover (the die at the bottom: its confirm is a tap on it, #750): when the card would
// touch it, the card sits above it, and shrinks (it scrolls inside) when there is not room.
// #1924 (4): `list` (a desk's hover card) is the rect of the list the spell stands in. Below the row the card covered the foot of that list, which it explains, so it goes beside the list (the side with room for its width, level with the row),
// else above the row when that fits, else where placeCard puts it. A phone's long press passes no list and is placed as before.
export function placeClear(a, w, h, vw, vh, avoid = null, gap = 10, margin = 12, edge = null, list = null) {
  const e = edge ?? { t: 0, r: 0, b: 0, l: 0 };
  let p = placeCard(a, w, h, vw, vh, gap, margin, edge);
  if (list && list.right > list.left) {
    const ch0 = Math.min(h, p.maxH), top = Math.max(e.t + margin, Math.min(a.top, vh - e.b - margin - ch0));
    if (vw - e.r - margin - (list.right + gap) >= w) p = { left: list.right + gap, width: w, maxH: p.maxH, top };
    else if (list.left - gap - (e.l + margin) >= w) p = { left: list.left - gap - w, width: w, maxH: p.maxH, top };
    else if (a.top - gap - ch0 >= e.t + margin) p = { ...p, top: a.top - gap - ch0 };
  }
  const ch = Math.min(h, p.maxH), top0 = (edge?.t ?? 0) + margin;
  if (!avoid || !(avoid.right > avoid.left) || !(avoid.bottom > avoid.top)) return p;
  const hit = p.left < avoid.right && p.left + p.width > avoid.left && p.top < avoid.bottom && p.top + ch > avoid.top;
  if (!hit) return p;
  const room = Math.max(80, avoid.top - gap - top0), nh = Math.min(ch, room);
  return { left: p.left, width: p.width, maxH: nh, top: Math.max(top0, avoid.top - gap - nh) };
}

// ---------- markup for callers ----------
// The attribute that makes a node open the card (for markup built as a string). Only the id is written: the page looks the rest up.
export const spellAttrs = (id) => (id ? ` data-spellcard="${esc(id)}"` : '');
// For a node built by hand.
export function markSpell(node, id) { if (id) node.setAttribute('data-spellcard', id); return node; }
// A log line's markup with the spell's name made a target: the last place the name stands in the text (the spell is named after who casts it).
export function decorateLine(html, id, name = defOf(id)?.name) {
  if (!id || !name || typeof html !== 'string') return html;
  const n = esc(name), at = html.lastIndexOf(n);
  if (at < 0) return html;
  return `${html.slice(0, at)}<span class="sc-name" data-spellcard="${esc(id)}" tabindex="0">${n}</span>${html.slice(at + n.length)}`;
}

// ---------- the page ----------
let card = null, anchorNow = null, timer = null, wired = false, how = null;
function cssOnce() {
  if (document.getElementById('spellcard-css')) return;
  const l = document.createElement('link'); l.id = 'spellcard-css'; l.rel = 'stylesheet'; l.href = new URL('./spellcard.css', import.meta.url).href; document.head.append(l);
}
const mk = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text !== undefined) e.textContent = text; return e; };

export function buildCard(m, need = null) {
  const c = mk('div', 'spellcard'); c.id = ID; c.setAttribute('role', 'dialog'); c.setAttribute('aria-label', `${m.name}, spell card`);
  const head = mk('header', 'sc-head'); head.append(mk('b', 'sc-name-h', m.name));
  if (m.meta) head.append(mk('small', 'sc-meta', m.meta));
  for (const t of m.tags) head.append(mk('span', 'sc-tag', t));
  c.append(head);
  const body = mk('div', 'sc-body');
  if (!m.known) { body.append(mk('p', 'sc-none', 'This page does not have this spell. It shows here when its pack arrives.')); c.append(body); return c; }
  const dl = mk('dl', 'sc-facts');
  for (const [k, v] of m.facts) { dl.append(mk('dt', '', k), mk('dd', '', v)); }
  body.append(dl);
  if (need) body.append(mk('p', 'sc-need', need));
  if (m.text) body.append(mk('p', 'sc-text', m.text));
  const sec = (title) => { const s = mk('section', 'sc-sec'); s.append(mk('h4', '', title)); body.append(s); return s; };
  const does = sec('What the game does');
  does.append(mk('p', `sc-tier t-${m.tier ?? 'none'}`, m.tierText));
  if (m.lines.length) { const ul = mk('ul', 'sc-lines'); for (const l of m.lines) { const li = mk('li', '', l.text); if (l.depth) li.style.marginLeft = `${l.depth * 12}px`; ul.append(li); } does.append(ul); }
  if (m.dm.length) { const d = sec('What the DM does'); const ul = mk('ul', 'sc-lines sc-dm'); for (const t of m.dm) ul.append(mk('li', '', t)); d.append(ul); }
  if (m.higher.length) { const h = sec('At higher levels'); const ul = mk('ul', 'sc-lines'); for (const t of m.higher) ul.append(mk('li', '', t)); h.append(ul); }
  if (m.clarifications?.length) {
    const cl = sec('Clarifications'); cl.classList.add('sc-clar');
    const ul = mk('ul', 'sc-lines sc-clarify');
    for (const x of m.clarifications) { const li = mk('li', `sc-cl sc-cl-${x.by}`); li.append(mk('b', 'sc-by', `${x.label}: `), x.text); ul.append(li); }
    cl.append(ul);
  }
  c.append(body);
  return c;
}

export function closeSpellCard() {
  if (!card) return;
  card.remove(); card = null; timer?.reset(); timer = null; how = null;
  anchorNow?.removeAttribute('aria-describedby'); anchorNow = null;
}
// Open the card for `anchor`. `avoidEl` is the die by default: a card on a phone never covers its confirm.
export function openSpellCard(anchor, id, via = 'key') {
  closeSpellCard(); cssOnce();
  const m = cardModel(id), hero = anchor.closest?.('[data-spellhero]')?.dataset.spellhero, S = hero ? stateNow?.() : null;
  card = buildCard(m, materialLine(S, S?.entities?.[hero], id)); how = via; anchorNow = anchor;
  // In page pixels; the card's own style is in its own pixels (the zoom multiplies them again), so each length is divided by the zoom when it is written (#1852).
  const k = currentK(), e = edgeNow(), vw = document.documentElement.clientWidth, vh = window.innerHeight, r = pageRect(anchor);
  card.style.visibility = 'hidden'; card.style.width = `${Math.min(340 * k, vw - e.l - e.r - 24) / k}px`; card.style.maxHeight = `${Math.max(80, vh - e.t - e.b - 24) / k}px`; document.body.append(card);
  const die = document.getElementById('btn-menu'), dr = die && die.getClientRects().length ? pageRect(die) : null;
  const lr = via === 'hover' ? anchor.closest('#drawer') : null, p = placeClear(r, 340 * k, card.offsetHeight * k, vw, vh, dr, 10, 12, e, lr && lr.getClientRects().length ? pageRect(lr) : null);
  card.style.left = `${p.left / k}px`; card.style.top = `${p.top / k}px`; card.style.maxHeight = `${p.maxH / k}px`; card.style.visibility = '';
  anchor.setAttribute('aria-describedby', ID);
  card.addEventListener('pointerleave', (e) => { if (how === 'hover' && e.pointerType === 'mouse') closeSpellCard(); });
  return card;
}

// A text field takes the key as a letter; a tick box does not.
const typing = (t) => /^(TEXTAREA|SELECT)$/.test(t?.tagName ?? '') || (t?.tagName === 'INPUT' && !['checkbox', 'radio', 'button'].includes(t.type)) || !!t?.isContentEditable;
const targetOf = (t) => (t instanceof Element ? t.closest('[data-spellcard]') : null);
export function initSpellCards() {
  if (wired || typeof document === 'undefined') return;
  wired = true;
  const open = (a, via) => { const id = a?.dataset.spellcard; if (!id) return false; openSpellCard(a, id, via); timer?.shownNow(); return true; };
  const arm = (a, ms, via) => {
    timer?.reset();
    timer = dwellTimer({ hold: (h) => { if (!open(a, h === 'press' ? 'press' : 'hover')) timer?.leave(); }, end: closeSpellCard, hoverMs: HOVER_MS, pressMs: PRESS_MS });
    timer[via]();
  };
  let pressed = false, pending = null;
  // A computer: the mouse rests on a spell. Only a mouse that moves onto it counts (a row drawn under a still pointer does not), never after a press or click on that same row
  // until the pointer has left it and come back, never while a press is held, and never while an action waits for its confirm (the die's ring): the card must not stand over
  // what is being done. A screen with no hover (a phone) has long press only.
  const noHover = () => window.matchMedia?.('(hover: none)').matches || document.getElementById('btn-menu')?.classList.contains('waiting');
  let quiet = null;
  document.addEventListener('pointermove', (e) => {
    if (e.pointerType !== 'mouse' || e.buttons) return;
    const a = targetOf(e.target); if (!a || a === anchorNow || a === pending || a === quiet || noHover()) return;
    pending = a; arm(a, HOVER_MS, 'hover');
  });
  document.addEventListener('pointerdown', (e) => {
    if (e.pointerType !== 'mouse') return;
    const a = targetOf(e.target); if (!a) return;
    quiet = a; pending = null; timer?.reset(); closeSpellCard();
  }, true);
  document.addEventListener('pointerout', (e) => {
    if (e.pointerType !== 'mouse') return;
    const a = targetOf(e.target);
    if (a && e.relatedTarget instanceof Node && (a.contains(e.relatedTarget) || card?.contains(e.relatedTarget))) return;
    if (a && a === quiet) quiet = null;
    if (!a || a !== pending) return;
    pending = null; timer?.leave(); timer?.reset(); closeSpellCard();
  });
  // A phone: a press that stays, without moving.
  document.addEventListener('touchstart', (e) => { const a = targetOf(e.target); pressed = false; if (!a || e.touches.length !== 1) return; pending = a; arm(a, PRESS_MS, 'press'); }, { passive: true, capture: true });
  const lift = () => { if (timer && !timer.shown) timer.lift(); };
  document.addEventListener('touchmove', lift, { passive: true, capture: true });
  document.addEventListener('touchcancel', lift, { passive: true, capture: true });
  document.addEventListener('touchend', (e) => {
    const a = targetOf(e.target);
    if (a && timer?.shown && how === 'press' && !pressed) { pressed = true; e.preventDefault(); e.stopPropagation(); return; }      // the lift after a long press is not a tap: nothing is cast
    lift();
  }, { passive: false, capture: true });
  document.addEventListener('contextmenu', (e) => { if (targetOf(e.target) && (timer?.shown || timer?.waiting || card)) e.preventDefault(); }, true);
  // A key on a focused spell.
  document.addEventListener('keydown', (e) => {
    if (!CARD_KEYS.includes(e.key) || e.ctrlKey || e.metaKey || e.altKey || typing(e.target)) return;
    const a = targetOf(e.target);
    if (!a) return;
    if (card && anchorNow === a) { closeSpellCard(); e.preventDefault(); return; }
    timer?.reset(); timer = dwellTimer({ hold: () => {}, end: closeSpellCard });
    if (open(a, 'key')) e.preventDefault();
  }, true);
  document.addEventListener('focusout', (e) => { if (card && how === 'key' && targetOf(e.target) === anchorNow) closeSpellCard(); }, true);
  // A tap elsewhere, or a scroll, closes it. A press on the card itself (to read it) does not.
  document.addEventListener('pointerdown', (e) => { if (!card || card.contains(e.target)) return; if (e.pointerType === 'mouse' || !targetOf(e.target)) { pending = null; closeSpellCard(); } }, true);
  document.addEventListener('scroll', (e) => { if (card && !card.contains(e.target)) { pending = null; closeSpellCard(); } }, true);
}
// Escape closes the card before anything else hears it (the menu's own Escape would close the menu too). The drawer listens on the window, capturing, from the moment the app starts,
// so this is put there when the module loads, which is before.
if (typeof window !== 'undefined') window.addEventListener('keydown', (e) => { if (e.key === 'Escape' && card) { e.preventDefault(); e.stopImmediatePropagation(); closeSpellCard(); } }, true);
