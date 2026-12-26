// Controls for class features that need a choice before they are used: a mode (Divine Spark), a
// Beast form (Wild Shape), Hit Points and conditions (Lay On Hands), a slot level (Font of Magic),
// a spell (Divine Intervention) and Metamagic on a cast. Design: GitHub issue #170; the actions are
// in packages/server/README.md ("Class features").
//
// The engine decides everything. This file lists what the creature's own record and the rules
// content offer (`feats`, `e.uses`, the pack's monsters), lets the player choose, and sends the
// documented action. A refusal is shown in the panel in the engine's words and the choice is kept.
// It shows only what the view gives; a creature's controller and the DM see these controls.
import { CONTENT, SPELLS, rollLabel } from './shared/content/index.js';
import { targetCount } from './shared/effects.js';
import { blocked, current, FT, checkBonus, inFight, fromPool, targetsFor } from './shared/engine.js';
import { SKILLS, CHOICES } from './shared/content/schema.js';
import { gridOf } from './shared/grid.js';
import { conditionName, modifiers } from './shared/modifiers.js';
import { mod } from './shared/derive.js';
import { armed } from './shared/imbue.js';
import { turnKey } from './shared/durations.js';
import { formButtons } from './formbuttons.js';       // #1900

const TIME = { action: 'Action', bonus: 'Bonus Action', reaction: 'Reaction', free: 'No action' };
export const crText = (cr) => ({ 0.125: '1/8', 0.25: '1/4', 0.5: '1/2' })[cr] ?? String(cr);
const signedN = (n) => (n >= 0 ? `+${n}` : `${n}`);
export const nice = (id) => String(id).replace(/-/g, ' ').replace(/^./, (c) => c.toUpperCase());

function h(tag, attrs = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === undefined || v === null || v === false) continue;
    if (k === 'text') el.textContent = v;
    else if (k.startsWith('on')) el[k] = v;
    else if (k in el && k !== 'list' && k !== 'form') el[k] = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const c of kids.flat()) if (c !== null && c !== undefined && c !== false) el.append(c.nodeType ? c : document.createTextNode(c));
  return el;
}

// ---------- what a feature needs, by what its record says ----------
export const formOf = (e) => (typeof e.form === 'string' ? e.form : e.form?.block) ?? null;
export const formName = (e) => { const id = formOf(e); return id ? CONTENT.monsters[id]?.name ?? nice(id) : ''; };
// #1878: the feature a creature in a form can leave it with, or null. Leaving is the same use of the feature that took the form, with no form named (engine/features.js `shapeShift`: its time, no use,
// so with no uses left it is still allowed). The feature is the one the form's lasting effect came from (`fx.feature`; a view that does not carry the effect has only the one feature with a form to
// name). A whole form (Polymorph and the spells like it, `form.whole`) is the spell's, ended by its Concentration or the DM, never through a feature. Pure.
export function leaveFeat(S, e) {
  if (!e.form || typeof e.form !== 'object' || e.form.whole) return null;
  const forms = (e.feats ?? []).filter((f) => f.action?.form), fx = (S?.effects ?? []).find((x) => x.id === e.form.fx);
  return (fx?.feature ? forms.find((f) => f.id === fx.feature) : forms.length === 1 ? forms[0] : null) ?? null;
}
// Which chooser a feature has: 'modes', 'choice' (a skill or a tool to name, DEBT T96), 'form', 'pool', 'targets' (a list of creatures, Intimidating Presence), 'exchange', 'swap' (Font of Inspiration, Wild Resurgence), 'free' (casts through it),
// 'evoker', 'repel' (with a cast), 'prey' (with an attack), 'hurl' (a slot may pay), 'slot' (a spell slot is part of its price), or null.
const manyTargets = (f) => typeof f.action?.target?.creature?.count === 'number' && f.action.target.creature.count > 1;
export function kindOf(f) {
  if (f.empowered || f.overchannel) return 'evoker';           // Empowered Evocation, Overchannel: chosen with a cast (#302)
  if (f.repel) return 'repel';                                  // Repelling Blast: how far, chosen with the cantrip
  if (f.markSpread) return 'prey';                              // Superior Hunter's Prey: chosen with an attack
  if (f.action?.orSlot) return 'hurl';                          // Hurl Through Hell: a spell slot may pay for it
  if (slotAim(f)) return 'slot';                                // `cost.slot`: a spell slot pays for it, of a level the player chooses (addition E; DEBT T88)
  if (f.action?.modes?.length) return 'modes';
  if (f.action?.form) return 'form';
  if (f.action?.pool) return 'pool';
  if (f.action?.choice) return 'choice';                        // `choice: { of: 'skill' | 'tool', from? }`: proficiency for a time with the one the holder names (addition C)
  if (manyTargets(f) && !f.action.gain) return 'targets';
  if (f.exchange) return 'exchange';
  if (f.swap) return 'swap';                                    // `grants.swap`: one thing for another, no action (W41)
  if (f.freeCast) return 'free';
  return null;
}
export const needsChoice = (f) => kindOf(f) !== null;
// What a mode of a feature is aimed at (T121 (1)): the mode's own target if it has one (Breath Weapon's Line), else the action's (its Cone). { area } for a shape on the map (the tap puts it
// there and one more sends `hex`), { creature: true } for a creature, null for nothing to aim.
export function modeAim(f, m) {
  const t = m?.target ?? f?.action?.target;
  return t?.area ? { area: t.area } : t?.creature ? { creature: true } : null;
}
// What is left of the thing a feature spends: its own uses, or those of the resource it names (Divine Spark spends Channel Divinity); null if it spends none.
export const usesLeft = (e, f) => (f.uses ? e.uses?.[f.id] ?? 0 : f.action?.cost?.resource ? e.uses?.[f.action.cost.resource] ?? 0 : null);
export const usesName = (f) => (f.uses ? '' : f.action?.cost?.resource ? ` ${nice(f.action.cost.resource)}` : '');

// ---------- a feature that asks for a skill or a tool (`action.choice`, addition C of docs/specs/homebrew-subclasses.md; DEBT T96) ----------
// `choice: { of: 'skill' | 'tool', from? }`: the holder names one when it uses the feature, sent as `choice: '<id>'` on the `feature` action, and the steps that say `chosen` lend
// proficiency with it for as long as the action's effect lasts. With no `from`, a skill may be any skill; a tool always has a list (the pack names the tools it offers).
export const choiceList = (c) => c.from ?? (c.of === 'skill' ? CHOICES.skill : []);
// One option as the card words it: the name and, for a skill, what a check with it would be and what it would be with the proficiency lent.
export function choiceOption(e, c, id) {
  const name = nice(id);
  if (c.of === 'tool') return { id, name, own: (e.tools ?? []).includes(id), text: (e.tools ?? []).includes(id) ? `${name} (already proficient)` : name };
  const own = (e.skills ?? []).includes(id), b = checkBonus(e, { skill: id });
  return { id, name, own, text: own || e.skillBonus?.[id] !== undefined ? `${name} ${signedN(b)} (already proficient)` : `${name} ${signedN(b)}, ${signedN(b + e.prof)} with it` };
}
// What a lent proficiency does to a skill: the creature's bonus with the lent ones counted, and whether the proficiency is a lent one (the creature has none of its own).
export const lentOf = (st, e, skill) => modifiers(st, e, 'check', { target: e, skill, ability: SKILLS[skill] }, '').lent;
export const skillBonus = (st, e, skill) => checkBonus(e, { skill }, lentOf(st, e, skill));
export const isLent = (st, e, skill) => !(e.skills ?? []).includes(skill) && lentOf(st, e, skill).length > 0;
// The proficiencies lent to `e` that last now, from the lasting effects the view shows: [{ name (of the effect), skill | tool, lasts }].
export function lentList(st, e) {
  const out = [];
  for (const fx of st.effects ?? []) for (const p of fx.parts ?? []) {
    const m = p.modifier, what = m?.scope?.skill ?? m?.scope?.tool;
    if (p.ended || p.target !== e.id || m?.op !== 'proficient' || typeof what !== 'string' || what === 'chosen') continue;
    out.push({ name: fx.name, ...(m.scope.skill ? { skill: what } : { tool: what }), lasts: fx.lasts ?? '' });
  }
  return out;
}

// ---------- a feature that costs a spell slot (`action.cost.slot`, addition E of docs/specs/homebrew-subclasses.md; DEBT T88) ----------
// `cost: { slot: lowest, higher?, resource?, n? }`: the creature spends a spell slot of level `lowest` or higher with the use, and `higher` says what each level above `lowest` adds.
// The engine takes the level as `slot` on the `feature` action (with none named, the lowest it has left). Only a feature that aims at the caster or at one creature has a chooser
// here (the gate forbids `modes`, `form`, `pool`, `gain`, `renew` and `orSlot` beside it); one that aims an area, or at several creatures, is as it was.
export function slotAim(f) {
  const a = f.action;
  if (!a || typeof a.cost?.slot !== 'number' || a.orSlot) return null;
  if (a.target?.self) return 'self';
  const c = a.target?.creature;
  return c && !(typeof c.count === 'number' && c.count > 1) ? 'creature' : null;
}
// The levels that may pay, lowest first: at or above `lowest`, with a slot left (what the engine reads: the creature's `slots`, a Warlock's being Pact Magic's).
export const slotLevels = (e, lowest = 1) => Object.entries(e.slots ?? {}).filter(([l, n]) => +l >= lowest && n > 0).map(([l]) => +l).sort((x, y) => x - y);
const slotWord = (e) => (e.pact ? 'Pact Magic' : 'spell');
// What `k` levels above the lowest add, in words: `higher` is dice (damage, heal, tempHp) or whole numbers (times, value) per level.
export function higherText(higher, k = 1) {
  return Object.entries(higher ?? {}).map(([key, v]) => {
    const m = /^(\d+)d(\d+)$/.exec(String(v)), amt = m ? `${+m[1] * k}d${m[2]}` : String((Number(v) || 0) * k);
    return key === 'damage' ? `+${amt} damage` : key === 'heal' ? `+${amt} healing` : key === 'tempHp' ? `+${amt} Temporary Hit Points` : key === 'times' ? `${amt} more damage roll${amt === '1' ? '' : 's'}` : `+${amt} to its number`;
  }).join(', ');
}
// The line under the feature's name: the action, that it spends a slot (the lowest level), what a higher one adds, what is left of its uses.
export function slotSub(e, f) {
  const a = f.action, lowest = a.cost.slot, left = usesLeft(e, f);
  return [TIME[a.time], `spends a spell slot (level ${lowest}+)`, a.cost.higher ? `${higherText(a.cost.higher)} per level above ${lowest}` : '', left === null ? '' : `${left}${usesName(f)} left`].filter(Boolean).join(' · ');
}
// Why the feature cannot be paid for now ('' if it can), in the engine's words: its uses (or the pool it names), then a slot of the level or higher.
export function slotWhy(e, f) {
  const a = f.action, n = a.cost.n ?? 1, left = usesLeft(e, f);
  if (left !== null && left < n) return `${e.name} has no uses of ${f.uses ? f.name : (e.feats ?? []).find((x) => x.id === a.cost.resource)?.name ?? nice(a.cost.resource)} left.`;
  return slotLevels(e, a.cost.slot).length ? '' : `${e.name} has no spell slot of level ${a.cost.slot} or higher left for ${f.name}.`;
}


// ---------- a feature that swaps one thing for another (`swap`: Font of Inspiration, Wild Resurgence; DEBT W41) ----------
// The words of one side of a swap, and why one swap cannot be made now ('' if it can), in the engine's words (engine/features.js `swap`). The engine checks it all again when the
// action is sent and its answer is what the player sees; this only greys an option and says why, as the other choosers do.
const poolOf = (e, r) => (e.feats ?? []).find((x) => x.id === r.resource);
const sideText = (e, r) => (r.slot === true ? 'a spell slot of your choice' : r.slot ? `a level ${r.slot} spell slot` : `${r.n ?? 1} use of ${poolOf(e, r)?.name ?? nice(r.resource)}`);
export const swapText = (e, x) => `${sideText(e, x.give)} for ${sideText(e, x.get)}`;
export function swapWhy(S, e, f, x) {
  if (e.dead || e.hp <= 0) return `${e.name} is down.`;
  if (x.per === 'turn' && S.encounter && inFight(S, e.id) && current(S) !== e.id) return `${f.name} is used on ${e.name}'s own turn.`;
  if (x.per === 'turn' && turnKey(S) && e.swapped?.[f.id] === turnKey(S)) return `${e.name} has already used ${f.name} this turn.`;
  if (x.per === 'use' && (e.uses?.[f.id] ?? 0) < 1) return `${e.name} has no uses of ${f.name} left; they come back on a Long Rest.`;
  if (x.give.slot) { if (!slotLevels(e).length) return `${e.name} has no spell slot to give up.`; }
  else { const p = poolOf(e, x.give), n = x.give.n ?? 1; if (!p) return `${e.name} has no ${nice(x.give.resource)} to swap.`; if ((e.uses?.[p.id] ?? 0) < n) return `${e.name} has no use of ${p.name} to give up.`; }
  if (x.get.resource !== undefined) {
    const p = poolOf(e, x.get);
    if (!p) return `${e.name} has no ${nice(x.get.resource)} to swap.`;
    if (x.onlyEmpty && (e.uses?.[p.id] ?? 0) > 0) return `${e.name} still has uses of ${p.name}: ${f.name} is for when none are left.`;
    if ((e.uses?.[p.id] ?? 0) + (x.get.n ?? 1) > p.uses.max) return `${e.name} has all its uses of ${p.name}.`;
  }
  return '';
}

