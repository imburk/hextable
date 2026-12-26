// Teleportation Circle from the spell sheet (issue #967, spec C4 "Client" in docs/specs/rules-expansion.md). Pure: plain data in, plain data out; it decides no rule.
// The cast takes `node` and `entry` (the circle whose sigil the caster knows), `at` (the first cell of the portal) and `cells` (up to six more, each touching the first), as engine/crossing.js `planPortal`
// reads them. The engine is the one that refuses; the preview here is its own answer to the cast on a copy of the state (`portalPreview`), shown in its words.
//
// The list of circles is the caster's own: a player's view carries it as `atlas.sigils[creature id]` (`[{ node, entry, sigil }]`, in the ids the player was given, only for places and circles
// the table knows), a DM's or a solo game's state as `world.sigils[creature id]` (`[{ node, entry }]`, the pack's own ids). Both are named the same way: the place's name and the circle's name.
// The sigil's runes are not shown, nor anything about the far place that the table has not been sent.
import { glyphTap, glyphMost, glyphPreview } from './glyphaim.js';
import { isBattle } from './shared/places.js';
import { FT, nearObject, objectName, objectShown } from './shared/engine.js';
import { apart } from './shared/space.js';

// The spell opens a portal (its entry has a `portal` step).
export const isPortalSpell = (sp) => (sp?.def?.effects ?? []).some((st) => st && typeof st === 'object' && 'portal' in st);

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

// ---------- studying a circle (issue #974; engine/travel.js `study`) ----------
// The circles creature `e` could study now: [{ object, name }]. A circle is an object of the `teleportation-circle` definition within 5 feet of `e`. The engine is the one that refuses: `dry` is its answer to the
// `study` on a copy ('' if it would take it, else its words; app.js `dry`). A DM's or a solo game's state holds the world, so the answer is the whole one. A player's view holds none, and the copy answers "This table has no world."
// to a study that is otherwise allowed (every refusal that comes before that one, such as a fight or a creature that is down, is its own words): then the circle is offered only while the place has a circle `e` does not yet
// know (the atlas lists those the party has seen), and the table's own refusal is shown if the circle has no sigil to learn.
export const NO_WORLD = 'This table has no world.';
export function studyOffers(S, e, dry) {
  if (!S?.map || !e?.pos || S.encounter || typeof dry !== 'function') return [];
  const out = [];
  for (const o of S.map.objects ?? []) {
    if (o?.def !== 'teleportation-circle' || !objectShown(S.map, o) || !nearObject(S, e, o)) continue;
    const why = dry({ type: 'study', actor: e.id, object: o.id });
    if (why && !(why === NO_WORLD && !S.world && unknownHere(S, e.id))) continue;
    out.push({ object: o.id, name: objectName(o) });
  }
  return out;
}
// A player's view: the place has a circle entry (the atlas lists the ones the party has seen) that `id` does not know the sigil of.
function unknownHere(S, id) {
  const a = S.atlas;
  if (!rec(a) || typeof a.here !== 'string') return false;
  const known = (Array.isArray(a.sigils?.[id]) ? a.sigils[id] : []).filter((g) => g?.node === a.here).map((g) => g.entry);
  return (Array.isArray(a.nodes?.[a.here]?.entries) ? a.nodes[a.here].entries : []).some((en) => en?.kind === 'circle' && !known.includes(en.id));
}
// The button's row (actionpanel.js row shape).
export const studyRow = (e, o) => ({ id: `study:${o.object}`, kind: 'send', label: 'Study the circle (1 minute)', sub: `${o.name} \u00b7 learn its sigil, so a Teleportation Circle can open to it`, why: '', send: { type: 'study', actor: e.id, object: o.object } });

// ---------- the DM's sigil (issue #974; the DM's `sigil { who, node, entry, take? }`) ----------
// What the DM may give or take for creature `id`: every permanent circle of the world (an entry of kind `circle` with a sigil, of a place with a map), by place and circle name, the ones it knows first.
// [{ node, entry, place, circle, has, why, send }]: `has` says the creature knows it (the button takes it away), `why` is the engine's refusal on a copy (`dry`, as for studying), '' if it would take it.
// The state is the DM's or a solo game's (it holds the world); a player's view holds none, and there is nothing to list. The runes are not shown.
export function sigilPanel(S, id, dry) {
  const w = S?.world;
  if (!rec(w?.nodes) || typeof id !== 'string' || typeof dry !== 'function') return [];
  const has = new Set((Array.isArray(w.sigils?.[id]) ? w.sigils[id] : []).filter((g) => g && typeof g.node === 'string').map((g) => `${g.node}\u0000${g.entry}`));
  const out = [];
  for (const [node, n] of Object.entries(w.nodes)) {
    if (!isBattle(n)) continue;
    for (const en of Array.isArray(n.entries) ? n.entries : []) {
      if (en?.kind !== 'circle' || typeof en.sigil !== 'string' || typeof en.id !== 'string') continue;
      const known = has.has(`${node}\u0000${en.id}`), send = { type: 'sigil', who: id, node, entry: en.id, ...(known ? { take: true } : {}) };
      out.push({ node, entry: en.id, place: nameOf(n.name, node), circle: nameOf(en.name, en.id), has: known, why: dry(send), send });
    }
  }
  return [...out.filter((x) => x.has), ...out.filter((x) => !x.has)];
}

