// Aiming a wall and rolling a sphere (issue #795, DEBT W46). Pure: plain data in, plain data out; it decides no rule.
// A wall is a spell whose area is a placed Line (Wall of Fire, Wall of Thorns, Blade Barrier). The first tap puts it down; a second, on another space, names the space
// it runs toward (`toward` in the `cast`); the same space again casts. The preview is the engine's own `areaHexes(S, e, sp, aim, toward)`, called by the screen.
// A sphere that can roll (Flaming Sphere, `zone.move`) is rolled with `moveZone`: one tap on its control in the Bonus tab, one tap on the map.
import { SPELLS } from './shared/content/index.js';
import { key as cellKey } from './shared/grid.js';
import { speedOf } from './shared/modifiers.js';
import { CHOICES } from './shared/content/schema.js';

export const isWall = (sp) => !!sp?.area?.placed;
const same = (a, b) => !!a && !!b && cellKey(a) === cellKey(b);

// What a tap does while a wall is being aimed. `st` is { aim, toward }; returns { aim, toward, cast }.
// Nothing placed: the tap places it. On the placed spot: casts across (the default), or, if a direction was named, drops that direction (skip). On a space already named: casts that way.
// Anywhere else: names the way it runs.
export function wallTap(st, hex) {
  if (!st.aim) return { aim: hex, toward: null, cast: false };
  if (same(hex, st.aim)) return { aim: st.aim, toward: null, cast: !st.toward };
  if (st.toward && same(hex, st.toward)) return { aim: st.aim, toward: st.toward, cast: true };
  return { aim: st.aim, toward: { q: hex.q, r: hex.r }, cast: false };
}
// The direction to preview and send: the one chosen, else the one a mouse hovers over; never the spot itself.
export const wallToward = (st) => { const t = st.toward ?? st.hoverTo ?? null; return t && !same(t, st.aim) ? { q: t.q, r: t.r } : null; };
// What the cast carries: `toward` only when one was named.
export const towardArg = (st) => { const t = st.toward && !same(st.toward, st.aim) ? st.toward : null; return t ? { toward: { q: t.q, r: t.r } } : {}; };
export const wallWords = (name, st, caught) => {
  const hit = `${name} catches ${caught.length ? caught.join(', ') : 'nobody'}`;
  return st.toward ? `${hit}. Tap that space again to cast, tap the wall's spot to go straight across, or another space to turn it`
    : `${hit}. Tap another space for the way it runs, or this spot again to cast it straight across`;
};

// ---------- Walls the caster shapes (issue #1107, engine #1105) ----------
// Wind Wall (`area.path`): the player draws the wall, a tap on each cell, each beside the last; the cast carries `path`. Wall of Thorns and Wall of Fire (`area.ring`): a toggle, Straight or Ring; in Ring the
// preview is the cells at the ring's radius round the aimed space and the cast carries `ring: true`. Pure: it decides no rule; the engine refuses a bad path or ring in its own words (the screen asks it on a copy).
export const isPathWall = (sp) => !!sp?.area?.placed && sp.area.path === true;
export const hasRing = (sp) => !!sp?.area?.placed && !!sp.area.ring;
export const pathMost = (sp) => Math.floor((sp?.area?.size ?? 5) / 5);
export const isRing = (sp, mode) => hasRing(sp) && mode?.shape === 'ring';
// The path after a tap on `hex`: the first cell starts it; the last cell again takes it off; a cell beside the last adds it; any other changes nothing and says why.
export function pathTap(path, hex, G, most) {
  const at = (a, b) => cellKey(a) === cellKey(b);
  if (!path.length) return { path: [{ q: hex.q, r: hex.r }], why: '' };
  const last = path[path.length - 1];
  if (at(last, hex)) return { path: path.slice(0, -1), why: '' };
  if (path.some((c) => at(c, hex))) return { path, why: 'The wall cannot use a space twice. Tap the last space to take it off.' };
  if (G.dist(last, hex) !== 1) return { path, why: 'Tap a space next to the last one, or the last one to take it off.' };
  if (path.length >= most) return { path, why: `${most} spaces is the most. Tap the last space to take one off, or cast it.` };
  return { path: [...path, { q: hex.q, r: hex.r }], why: '' };
}
// The cells of a ring round `aim`, `size` feet across (the engine's own: the cells at distance size / 10), as hexes.
export const ringCells = (aim, size, G) => { const n = size / 10; return aim ? G.range(aim, n).filter((c) => G.dist(aim, c) === n).map((c) => ({ q: c.q, r: c.r })) : []; };
// What the cast carries for a shaped wall, or null when the aim is not made yet ({} for a plain straight wall).
export function shapeArgs(sp, mode) {
  if (isPathWall(sp)) return (mode.path ?? []).length ? { path: mode.path.map((c) => ({ q: c.q, r: c.r })) } : null;
  if (isRing(sp, mode)) return mode.aim ? { hex: { q: mode.aim.q, r: mode.aim.r }, ring: true } : null;
  return {};
}
export function pathWords(name, n, most, why = '') {
  if (why) return `${name}: ${why}`;
  if (!n) return `${name}: tap the first space of the wall (up to ${most} spaces, each beside the last)`;
  return `${name}: ${n} of ${most} spaces. Tap the next space beside the last, the last one to take it off, or the die to cast`;
}
export const ringWords = (name, caught) => `${name} as a ring catches ${caught.length ? caught.join(', ') : 'nobody'}. Tap the middle of the ring, then it again to cast`;
export const shapeOptions = (sp, mode) => [{ value: 'straight', label: 'Straight wall (two taps)', sub: '', on: !isRing(sp, mode), why: '' }, { value: 'ring', label: `Ring (${sp.area.ring.size} ft across)`, sub: '', on: isRing(sp, mode), why: '' }];

