// Inscribing a glyph from the spell sheet (issue #958, spec C3 "Client" in docs/specs/rules-expansion.md). Pure: plain data in, plain data out; it decides no rule.
// Glyph of Warding's cast takes `at` (the first cell) and `cells` (up to six more, each touching the first), or `within` (the id of a container that closes), and `on` ('enter', 'near' with `feet`,
// 'use' for a container), `who` ('foes'), `types`, `choice` (the damage type) and, for a Spell Glyph, `stored` and `storedSlot`. The engine (engine/glyphs.js `planGlyph`) is the one that refuses;
// the preview here is its own answer to the cast on a copy of the state (`glyphPreview`), shown in its words.
import { CREATURE_TYPES, SYMBOLS } from './shared/content/schema.js';
import { key as cellKey } from './shared/grid.js';

// The spell inscribes a glyph (its entry has a `glyph` step), and a Spell Glyph can be stored in it (the Explosive Rune's kind).
export const isGlyphSpell = (sp) => (sp?.def?.effects ?? []).some((st) => st && typeof st === 'object' && 'glyph' in st);
export const holdsSpell = (sp) => (sp?.def?.effects ?? []).some((st) => st && typeof st === 'object' && st.glyph === 'rune');
// Symbol is the same inscribing with a `choice` of one of six effects (the engine's `SYMBOLS`); it holds no spell, and what it does when it goes off is a 60-foot Sphere that lasts 10 minutes.
export const isSymbol = (sp) => (sp?.def?.effects ?? []).some((st) => st && typeof st === 'object' && st.glyph === 'symbol');
export const NEAR_FEET = [5, 10, 15, 20, 25, 30];
// A cell and the six cells touching it; on squares a 2 by 2 block.
export const glyphMost = (G) => (G?.kind === 'square' ? 4 : 7);
const touching = (G, a, b) => (G?.kind === 'square' ? Math.max(Math.abs(a.q - b.q), Math.abs(a.r - b.r)) <= 1 : G.dist(a, b) === 1);
const same = (a, b) => cellKey(a) === cellKey(b);

// The cells after a tap on `hex`. The first tap is the first cell. A cell touching the first is added, or taken off if it was in; the first itself taken off clears them all.
// A cell that does not touch the first starts again from there (the first cell is where the glyph is inscribed). `why` says why a tap changed nothing.
export function glyphTap(cells, hex, G) {
  const h = { q: hex.q, r: hex.r };
  if (!cells.length) return { cells: [h], why: '' };
  if (same(cells[0], h)) return { cells: [], why: '' };
  const at = cells.findIndex((c) => same(c, h));
  if (at > 0) return { cells: cells.filter((_, i) => i !== at), why: '' };
  if (!touching(G, cells[0], h)) return { cells: [h], why: '' };
  if (cells.length >= glyphMost(G)) return { cells, why: `${glyphMost(G)} cells is all a glyph covers. Tap one to take it off, or tap the die` };
  if (G.kind === 'square') {
    const all = [...cells, h], qs = all.map((c) => c.q), rs = all.map((c) => c.r);
    if (Math.max(...qs) - Math.min(...qs) > 1 || Math.max(...rs) - Math.min(...rs) > 1) return { cells, why: 'On squares a glyph is a block of two by two.' };
  }
  return { cells: [...cells, h], why: '' };
}

// The closable container standing on `hex` (a map object whose definition can be opened), or null. `defOf(o)` is the object's definition. The engine decides whether it may hold a glyph.
export function closableAt(objects, hex, defOf) {
  if (!hex) return null;
  return (objects ?? []).find((o) => o.at && o.at.q === hex.q && o.at.r === hex.r && !o.glyph && defOf(o)?.use?.some((u) => u.id === 'open')) ?? null;
}

// The cast's own fields, or null when nothing is chosen yet. `st` is { cells, within, on, feet, who, types, stored, storedSlot }; defaults are left off.
export function glyphArgs(st, hold = true) {
  const out = {};
  if (st.within) out.within = st.within;
  else if (st.cells?.length) { out.at = { q: st.cells[0].q, r: st.cells[0].r }; if (st.cells.length > 1) out.cells = st.cells.slice(1).map((c) => ({ q: c.q, r: c.r })); }
  else return null;
  if (!st.within && st.on === 'near') { out.on = 'near'; out.feet = NEAR_FEET.includes(st.feet) ? st.feet : 5; }
  if (st.who === 'foes') out.who = 'foes';
  const types = CREATURE_TYPES.filter((t) => (st.types ?? []).includes(t));
  if (types.length) out.types = types;
  if (hold && st.stored) { out.stored = st.stored; if (Number.isInteger(st.storedSlot)) out.storedSlot = st.storedSlot; }
  return out;
}
// The cells to light: the cells chosen, or the container's own.
export function glyphKeys(st, objects) {
  if (st.within) { const o = (objects ?? []).find((x) => x.id === st.within); return o ? [cellKey(o.at)] : []; }
  return (st.cells ?? []).map(cellKey);
}

