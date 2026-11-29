// Teleportation Circle from the spell sheet (issue #967, spec C4 "Client" in docs/specs/rules-expansion.md). Pure: plain data in, plain data out; it decides no rule.
// The cast takes `node` and `entry` (the circle whose sigil the caster knows), `at` (the first cell of the portal) and `cells` (up to six more, each touching the first), as engine/crossing.js `planPortal`
// reads them. The engine is the one that refuses; the preview here is its own answer to the cast on a copy of the state (`portalPreview`), shown in its words.
//
// The list of circles is the caster's own: a player's view carries it as `atlas.sigils[creature id]` (`[{ node, entry, sigil }]`, in the ids the player was given, only for places and circles
// the table knows), a DM's or a solo game's state as `world.sigils[creature id]` (`[{ node, entry }]`, the pack's own ids). Both are named the same way: the place's name and the circle's name.
// The sigil's runes are not shown, nor anything about the far place that the table has not been sent.
import { glyphTap, glyphMost, glyphPreview } from './glyphaim.js';

// The spell opens a portal (its entry has a `portal` step).
export const isPortalSpell = (sp) => (sp?.def?.effects ?? []).some((st) => st && typeof st === 'object' && 'portal' in st);
export const portalMost = glyphMost;

// The cells after a tap on `hex`: as a glyph's (the first is the cell, a touching cell is added or taken off, the first clears), in a portal's words.
export function portalTap(cells, hex, G) {
  const r = glyphTap(cells, hex, G);
  return r.why ? { cells: r.cells, why: r.why.replace(/\bglyph\b/g, 'portal') } : r;
}

const rec = (x) => !!x && typeof x === 'object' && !Array.isArray(x);
const nameOf = (n, fallback) => (typeof n === 'string' && n ? n : fallback);

// The circles creature `id` knows the sigil of: [{ node, entry, place, circle, here }], in the order they were learned. `here` is true for a circle in the place the table is in (the engine refuses it).
export function portalDests(S, id) {
  if (!S || typeof id !== 'string') return [];
  const atlas = S.atlas, world = S.world;
  if (rec(atlas)) {
    const list = Array.isArray(atlas.sigils?.[id]) ? atlas.sigils[id] : [];
    return list.flatMap((g) => {
      const n = atlas.nodes?.[g?.node];
      if (!rec(n) || typeof g.entry !== 'string') return [];
      const en = (Array.isArray(n.entries) ? n.entries : []).find((x) => x?.id === g.entry);
      return [{ node: g.node, entry: g.entry, place: nameOf(n.name, 'A place'), circle: nameOf(en?.name, 'A circle'), here: g.node === atlas.here }];
    });
  }
  if (rec(world) && Array.isArray(world.sigils?.[id])) {
    return world.sigils[id].flatMap((g) => {
      const n = world.nodes?.[g?.node], en = (Array.isArray(n?.entries) ? n.entries : []).find((x) => x?.id === g?.entry);
      if (!rec(n) || !en || typeof en.sigil !== 'string') return [];
      return [{ node: g.node, entry: g.entry, place: nameOf(n.name, g.node), circle: nameOf(en.name, g.entry), here: g.node === S.place }];
    });
  }
  return [];
}
const same = (d, x) => !!d && !!x && d.node === x.node && d.entry === x.entry;
// The circle the cast names: the one chosen if it is on the list and not in this place, else the only one there is, else null.
export function portalDest(list, chosen) {
  const ok = list.filter((d) => !d.here);
  return ok.find((d) => same(d, chosen)) ?? (ok.length === 1 ? ok[0] : null);
}

// The cast's own fields, or null when no circle or no cell is chosen yet.
export function portalArgs(dest, cells) {
  if (!dest || !cells?.length) return null;
  const out = { node: dest.node, entry: dest.entry, at: { q: cells[0].q, r: cells[0].r } };
  if (cells.length > 1) out.cells = cells.slice(1).map((c) => ({ q: c.q, r: c.r }));
  return out;
}

// The engine's answer to the cast on a copy: { ok: true, told }, { ok: false, why } or { ok: null }. A player's view holds no world, so the copy would refuse for that and say nothing true: then
// nothing is judged here, and the table's own refusal is shown when the cast is sent.
export function portalPreview(S, action, run) {
  if (!S?.world) return { ok: null };
  return glyphPreview(S, action, run);
}

const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
// The hint bar's words.
export function portalWords(name, list, dest, cells, pv) {
  if (!list.length) return `${name}: nobody here knows the sigil of a circle yet. The DM gives it, or it is learned by studying the circle`;
  if (!list.some((d) => !d.here)) return `${name}: the only circle known is in this place. ${name} opens a portal to a circle in another place`;
  if (!dest) return `${name}: choose which circle it opens to (the sheet lists them)`;
  const to = `${dest.circle}, ${dest.place}`;
  if (pv?.ok === false && pv.why) return `${name} to ${to}: ${pv.why}`;
  const n = cells?.length ?? 0;
  if (!n) return `${name} to ${to}: tap the cell to draw it on (within 10 ft)`;
  return `${name} to ${to}: ${plural(n, 'cell')}. Tap a touching cell to add it or take it off, then the die`;
}

// The sheet's choice of circle (confirm.js option shape): the place and the circle, by name. A circle in this place cannot be named (the engine says so), and says why.
export const destOptions = (list, dest) => list.map((d, i) => ({ value: String(i), label: `${d.circle}, ${d.place}`, sub: '', on: same(d, dest), why: d.here ? 'That circle is in this place: pick one in another place.' : '' }));

// A line for the tracker when the party is split across places: "2 of the party are at The Keep" (a player's view: the atlas's markers; a DM's state: the parked places). Null when nobody is away.
export function splitLine(S) {
  if (!S) return null;
  const away = new Map();
  if (rec(S.atlas)) {
    const here = S.atlas.here;
    for (const m of Array.isArray(S.atlas.markers) ? S.atlas.markers : []) {
      if (!m || typeof m.node !== 'string' || m.node === here || !Array.isArray(m.ids)) continue;
      away.set(m.node, (away.get(m.node) ?? 0) + m.ids.length);
    }
    const names = [...away].map(([node, n]) => ({ n, name: nameOf(S.atlas.nodes?.[node]?.name, 'another place') }));
    return lineOf(names);
  }
  if (rec(S.parked)) {
    const names = [];
    for (const [id, p] of Object.entries(S.parked)) {
      const n = Object.values(p?.entities ?? {}).filter((e) => e?.side === 'party' && !e.dead).length;
      if (n) names.push({ n, name: nameOf(S.world?.nodes?.[id]?.name, nameOf(p?.map?.name, 'another place')) });
    }
    return lineOf(names);
  }
  return null;
}
function lineOf(list) {
  if (!list.length) return null;
  return list.map(({ n, name }) => `${n} of the party ${n === 1 ? 'is' : 'are'} at ${name}`).join('; ');
}