// ---------- Wall of Stone (issue #947, spec C2): a chain of panels ----------
// The cast takes `panels` (up to 10 of { a: [x, y], b: [x, y] } in feet), or `hex` + `toward` for a straight wall (the tap pair above), plus `thick: false` (the thin form) and `side: 'far'`.
// The chain mode: tap an end, then each next end; each panel runs from the last end toward the tapped hex, snapped to the panel's length, so each touches the one before. Pure: it decides no rule;
// the preview is the engine's own answer to the cast on a copy of the state (`stonePreview`), and its refusal is shown in its own words.
export const isStone = (sp) => (sp?.def?.effects ?? []).some((st) => st && typeof st === 'object' && 'wall' in st);
export const stoneMost = (sp) => (sp?.def?.effects ?? []).find((st) => st && typeof st === 'object' && 'wall' in st)?.wall?.panels ?? 10;
export const PANEL_FT = { thick: 10, thin: 20 };
export const panelFeet = (st) => (st.thick === false ? PANEL_FT.thin : PANEL_FT.thick);
const r3 = (n) => Math.round(n * 1000) / 1000;
// The chain after a tap on `hex`. `chain` is the list of ends in feet. The first tap is an end (the centre of the hex); a tap on the cell the last end is in takes that end back off;
// any other adds the next end `feet` from the last toward the hex. `why` says why a tap changed nothing.
export function chainTap(chain, hex, feet, G, most = 10) {
  const c = G.center(hex);
  if (!chain.length) return { chain: [[r3(c[0]), r3(c[1])]], why: '' };
  const last = chain[chain.length - 1];
  if (same(G.cell(last[0], last[1]), hex)) return { chain: chain.slice(0, -1), why: '' };
  if (chain.length - 1 >= most) return { chain, why: `${most} panels is all it lays. Tap the last end to take one off, or cast it` };
  const dx = c[0] - last[0], dy = c[1] - last[1], len = Math.hypot(dx, dy);
  if (!(len > 0)) return { chain, why: 'Tap a space away from the last end.' };
  return { chain: [...chain, [r3(last[0] + (dx / len) * feet), r3(last[1] + (dy / len) * feet)]], why: '' };
}
export const chainPanels = (chain) => chain.slice(1).map((b, i) => ({ a: [chain[i][0], chain[i][1]], b: [b[0], b[1]] }));
// The cast's own fields, or null when there is nothing to cast yet. `st` is { laying: 'straight' | 'chain', chain, aim, toward, thick, side }; default fields (thick, near) are left off.
export function stoneArgs(st) {
  const base = { ...(st.thick === false ? { thick: false } : {}), ...(st.side === 'far' ? { side: 'far' } : {}) };
  if (st.laying === 'chain') return (st.chain ?? []).length >= 2 ? { ...base, panels: chainPanels(st.chain) } : null;
  return st.aim ? { ...base, hex: { q: st.aim.q, r: st.aim.r }, ...towardArg(st) } : null;
}
// The cells a list of panels runs through, as "q,r" keys (to light them).
export function panelKeys(panels, G) {
  const out = new Set();
  for (const p of panels) {
    const n = Math.max(1, Math.ceil(Math.hypot(p.b[0] - p.a[0], p.b[1] - p.a[1])));
    for (let i = 0; i <= n; i++) { const h = G.cell(p.a[0] + ((p.b[0] - p.a[0]) * i) / n, p.a[1] + ((p.b[1] - p.a[1]) * i) / n); out.add(cellKey(h)); }
  }
  return [...out];
}
// The engine's answer to the cast on a copy of the state: { ok: true, panels, moved: [{ id, from, to }], told } (the walls it would raise, the creatures it pushes, what it hands the DM),
// { ok: false, why } (its refusal, in its words), or { ok: null } when the copy cannot be run (a player's view holds no dice): then no answer is shown and the engine decides on the cast.
// `run(copy, action)` is `apply` with the viewer's role.
export function stonePreview(S, action, run) {
  if (!S || !action) return { ok: null };
  let copy, r;
  try { copy = structuredClone({ ...S, timeline: [] }); r = run(copy, action); } catch { return { ok: null }; }
  if (!r?.ok) return { ok: false, why: String(r?.error ?? '') };
  const had = new Set((S.map?.walls ?? []).map((w) => w.id));
  const panels = (copy.map?.walls ?? []).filter((w) => w.from && !had.has(w.id)).map((w) => ({ a: [...w.a], b: [...w.b] }));
  const moved = Object.values(copy.entities ?? {}).filter((x) => S.entities[x.id] && x.pos && S.entities[x.id].pos && (x.pos.q !== S.entities[x.id].pos.q || x.pos.r !== S.entities[x.id].pos.r)).map((x) => ({ id: x.id, from: { ...S.entities[x.id].pos }, to: { ...x.pos } }));
  const told = (r.events ?? []).filter((e) => e.type === 'manual' && e.partial).map((e) => String(e.text ?? ''));
  return { ok: true, panels, moved, told };
}
// The aim bar's words. `names(id)` gives a creature's name.
export function panelWords(name, st, pv, names = (id) => id, most = 10) {
  const feet = panelFeet(st), n = st.laying === 'chain' ? Math.max(0, (st.chain ?? []).length - 1) : 0;
  if (pv?.ok === false && pv.why) return `${name}: ${pv.why}`;
  const push = pv?.ok && pv.moved.length ? ` It moves ${pv.moved.map((m) => names(m.id)).join(', ')} to the ${st.side === 'far' ? 'far' : 'near'} side.` : pv?.ok ? ' It moves nobody.' : '';
  if (st.laying === 'chain') {
    if (!(st.chain ?? []).length) return `${name}: tap where the first panel starts (each panel is ${feet} ft, up to ${most})`;
    if (n === 0) return `${name}: tap the far end of the first panel (${feet} ft)`;
    return `${name}: ${n} panel${n === 1 ? '' : 's'} (${n * feet} ft).${push} Tap the next end, the last end to take it off, or the die to cast`;
  }
  return st.aim ? `${name}: ${st.toward ? 'tap that space again to cast, or another to turn it' : 'tap another space for the way it runs, or this spot again to cast it straight across'}.${push}` : `${name}: tap the middle of the wall`;
}