// The features that open a chooser first, as the buttons the panel lists (pure: no page). `st`: the state. Each: { label, sub, cls, why, feature, kind, time, f }.
// `kind` is the chooser (kindOf); `time` the action it costs ('action', 'bonus', 'reaction', 'free', or null for none).
export function chooserButtons(st, e) {
  const out = [];
  for (const f of e.feats ?? []) {
    const kind = kindOf(f);
    if (!kind || !f.action && !NO_ACTION.includes(kind)) continue;
    if (kind === 'free' && isMonsterCast(e, f)) {                // a monster's Spellcasting: one row for each line of the stat block, named by its spells; only Reaction spells = no button here
      const mc = monsterCast(e, f);
      if (mc.casts.length) out.push({ label: mc.label, sub: mc.sub, cls: '', why: '', feature: f.id, kind, time: null, f });
      continue;
    }
    const a = f.action, time = a ? (a.time === 'free' ? null : a.time) : null, left = usesLeft(e, f);
    let label = f.name, sub = '', why = '', cls = a && (a.time === 'bonus' || a.time === 'free') ? 'bonus' : '';
    if (kind === 'evoker') { sub = evokerSub(e, f); out.push({ label, sub, cls: '', why: '', feature: f.id, kind, time: null, f }); continue; }
    if (kind === 'repel') { sub = `Pushes up to ${f.repel.feet} ft · with ${spellName(f.repel.spell)}`; why = (e.spells ?? []).includes(f.repel.spell) ? '' : `${e.name} doesn't know ${spellName(f.repel.spell)}.`; out.push({ label, sub, cls: '', why, feature: f.id, kind, time: null, f }); continue; }
    if (kind === 'prey') { sub = 'Once a turn · with a weapon attack'; out.push({ label, sub, cls: '', why: preyWhy(st, e, f), feature: f.id, kind, time: null, f }); continue; }
    if (kind === 'hurl') { sub = ['No action', 'after a hit', `${left} left`].join(' · '); out.push({ label, sub, cls: 'bonus', why: '', feature: f.id, kind, time: 'free', f }); continue; }
    if (kind === 'modes' || kind === 'choice') sub = [TIME[a.time], a.choice ? `choose a ${a.choice.of}` : '', left === null ? '' : `${left}${usesName(f)} left`].filter(Boolean).join(' · ');
    else if (kind === 'pool') sub = [TIME[a.time], `${left} HP left`].join(' · ');
    else if (kind === 'targets') {
      const p = payFor(e, f);
      sub = [TIME[a.time], p.own ? `${left} left` : '', p.rage ? `paid from ${nice(a.orCost.resource)} (${p.have} left)` : ''].filter(Boolean).join(' · ');
      if (time) why = blocked(st, e, time) || '';
      if (!why && f.uses && !p.ok) why = `${e.name} has no uses of ${f.name} left.`;
      out.push({ label, sub, cls, why, feature: f.id, kind, time: a.time, f });
      continue;
    }
    else if (kind === 'swap') {
      const all = f.swap.map((x) => swapWhy(st, e, f, x));
      sub = ['No action', f.uses ? `${left} of ${f.uses.max} left` : `${f.swap.length} swap${f.swap.length === 1 ? '' : 's'}`].join(' · ');
      out.push({ label, sub, cls: 'bonus', why: all.every(Boolean) ? [...new Set(all)].join(' ') : '', feature: f.id, kind, time: null, f });
      continue;
    }
    else if (kind === 'exchange') { sub = `${left} of ${f.uses.max} points`; cls = ''; }
    else if (kind === 'free') sub = freeSub(f, left);
    else if (kind === 'slot') sub = slotSub(e, f);
    else if (kind === 'form') {
      const now = formOf(e);
      label = now ? `${f.name}: ${formName(e)}` : f.name; sub = now ? `${TIME[a.time]} · leave or change` : `${TIME[a.time]} · ${left} left`; cls = `${cls} ${now ? 'armed' : ''}`;
    }
    // `inAttack` (a Breath Weapon, docs/specs/species.md S6): in place of one attack of the Attack action, so with an attack left to make it needs no action of its own (the engine's `attackSeat`).
    const pooled = a?.inAttack === true && !!st.encounter && fromPool(st.encounter.budget, null);
    if (time) why = blocked(st, e, pooled ? null : time) || '';
    if (kind === 'slot') why ||= slotWhy(e, f);
    if (kind === 'modes' || kind === 'pool' || kind === 'choice') { const cost = a.cost?.n ?? 1; if (left !== null && !a.pool && left < cost) why ||= `${e.name} has no uses of ${f.name} left.`; if (a.pool && left < 1) why ||= `${f.name} has no Hit Points left.`; }
    out.push({ label, sub, cls, why: kind === 'exchange' || kind === 'free' ? '' : why, feature: f.id, kind, time: a ? a.time : null, f });
  }
  return out;
}
const NO_ACTION = ['exchange', 'swap', 'free', 'evoker', 'repel', 'prey'];      // choosers of a feature that has no `action` of its own
const spellName = (id) => SPELLS[id]?.name ?? nice(id);
// A feature that casts for free (`freeCast`): what it costs, in words.
export const freeSub = (f, left) => (f.freeCast?.atWill ? 'Cast free, as often as you like' : `Cast free · ${left ?? 0} left`) + (f.freeCast?.self ? ' · on yourself' : '') + (f.freeCast?.dark ? ' · in dim light or darkness' : '');

// A monster's Spellcasting (#1519: `makeEntity` gives each line of the stat block's list a feature with `freeCast`, `uses` for "N/Day"). The DM's screen only: a creature that is not a
// hero, with a feature that lists its spells. `casts` is that feature's spells that cost an Action or a Bonus Action, `reacts` the ones that are a Reaction (the Reactions tab sets those).
export const isMonsterCast = (e, f) => e.kind !== 'pc' && Array.isArray(f?.freeCast?.spells);
// A row of the Spells group that casts through a line: the actionpanel calls this, and `initClasses` says how (it holds the pending cast).
let castViaLine = null;
export const castVia = (e, featId, spell) => castViaLine?.(e, featId, spell);
export function monsterCast(e, f) {
  const all = f.freeCast.spells.filter((id) => SPELLS[id]), fc = f.freeCast, left = usesLeft(e, f);
  const casts = all.filter((id) => SPELLS[id].time !== 'reaction'), reacts = all.filter((id) => SPELLS[id].time === 'reaction');
  const names = (l) => l.map((id) => SPELLS[id].name).join(', ');
  const level = fc.level ? ` at level ${fc.level}` : '';
  const how = fc.atWill ? 'At will' : `${f.uses?.max ?? '?'} a day, ${left ?? 0} left`;
  return { casts, reacts, label: casts.length ? names(casts) : names(reacts), how,
    sub: casts.length ? `${how}${level}${casts.length > 1 ? ` · ${casts.length} spells` : ''}${fc.self ? ' · on itself' : ''}` : `Reaction, set on the Reactions tab · ${how}` };
}

// ---------- Empowered Evocation and Overchannel (#232): chosen with a cast ----------
// The damage rolls a spell makes, counted as the engine counts them (a step with `damage`).
export function damageSteps(sp) {
  let n = 0;
  const walk = (steps) => { for (const st of steps ?? []) { if (!st || typeof st !== 'object') continue; if ('damage' in st) n++; for (const v of Object.values(st)) if (Array.isArray(v)) walk(v); else if (v && typeof v === 'object' && Array.isArray(v.effects)) walk(v.effects); } };
  walk(sp.def.effects);
  return n;
}
const featsOf = (e, key) => (e.feats ?? []).find((f) => f[key]);
// The Overchannel cost of the next use: nothing the first time since a Long Rest, then `n + 1` dice of Necrotic damage for each level of the slot.
export function overchannelCost(e, f, slot) {
  const n = e.uses?.[f.id] ?? 0, die = f.overchannel.die;
  return n === 0 ? { free: true, n, text: 'The first use since a Long Rest is free.' } : { free: false, n, dice: `${slot * (n + 1)}d${die}`, text: `${n + 1}d${die} Necrotic damage for each level of the slot (${slot * (n + 1)}d${die} at level ${slot}), ignoring Resistance and Immunity.` };
}
function evokerSub(e, f) {
  if (f.overchannel) { const c = overchannelCost(e, f, 1); return c.free ? 'Maximum damage · the first use is free' : `Maximum damage · costs ${c.n + 1}d${f.overchannel.die} a slot level`; }
  const add = mod(e.abil?.[f.empowered.ability] ?? 10);
  return `Adds ${signedN(add)} to one damage roll of a ${nice(f.empowered.school)} spell`;
}
// The spells an evoker's chooser offers, each with what applies: { sp, empower (a damage roll to add to), over (why not, or '') }.
export function evokerSpells(e) {
  const ef = featsOf(e, 'empowered'), of = featsOf(e, 'overchannel'), out = [];
  for (const id of e.spells ?? []) {
    const sp = SPELLS[id];
    if (!sp || sp.time === 'reaction') continue;
    const rolls = damageSteps(sp), onList = (l) => (sp.def.classes ?? []).includes(l);
    const empower = !!ef && rolls > 0 && sp.def.school === ef.empowered.school && onList(ef.empowered.list);
    const over = !!of && rolls > 0 && sp.level >= 1 && sp.level <= of.overchannel.maxSlot && onList(of.overchannel.list);
    if (empower || over) out.push({ sp, rolls, empower, over });
  }
  return out.sort((a, b) => a.sp.level - b.sp.level || a.sp.name.localeCompare(b.sp.name));
}
// The slot levels a spell may be cast at: its own up to `top`, with a slot left.
// Twinned Spell's target count: one more than the slot it is cast with gives (never below the spell's own level), as casting.js counts it (#624).
export const twinnedMost = (sp, level, slot = null) => targetCount(sp.def, level, Math.max(slot ?? sp.level, sp.level) + 1);
export const slotsFor = (e, sp, top = 9) => Object.keys(e.slotsMax ?? {}).map(Number).filter((l) => l >= sp.level && l <= top && (e.slots?.[l] ?? 0) > 0).sort((a, b) => a - b);

// ---------- Superior Hunter's Prey (#232): chosen with an attack ----------
// The creatures `e` has marked with the feature's spell (Hunter's Mark): lasting effects the view shows, with a part on the caster that works against the creature.
export function markedBy(st, e, f) {
  const ids = [];
  for (const fx of st.effects ?? []) {
    if (fx.source !== e.id || fx.spell !== f.markSpread.spell) continue;
    for (const p of fx.parts ?? []) if (!p.ended && p.target === e.id && p.against && p.modifier?.on === 'damage.dealt' && !ids.includes(p.against)) ids.push(p.against);
  }
  return ids;
}
// Why the feature cannot be used now ('' if it can): the engine's own words.
export function preyWhy(st, e, f) {
  const enc = st.encounter;
  if (!enc) return `${f.name} is used in a fight.`;
  if (current(st) !== e.id) return `${f.name} is used on ${e.name}'s turn.`;
  if (enc.flags?.[`prey:${e.id}`]) return `${e.name} has already used ${f.name} this turn.`;
  if (!markedBy(st, e, f).length) return `${e.name} has no creature marked by ${spellName(f.markSpread.spell)}.`;
  return '';
}
// Who may take the spread damage: seen creatures within the feature's range of a marked one (the engine checks sight and range again).
export function preyCandidates(st, e, f) {
  const G = gridOf(st.map), marked = markedBy(st, e, f).map((id) => st.entities[id]).filter((x) => x?.pos);
  return Object.values(st.entities).filter((x) => x.pos && !x.dead && !x.hidden && x.id !== e.id && !marked.some((m) => m.id === x.id))
    .map((x) => ({ x, d: Math.min(...marked.map((m) => Math.round(G.dist(m.pos, x.pos) * FT))) })).filter((m) => m.d <= f.markSpread.range)
    .sort((a, b) => (a.x.side === e.side) - (b.x.side === e.side) || a.d - b.d);
}