// ---------- the pack's warnings (issue #974; worldpack.js `loadWorld`) ----------
// What the DM is told when a world pack is loaded and the linter noticed something odd (it does not stop the pack): one line for a toast, or null when there is nothing to say. The words are the linter's.
export function worldWarningText(msg) {
  const list = Array.isArray(msg?.warnings) ? msg.warnings.filter((w) => typeof w === 'string' && w) : [];
  if (!list.length) return null;
  return `The world pack loaded, with ${list.length === 1 ? 'a warning' : `${list.length} warnings`}: ${list.slice(0, 3).join(' ')}${list.length > 3 ? ` (and ${list.length - 3} more)` : ''}`;
}

// ---------- Teleport to a place of the world, and Word of Recall (issue #2207; engine/teleports.js) ----------
// Pure, as the rest: what the cast may name is what the screen holds (a player's atlas, the DM's world); the engine is the one that refuses.
// 'teleport' or 'recall' for a spell the engine takes across the world, where the map in play is a place of one; else null, and the spell is aimed as it was.
export function farKind(S, sp) {
  const here = rec(S?.atlas) ? S.atlas.here && S.atlas.nodes?.[S.atlas.here] : rec(S?.world) && typeof S.place === 'string' ? S.world.nodes?.[S.place] : null;
  return !here ? null : sp?.recall ? 'recall' : sp?.teleport?.node ? 'teleport' : null;
}
// The places a Teleport may name: [{ value, node, entry?, label }], every one the viewer knows but the one they are at, each battle map with its entries after it.
export function farDests(S) {
  const atlas = rec(S?.atlas) ? S.atlas : null, nodes = atlas?.nodes ?? S?.world?.nodes ?? {}, here = atlas ? atlas.here : S?.place, out = [];
  for (const [id, n] of Object.entries(nodes)) {
    if (!rec(n) || id === here || n.site) continue;
    const place = nameOf(n.name, id);
    out.push({ value: id, node: id, label: place });
    for (const en of Array.isArray(n.entries) ? n.entries : []) if (typeof en?.id === 'string') out.push({ value: `${id}/${en.id}`, node: id, entry: en.id, label: `${nameOf(en.name, 'An entry')}, ${place}` });
  }
  return out;
}
export const farOptions = (list, now) => [{ value: 'map', label: 'A space on this map', sub: '', on: !now, why: '' }, ...list.map((d) => ({ value: d.value, label: d.label, sub: '', on: d.value === now, why: '' }))];
export const recallOptions = (make) => [{ value: 'home', label: 'Go to the sanctuary', sub: 'with none made yet, nothing happens', on: !make, why: '' }, { value: 'make', label: 'Make this place the sanctuary', sub: 'the slot is spent', on: !!make, why: '' }];
// Who could come: [{ id, name }], the party's side (and what is bonded to the caster) up and within reach.
export function farWho(S, e, bring) {
  if (!e || !bring) return [];
  return Object.values(S.entities).filter((c) => c.id !== e.id && !c.dead && c.hp > 0 && (c.side === 'party' || c.side === e.side || c.bond?.to === e.id) && (S.map?.holding || apart(S, e, c) * FT <= bring.within)).map((c) => ({ id: c.id, name: c.name }));
}
// Those who go: the ones picked, or, until anyone is, everyone who could (the first `count`).
export const farPicked = (who, picked, count) => (Array.isArray(picked) ? picked.filter((id) => who.some((c) => c.id === id)) : who.slice(0, count).map((c) => c.id));
// `row`: the DM's word for this one casting (the cast's `choice`), or null for what the table has kept.
export const farArgs = (kind, dest, picked, make, row = null) => (kind === 'recall' ? (make ? { designate: true } : { ...(picked.length ? { targets: picked } : {}) }) : { node: dest.node, ...(dest.entry ? { entry: dest.entry } : {}), ...(row ? { choice: row } : {}), ...(picked.length ? { targets: picked } : {}) });
// The DM's choice of how well the caster knows the place: as the table has it (what each knows is kept by the engine), or a row of the outcome table for this casting.
export const rowOptions = (rows, now, label) => [{ value: 'kept', label: 'As the table has it', sub: '', on: !rows.includes(now), why: '' }, ...rows.map((r) => ({ value: r, label: label(r), sub: '', on: r === now, why: '' }))];
export function worldWords(name, kind, dest, names, make, why) {
  if (why) return `${name}: ${why}`;
  if (kind === 'recall' && make) return `${name}: this place becomes the sanctuary. Tap the die`;
  return `${name} to ${kind === 'recall' ? 'the sanctuary' : dest.label}${names.length ? ` with ${names.join(', ')}` : ', alone'} (the sheet says who goes). Tap the die`;
}
// What the last-thing line (lastline.js) is told of an arrival at a place, and of what a Teleport or a Word of Recall came to: those lines come after "casts Teleport", and are the newer news of whoever went. Any other event as it is.
export const farNews = (ev) => (ev?.type === 'arrived' || ev?.type === 'jumped' || (ev?.type === 'note' && ev.why === 'teleport') ? { ...ev, type: 'std' } : ev);