// A lasting zone of the creature's that can be rolled: [{ id, name, feet, pack }]. The view does not send a zone's shape, so it is read from the spell's own entry.
// `pack` (Conjure Animals, `zone.with: 'move'`): not rolled with a Bonus Action but moved when its caster moves (the Move tab).
export function rollers(S, e) {
  const out = [];
  for (const fx of S?.effects ?? []) {
    const z = fx.source === e?.id ? SPELLS[fx.spell]?.def?.zone : null;
    if (z?.move) out.push({ id: fx.id, name: fx.name, feet: z.move, ...(z.with === 'move' ? { pack: true } : {}) });
  }
  return out;
}
export const rollMode = (r) => ({ kind: 'roll', effect: r.id, name: r.name, ...(r.pack ? { pack: true } : {}) });
export const rollWords = (name, feet, pack = false) => (pack ? `${name}: tap the new space within ${feet} ft` : `${name}: tap the space it rolls to (up to ${feet} ft)`);
export const rollAct = (actor, mode, to) => ({ type: 'moveZone', actor, to: { q: to.q, r: to.r }, effect: mode.effect });
// Whether a pack's caster has moved this turn, so the Move tab offers the pack (the engine's own rule, engine/casting.js `movePack`): in a fight, on its own turn, with 5 ft or more of its movement spent;
// outside a fight the distance is the only limit. The engine still has the last word (and its refusal is shown as it is).
export function packReady(S, e) {
  const enc = S?.encounter;
  if (!enc?.budget || !(enc.order ?? []).some((o) => o.id === e?.id)) return true;
  if (enc.order[enc.turn]?.id !== e.id) return false;
  return speedOf(S, e) * (1 + (enc.budget.dashes | 0)) - enc.budget.move >= 5;
}

// Magic Circle (the cast's `choice` is a list of kinds, `reverse` a toggle). The sheet keeps both on the armed mode.
export const isWard = (sp) => sp?.def?.choice?.of === 'ward';
export const wardKinds = (sp) => (isWard(sp) ? sp.def.choice.from ?? CHOICES.ward : null);
export const wardToggle = (list, v) => (list.includes(v) ? list.filter((x) => x !== v) : [...list, v]);
// What the cast carries: the kinds in the table's order, and `reverse` only when it is on.
export const wardArg = (sp, mode) => { const all = wardKinds(sp) ?? [], on = (mode.wards ?? []).filter((v) => all.includes(v)); return { choice: all.filter((v) => on.includes(v)), ...(mode.reverse ? { reverse: true } : {}) }; };
export const wardWords = (sp, mode) => (wardArg(sp, mode).choice.length ? null : `${sp.name}: choose at least one kind of creature, then tap the die`);
export const wardOptions = (kinds, on) => kinds.map((v) => ({ value: v, label: v.replace(/^./, (c) => c.toUpperCase()), sub: '', on: on.includes(v), why: '' }));
export const reverseOptions = (on) => [{ value: 'reverse', label: 'Reverse it (trap them inside)', sub: '', on: !!on, why: '' }];
