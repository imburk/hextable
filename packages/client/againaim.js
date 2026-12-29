// A spell's later action (`again`, docs/specs/rules-expansion.md "A spell's later action"; client: docs/specs/table-ui.md "Doing a spell again").
// Call Lightning, Sunbeam and Heat Metal give their caster an action for as long as the spell lasts. The control is a row, "<Spell> again", in the Action or the Bonus tab, offered from
// what the state holds: a running effect whose `source` is the creature, and the spell's `again` in the content. The engine has the last word (`{ type: 'again', actor, effect, ...aim }`).
// This file is pure: the page's aim (the cast's own area highlight and target pick) is app.js's, and takes `mode.again`.
import { SPELLS } from './shared/content/index.js';
import { CHOICES } from './shared/content/schema.js';
import { blocked, areaHexes, living, unblocked, FT } from './shared/engine.js';
import { laterOf, stepKind } from './shared/effects.js';
import { gridOf, key as cellKey } from './shared/grid.js';
import { landing, hasColumn, unseenAt } from './shared/space.js';
import { lampStep } from './lampaim.js';

// #1019: a spell whose cast only opens its later action (`again.open`). The cast names nothing (the engine reads no aim), so the Cast group sends it at once, with the slot choice
// as for a spell on its caster; the spell's own `target` is the later action's, which the row aims.
// #1034: a later action with an aim of its own (`again: { target, range, effects }`, #1021) is aimed by that target and range, not the spell's. `laterSpell` is its profile (the spell's id and name, the
// later action's aim, area, range and steps), or null for a spell whose later action runs the cast's own steps. `aimSpell(sp, again)` is what the aim code reads: the later action's when it is aimed.
// #1121: a spell's second later action (`again.other`, #1119: Dispel Evil and Good's Break Enchantment) is a record of its own, made as the engine's `otherOf` (casting.js) makes it, and kept by the
// object it came from so `laterOf` finds it again. `other` (false for the first form) picks it.
const OTHER = new WeakMap();
const otherDef = (def) => { const g = def.again; if (!OTHER.has(g.other)) OTHER.set(g.other, { ...def, again: { time: g.time, ...g.other } }); return OTHER.get(g.other); };
export const hasOther = (sp) => !!sp?.def?.again?.other && typeof sp.def.again.other === 'object';
export const laterSpell = (sp, other = false) => (other ? (hasOther(sp) && sp.def.again.other.target ? laterOf(otherDef(sp.def)) : null) : sp?.def?.again?.target ? laterOf(sp.def) : null);
export const aimSpell = (sp, again = false, other = false) => (again ? laterSpell(sp, other) ?? sp : sp);
export const isOpen = (sp) => !!sp?.def?.again?.open;
// Is there nothing to aim when this spell is cast (`again`: the mode is its later action's, not the cast's)?
export const castsUnaimed = (sp, again = false, other = false) => { if (lampStep(sp)) return false; const a = aimSpell(sp, again, other); return !!a && (a.aim === 'self' || a.aim === 'none' || (isOpen(sp) && !again)); };