// ---------- Arcane Recovery and Natural Recovery (C10): slots back on a Short Rest ----------
// `recover: { max }` on a feature with a use left: at the Short Rest the DM names the slots it brings back, of level `max` or lower, of a combined level of half the
// character's level (rounded up). Sent as `shortRest { recover: { id: [levels] } }`. The engine checks again and says why it refuses.
export function recoverOf(e) {
  const f = (e.feats ?? []).find((x) => x.recover && (e.uses?.[x.id] ?? 0) > 0);
  if (!f) return null;
  const rows = Object.keys(e.slotsMax ?? {}).map(Number).filter((l) => l >= 1 && l <= f.recover.max).sort((a, b) => a - b)
    .map((l) => ({ level: l, spent: (e.slotsMax[l] ?? 0) - (e.slots?.[l] ?? 0) })).filter((r) => r.spent > 0);
  return { f, most: Math.ceil((e.level ?? 1) / 2), rows };
}
// The levels chosen, as the action takes them: `picks` is { level: count }; a count over what is spent, or a total over the most, is cut back (the screen never lets one be set).
export function recoverLevels(r, picks) {
  const out = []; let total = 0;
  for (const { level, spent } of [...r.rows].reverse()) for (let i = 0; i < Math.min(picks[level] ?? 0, spent); i++) if (total + level <= r.most) { out.push(level); total += level; }
  return out.sort((a, b) => a - b);
}

// What pays for a use of a feature: its own uses, or, with none left, the pool its `orCost` names (Intimidating Presence: a use of Rage).
export function payFor(e, f) {
  const a = f.action ?? {}, n = a.cost?.n ?? 1, own = !!f.uses, left = own ? e.uses?.[f.id] ?? 0 : null;
  const rage = !!a.orCost && own && left < n && (e.uses?.[a.orCost.resource] ?? 0) >= a.orCost.n;
  return { own, rage, have: a.orCost ? e.uses?.[a.orCost.resource] ?? 0 : 0, ok: !own || left >= n || rage };
}