// The engine's answer to the cast on a copy of the state: { ok: true, told }, { ok: false, why } (its refusal, in its words) or { ok: null } when the copy cannot be run (a player's view holds no dice).
export function glyphPreview(S, action, run) {
  if (!S || !action) return { ok: null };
  let copy, r;
  try { copy = structuredClone({ ...S, timeline: [] }); r = run(copy, action); } catch { return { ok: null }; }
  if (!r?.ok) return { ok: false, why: String(r?.error ?? '') };
  return { ok: true, told: (r.events ?? []).filter((e) => e.type === 'manual' && e.partial).map((e) => String(e.text ?? '')) };
}

// What each of Symbol's six effects does to a creature in the Sphere that fails its save (engine/glyphs.js `SYMBOL`), in words for the sheet.
export const SYMBOL_FACTS = {
  death: 'Constitution save: 10d10 Necrotic, half on a success',
  discord: 'Wisdom save or Disadvantage on attack rolls and ability checks for 1 minute',
  fear: 'Wisdom save or Frightened for 1 minute',
  pain: 'Constitution save or Incapacitated for 1 minute',
  sleep: 'Wisdom save or Unconscious for 10 minutes',
  stunning: 'Wisdom save or Stunned for 1 minute',
};
export const SYMBOL_LIST = SYMBOLS;
const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
// When it goes off, in words.
export const goesOffWords = (st) => (st.within ? 'when the container is opened' : st.on === 'near' ? `when a creature comes within ${st.feet ?? 5} ft` : 'when a creature steps onto it');
export function glyphWords(name, st, pv, effect = null) {
  if (effect && SYMBOL_FACTS[effect]) name = `${name} (${effect.replace(/^./, (c) => c.toUpperCase())})`;
  if (pv?.ok === false && pv.why) return `${name}: ${pv.why}`;
  if (st.within) return `${name}: inscribed within the container, it goes off when it is opened. Tap the die to cast, or the container again to take it off`;
  const n = st.cells?.length ?? 0;
  if (!n) return `${name}: tap the cell to inscribe it on (within 5 ft), or a chest that closes to put it inside`;
  return `${name}: ${plural(n, 'cell')}, goes off ${goesOffWords(st)}. Tap a touching cell to add it or take it off, then the die`;
}

// ---------- the sheet's choices (confirm.js option shape) ----------
const opt = (value, label, on, sub = '', why = '') => ({ value, label, sub, on, why });
export const onOptions = (st) => [opt('enter', 'Steps on it', st.on !== 'near'), opt('near', 'Comes near it', st.on === 'near')];
export const feetOptions = (st) => NEAR_FEET.map((f) => opt(String(f), `Within ${f} ft`, (st.feet ?? 5) === f));
export const whoOptions = (st) => [opt('any', 'Any creature', st.who !== 'foes'), opt('foes', 'Only those not on your side', st.who === 'foes')];
export const typeOptions = (st) => CREATURE_TYPES.map((t) => opt(t, t.replace(/^./, (c) => c.toUpperCase()), (st.types ?? []).includes(t)));
export const toggleType = (list, v) => (list.includes(v) ? list.filter((x) => x !== v) : [...list, v]);
// The spells a Spell Glyph could hold: known, level 1 to 3 and no higher than the slot, aimed at a creature or an area. [{ id, name, level }]
export function storable(e, spells, slot) {
  return (e?.spells ?? []).map((id) => spells[id]).filter((sp) => sp && sp.level >= 1 && sp.level <= 3 && sp.level <= slot && !sp.def?.target?.self && (sp.def?.target?.creature || sp.def?.target?.area))
    .map((sp) => ({ id: sp.id, name: sp.name, level: sp.level })).sort((a, b) => a.level - b.level || (a.name < b.name ? -1 : 1));
}
export const storedOptions = (list, now) => [opt('none', 'No spell stored', !now), ...list.map((s) => opt(s.id, s.name, now === s.id, `level ${s.level}`))];
// The slots the stored spell may be cast with: its level up to 9 that the creature still has (the glyph's own slot is spent first).
export function storedSlots(e, level, slot) {
  const out = [];
  for (let l = level; l <= 9; l++) if ((e?.slots?.[l] ?? 0) - (l === slot ? 1 : 0) > 0) out.push(l);
  return out;
}
export const storedSlotOptions = (levels, now) => levels.map((l) => opt(String(l), `Level ${l} slot`, now === l));

// The six effects of Symbol as the sheet's choice: each says what a failed save does. Only the names the engine's `choice` takes.
export const symbolOptions = (now) => SYMBOLS.map((v) => opt(v, v.replace(/^./, (c) => c.toUpperCase()), v === now, SYMBOL_FACTS[v]));