// How the later action is aimed: 'same' (the creatures the cast first caught: one tap sends it), 'self' (nothing to aim: one tap sends it), 'new' (the cast's own aim: an area or creatures;
// an open spell's too) or 'move' (#1019: a zone's area is put somewhere else, `again.move` feet from where it is).
export function againAim(sp, other = false) {
  const again = sp?.def?.again;
  if (!again) return null;
  if (other) { const own = laterSpell(sp, true); return own ? (own.aim === 'area' || own.aim === 'creature' ? 'new' : 'self') : null; }
  if (again.lights) return 'lights';       // #2295: Dancing Lights: taps say where the lights go
  if (again.move) return 'move';
  if (again.turn === true || again.direct === true) return 'direction';       // #1689: Gust of Wind's turn and Compulsion's direction: one tap on a space, the way from the caster to it
  const own = laterSpell(sp);
  if (own) return own.aim === 'area' || own.aim === 'creature' ? 'new' : 'self';       // #1034: the later action's own aim (the engine ignores `aim: 'same'` beside it)
  if (again.aim === 'same') return 'same';
  return sp.aim === 'self' || sp.aim === 'none' ? 'self' : 'new';
}
// #1121: what a form of a later action does, in a few words, from its first step by kind (a save is read through its `onFail`): a send home, an end of enchantments, else the profile's own short words.
// Only used to tell the two forms of a spell apart; never special-cased by spell.
export function formWords(sp, other = false) {
  const own = laterSpell(sp, other);
  let step = (own ? (other ? sp.def.again.other : sp.def.again).effects : sp?.def?.effects)?.[0];
  for (let i = 0; i < 3 && step && stepKind(step) === 'save' && Array.isArray(step.onFail) && step.onFail.length; i++) step = step.onFail[0];
  const kind = step ? stepKind(step) : null;
  if (kind === 'banish') return step.forever ? 'send home' : 'banish';
  if (kind === 'cure') return step.cure.includes('outsiderEnchantments') ? 'free from enchantment' : 'end a condition';
  return (kind && own?.short) || (other ? 'second form' : 'first form');
}
// The later actions `e` may take, one per running effect of its own whose spell has `again`: [{ effect, spell, name, time, aim }].
export function againOffers(S, e) {
  const out = [];
  if (!e) return out;
  for (const fx of S?.effects ?? []) {
    if (fx.source !== e.id) continue;
    const sp = SPELLS[fx.spell], aim = againAim(sp);
    if (aim === 'lights' && !fx.lamps) continue;
    if (aim === 'move' && !moveOf(S, fx.id)) continue;       // its area is not on the map the client holds (or it moves with a creature): nothing to move
    const two = hasOther(sp) && laterSpell(sp, true);          // #1121: two forms, two rows, each named by what it does
    if (aim) out.push({ effect: fx.id, spell: sp.id, name: sp.name, time: sp.def.again.time === 'bonus' ? 'bonus' : 'action', aim, ...(two ? { words: formWords(sp) } : {}) });
    if (two) out.push({ effect: fx.id, spell: sp.id, name: sp.name, time: sp.def.again.time === 'bonus' ? 'bonus' : 'action', aim: againAim(sp, true), other: true, words: formWords(sp, true) });
  }
  return out;
}
const WORDS = { same: 'no aim: one tap', self: 'no aim: one tap', new: 'tap the map', lights: 'tap the lights, then where they go', move: 'tap where the area moves to', direction: 'tap a space to name a direction' };
// The rows for the Action and Bonus tabs (`time` filters to one). `mode`: the page's mode, so the row that is being aimed shows armed.
export function againRows(S, e, { mode = null, time = null } = {}) {
  return againOffers(S, e).filter((o) => !time || o.time === time).map((o) => ({
    id: `again:${o.effect}${o.other ? ':other' : ''}`, kind: 'again', label: o.words ? `${o.name}: ${o.words}` : `${o.name} again`, sub: `Later action of ${o.name}${o.words ? ` (${o.words})` : ''} · ${WORDS[o.aim]}`, chip: o.time === 'bonus' ? 'Bonus' : 'Action', time: o.time,
    why: blocked(S, e, o.time) || '', armed: !!mode && mode.kind === 'spell' && mode.again === o.effect && !!mode.other === !!o.other, again: o,
  }));
}
// The action sent: the effect, and the cast's own aim fields (`hex`, `toward`, `target`, `targets`) when it is aimed at a new place or creatures.
export const againAct = (actor, effect, aim = {}, withChoice = false, other = false) => {
  const out = { type: 'again', actor, effect, ...(other ? { other: true } : {}) };
  for (const k of ['hex', 'toward', 'target', 'targets']) if (aim[k] !== undefined) out[k] = aim[k];
  if (withChoice && aim.choice) out.choice = aim.choice;       // #1052: only a spell that asks for one (`againChoice`) is sent it
  return out;
};
// #1052: a choice the cast made (Eyebite's effect) is made again with each later action: `choice` on the `again` action, from the cast's own list. Null for a later action with steps of its own, a mark that moves (`again.moves`: Hex keeps the ability chosen at the cast), a ward and a spell with none.
export const againChoice = (sp) => { const c = sp?.def?.choice; return c && !laterSpell(sp) && c.of !== 'ward' && sp.def.again?.moves !== true && !sp.def.again?.lights ? c.from ?? CHOICES[c.of] ?? null : null; };
// Why a later action may not be sent yet ('' if it may): it asks for a choice and none is made. The cast's picker starts on its first option; this one starts on none, so a sleeper is never put under the wrong spell by a tap.
export const againChoiceWhy = (sp, choice) => { const list = againChoice(sp); return list && !list.includes(choice) ? `Choose an option for ${sp.name} first.` : ''; };
// ---------- a zone's move (#1019; engine `againMove`, docs/specs/rules-expansion.md, the #1017 amendment) ----------
// What the move of a running zone is, from the state the client holds: { name, feet, from, area }, or null if it has no area that can be put elsewhere. `from` is the area's point now:
// the reach is counted from it, never from the caster.
export function moveOf(S, effect) {
  const fx = (S?.effects ?? []).find((x) => x.id === effect), sp = SPELLS[fx?.spell], feet = sp?.def?.again?.move, z = fx?.zone;
  if (!feet || !z?.origin || z.follows) return null;
  const area = z.area?.size ? z.area : sp.area;       // a player is not sent the size of a zone some of whose cells they are not sent: the spell's own area then
  return area ? { name: fx.name ?? sp.name, feet, from: z.origin, area } : null;
}
// How far a point is from where the area is, in feet, as the engine counts it (the grid's distance, no height).
export const moveFeet = (S, m, hex) => gridOf(S.map).dist(m.from, hex) * FT;
// The place the area would be laid out at: the surface found from the height the area is at now, or null where there is none.
export function moveSpot(S, m, hex) { const g = hex ? landing(S.map, hex, m.from.z) : null; return g ? { q: hex.q, r: hex.r, z: g.z } : null; }
// The cells the area would cover there (no range from the caster is asked).
export function moveHexes(S, e, m, hex) { const at = moveSpot(S, m, hex); return at ? areaHexes(S, e, { area: m.area, range: Infinity }, at) : []; }
const unseen = (S, m, h) => unseenAt(S.map, landing(S.map, h, m.from.z) ?? { q: h.q, r: h.r, z: m.from.z });
// Why the area cannot be moved to `hex` ('' if it can), in the engine's order. `player`: someone who is not the DM may put it only where the party has seen, the point and every cell.
export function moveWhy(S, e, m, hex, { player = false } = {}) {
  if (!hex) return '';
  const feet = moveFeet(S, m, hex);
  if (!(feet > 0)) return `${m.name} is there already.`;
  if (feet > m.feet) return `That is ${feet} ft from where ${m.name} is. It moves ${m.feet} ft.`;
  if (player && (!hasColumn(S.map, hex) || unseen(S, m, hex))) return `Pick a place the party has seen for ${m.name}.`;
  if (!moveSpot(S, m, hex)) return "There's nothing there for it to stand on.";
  const hexes = moveHexes(S, e, m, hex);
  if (!hexes.length) return `${m.name} cannot be laid out there.`;
  if (player && hexes.some((h) => unseen(S, m, h))) return `Pick a place the party has seen for ${m.name}: part of its area would lie where the party has not been.`;
  return '';
}
let memo = null;
// The edge of where the point may go: the cells within `feet` of the area's point (not the caster's reach) that have a neighbour on the map beyond it, as "q,r" keys.
// For a player only cells the party has seen count, so the outline stops where the explored map does.
export function moveEdge(S, m, { player = false } = {}) {
  const G = gridOf(S.map), id = `${m.from.q},${m.from.r},${m.from.z ?? 0}|${m.feet}|${player}`;
  if (memo && memo.map === S.map && memo.id === id) return memo.edge;
  const inside = new Set(), on = (h) => hasColumn(S.map, h) && !(player && unseen(S, m, h));
  for (const h of G.range(m.from, Math.floor(m.feet / FT))) if (on(h) && G.dist(m.from, h) * FT <= m.feet) inside.add(cellKey(h));
  const edge = [];
  for (const k of inside) {
    const [q, r] = k.split(',').map(Number);
    if (G.neighbors({ q, r }).some((n) => !inside.has(cellKey(n)) && hasColumn(S.map, n))) edge.push(k);
  }
  memo = { map: S.map, id, edge };
  return edge;
}
// The words in the hint bar while the area's new place is aimed. `names`: the creatures that would be in it; `tail`: how to confirm.
export const moveWords = (m, { aimed = false, names = [], tail = '' } = {}) => (aimed
  ? `${m.name} moves here, onto ${names.length ? names.join(', ') : 'nobody'}${tail ? `. ${tail}` : ''}`
  : `${m.name}: tap where the area moves to (up to ${m.feet} ft from where it is)`);