// ---------- Brutal Strike and Cunning Strike: what an attack may carry (#230) ----------
// `attack.brutal` and `attack.cunning` are chosen with the attack, from the options the record lists. These helpers only read the record and the turn's flags, to grey a
// choice out with the engine's own words; the engine checks again (Disadvantage on the roll, the target's size, the Large-or-smaller kit) and a refusal is shown as it is.
const slug = (x) => String(x).toLowerCase().replace(/['’]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
export function brutalOf(e) {
  const fs = (e.feats ?? []).filter((f) => f.brutal), base = fs.find((f) => f.brutal.dice);
  return base ? { base, options: fs.flatMap((f) => f.brutal.options ?? []) } : null;
}
export function cunningOf(e) {
  const fs = (e.feats ?? []).filter((f) => f.cunning), options = fs.flatMap((f) => f.cunning.options ?? []);
  return options.length ? { name: fs.find((f) => f.cunning.options)?.name ?? 'Cunning Strike', options, max: Math.max(1, ...fs.map((f) => f.cunning.max ?? 1)) } : null;
}
export const sneakDice = (e) => Number(/^(\d+)d\d+$/.exec(e.features?.sneak ?? '')?.[1] ?? 0);
export const NEEDS = { 'poisoners-kit': "a Poisoner's Kit" };
// What one option asks for, in words (the target's size is only known once a target is tapped; the engine checks it).
export const optionNeeds = (o) => [o.needs ? `Needs ${NEEDS[o.needs] ?? nice(o.needs).toLowerCase()}` : '', o.size ? `Works on a creature of ${nice(o.size)} size or smaller` : '', o.keepHidden ? 'Made while hidden' : ''].filter(Boolean);
// Why an option of Cunning Strike cannot be taken now ('' if it can): the engine's words for the gear and for hiding.
export function optionWhy(e, o) {
  if (o.needs && !(e.gear ?? []).some((g) => slug(g) === o.needs)) return `${o.name} needs ${NEEDS[o.needs] ?? o.needs} on ${e.name}'s person.`;
  if (o.keepHidden && !e.hiding) return `${o.name} is for an attack made while hidden.`;
  return '';
}
// The choices attack `a` offers: { brutal: { name, dice, options, why } | null, cunning: { name, options, max, dice, why } | null }, or null for neither. `why` is '' when the choice can be made now.
export function strikeChoices(st, e, a) {
  if (!e?.abil || !a || a.spell) return null;
  const enc = st.encounter, flags = enc?.flags ?? {}, mine = !!enc && current(st) === e.id;
  const B = brutalOf(e), C = cunningOf(e), out = { brutal: null, cunning: null };
  if (B && a.abil === 'str') {
    const after = B.base.brutal.after, need = (e.feats ?? []).find((f) => f.id === after)?.name ?? after, name = B.base.name;
    out.brutal = { name, dice: B.base.brutal.dice, options: B.options,
      why: !mine ? `${name} is used on ${e.name}'s turn.` : !flags[`${after}:${e.id}`] ? `${name} needs ${need} this turn.` : flags[`brutal:${e.id}`] ? `${e.name} has already used ${name} this turn.` : '' };
  }
  if (C && (a.finesse || a.type === 'ranged')) {
    const dice = sneakDice(e);
    out.cunning = { name: C.name, options: C.options, max: C.max, dice,
      why: !dice ? `${e.name} has no Sneak Attack.` : dice < 2 ? `${e.name}'s Sneak Attack is one die: none is left to spend.` : flags[`sneak:${e.id}`] ? `${e.name} has already dealt Sneak Attack this turn.` : '' };
  }
  // A feature used with the Attack action (`withAttack`: Sacred Weapon; imbue.js) is chosen with the attack that takes the action.
  const W = (e.feats ?? []).find((f) => f.action?.withAttack);
  // Offered only where it can be used: on the attack that takes the Attack action (the first), on its creature's own turn.
  const b = enc?.budget;
  if (W && a.weapon && CONTENT.weapons[a.weapon]?.kind === 'melee' && mine && b && b.action >= 1 && !b.attacks && !b.bonusAttacks) {
    const left = e.uses?.[W.action.cost?.resource ?? W.id] ?? 0;
    out.use = { id: W.id, name: W.name, why: left < (W.action.cost?.n ?? 1) ? `${e.name} has no uses of ${(e.feats ?? []).find((f) => f.id === W.action.cost?.resource)?.name ?? W.name} left.` : '' };
  }
  return out.brutal || out.cunning || out.use ? out : null;
}

export const metamagicKnown = (e) => (e.feats ?? []).filter((f) => f.metamagic);

// A monster by id; one the client's content lacks (a homebrew monster of a table's pack that a form names) is shown by its id, and the engine decides.
const monOf = (id) => CONTENT.monsters[id] ?? { id, name: id, cr: null, type: null, size: null, speed: {}, unknown: true };
// Forms the feature offers (`action.form`: types, maxCr, fly; `typeMaxCr`: the rating of an added type alone; `forms`: monsters named by a subclass, taken at any rating):
// as `shapeShift` allows them. The engine checks again.
export function formsFor(f) {
  const F = f.action.form, named = F.forms ?? [];
  const within = (m) => (named.includes(m.id) || (F.types.includes(m.type) && m.cr <= (F.typeMaxCr?.[m.type] ?? F.maxCr))) && (F.fly || !m.speed?.fly);
  const list = Object.values(CONTENT.monsters).filter(within);
  for (const id of named) if (!CONTENT.monsters[id]) list.push(monOf(id));
  return list.sort((a, b) => (a.cr ?? 1e9) - (b.cr ?? 1e9) || a.name.localeCompare(b.name));
}
// #2198: the forms a creature has taken, newest first, as this device remembers them (app.js, for each table and character).
export const rememberForm = (list, id) => [id, ...(Array.isArray(list) ? list : []).filter((x) => x !== id)].slice(0, 8);
// The card's list, as [heading, forms] in order: the forms used before (newest first), then the others from the strongest rating down, those of one rating by name. Every form of `forms` is in it once.
export function formGroups(forms, used) {
  const before = (Array.isArray(used) ? used : []).map((id) => forms.find((m) => m.id === id)).filter(Boolean);
  const rest = forms.filter((m) => !before.includes(m)).sort((a, b) => (b.cr ?? -1) - (a.cr ?? -1) || a.name.localeCompare(b.name));
  return [...(before.length ? [['Used before', before]] : []), ...[...new Set(rest.map((m) => m.cr))].map((cr) => [cr === null ? 'Named forms' : `Challenge ${crText(cr)}`, rest.filter((m) => m.cr === cr)])];
}
// What a form costs, as the engine prices it (`shapeShift`): the subclass's price (`action.form.cost`: { resource, n, types?, forms? }) for a form of a type it covers or a form it
// names (with neither `types` nor `forms`, every form), else one use of the feature itself. { n, pool (its name), left, ok, priced, text, why } with `why` the engine's sentence when
// the creature cannot pay ('' if it can).
export function formPrice(e, f, m) {
  const C = f.action.form.cost, priced = !!C && ((!C.types && !C.forms) || !!C.types?.includes(m.type) || !!C.forms?.includes(m.id));
  const res = priced ? C.resource : f.id, n = priced ? C.n ?? 1 : 1, pool = (e.feats ?? []).find((x) => x.id === res)?.name ?? res, left = e.uses?.[res] ?? 0, ok = left >= n;
  return { n, pool, left, ok, priced, text: `${n} use${n === 1 ? '' : 's'} of ${pool}`,
    why: ok ? '' : res === f.id && n === 1 ? `${e.name} has no uses of ${f.name} left.` : `${e.name} has ${left} use${left === 1 ? '' : 's'} of ${pool} left; the form of ${/^[aeiou]/i.test(m.name) ? 'an' : 'a'} ${m.name} costs ${n}.` };
}
const speedText = (m) => Object.entries(m.speed ?? {}).filter(([, v]) => typeof v === 'number').map(([k, v]) => (k === 'walk' ? `${v} ft` : `${k} ${v} ft`)).join(', ');

// Spells Divine Intervention (a feature with `freeCast`) may cast: its list, up to its level, or named spells.
export function freeSpells(f) {
  const fc = f.freeCast;
  return Object.values(SPELLS).filter((sp) => (fc.spells ? fc.spells.includes(sp.id) : (sp.def.classes ?? []).includes(fc.list) && sp.level <= fc.maxLevel))
    .sort((a, b) => a.level - b.level || a.name.localeCompare(b.name));
}

// #2080: who a pool of healing (Lay On Hands) may be aimed at, in the order the card lists them. `list` are the creatures within reach (the engine's `targetsFor`); first an ally who is dying
// (0 Hit Points, not Stable), then a Stable one at 0, then another hurt ally, then `e` itself, then the other allies, then everyone else; by name within each.
const poolRank = (e, x) => {
  const ally = x.id !== e.id && x.side === e.side;
  if (ally && x.hp <= 0) return x.cond?.stable ? 1 : 0;
  if (ally && x.hp < x.maxHp) return 2;
  return x.id === e.id ? 3 : ally ? 4 : 5;
};
export const poolTargets = (e, list) => [...list].sort((a, b) => poolRank(e, a) - poolRank(e, b) || String(a.name).localeCompare(b.name));
// The Hit Points the card starts with for this target: what brings a dying ally to 1 (never more than the pool has), else 0.
export const poolFill = (e, x, left) => (x && x.side === e.side && x.hp <= 0 ? Math.min(left, 1) : 0);

export function initClasses({ act, state, mine, isDM, toast, arm, armAttack, castSpell, formsUsed = () => [] }) {
  const S = () => state();
  const root = h('div', { id: 'cp', hidden: true });
  document.body.append(root);
  const ui = {};                                // what the player has chosen, kept per creature and feature
  let open = null, last = null, pend = null;    // the open panel; what was just sent; Metamagic chosen for a spell not yet cast
  const mem = (key, init) => (ui[key] ??= init());

  // ---------- the panel ----------
  function close() { open = null; root.hidden = true; root.textContent = ''; document.body.classList.remove('cp-open'); }
  // spec: { key, title, note, body: [nodes], buttons: [{ label, primary, send?, run?, id, disabled? }], reopen }
  function show(spec, error = '') {
    open = spec;
    const err = h('p', { class: 'cp-err', id: 'cp-err', role: 'alert', hidden: !error, text: error });
    const card = h('div', { class: 'cp-card', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'cp-title', 'data-panel': spec.key },
      h('h2', { id: 'cp-title', text: spec.title }),
      spec.note ? h('p', { class: 'cp-note', text: spec.note }) : null,
      ...spec.body, err,
      h('div', { class: 'cp-go' },
        ...spec.buttons.map((b) => h('button', { type: 'button', class: b.primary ? 'cp-primary' : '', id: b.id, text: b.label, disabled: !!b.disabled, onclick: () => go(spec, b) })),
        h('button', { type: 'button', class: 'cp-close', id: 'cp-close', text: 'Close', onclick: close })));
    root.textContent = ''; root.append(card); root.hidden = false; document.body.classList.add('cp-open');
    card.querySelector('.cp-primary, button')?.focus({ preventScroll: true });
  }
  function go(spec, b) {
    if (b.run) return b.run();
    const action = typeof b.send === 'function' ? b.send() : b.send;
    if (!action) return;
    last = { spec, action };
    close();
    act(action);
  }
  root.addEventListener('keydown', (ev) => { if (ev.key === 'Escape') { ev.stopPropagation(); close(); } });
  root.addEventListener('click', (ev) => { if (ev.target === root) close(); });

  const creatures = (e) => Object.values(S().entities).filter((x) => x.pos && !x.dead && !x.hidden)
    .sort((a, b) => (a.id === e.id ? -1 : b.id === e.id ? 1 : (a.side === e.side ? 0 : 1) - (b.side === e.side ? 0 : 1) || a.name.localeCompare(b.name)));
  const seen = (x) => (x.abil ? ` (${x.hp}/${x.maxHp} HP)` : '');

  // ---------- Divine Spark and the like: one of several modes ----------
  // The pick of a feature with `choice` (a skill or a tool): up to six options are buttons, a longer list (all the skills) a menu. `st.choice` is the pick, null until one is made.
  // It goes as `choice` on the `feature` action; the engine checks it again and says why it refuses (a skill not on the list, a tool that is not one).
  function choiceField(e, f, st, draw) {
    const c = f.action.choice, list = choiceList(c).map((id) => choiceOption(e, c, id));
    if (!list.some((o) => o.id === st.choice)) st.choice = null;
    const label = `Choose a ${c.of}`;
    const pick = list.length > 6
      ? h('select', { id: 'cp-choice', 'aria-label': label, onchange: (ev) => { st.choice = ev.target.value || null; draw(); } }, h('option', { value: '', text: `${label}…` }), ...list.map((o) => h('option', { value: o.id, text: o.text, selected: o.id === st.choice })))
      : h('div', { class: 'cp-levels', id: 'cp-choice', role: 'group', 'aria-label': label }, ...list.map((o) => h('button', { type: 'button', 'data-choice': o.id, 'aria-pressed': String(st.choice === o.id), text: o.text, onclick: () => { st.choice = o.id; draw(); } })));
    return h('div', { class: 'cp-f', 'data-part': 'choice' }, h('span', { text: `${label}: it is yours for ${f.action.duration ?? 'a time'}, if you are not proficient already` }), pick);
  }
  const choiceExtra = (st) => (st.choice ? { choice: st.choice } : {});

  function modesPanel(e, f) {
    const a = f.action, st = mem(`${e.id}:${f.id}`, () => ({ choice: null })), draw = () => show(modesPanel(e, f));
    const field = a.choice ? choiceField(e, f, st, draw) : null, wait = !!a.choice && !st.choice;
    return {
      key: `${e.id}:${f.id}`, title: f.name, note: `${[TIME[a.time], usesLeft(e, f) !== null ? `${usesLeft(e, f)}${usesName(f)} left` : ''].filter(Boolean).join(' · ')}. ${f.text}`,
      body: [field, wait ? h('p', { class: 'cp-note', id: 'cp-choice-note', text: `Choose a ${a.choice.of} first, then the mode.` }) : null,
        h('div', { class: 'cp-modes', role: 'group', 'aria-label': `${f.name}: choose` }, ...a.modes.map((m) => h('button', { type: 'button', class: 'cp-mode', 'data-mode': m.id, text: m.name, disabled: wait,
        onclick: () => {
          const aim = modeAim(f, m);
          if (aim) { close(); arm({ id: f.id, name: `${f.name} (${m.name})`, ...(aim.area ? { area: aim.area, aim: null, pinned: false } : {}), extra: { mode: m.id, ...choiceExtra(st) } }); }
          else go(null, { send: { type: 'feature', actor: e.id, feature: f.id, mode: m.id, ...choiceExtra(st) } });
        } })))],
      buttons: [],
      reopen: () => modesPanel(e, f),
    };
  }

  // ---------- a feature that lends proficiency with a skill or a tool the holder names (addition C; DEBT T96) ----------
  function choicePanel(e, f) {
    const a = f.action, st = mem(`${e.id}:${f.id}`, () => ({ choice: null })), draw = () => show(choicePanel(e, f));
    const field = choiceField(e, f, st, draw), left = usesLeft(e, f);
    return {
      key: `${e.id}:${f.id}`, title: f.name, note: `${[TIME[a.time], left !== null ? `${left}${usesName(f)} left` : ''].filter(Boolean).join(' · ')}. ${f.text}`,
      body: [field],
      buttons: [{ label: st.choice ? `Use ${f.name}: ${nice(st.choice)}` : `Use ${f.name}`, primary: true, id: 'cp-use', disabled: !st.choice, send: () => ({ type: 'feature', actor: e.id, feature: f.id, ...choiceExtra(st) }) }],
      reopen: () => choicePanel(e, f),
    };
  }

  // ---------- Lay On Hands: a number of Hit Points and conditions to remove ----------
  function poolPanel(e, f) {
    // `st.picked` and `st.typed`: the player chose a target or wrote a number. Until then the card takes the first of the list and what brings them to 1 (#2080).
    const a = f.action, left = usesLeft(e, f), st = mem(`${e.id}:${f.id}`, () => ({ target: e.id, amount: 0, cure: [], picked: false, typed: false }));
    const near = new Set(targetsFor(S(), e, { feature: f.id })), list = poolTargets(e, creatures(e).filter((x) => near.has(x.id)));       // #2080: only who is within reach, as the engine judges it
    if (!st.picked || !near.has(st.target)) { st.target = list[0]?.id ?? e.id; st.picked = false; }
    const fill = () => poolFill(e, S().entities[st.target], left);
    if (!st.typed) st.amount = fill();
    const sel = h('select', { id: 'cp-target', 'aria-label': 'Target', onchange: () => { st.target = sel.value; st.picked = true; if (!st.typed) { st.amount = fill(); amount.value = st.amount; } } },
      ...list.map((x) => h('option', { value: x.id, text: `${x.id === e.id ? 'Yourself' : x.name}${seen(x)}`, selected: x.id === st.target })));
    const amount = h('input', { id: 'cp-amount', type: 'number', min: 0, max: left, step: 1, inputMode: 'numeric', value: st.amount, 'aria-label': 'Hit Points to restore',
      oninput: () => { st.typed = true; st.amount = Math.max(0, Math.floor(Number(amount.value) || 0)); } });
    const conds = a.cure?.conditions ?? [];
    return {
      key: `${e.id}:${f.id}`, title: f.name, note: `${left} Hit Points left in the pool. Reach 5 ft. ${TIME[a.time]}.`,
      body: [
        h('label', { class: 'cp-f' }, h('span', { text: 'Who' }), sel),
        h('label', { class: 'cp-f' }, h('span', { text: 'Hit Points to restore' }), h('div', { class: 'cp-row' }, amount, h('button', { type: 'button', id: 'cp-all', text: 'All left', onclick: () => { st.typed = true; st.amount = left; amount.value = left; } }))),
        ...(conds.length ? [h('div', { class: 'cp-f' }, h('span', { text: `Remove a condition (${a.cure.cost} Hit Points each)` }), ...conds.map((c) => h('label', { class: 'cp-check' },
          h('input', { type: 'checkbox', 'data-cure': c, checked: st.cure.includes(c), onchange: (ev) => { st.cure = ev.target.checked ? [...st.cure, c] : st.cure.filter((x) => x !== c); } }), h('span', { text: conditionName(c) }))))] : []),
      ],
      buttons: [{ label: `Use ${f.name}`, primary: true, id: 'cp-use', send: () => ({ type: 'feature', actor: e.id, feature: f.id, target: st.target, amount: st.amount, ...(st.cure.length ? { cure: st.cure } : {}) }) }],
      reopen: () => poolPanel(e, f),
    };
  }

  // ---------- Font of Magic: points for a slot, or a slot for points ----------
  function exchangePanel(e, f) {
    const x = f.exchange, st = mem(`${e.id}:${f.id}`, () => ({ how: 'make', level: null })), levels = Object.keys(x.costs).map(Number);
    const slotsOf = (l) => `${e.slots?.[l] ?? 0}/${e.slotsMax?.[l] ?? 0}`;
    const draw = () => show(exchangePanel(e, f));
    const how = h('div', { class: 'cp-seg', role: 'group', 'aria-label': 'Exchange' },
      ...[['make', 'Make a spell slot'], ['spend', 'Spell slot into points']].map(([v, t]) => h('button', { type: 'button', 'data-how': v, 'aria-pressed': st.how === v, text: t, onclick: () => { st.how = v; st.level = null; draw(); } })));
    const opts = st.how === 'make' ? levels : Object.keys(e.slotsMax ?? {}).map(Number).filter((l) => (e.slots?.[l] ?? 0) > 0);
    const list = h('div', { class: 'cp-levels', role: 'group', 'aria-label': 'Slot level' }, ...(opts.length ? opts.map((l) => h('button', { type: 'button', 'data-level': l, 'aria-pressed': st.level === l,
      text: st.how === 'make' ? `Level ${l}: ${x.costs[l]} points (from level ${x.minLevel[l]})` : `Level ${l}: +${l} points (slots ${slotsOf(l)})`, onclick: () => { st.level = l; draw(); } })) : [h('p', { class: 'cp-note', text: 'No spell slots to spend.' })]));
    return {
      key: `${e.id}:${f.id}`, title: f.name, note: `${usesLeft(e, f)} of ${f.uses.max} Sorcery Points. Making a slot takes a Bonus Action; spending one takes no action.`,
      body: [how, list],
      buttons: [{ label: st.how === 'make' ? 'Make the slot' : 'Spend the slot', primary: true, id: 'cp-use', send: () => (st.level ? { type: 'feature', actor: e.id, feature: f.id, [st.how]: st.level } : (show(exchangePanel(e, f), 'Choose a slot level.'), null)) }],
      reopen: () => exchangePanel(e, f),
    };
  }


  // ---------- Font of Inspiration, Wild Resurgence: one thing for another, no action ----------
  // Each swap the feature offers is a button, greyed with its reason (a greyed one can still be tapped to read why, and sends nothing); a swap that gives a slot asks which level.
  // The engine checks it all again: what it answers is what the player sees.
  function swapPanel(e, f) {
    const st = mem(`${e.id}:${f.id}`, () => ({ swap: null, level: null })), swaps = f.swap.map((x) => ({ x, why: swapWhy(S(), e, f, x) }));
    if (!swaps.some((w) => w.x.id === st.swap)) st.swap = (swaps.find((w) => !w.why) ?? swaps[0]).x.id;
    const cur = swaps.find((w) => w.x.id === st.swap), levels = slotLevels(e), draw = () => show(swapPanel(e, f));
    const needLevel = !!cur.x.give.slot && !cur.why;
    if (!levels.includes(st.level)) st.level = levels.length === 1 ? levels[0] : null;
    const list = h('div', { class: 'cp-levels', id: 'cp-swaps', role: 'group', 'aria-label': 'Swap' }, ...swaps.map((w) => h('button', { type: 'button', 'data-swap': w.x.id, 'aria-pressed': String(st.swap === w.x.id), 'aria-disabled': w.why ? 'true' : null, class: w.why ? 'off' : '', onclick: () => { st.swap = w.x.id; draw(); } },
      h('span', { text: swapText(e, w.x) }), w.why ? h('small', { class: 'cp-why', text: w.why }) : null)));
    const lv = needLevel ? h('div', { class: 'cp-levels', id: 'cp-give', role: 'group', 'aria-label': 'Slot level to give' }, ...levels.map((l) => h('button', { type: 'button', 'data-level': l, 'aria-pressed': String(st.level === l),
      text: `Give a level ${l} slot (${e.slots?.[l] ?? 0}/${e.slotsMax?.[l] ?? 0} left)`, onclick: () => { st.level = l; draw(); } }))) : null;
    return {
      key: `${e.id}:${f.id}`, title: f.name, note: `${f.text ?? ''} Takes no action.`.trim(),
      body: [list, lv],
      buttons: [{ label: 'Swap', primary: true, id: 'cp-use', send: () => {
        if (cur.why) { show(swapPanel(e, f), cur.why); return null; }
        if (cur.x.give.slot && !st.level) { show(swapPanel(e, f), 'Choose the slot level to give.'); return null; }
        return { type: 'feature', actor: e.id, feature: f.id, swap: cur.x.id, ...(cur.x.give.slot ? { slot: st.level } : {}) };
      } }],
      reopen: () => swapPanel(e, f),
    };
  }

  // ---------- Wild Shape: choose a form, or leave it ----------
  function formPanel(e, f, o = {}) {       // #1900: `o.leave`: opened from the "End form" chip, whose main button is "Leave the form"
    const F = f.action.form, now = formOf(e), groups = formGroups(formsFor(f), formsUsed(e.id)), forms = groups.flatMap(([, g]) => g), st = mem(`${e.id}:${f.id}`, () => ({ form: null }));
    // A subclass may price some forms in another pool (`F.cost`, DEBT T86): then each form says what it costs and how many are left, and one the creature cannot pay is
    // marked not available (still chosen to read why; its button is off). With no price the card is what it was: the engine says no to a feature with no uses left.
    const priced = !!F.cost, price = (m) => (priced ? formPrice(e, f, m) : null);
    // The form chosen last time is kept, unless the card is priced and it can no longer be paid: then the first form that can (not the one the creature is in).
    const stale = priced && forms.some((m) => m.id === st.form) && !price(monOf(st.form)).ok;
    if (stale || !forms.some((m) => m.id === st.form)) st.form = (priced ? forms.find((m) => m.id !== now && price(m).ok) : null)?.id ?? (stale ? st.form : null) ?? forms.find((m) => m.id !== now)?.id ?? forms[0]?.id ?? null;
    const info = h('p', { class: 'cp-note', id: 'cp-form-info' }), cost = h('p', { class: 'cp-note', id: 'cp-form-price', hidden: true });
    const fill = () => {
      const m = st.form ? monOf(st.form) : null, p = m && price(m);
      info.textContent = m?.unknown ? `${m.name}: a form the DM named that this screen has no details of; the table decides if it can be taken.` : m ? `${m.name}: Challenge ${crText(m.cr)} · ${nice(m.size)} · AC ${m.ac} · ${m.hp} HP (yours stay) · Speed ${speedText(m)}` : '';
      cost.hidden = !p; cost.className = p && !p.ok ? 'cp-note cp-why' : 'cp-note';
      cost.textContent = p ? (p.ok ? `Costs ${p.text}; ${e.name} has ${p.left} left.` : `Not available: ${p.why}`) : '';
      const go1 = root.querySelector('#cp-use'); if (go1) go1.disabled = !!p && !p.ok;          // the card is already open when the form is changed
    };
    const sel = h('select', { id: 'cp-form', 'aria-label': 'Form', onchange: () => { st.form = sel.value; fill(); } });
    const label = (m) => { const p = price(m); return !p ? m.name : p.ok ? `${m.name} · ${p.text} (${p.left} left)` : `${m.name} · not available`; };
    for (const [heading, group] of groups) sel.append(h('optgroup', { label: heading }, ...group.map((m) => h('option', { value: m.id, text: label(m), selected: m.id === st.form, 'data-ok': priced ? String(price(m).ok) : false }))));
    fill();
    const m0 = st.form ? monOf(st.form) : null, p0 = m0 && price(m0), off = !!p0 && !p0.ok;       // the form chosen at first: its button starts off if it cannot be paid
    const hrs = `${F.hours} hour${F.hours === 1 ? '' : 's'}`;
    return {
      key: `${e.id}:${f.id}`, title: f.name,
      note: `${usesLeft(e, f)} of ${f.uses.max} uses left. ${TIME[f.action.time]}. A form of Challenge ${crText(F.maxCr)} or lower${Object.entries(F.typeMaxCr ?? {}).map(([t, n]) => `, a ${t} up to ${crText(n)}`).join('')}${F.forms?.length ? `, or one of the ${F.forms.length} the DM named` : ''}${F.fly ? '' : ', with no Fly Speed'}, for up to ${hrs}${F.tempHp ? `, with ${F.tempHp} Temporary Hit Points` : ''}.`,
      body: [now ? h('p', { class: 'cp-form-now', id: 'cp-form-now', text: `${e.name} is in the form of a ${formName(e)}.` }) : null,
        h('label', { class: 'cp-f' }, h('span', { text: now ? 'Change to' : 'Take the form of' }), sel), info, cost],
      buttons: formButtons({ now, leave: !!o.leave, off, change: () => (st.form ? { type: 'feature', actor: e.id, feature: f.id, form: st.form } : null), leaveSend: { type: 'feature', actor: e.id, feature: f.id } }),
      reopen: () => formPanel(e, f, o),
    };
  }

  // ---------- Divine Intervention, Mystic Arcanum, the at-will Invocations...: cast a spell through the feature ----------
  // `freeCast`: `atWill` (no uses), `self` (on the caster only: the cast is sent at once, aimed at the caster), `dark` (Dim Light or Darkness only; the engine checks), `sureSave`.
  // The cast itself, from the panel's button or from a row of the Spells group (a monster's spell through its line, T273): what the cast carries, then the aiming (or the cast at once, on itself).
  // A hero's label says no slot is spent; a monster's says the line's uses (at will, or how many a day are left).
  function castFree(e, f, spell) {
    const fc = f.freeCast, sp = SPELLS[spell], how = isMonsterCast(e, f) ? monsterCast(e, f).how : '';
    close(); setPending({ actor: e.id, spell, extra: { via: f.id }, label: `${f.name}: ${how ? how[0].toLowerCase() + how.slice(1) : 'no spell slot'}`, reopen: () => freePanel(e, f) });
    if (fc.self) act({ type: 'cast', actor: e.id, spell, ...(sp.aim === 'self' || sp.aim === 'none' ? {} : { target: e.id }) });
    else castSpell(e, spell);
  }
  castViaLine = (e, featId, spell) => { const f = (e.feats ?? []).find((x) => x.id === featId); if (f && isMonsterCast(e, f) && SPELLS[spell]) castFree(e, f, spell); };
  function freePanel(e, f) {
    const mon = isMonsterCast(e, f), fc = f.freeCast, list = freeSpells(f).filter((sp) => !mon || sp.time !== 'reaction'), st = mem(`${e.id}:${f.id}`, () => ({ spell: null }));
    if (!list.some((s) => s.id === st.spell)) st.spell = list[0]?.id ?? null;
    const sel = h('select', { id: 'cp-spell', 'aria-label': 'Spell', onchange: () => { st.spell = sel.value; } },
      ...list.map((sp) => h('option', { value: sp.id, text: `${sp.name} (${sp.level ? `level ${mon && fc.level ? fc.level : sp.level}` : 'cantrip'}${mon && sp.time !== 'action' ? ` · ${TIME[sp.time] ?? sp.time}` : ''}${rollLabel(sp.roll) ? ` · ${rollLabel(sp.roll)}` : ''})`, selected: sp.id === st.spell })));
    const rules = [fc.atWill ? 'As often as you like, with no spell slot.' : `${usesLeft(e, f)} left${f.uses?.recharge === 'long' ? ' today' : ''}. Casts with no spell slot.`, fc.self ? `On ${e.name} only.` : '', fc.dark ? 'Works only in Dim Light or Darkness.' : '',
      fc.sureSave ? 'Its saving throw is a success, with no roll.' : '', fc.time === 'action' ? 'A Magic action.' : ''].filter(Boolean).join(' ');
    return {
      key: `${e.id}:${f.id}`, title: f.name, note: [rules, mon && fc.level ? `Cast at level ${fc.level}, and no higher.` : '', f.text].filter(Boolean).join(' '),
      body: [h('label', { class: 'cp-f' }, h('span', { text: 'Spell' }), sel)],
      buttons: [{ label: fc.self ? 'Cast' : 'Choose targets', primary: true, id: 'cp-use', run: () => { if (st.spell) castFree(e, f, st.spell); } }],
      reopen: () => freePanel(e, f),
    };
  }

  // ---------- Empowered Evocation and Overchannel: chosen with a cast ----------
  function evokerPanel(e) {
    const ef = featsOf(e, 'empowered'), of = featsOf(e, 'overchannel'), list = evokerSpells(e);
    const st = mem(`${e.id}:evoker`, () => ({ spell: null, empower: 'auto', over: false, slot: null }));
    const entry = list.find((x) => x.sp.id === st.spell) ?? list[0] ?? null;
    if (entry && entry.sp.id !== st.spell) { st.spell = entry.sp.id; st.empower = entry.rolls > 1 || entry.sp.repeat ? '0' : 'auto'; st.slot = null; }
    const sp = entry?.sp ?? null, draw = () => show(evokerPanel(e));
    const levels = sp ? (sp.level === 0 ? [] : slotsFor(e, sp, entry.over && st.over ? of.overchannel.maxSlot : 9)) : [];
    if (sp && sp.level > 0 && !levels.includes(st.slot)) st.slot = levels[0] ?? null;
    const rays = !!sp?.repeat, nRolls = sp ? (rays ? Math.max(1, targetCount(sp.def, e.level, st.slot ?? sp.level)) : entry.rolls) : 0;
    const spellSel = h('select', { id: 'cp-spell', 'aria-label': 'Spell', onchange: () => { st.spell = spellSel.value; st.empower = 'auto'; st.slot = null; st.over = false; const x = list.find((y) => y.sp.id === st.spell); if (x && (x.rolls > 1 || x.sp.repeat)) st.empower = '0'; draw(); } },
      ...list.map((x) => h('option', { value: x.sp.id, text: `${x.sp.name} (${x.sp.level ? `level ${x.sp.level}` : 'cantrip'})`, selected: x.sp.id === st.spell })));
    const body = [h('label', { class: 'cp-f' }, h('span', { text: 'Spell' }), spellSel)];
    if (sp && levels.length) body.push(h('div', { class: 'cp-f', 'data-part': 'slot' }, h('span', { text: 'Spell slot level' }),
      h('div', { class: 'cp-levels', role: 'group', 'aria-label': 'Slot level' }, ...levels.map((l) => h('button', { type: 'button', 'data-level': l, 'aria-pressed': String(st.slot === l), text: `Level ${l} (${e.slots?.[l] ?? 0} left)`, onclick: () => { st.slot = l; draw(); } })))));
    if (ef) {
      const add = mod(e.abil?.[ef.empowered.ability] ?? 10), can = !!entry?.empower;
      const opts = [['auto', 'Let the engine decide'], ['no', `Do not add the ${signedN(add)}`], ...Array.from({ length: nRolls }, (_, i) => [String(i), `${rays ? 'Ray' : 'Damage roll'} ${i + 1}`])];
      if (st.empower !== 'auto' && st.empower !== 'no' && Number(st.empower) >= nRolls) st.empower = 'auto';
      body.push(h('div', { class: 'cp-f', 'data-part': 'empower' }, h('span', { text: `${ef.name}: add ${signedN(add)} to one damage roll` }),
        !can ? h('p', { class: 'cp-note cp-why', text: sp ? `${sp.name} is not a ${nice(ef.empowered.school)} spell on the ${nice(ef.empowered.list)} list that deals damage.` : 'No spell to choose.' }) : h('p', { class: 'cp-note', text: nRolls > 1 ? `${sp.name} makes ${nRolls} ${rays ? 'rays' : 'damage rolls'}: choose the one it is added to.` : 'Added to the roll unless the spell also catches creatures that are not your foes; then the DM is told, or choose the roll here.' }),
        h('div', { class: 'cp-levels', role: 'group', 'aria-label': ef.name }, ...opts.map(([v, t]) => h('button', { type: 'button', 'data-empower': v, 'aria-pressed': String(st.empower === v), disabled: !can, text: t, onclick: () => { st.empower = v; draw(); } })))));
    }
    if (of) {
      const why = !sp ? 'No spell to choose.' : !entry.over ? (sp.level === 0 ? `${of.name} is for a spell of level 1 to ${of.overchannel.maxSlot}, not a cantrip.` : `${of.name} is for a damaging ${nice(of.overchannel.list)} spell cast with a slot of level 1 to ${of.overchannel.maxSlot}.`) : '';
      if (why) st.over = false;
      const c = overchannelCost(e, of, st.slot ?? sp?.level ?? 1);
      body.push(h('label', { class: `cp-check cp-opt${why ? ' off' : ''}`, 'data-part': 'overchannel' },
        h('input', { type: 'checkbox', id: 'cp-over', checked: st.over, disabled: !!why, onchange: (ev) => { st.over = ev.target.checked; draw(); } }),
        h('span', {}, h('b', { text: `${of.name}: the spell deals its maximum damage` }), h('small', { text: why || c.text }))));
    }
    const extra = () => ({ ...(ef && entry?.empower && st.empower !== 'auto' ? { empower: st.empower === 'no' ? false : Number(st.empower) } : {}), ...(of && st.over ? { overchannel: true } : {}),
      ...(sp && sp.level > 0 && st.slot && (st.slot > sp.level || st.over) ? { slot: st.slot } : {}) });
    const label = () => [ef && entry?.empower && st.empower !== 'auto' && st.empower !== 'no' ? ef.name : '', of && st.over ? of.name : ''].filter(Boolean).join(' + ');
    return {
      key: `${e.id}:evoker`, title: 'Cast with Evoker options', note: [ef?.text, of ? `Overchannel: ${overchannelCost(e, of, 1).free ? 'the next use is free' : `the next use costs ${overchannelCost(e, of, 1).n + 1}d${of.overchannel.die} Necrotic a slot level`}.` : ''].filter(Boolean).join(' '),
      body: list.length ? body : [h('p', { class: 'cp-note', text: `${e.name} has no spell that ${[ef?.name, of?.name].filter(Boolean).join(' or ')} applies to.` })],
      buttons: list.length ? [{ label: sp?.aim === 'self' || sp?.aim === 'none' ? `Cast ${sp?.name ?? ''}` : 'Choose targets', primary: true, id: 'cp-use', run: () => {
        if (!sp) return;
        close(); setPending({ actor: e.id, spell: sp.id, extra: extra(), label: label(), reopen: () => evokerPanel(e) });
        castSpell(e, sp.id);
      } }] : [],
      reopen: () => evokerPanel(e),
    };
  }

  // ---------- Repelling Blast: how far each creature the cantrip hits is pushed ----------
  function repelPanel(e, f) {
    const R = f.repel, sp = SPELLS[R.spell], steps = Array.from({ length: R.feet / 5 }, (_, i) => (i + 1) * 5), st = mem(`${e.id}:${f.id}`, () => ({ feet: R.feet }));
    if (st.feet !== 0 && !steps.includes(st.feet)) st.feet = R.feet;
    const draw = () => show(repelPanel(e, f));
    return {
      key: `${e.id}:${f.id}`, title: f.name, note: `Each Large or smaller creature ${sp?.name ?? spellName(R.spell)} hits with an attack roll is pushed straight away from you, up to ${R.feet} feet. ${f.text}`,
      body: [h('div', { class: 'cp-f', 'data-part': 'repel' }, h('span', { text: 'Push each creature hit' }),
        h('div', { class: 'cp-levels', role: 'group', 'aria-label': 'Distance' }, ...[0, ...steps].map((n) => h('button', { type: 'button', 'data-feet': n, 'aria-pressed': String(st.feet === n), text: n ? `${n} ft` : 'Not at all', onclick: () => { st.feet = n; draw(); } }))))],
      buttons: [{ label: sp?.aim === 'self' || sp?.aim === 'none' ? `Cast ${sp.name}` : 'Choose targets', primary: true, id: 'cp-use', run: () => {
        if (!sp) return;
        close(); setPending({ actor: e.id, spell: sp.id, extra: st.feet ? { repel: st.feet } : {}, label: st.feet ? `${f.name}: ${st.feet} ft` : '', reopen: () => repelPanel(e, f) });
        castSpell(e, sp.id);
      } }],
      reopen: () => repelPanel(e, f),
    };
  }

  // ---------- Superior Hunter's Prey: another creature takes the mark's damage too ----------
  function preyPanel(e, f) {
    const M = f.markSpread, st = mem(`${e.id}:${f.id}`, () => ({ attack: null, prey: null })), weapons = (e.attacks ?? []).filter((a) => !a.spell);
    if (!weapons.some((a) => a.id === st.attack)) st.attack = weapons[0]?.id ?? null;
    const cands = preyCandidates(S(), e, f), marked = markedBy(S(), e, f).map((id) => S().entities[id]?.name).filter(Boolean), why = preyWhy(S(), e, f);
    if (!cands.some((m) => m.x.id === st.prey)) st.prey = cands[0]?.x.id ?? null;
    const aSel = h('select', { id: 'cp-attack', 'aria-label': 'Attack', onchange: () => { st.attack = aSel.value; } }, ...weapons.map((a) => h('option', { value: a.id, text: `${a.name} (${signedN(a.bonus)}, ${a.damage} ${a.dtype})`, selected: a.id === st.attack })));
    const pSel = h('select', { id: 'cp-prey', 'aria-label': 'Second creature', onchange: () => { st.prey = pSel.value; } }, ...cands.map((m) => h('option', { value: m.x.id, text: `${m.x.name} · ${m.d} ft from the mark${seen(m.x)}`, selected: m.x.id === st.prey })));
    return {
      key: `${e.id}:${f.id}`, title: f.name, note: `Once a turn, when an attack damages a creature you have marked, the mark's extra damage also hits another creature you can see within ${M.range} feet of it. ${marked.length ? `Marked now: ${marked.join(', ')}.` : ''}`,
      body: [why ? h('p', { class: 'cp-note cp-why', id: 'cp-why', text: why }) : null,
        h('label', { class: 'cp-f' }, h('span', { text: 'Attack' }), aSel),
        h('label', { class: 'cp-f' }, h('span', { text: 'Second creature' }), cands.length ? pSel : h('p', { class: 'cp-note', text: `Nobody else is within ${M.range} feet of a marked creature.` })),
        h('p', { class: 'cp-note', text: 'Then tap the marked creature to attack it. The engine checks the mark, sight and distance, and says why if it refuses.' })],
      buttons: [{ label: 'Choose target', primary: true, id: 'cp-use', run: () => {
        if (!st.attack || !st.prey) return show(preyPanel(e, f), 'Choose an attack and a second creature.');
        const a = weapons.find((x) => x.id === st.attack);
        close(); armAttack({ id: a.id, label: `${f.name}: ${S().entities[st.prey]?.name ?? ''}`, extra: { prey: st.prey } });
      } }],
      reopen: () => preyPanel(e, f),
    };
  }

  // ---------- Hurl Through Hell: with its use spent, a spell slot restores it (a Pact Magic slot for a Warlock, any slot for another caster: DEBT T88) ----------
  function hurlPanel(e, f) {
    const left = usesLeft(e, f) ?? 0, st = mem(`${e.id}:${f.id}`, () => ({ slot: 0 })), levels = slotLevels(e), word = slotWord(e), hell = f.id === 'hurl-through-hell';       // the words about an attack that hit are Hurl Through Hell's; another feature a slot restores is not about attacks
    if (st.slot && !levels.includes(st.slot)) st.slot = 0;
    if (left > 0) st.slot = 0;
    const draw = () => show(hurlPanel(e, f));
    const body = [h('p', { class: 'cp-note', text: left > 0 ? `${left} use left.${hell ? ' It follows an attack that hit this turn, once a turn, and takes no action.' : ` ${TIME[f.action.time]}.`}` : `No use left. A ${word} slot can restore it: choose its level.` }),
      left > 0 ? null : h('div', { class: 'cp-f', 'data-part': 'slot' }, h('span', { text: `${word === 'spell' ? 'Spell' : word} slot to spend` }),
        levels.length ? h('div', { class: 'cp-levels', role: 'group', 'aria-label': 'Slot level' }, ...levels.map((l) => h('button', { type: 'button', 'data-level': l, 'aria-pressed': String(st.slot === l), text: `Level ${l} (${e.slots[l]} left)`, onclick: () => { st.slot = l; draw(); } })))
          : h('p', { class: 'cp-note cp-why', text: `${e.name} has no ${word} slot left.` })),
      h('p', { class: 'cp-note', text: hell ? 'Then tap a creature you hit with an attack roll this turn.' : 'Then tap the creature it is for.' })];
    return {
      key: `${e.id}:${f.id}`, title: f.name, note: f.text, body,
      buttons: [{ label: 'Choose target', primary: true, id: 'cp-use', run: () => {
        if (left < 1 && !st.slot) return show(hurlPanel(e, f), levels.length ? `Choose the ${word} slot that restores it.` : `${e.name} has no use or slot left.`);
        close(); arm({ id: f.id, name: st.slot ? `${f.name} (level ${st.slot} slot)` : f.name, ...(st.slot ? { extra: { slot: st.slot } } : {}) });
      } }],
      reopen: () => hurlPanel(e, f),
    };
  }

  // ---------- a feature that costs a spell slot: choose its level (DEBT T88) ----------
  // The levels are those at or above `cost.slot` with a slot left; the choice goes as `slot` on the `feature` action. A feature that aims at one creature is armed with it
  // (a tap on the creature sends it, as Hurl Through Hell's is); one on the caster is sent at once. The engine checks again and says why it refuses.
  function slotPanel(e, f) {
    const a = f.action, lowest = a.cost.slot, aimed = slotAim(f) === 'creature', levels = slotLevels(e, lowest), word = slotWord(e);
    const st = mem(`${e.id}:${f.id}`, () => ({ slot: null, choice: null })), usesWhy = usesLeft(e, f) !== null && usesLeft(e, f) < (a.cost.n ?? 1) ? slotWhy(e, f) : '';
    if (!levels.includes(st.slot)) st.slot = levels[0] ?? null;
    const draw = () => show(slotPanel(e, f)), field = a.choice ? choiceField(e, f, st, draw) : null;
    const more = (l) => (a.cost.higher && l > lowest ? higherText(a.cost.higher, l - lowest) : '');
    const body = [
      h('p', { class: 'cp-note', id: 'cp-slot-sub', text: slotSub(e, f) }),
      levels.length ? h('div', { class: 'cp-f', 'data-part': 'slot' }, h('span', { text: `${word === 'spell' ? 'Spell' : word} slot to spend` }),
        h('div', { class: 'cp-levels', role: 'group', 'aria-label': 'Slot level' }, ...levels.map((l) => h('button', { type: 'button', 'data-level': l, 'aria-pressed': String(st.slot === l),
          text: `Level ${l} (${e.slots[l]} left)${more(l) ? ` · ${more(l)}` : ''}`, onclick: () => { st.slot = l; draw(); } }))))
        : h('p', { class: 'cp-note cp-why', id: 'cp-slot-why', text: `${e.name} has no spell slot of level ${lowest} or higher left for ${f.name}.` }),
      field,
      usesWhy ? h('p', { class: 'cp-note cp-why', id: 'cp-uses-why', text: usesWhy }) : null,
      aimed ? h('p', { class: 'cp-note', text: 'Then tap the creature. The engine checks the range and sight, and says why if it refuses.' }) : null];
    const off = !st.slot || !!usesWhy || (!!a.choice && !st.choice);
    return {
      key: `${e.id}:${f.id}`, title: f.name, note: f.text, body,
      buttons: [{ label: aimed ? 'Choose target' : `Use ${f.name}`, primary: true, id: 'cp-use', disabled: off,
        ...(aimed ? { run: () => { close(); arm({ id: f.id, name: `${f.name} (level ${st.slot} slot)`, extra: { slot: st.slot, ...choiceExtra(st) } }); } }
          : { send: () => ({ type: 'feature', actor: e.id, feature: f.id, slot: st.slot, ...choiceExtra(st) }) }) }],
      reopen: () => slotPanel(e, f),
    };
  }

  // ---------- Intimidating Presence: a list of creatures ----------
  function targetsPanel(e, f) {
    const a = f.action, far = a.target.creature.range[1], most = a.target.creature.count, p = payFor(e, f), G = gridOf(S().map);
    const st = mem(`${e.id}:${f.id}`, () => ({ picked: [] }));
    const all = creatures(e).filter((x) => x.id !== e.id).map((x) => ({ x, d: Math.round(G.dist(e.pos, x.pos) * FT) })).sort((m, n) => (m.x.side === e.side) - (n.x.side === e.side) || m.d - n.d);
    const reach = (m) => m.d <= far;
    st.picked = st.picked.filter((id) => all.some((m) => m.x.id === id && reach(m)));
    const draw = () => show(targetsPanel(e, f));
    const foes = all.filter((m) => m.x.side !== e.side && reach(m)).slice(0, most).map((m) => m.x.id);
    const near = all.filter(reach), beyond = all.length - near.length;       // those beyond reach are a count, not rows: the card stays short on a phone
    const rows = near.map((m) => {
      const on = st.picked.includes(m.x.id), off = !on && st.picked.length >= most;
      return h('label', { class: `cp-check cp-opt${off ? ' off' : ''}`, 'data-target': m.x.id },
        h('input', { type: 'checkbox', 'data-pick': m.x.id, checked: on, disabled: off && !on, onchange: (ev) => { st.picked = ev.target.checked ? [...st.picked, m.x.id] : st.picked.filter((i) => i !== m.x.id); draw(); } }),
        h('span', {}, h('b', { text: m.x.side === e.side ? `${m.x.name} (ally)` : m.x.name }), ` · ${m.d} ft`, h('small', { text: off ? `Up to ${most} creatures.` : '' })));
    });
    return {
      key: `${e.id}:${f.id}`, title: f.name,
      note: `${[TIME[a.time], p.own ? `${usesLeft(e, f)} left` : '', p.rage ? `none left, so a use of ${nice(a.orCost.resource)} pays for it (${p.have} left)` : ''].filter(Boolean).join(' · ')}. ${f.text}`,
      body: [h('div', { class: 'cp-row cp-quick' }, h('button', { type: 'button', id: 'cp-foes', text: 'All foes in range', onclick: () => { st.picked = foes; draw(); } }), h('button', { type: 'button', id: 'cp-none', text: 'None', onclick: () => { st.picked = []; draw(); } })),
        h('div', { class: 'cp-f', role: 'group', 'aria-label': 'Targets' }, ...(rows.length ? rows : [h('p', { class: 'cp-note', text: `Nobody else is within ${far} feet.` })]), beyond ? h('p', { class: 'cp-note', 'data-beyond': beyond, text: `${beyond} more ${beyond === 1 ? 'is' : 'are'} beyond ${far} feet.` }) : null)],
      buttons: [{ label: st.picked.length ? `Use ${f.name} on ${st.picked.length}` : `Use ${f.name}`, primary: true, id: 'cp-use', send: () => (st.picked.length ? { type: 'feature', actor: e.id, feature: f.id, targets: [...st.picked] } : (show(targetsPanel(e, f), 'Choose at least one creature.'), null)) }],
      reopen: () => targetsPanel(e, f),
    };
  }

  // ---------- Brutal Strike and Cunning Strike: chosen with an attack ----------
  const attackExtra = (st) => ({ ...(st.use ? { use: st.use } : {}), ...(st.brutal ? { brutal: st.brutal } : {}), ...(st.cunning.length ? { cunning: [...st.cunning] } : {}) });
  function strikePanel(e, a) {
    const ch = strikeChoices(S(), e, a) ?? { brutal: null, cunning: null, use: null }, key = `${e.id}:strike:${a.id}`;
    const shown = armed(S(), e, a);                      // the numbers as a spell or feature has changed them (imbue.js)
    const st = mem(key, () => ({ brutal: null, cunning: [], use: null }));
    if (!ch.use || ch.use.why) st.use = null;
    if (!ch.brutal || ch.brutal.why || !ch.brutal.options.some((o) => o.id === st.brutal)) st.brutal = null;
    if (!ch.cunning || ch.cunning.why) st.cunning = [];
    else st.cunning = st.cunning.filter((id) => ch.cunning.options.some((o) => o.id === id && !optionWhy(e, o)));
    const draw = () => show(strikePanel(e, a));
    const body = [];
    if (ch.use) {
      const u = ch.use;
      body.push(h('div', { class: 'cp-f', 'data-part': 'use' }, h('span', { text: `${u.name}: used with this attack, it changes the weapon for 10 minutes` }),
        u.why ? h('p', { class: 'cp-note cp-why', text: u.why }) : null,
        h('label', { class: `cp-check cp-opt${u.why ? ' off' : ''}`, 'data-use': u.id },
          h('input', { type: 'checkbox', checked: st.use === u.id, disabled: !!u.why, onchange: (ev) => { st.use = ev.target.checked ? u.id : null; draw(); } }),
          h('span', {}, h('b', { text: u.name })))));
    }
    if (ch.brutal) {
      const b = ch.brutal;
      body.push(h('div', { class: 'cp-f', 'data-part': 'brutal' }, h('span', { text: `${b.name}: give up Advantage from Reckless Attack for ${b.dice} more damage and one effect` }),
        b.why ? h('p', { class: 'cp-note cp-why', text: b.why }) : null,
        h('div', { class: 'cp-levels', role: 'group', 'aria-label': b.name }, ...b.options.map((o) => h('button', { type: 'button', 'data-brutal': o.id, 'aria-pressed': String(st.brutal === o.id), disabled: !!b.why, text: o.name,
          onclick: () => { st.brutal = st.brutal === o.id ? null : o.id; draw(); } })))));
    }
    if (ch.cunning) {
      const c = ch.cunning, cost = (ids) => ids.reduce((n, id) => n + (c.options.find((o) => o.id === id)?.cost ?? 0), 0), spent = cost(st.cunning);
      body.push(h('div', { class: 'cp-f', 'data-part': 'cunning' }, h('span', { text: `${c.name}: give up Sneak Attack dice (${e.features.sneak}) for an effect; at least one die stays` }),
        c.why ? h('p', { class: 'cp-note cp-why', text: c.why }) : h('p', { class: 'cp-note', 'data-dice': `${spent}`, text: `${spent} of ${c.dice} dice spent; ${c.max === 1 ? 'one effect' : `up to ${c.max} effects`} an attack.` }),
        ...c.options.map((o) => {
          const on = st.cunning.includes(o.id), gear = optionWhy(e, o), left = c.dice - spent - o.cost;
          const why = c.why || gear || (!on && st.cunning.length >= c.max ? `Only ${c.max === 1 ? 'one effect' : `${c.max} effects`} an attack.` : !on && left < 1 ? `Costs ${o.cost} ${o.cost === 1 ? 'die' : 'dice'}; one must stay to deal Sneak Attack.` : '');
          return h('label', { class: `cp-check cp-opt${why && !on ? ' off' : ''}`, 'data-cunning': o.id },
            h('input', { type: 'checkbox', checked: on, disabled: !!why && !on, onchange: (ev) => { st.cunning = ev.target.checked ? [...st.cunning, o.id] : st.cunning.filter((i) => i !== o.id); draw(); } }),
            h('span', {}, h('b', { text: o.name }), ` · costs ${o.cost} ${o.cost === 1 ? 'die' : 'dice'}`, h('small', { text: why || optionNeeds(o).join('. ') })));
        })));
    }
    const names = [st.use ? ch.use.name : '', st.brutal ? ch.brutal.options.find((o) => o.id === st.brutal).name : '', ...st.cunning.map((id) => ch.cunning.options.find((o) => o.id === id).name)].filter(Boolean);
    return {
      key, title: `${a.name}: strike options`, note: `${signedN(shown.bonus)} to hit, ${shown.damage} ${shown.alt ? `${shown.dtype} or ${shown.alt.join(' or ')}` : shown.dtype}. Pick what goes with this attack, then tap the target. Nothing picked is a plain attack.`, body,
      buttons: [{ label: names.length ? `Choose target (${names.join(' + ')})` : 'Choose target', primary: true, id: 'cp-use', run: () => { close(); armAttack({ id: a.id, ...(names.length ? { label: names.join(' + '), extra: attackExtra(st) } : {}) }); } }],
      reopen: () => strikePanel(e, a),
    };
  }

  // ---------- Self-Restoration: which condition ends with the turn ----------
  const curable = (e) => { const sc = (e.feats ?? []).find((f) => f.selfCure); return sc ? { name: sc.name, list: sc.selfCure.conditions.filter((c) => e.cond?.[c]) } : null; };
  function curePanel(e) {
    const { name, list } = curable(e);
    return {
      key: `${e.id}:cure`, title: name, note: `${e.name} has more than one of the conditions ${name} ends. Choose the one that ends with this turn.`,
      body: [h('div', { class: 'cp-levels', role: 'group', 'aria-label': 'Condition to end' }, ...list.map((c) => h('button', { type: 'button', 'data-cure': c, text: `End ${conditionName(c)}`, onclick: () => go(null, { send: { type: 'endTurn', actor: e.id, cure: c } }) })))],
      buttons: [{ label: 'End turn, DM chooses', id: 'cp-dm', send: { type: 'endTurn', actor: e.id } }],
      reopen: () => curePanel(e),
    };
  }

  // ---------- Metamagic ----------
  // Which options could apply to a spell, from the spell's own data. Only for greying a choice out; the engine
  // refuses what does not apply, and says why.
  const TRANSMUTE = ['acid', 'cold', 'fire', 'lightning', 'poison', 'thunder'];
  const AFTER_ROLL = ['empowered', 'seeking'];
  function spellFacts(sp) {
    const types = [], save = { is: false };
    const walk = (steps) => { for (const st of steps ?? []) { if (!st || typeof st !== 'object') continue; if ('save' in st) save.is = true; if ('damage' in st && st.type) types.push(st.type); for (const v of Object.values(st)) if (Array.isArray(v)) walk(v); else if (v && typeof v === 'object' && Array.isArray(v.effects)) walk(v.effects); } };
    walk(sp.def.effects);
    return { saves: save.is, types };
  }
  function reasonNot(opt, sp) {
    const id = opt.id, { saves, types } = spellFacts(sp), def = sp.def;
    if (AFTER_ROLL.includes(id)) return 'Decided after a roll: the DM applies it.';
    if ((id === 'careful' || id === 'heightened') && !saves) return 'Needs a spell that calls for saving throws.';
    if (id === 'quickened' && sp.time !== 'action') return 'Needs a spell cast as an action.';
    if (id === 'transmuted' && !types.some((t) => TRANSMUTE.includes(t))) return 'Needs a spell that deals Acid, Cold, Fire, Lightning, Poison or Thunder damage.';
    if (id === 'extended' && !/(minute|hour|day)/i.test(String(def.duration ?? ''))) return 'Needs a spell that lasts 1 minute or longer.';
    if (id === 'distant' && !(def.range === 'touch' || (typeof def.range === 'number' && def.range >= 5))) return 'Needs a spell with a range of Touch or 5 feet or more.';
    return '';
  }
  // The most options a spell may take: one, or what a feature allows while another is going (the view names a lasting effect, not its feature).
  function mostOptions(e) {
    let n = 1;
    for (const f of e.feats ?? []) {
      if (!f.metamagicMax) continue;
      const w = (e.feats ?? []).find((x) => x.id === f.metamagicMax.while);
      if (w && (S().effects ?? []).some((fx) => fx.source === e.id && fx.name === w.name)) n = Math.max(n, f.metamagicMax.n);
    }
    return n;
  }
  const spellsToCast = (e) => (e.spells ?? []).map((id) => SPELLS[id]).filter((sp) => sp && !AFTER_ROLL.includes(sp.id));

  function metaPanel(e, spellId) {
    const known = metamagicKnown(e), pool = known[0].metamagic.pool, left = e.uses?.[pool] ?? 0, most = mostOptions(e);
    const st = mem(`${e.id}:meta`, () => ({ spell: null, picked: [], careful: [], heightened: null, transmute: null }));
    if (spellId) st.spell = spellId;
    const list = spellsToCast(e);
    if (!list.some((s) => s.id === st.spell)) st.spell = list[0]?.id ?? null;
    const sp = SPELLS[st.spell];
    const draw = () => show(metaPanel(e));
    const cost = (ids) => ids.reduce((n, id) => n + (known.find((f) => f.metamagic.id === id)?.metamagic.cost ?? 0), 0);
    const spellSel = h('select', { id: 'cp-spell', 'aria-label': 'Spell', onchange: () => { st.spell = spellSel.value; st.picked = []; st.careful = []; st.heightened = null; st.transmute = null; draw(); } },
      ...list.map((s) => h('option', { value: s.id, text: `${s.name} (${s.level ? `level ${s.level}` : 'cantrip'})`, selected: s.id === st.spell })));
    const rows = known.map((f) => {
      const o = f.metamagic, why = sp ? reasonNot(o, sp) : '', on = st.picked.includes(o.id);
      const off = !!why || (!on && st.picked.length >= most);
      return h('label', { class: `cp-check cp-opt${off ? ' off' : ''}`, 'data-option': o.id },
        h('input', { type: 'checkbox', 'data-meta': o.id, checked: on, disabled: off && !on, onchange: (ev) => { st.picked = ev.target.checked ? [...st.picked, o.id] : st.picked.filter((x) => x !== o.id); draw(); } }),
        h('span', {}, h('b', { text: `${nice(o.id)} Spell` }), ` · ${o.cost} SP`, h('small', { text: why || (off ? `Only ${most} option${most === 1 ? '' : 's'} a spell.` : f.text) })));
    });
    const extra = [];
    if (st.picked.includes('careful')) {
      extra.push(h('div', { class: 'cp-f', 'data-extra': 'careful' }, h('span', { text: 'Careful Spell protects (up to your Charisma modifier, at least one)' }),
        ...creatures(e).map((x) => h('label', { class: 'cp-check' }, h('input', { type: 'checkbox', 'data-careful': x.id, checked: st.careful.includes(x.id),
          onchange: (ev) => { st.careful = ev.target.checked ? [...st.careful, x.id] : st.careful.filter((i) => i !== x.id); } }), h('span', { text: x.id === e.id ? `${x.name} (you)` : x.name })))));
    }
    if (st.picked.includes('heightened')) {
      extra.push(h('label', { class: 'cp-f', 'data-extra': 'heightened' }, h('span', { text: 'Heightened Spell: one target has Disadvantage on its first save' }),
        h('select', { id: 'cp-heightened', onchange: (ev) => { st.heightened = ev.target.value; } }, h('option', { value: '', text: 'Choose a target…' }),
          ...creatures(e).map((x) => h('option', { value: x.id, text: x.name, selected: st.heightened === x.id })))));
    }
    if (st.picked.includes('transmuted')) {
      const own = spellFacts(sp).types;
      extra.push(h('label', { class: 'cp-f', 'data-extra': 'transmuted' }, h('span', { text: 'Transmuted Spell: change the damage type to' }),
        h('select', { id: 'cp-transmute', onchange: (ev) => { st.transmute = ev.target.value; } }, h('option', { value: '', text: 'Choose a type…' }),
          ...TRANSMUTE.filter((t) => !own.includes(t)).map((t) => h('option', { value: t, text: nice(t), selected: st.transmute === t })))));
    }
    const total = cost(st.picked);
    const build = () => ({ metamagic: st.picked, ...(st.picked.includes('careful') ? { careful: st.careful } : {}), ...(st.picked.includes('heightened') && st.heightened ? { heightened: st.heightened } : {}),
      ...(st.picked.includes('transmuted') && st.transmute ? { transmute: st.transmute } : {}) });
    return {
      key: `${e.id}:meta`, title: 'Cast with Metamagic',
      note: `${left} Sorcery Points left${total ? `; this costs ${total}, leaving ${left - total}` : ''}. Up to ${most} option${most === 1 ? '' : 's'} a spell.`,
      body: [h('label', { class: 'cp-f' }, h('span', { text: 'Spell' }), spellSel), h('div', { class: 'cp-f' }, h('span', { text: 'Options you know' }), ...rows), ...extra],
      buttons: [{ label: sp?.aim === 'self' || sp?.aim === 'none' ? `Cast ${sp?.name ?? ''}` : 'Choose targets', primary: true, id: 'cp-use', run: () => {
        if (!sp) return;
        close(); setPending({ actor: e.id, spell: sp.id, extra: build(), twinned: st.picked.includes('twinned'), label: st.picked.length ? `${st.picked.map(nice).join(' + ')}: ${total} SP` : '', reopen: () => metaPanel(e, sp.id) });
        castSpell(e, sp.id);
      } }],
      reopen: () => metaPanel(e),
    };
  }

  // ---------- what a cast carries ----------
  function setPending(p) { pend = p; }
  // A cast is sent with what was chosen for it: Metamagic, or the feature that casts it.
  function decorate(action) {
    if (last && last.action !== action && action.type !== 'cast') last = null;        // a refusal of some other action (the DM's spawn) must not reopen the card of an earlier one
    if (action.type === 'shortRest' && action.recover === undefined) return restAction(action);
    if (action.type !== 'cast' || !pend || pend.actor !== action.actor || pend.spell !== action.spell) return action;
    const out = { ...action, ...structuredClone(pend.extra) };
    last = { action: out, spec: null, pend };
    return out;
  }
  const chosenFor = (e, spellId) => (pend && pend.actor === e.id && pend.spell === spellId ? pend : null);

  // ---------- the DM's Short Rest: Arcane Recovery and Natural Recovery ----------
  // features.js draws the Short Rest box; this adds a row for each member who has a recovery with a use left (app.js calls `restRows` after the box is drawn), and
  // `decorate` adds `recover` to the `shortRest` action from what was chosen.
  let rest = {};                                    // { creature id: { level: count } }
  function restRows(box) {
    rest = {};
    const go = box.querySelector('#dm-short-go');
    if (!go) return;
    for (const e of Object.values(S().entities).filter((x) => x.side === 'party' && !x.dead)) {
      const r = recoverOf(e);
      if (!r) continue;
      const picks = (rest[e.id] = {}), part = h('fieldset', { class: 'cp-rest', 'data-recover': e.id });
      const sum = h('p', { class: 'note cp-rest-sum', 'aria-live': 'polite' });
      const total = () => recoverLevels(r, picks).reduce((n, l) => n + l, 0);
      const draw = () => { sum.textContent = `${total()} of ${r.most} levels chosen`; for (const row of part.querySelectorAll('[data-level]')) { const l = +row.dataset.level; row.querySelector('output').textContent = picks[l] ?? 0; } };
      part.append(h('legend', { text: `${e.name}: ${r.f.name}` }), h('p', { class: 'note', text: `Slots back, none above level ${r.f.recover.max}, of a combined level up to ${r.most}. Once a Long Rest.` }));
      if (!r.rows.length) part.append(h('p', { class: 'note', text: `${e.name} has spent no slot of level ${r.f.recover.max} or lower.` }));
      for (const { level, spent } of r.rows) {
        const row = h('div', { class: 'cp-rest-row', 'data-level': level }), out = h('output', { text: '0', 'aria-label': `Level ${level} slots to recover` });
        const step = (d) => { const n = Math.max(0, Math.min(spent, (picks[level] ?? 0) + d)); if (d > 0 && total() + level > r.most) return; picks[level] = n; draw(); };
        row.append(h('span', { text: `Level ${level} (${spent} spent)` }), h('button', { type: 'button', 'data-step': -1, 'aria-label': `One fewer level ${level} slot`, text: '-', onclick: () => step(-1) }), out,
          h('button', { type: 'button', 'data-step': 1, 'aria-label': `One more level ${level} slot`, text: '+', onclick: () => step(1) }));
        part.append(row);
      }
      part.append(sum); draw();
      go.before(part);
    }
  }
  const restAction = (action) => {
    const recover = {};
    for (const [id, picks] of Object.entries(rest)) { const e = S().entities[id], r = e && recoverOf(e), levels = r ? recoverLevels(r, picks) : []; if (levels.length) recover[id] = levels; }
    return Object.keys(recover).length ? { ...action, recover } : action;
  };

  // ---------- the buttons of the action bar ----------
  // #2080: a pool's card opened anew (not the one a refusal opens again, which keeps the choice) is filled afresh: who is dying may have changed.
  const fresh = (e, f) => { const st = ui[`${e.id}:${f.id}`]; if (st && kindOf(f) === 'pool') st.picked = st.typed = false; };
  const panelOf = (e, f, o) => (fresh(e, f), ({ modes: modesPanel, choice: choicePanel, form: formPanel, pool: poolPanel, targets: targetsPanel, exchange: exchangePanel, swap: swapPanel, free: freePanel, evoker: evokerPanel, repel: repelPanel, prey: preyPanel, hurl: hurlPanel, slot: slotPanel })[kindOf(f)](e, f, o));
  function buttons(e) {
    const out = chooserButtons(S(), e).map(({ label, sub, cls, why, feature, f }) => ({ label, sub, cls, why, feature, onClick: () => show(panelOf(e, f)) }));
    if (metamagicKnown(e).length && spellsToCast(e).length) {
      const known = metamagicKnown(e), pool = known[0].metamagic.pool, left = e.uses?.[pool] ?? 0;
      const here = pend && pend.actor === e.id;
      out.push({ label: 'Metamagic', sub: `${left} Sorcery Points${here && pend.label ? ` · ${pend.label}` : ''}`, cls: here && pend.extra.metamagic?.length ? 'armed' : '', why: '', feature: 'metamagic', onClick: () => show(metaPanel(e, here ? pend.spell : null)) });
    }
    return out;
  }

  // ---------- the sheet ----------
  const pickable = (f) => kindOf(f) !== null;
  function sheetBanner(e) {
    const now = formOf(e);
    if (!now) return '';
    const f = (e.feats ?? []).find((x) => kindOf(x) === 'form');
    return `<p class="note cp-form-banner" id="sheet-form">In the form of a ${formName(e).replace(/[<>&"]/g, '')}. Hit Points, mental scores, features and proficiencies are the druid's own; the rest is the Beast's.${f && mine(e) ? ' <button type="button" data-leave-form="' + f.id + '">Leave the form</button>' : ''}</p>`;
  }
  function bindSheet(rootEl, e) {
    if (!mine(e)) return;
    for (const b of rootEl.querySelectorAll('[data-feat-use]')) {
      const f = (e.feats ?? []).find((x) => x.id === b.dataset.featUse);
      if (f) b.onclick = () => show(panelOf(e, f));
    }
    for (const b of rootEl.querySelectorAll('[data-meta-open]')) b.onclick = () => (metamagicKnown(e).length ? show(metaPanel(e)) : toast(`${e.name} knows no Metamagic options yet: choose them on the sheet.`));
    for (const b of rootEl.querySelectorAll('[data-leave-form]')) b.onclick = () => act({ type: 'feature', actor: e.id, feature: b.dataset.leaveForm });
  }

  return {
    buttons, decorate, bindSheet, restRows,
    // Opens the strike options of an attack (the Attacks tab's Brutal Strike and Cunning Strike rows).
    openAttack(e, id) { const a = (e.attacks ?? []).find((x) => x.id === id); if (a && strikeChoices(S(), e, a)) show(strikePanel(e, a)); },
    // Self-Restoration: at the end of a turn with more than one of its conditions, ask which ends. Returns true if it asked (the turn is not ended yet).
    askCure(e) { const c = e && e.abil && mine(e) && curable(e); if (!c || c.list.length < 2) return false; show(curePanel(e)); return true; },
    // Opens the chooser of a feature (the panel's Features row, and the sheet's Use button).
    openFeature(e, id, o) { const f = (e.feats ?? []).find((x) => x.id === id); if (f && needsChoice(f)) show(panelOf(e, f, o)); }, sheetBanner, pickable, chosenFor,
    // A spell armed with Metamagic that needs more targets (Twinned): the most it may take now, one more than the chosen slot gives
    // (the engine's own count, casting.js: `Math.max(slot, sp.level) + 1`; #624).
    most(e, sp, n, slot = null) { return chosenFor(e, sp.id)?.twinned ? twinnedMost(sp, e.level, slot) : n; },
    hint(e, spellId) { const p = chosenFor(e, spellId); return p?.label ? ` · ${p.label}` : ''; },
    // Called on every redraw: a choice for a spell that is no longer armed is forgotten.
    sync(mode) {
      if (!S()) return close();
      last = null;
      if (pend && !(mode?.kind === 'spell' && mode.id === pend.spell)) pend = null;
      if (open && !S().entities[open.key.split(':')[0]]) close();
    },
    // The engine refused something we sent: say why in the panel it came from, with the choice kept.
    refused(msg) {
      if (!last) return false;
      const { spec, pend: p } = last; last = null;
      if (p) { pend = p; show((p.reopen ?? (() => metaPanel(S().entities[p.actor], p.spell)))(), msg); return true; }
      if (!spec?.reopen) return false;
      show(spec.reopen(), msg); return true;
    },
    isOpen: () => !!open,
    close,
  };
}