// The action a zone's move sends: the point alone.
export const moveAct = (actor, effect, hex) => againAct(actor, effect, { hex: { q: hex.q, r: hex.r } });

// The mode that aims it (the cast's own, so its area highlight and target pick are reused): app.js's `castAct` reads `again` from it.
export const againMode = (o, sp) => ({ kind: 'spell', id: o.spell, again: o.effect, ...(o.other ? { other: true } : {}), aim: null, keep: !!aimSpell(sp, true, !!o.other).area, picked: [], choice: null });
// The words of the log line for an `act` event of a later action ('again:<spell id>'), or null.
export const againLine = (ev, name) => (typeof ev?.action === 'string' && ev.action.startsWith('again:') ? `${name} uses ${ev.name} again.` : null);

// ---------- the aim of a later action of its own (#1034) ----------
// The creatures a later action of its own could be aimed at: the living (the dead, for one aimed at the dead) in sight of the caster and within its range, as the engine's `targetsFor` lists them for a cast.
// A preview only: the engine's own check refuses what it refuses.
export function laterTargets(S, e, later) {
  if (!S || !e || !later || later.aim !== 'creature') return [];
  const G = gridOf(S.map), reach = later.range ?? 0, pool = later.dead ? Object.values(S.entities).filter((x) => x.dead && !x.vanished && !x.remains) : living(S);
  return pool.filter((t) => unblocked(S, e, t) && (later.harmful ? t.id !== e.id : true) && G.dist(e.pos, t.pos) * FT <= reach).map((t) => t.id);
}
// An area of the later action laid out at a point is the point of a pointed one: not a cone, a line or an Emanation, nor a cube that starts from the caster (the engine's `pointed`).
export const pointedLater = (later) => !!later && later.aim === 'area' && !(later.area.shape === 'cone' || later.area.shape === 'line' || later.area.shape === 'emanation' || (later.area.shape === 'cube' && !(later.range > 0)));
const dark = (S, h, z) => unseenAt(S.map, landing(S.map, h, z) ?? { q: h.q, r: h.r, z });
// Why a player may not put the later action's area at `hex` ('' if they may): the point and every cell of the area must be cells the party has explored (the DM is held to nothing).
export function laterWhy(S, e, later, hex, { player = false } = {}) {
  if (!player || !hex || !pointedLater(later)) return '';
  const z = hex.z ?? e.pos.z;
  if (dark(S, hex, z)) return `Pick a place the party has seen for ${later.name}.`;
  const from = landing(S.map, hex, z);
  return areaHexes(S, e, later, hex).some((h) => dark(S, h, from?.z ?? e.pos.z)) ? `Pick a place the party has seen for ${later.name}: part of its area would lie where the party has not been.` : '';
}
// The cells of the reach outline a player is offered for a point aim: only explored ones ("q,r" keys in, "q,r" keys out).
export const exploredOnly = (S, e, keys) => keys.filter((k) => { const [q, r] = k.split(',').map(Number); return !dark(S, { q, r }, e.pos.z); });

// #1689: a later action that names a direction (`again.turn`, `again.direct`; engine casting.js `againTurn`, `againDirect`): one space, any but the caster's own; the direction is the way from the caster to it.
export const isDirection = (sp) => !!sp && againAim(sp) === 'direction';
export const directionAct = (actor, effect, hex) => againAct(actor, effect, { hex: { q: hex.q, r: hex.r } });
// The engine's words for a tap on the caster's own space (`Pick a direction for X: not the caster's own space.`), else ''.
export function directionWhy(S, e, name, hex) { return hex && gridOf(S.map).dist(hex, e.pos) === 0 ? `Pick a direction for ${name}: not the caster's own space.` : ''; }
export const directionWords = (name, aimed) => (aimed ? `${name}: that way. Tap the space again, or the die, to send it` : `${name}: tap a space to name a direction (the way from you to it)`);
