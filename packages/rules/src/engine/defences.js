// What a creature's features and spells do about a hit or the damage it takes (Warding Bond, lessening, resisting, wards), and the Levitate and Meld into Stone steps.
import { roll } from '../rng.js';
import { DAMAGE_TYPES } from '../content/schema.js';
import { effectsOf, endEffect, ON, startEffect, turnKey, useUp } from '../durations.js';
import { apart, FT, ground, surfaces, under, HEADROOM } from '../space.js';
import { windShot } from '../zones.js';
import { canReact, instruction, reactionsOf } from '../reactions.js';
import { has, modifiers, sensesOf } from '../modifiers.js';
import { ask, current, tellDM } from './shared.js';
import { aloft, lookAround, unfollow } from './world.js';
import { dealt } from './rolls.js';
import { projectile } from '../weapons.js';
import { seesFor } from './encounter.js';

// The `meld` step: the caster (`t`) is merged with the wall the cast aimed at (`f.src.wall`) for as long as the spell's effect lasts. The mark is `melded`
// on the creature: { fx, level, x, y, at }, the effect that holds it, the point on the wall, and the space it went in from (its `pos` stays there; it
// fills no space, see `living`). It has no hiding left to keep, and a hold or a ride is not part of this (the cast refuses a mounted caster). The effect's
// part (`meld: true`) is what brings it out again when the effect ends, by whatever means (`ON.meldEnd` below). False when there is no effect to hang it on.
export function meldInto(s, t, f, ev) {
  const fx = f.src.fx ? effectsOf(s).find((x) => x.id === f.src.fx) : null, w = f.src.wall;
  if (!fx || !w || t.melded) return false;
  delete t.hiding;
  if (t.follow) unfollow(s, t, ev);
  t.melded = { fx: fx.id, level: w.level, x: w.x, y: w.y, at: { q: t.pos.q, r: t.pos.r, z: t.pos.z } };
  fx.parts.push({ target: t.id, meld: true });
  ev.push({ type: 'note', id: t.id, text: `${t.name} steps into the stone` });
  return true;
}
// The `levitate` step (Levitate; docs/specs/rules-expansion.md, "Build notes: Levitate"): one creature rises vertically up to 20 feet (to a ceiling's headroom if that is lower) and is held there by the lasting effect
// (a `held` part, the Reverse Gravity one, with `gentle: true`). It is hurt by no fall and is not struck by a ceiling: it stops under it. Ending the spell lowers it gently (`ON.levitateEnd`).
export const LEVITATE = 20;
export function levitate(s, t, f, ev) {
  const fx = f.src.fx ? effectsOf(s).find((x) => x.id === f.src.fx) : null;
  const note = (text) => ev.push({ type: 'manual', actor: f.actor, name: f.src.name, partial: true, text });
  if (!fx || !s.map) return note(`${f.src.name} lifts ${t.name} into the air, which the engine cannot place on this map. The DM raises ${t.name} up to ${LEVITATE} feet and holds it there until the spell ends.`);
  for (const q of fx.parts) if (q.held && q.target === t.id && !q.ended && !(q.held.q === t.pos.q && q.held.r === t.pos.r && q.held.z === (t.pos.z ?? 0))) q.ended = true;
  if (t.dead || t.melded || fx.parts.some((q) => q.held && q.target === t.id && !q.ended)) return;
  if (t.riding || t.rider) return note(`${t.name} is riding or being ridden and would be lifted, and the engine would part the pair. The DM raises ${t.name} up to ${LEVITATE} feet and holds it there until ${f.src.name} ends.`);
  const from = { ...t.pos }, z0 = from.z ?? 0;
  const ceiling = surfaces(s.map, from).find((x) => x.z > z0 + HEADROOM - 1e-9), stop = Math.min(z0 + LEVITATE, ceiling ? ceiling.z - HEADROOM : Infinity);
  if (stop > z0 + 1e-9) {
    t.pos = { q: from.q, r: from.r, z: stop };
    ev.push({ type: 'moved', id: t.id, path: [from, { ...t.pos }], forced: true });
  }
  fx.parts.push({ target: t.id, held: { q: t.pos.q, r: t.pos.r, z: t.pos.z ?? 0 }, gentle: true });
  lookAround(s, ev, [t]);
}
// The caster's change of altitude (`again: { time, shift: true }`, casting.js `againShift`): the held creature moves `dz` feet up (positive) or down in its own column. `levitateWhy` says why it cannot, or '' (it stays
// above the surface under it, and under a ceiling by its headroom); it changes nothing. `levitateShift` does it.
export function levitateWhy(s, t, dz) {
  const z = t.pos.z ?? 0, now = z + dz;
  if (dz > 0) { const c = surfaces(s.map, t.pos).find((x) => x.z > z + HEADROOM - 1e-9); if (c && now > c.z - HEADROOM + 1e-9) return `${t.name} can rise only to ${c.z - HEADROOM} feet there: a ceiling stops it.`; }
  else { const sf = under(s.map, t.pos); if (!sf) return `The engine finds no surface under ${t.name}.`; if (now < sf.z - 1e-9) return `${t.name} can go down only to the surface under it, ${sf.z} feet.`; }
  return '';
}
export function levitateShift(s, t, p, dz, ev) {
  const from = { ...t.pos }, now = (from.z ?? 0) + dz;
  t.pos = { q: from.q, r: from.r, z: now };
  p.held = { q: t.pos.q, r: t.pos.r, z: now };
  ev.push({ type: 'moved', id: t.id, path: [from, { ...t.pos }], forced: true });
  lookAround(s, ev, [t]);
}
// The spell ends (a `held` part with `gentle`, durations.js `endPart`): a creature still where the spell put it floats down to the surface under it, with no fall and no damage; one moved by other means, or
// held up by something else (its own flight, another spell), is the gravity pass's as ever.
ON.levitateEnd = (s, ev, t, p) => {
  if (t.dead || !s.map || !(p.held.q === t.pos.q && p.held.r === t.pos.r && p.held.z === (t.pos.z ?? 0))) return;
  if (ground(s.map, t.pos) || aloft(s, t)) return;
  const sf = under(s.map, t.pos);
  if (!sf) return;
  const from = { ...t.pos };
  t.pos = { q: from.q, r: from.r, z: sf.z };
  ev.push({ type: 'note', id: t.id, text: `${t.name} floats gently to the ground` });
  ev.push({ type: 'moved', id: t.id, path: [from, { ...t.pos }], forced: true });
  lookAround(s, ev, [t]);
};
// Warding Bond (`mirror` on damage.taken; docs/specs/rules-expansion.md, "Build notes: #1148"). The effects that carry one: [{ fx, part, caster }].
const bondsOn = (s, id) => effectsOf(s).flatMap((fx) => fx.parts.filter((p) => !p.ended && p.modifier?.op === 'mirror' && (id === undefined || p.target === id)).map((part) => ({ fx, part, caster: s.entities[fx.source] })));
// Why a bond is over: its caster is at 0 Hit Points (or gone), or the two are more than `within` feet apart. Null while it holds, or when the engine cannot measure (no place for one of them).
function bondWhy({ fx, part, caster }, s) {
  const w = s.entities[part.target];
  if (!caster || caster.dead || caster.hp <= 0) return `${caster?.name ?? 'The caster'} is at 0 Hit Points`;
  if (w && !w.dead && caster.pos && w.pos && Number.isFinite(part.modifier.within) && apart(s, caster, w) * FT > part.modifier.within) return `${caster.name} and ${w.name} are more than ${part.modifier.within} feet apart`;
  return null;
}
// The bonds on creature `t` (or all, with none), each ended that is over.
export function bondHolds(s, ev, t) {
  for (const b of bondsOn(s, t?.id)) { const why = bondWhy(b, s); if (why) endEffect(s, ev, b.fx, why); }
}
// After every action: a bond whose caster is down or too far from the warded creature ends (settleBonds).
export function settleWards(s, ev) { bondHolds(s, ev, null); }
// A feature reaction `{ on: 'damaged', cut: { dice } }` (docs/specs/species.md, S10: Stone's Endurance): when its creature takes damage, of any kind and from
// anything, it may take its Reaction and spend a use of the feature to reduce the damage by the dice rolled (derive.js has put the modifier into them). Its instruction
// decides (never, always, or ask its player). Returns the cut for `damage`, or null. Not for damage that is nothing, nor with no use left.
export function lessenDamage(s, t, parts, ev) {
  if (t.object || !canReact(t) || !parts.some((p) => p.amount > 0)) return null;
  const r = reactionsOf(t).find((x) => x.kind === 'feature' && x.on === 'damaged' && x.reaction.cut && (t.uses?.[x.id] ?? 0) > 0);
  if (!r || !/^\d+d\d+([+-]\d+)?$/.test(r.reaction.cut.dice ?? '')) return null;
  const w = instruction(t, r);
  if (w === 'never') return null;
  if (w === 'ask') {
    const by = parts.find((p) => typeof p.by === 'string')?.by, src = by ? s.entities[by] : null;
    const a = ask(s, t, { trigger: 'damaged', ...(src && seesFor(s, t, src) ? { by: src.id } : {}) }, [{ reaction: r.id, name: r.name }]);
    if (a === null) { tellDM(t, r, `${t.name} takes damage.`, ev); return null; }
    if (a.take !== r.id) return null;
  }
  t.reactionUsed = true;
  t.uses[r.id]--;
  ev.push({ type: 'reaction', id: t.id, reaction: r.id, name: r.name, trigger: 'damaged' });
  const rr = roll(s, r.reaction.cut.dice);
  return { less: Math.max(0, rr.total), name: r.name, dice: rr.dice, bonus: rr.bonus };
}
// The damage of an attack that hit, as `dealt` works it out (rolls.js), with its first part marked as a hit's (`hit`): what a rider on a damaging hit goes by (above).
export function dealtHit(s, e, t, parts, sit, crit) {
  const out = dealt(s, e, t, parts, sit, crit);
  if (!sit?.hit || !e || e.object || !out.length) return out;
  return out.map((p, i) => (i === 0 ? { ...p, hit: true } : p));
}
// A feature reaction `{ on: 'damaged', resist: true }` (Superior Hunter's Defense): when its creature
// takes damage it may take its Reaction for Resistance to that damage, and to any other of that type
// until the end of the current turn (a part that ends then, `ends.who`). Not for a type it already
// resists or is immune to; damage of several types at once is the player's pick, so the DM is told and
// nothing is spent. Its instruction decides (always, never, or ask its player). Returns the type, or null.
export function braceAgainst(s, t, parts, m, ev) {
  if (t.object || !canReact(t)) return null;
  const r = reactionsOf(t).find((x) => x.kind === 'feature' && x.on === 'damaged' && x.reaction.resist);
  if (!r) return null;
  const w = instruction(t, r);
  if (w === 'never') return null;
  const has = (list, own, ty) => list === true || list.includes(ty) || (own ?? []).includes(ty);
  // Only damage of a type (the DM's untyped damage is none), and not a type it already resists or is immune to.
  const all = [...new Set(parts.filter((p) => p.amount > 0).map((p) => p.type))];
  if (!all.length || !all.every((ty) => DAMAGE_TYPES.includes(ty))) return null;
  const types = all.filter((ty) => !has(m.resist, t.resist, ty) && !has(m.immune, t.immune, ty));
  if (!types.length) return null;
  if (types.length > 1) {
    ev.push({ type: 'manual', actor: t.id, name: r.name, partial: true, text: `${t.name} takes ${types.join(' and ')} damage at once. ${r.name} gives Resistance to one type the player picks; if taken, the DM applies it and marks the Reaction used.` });
    return null;
  }
  if (w === 'ask') {
    const a = ask(s, t, { trigger: 'damaged', dtype: types[0] }, [{ reaction: r.id, name: r.name }]);
    if (a === null) { tellDM(t, r, `${t.name} takes ${types[0]} damage.`, ev); return null; }
    if (a.take !== r.id) return null;
  }
  t.reactionUsed = true;
  ev.push({ type: 'reaction', id: t.id, reaction: r.id, name: r.name, trigger: 'damaged', dtype: types[0] });
  if (s.encounter) {
    const fx = startEffect(s, { name: r.name, spell: null, source: t.id, conc: false, duration: 'special' });
    fx.bound = true;
    fx.parts.push({ target: t.id, modifier: { on: 'damage.taken', op: 'resist', types: [types[0]] }, ends: { on: 'turnEnd', who: current(s) } });
    ev.push({ type: 'effectStart', fx: fx.id, name: fx.name, source: t.id, conc: false, lasts: 'until the end of the current turn', targets: [t.id] });
  }
  return types[0];
}
// Investment of the Chain Master's Resistance (`invest.ward`; docs/specs/companions.md, C9c): "When the familiar takes damage,
// you can take a Reaction to grant it Resistance against that damage." `t` is a familiar its master made with the feature's
// spell; the master, able to take a Reaction, takes it by its instruction (reactions.js: always by default, never, or ask its
// player; the DM is told for one of the DM's). Resistance then applies to every part of this damage. Not taken when there is
// nothing to resist (no damage, or only damage of types it resists or is immune to already). Returns whether it was taken.
export function wardFor(s, t, parts, m, ev) {
  const b = t.bond, mm = b?.kind === 'familiar' && typeof b.to === 'string' && Object.hasOwn(s.entities, b.to) ? s.entities[b.to] : null;
  if (!mm || mm.id === t.id || mm.object || !canReact(mm)) return false;
  const r = reactionsOf(mm).find((x) => x.on === 'familiarDamaged' && x.spell === b.source);
  if (!r) return false;
  const w = instruction(mm, r, s);             // `ask` by default for a master a player runs (reactions.js, defaultOf)
  if (w === 'never') return false;
  const has = (list, own, ty) => list === true || list.includes(ty) || (own ?? []).includes(ty);
  // Only damage of a type, as Superior Hunter's Defense (the DM's untyped damage is none; review of #467, 4).
  if (!parts.some((p) => p.amount > 0 && DAMAGE_TYPES.includes(p.type) && !has(m.resist, t.resist, p.type) && !has(m.immune, t.immune, p.type))) return false;
  if (w === 'ask') {
    const types = [...new Set(parts.filter((p) => p.amount > 0).map((p) => p.type))];
    const a = ask(s, mm, { trigger: 'familiarDamaged', ...(types.length === 1 && DAMAGE_TYPES.includes(types[0]) ? { dtype: types[0] } : {}) }, [{ reaction: r.id, name: `${r.name}: Resistance for ${t.name}` }]);
    if (a === null) { tellDM(mm, r, `${t.name} takes damage.`, ev); return false; }
    if (a.take !== r.id) return false;
  }
  mm.reactionUsed = true;
  ev.push({ type: 'reaction', id: mm.id, reaction: r.id, name: r.name, trigger: 'familiarDamaged', for: t.id });
  return true;
}
// When a creature hits one with `afterHit` (Multiattack Defense) with an attack roll, the attacker gets
// that modifier against it until the end of the current turn, once a turn.
export function afterHit(s, e, t, ev) {
  if (!s.encounter || e.object || t.object) return;
  for (const f of t.feats ?? []) {
    if (!f.afterHit) continue;
    const now = current(s);
    if (effectsOf(s).some((fx) => fx.feature === f.id && fx.source === t.id && fx.parts.some((p) => !p.ended && p.target === e.id && p.ends?.who === now))) continue;
    const fx = startEffect(s, { name: f.name, spell: null, source: t.id, conc: false, duration: 'special' });
    Object.assign(fx, { bound: true, feature: f.id });
    fx.parts.push({ target: e.id, modifier: structuredClone(f.afterHit.modifier), against: t.id, ends: { on: 'turnEnd', who: now } });
    ev.push({ type: 'effectStart', fx: fx.id, name: fx.name, source: t.id, conc: false, lasts: 'until the end of the current turn', targets: [e.id] });
  }
}
// A creature that would drop to 0 Hit Points and has a modifier on `hp.zero` (Death Ward: `{ op: 'min', value: 1, uses: 1 }`) drops to that many
// instead, and the use ends the ward (SRD 5.2.1, Death Ward: "the target instead drops to 1 Hit Point, and the spell ends"). True if one held.
export function warded0(s, t, ev) {
  const z = modifiers(s, t, 'hp.zero', { target: t });
  if (z.min === null) return false;
  const name = effectsOf(s).find((fx) => z.used.some((p) => fx.parts.includes(p)))?.name ?? 'A ward';
  t.hp = Math.max(1, Math.min(t.maxHp, z.min));
  ev.push({ type: 'note', id: t.id, text: `${name}: ${t.hp} Hit Point${t.hp === 1 ? '' : 's'} left instead of 0` });
  useUp(s, ev, z.used);
  return true;
}
// A creature that missed with an attack roll and has `missed` (Studied Attacks) gains its modifier
// against that target, on a lasting effect bound to it, until `ends` (in a fight: there are no turns
// outside one, and an attack roll starts one).
export function studied(s, e, t, ev) {
  if (!s.encounter || e.object) return;
  for (const f of e.feats ?? []) {
    if (!f.missed) continue;
    const fx = startEffect(s, { name: f.name, spell: null, source: e.id, conc: false, duration: 'special' });
    fx.bound = true;
    fx.parts.push({ target: e.id, modifier: structuredClone(f.missed.modifier), against: t.id, ends: { ...f.missed.ends }, born: turnKey(s) });
    ev.push({ type: 'effectStart', fx: fx.id, name: fx.name, source: e.id, conc: false, lasts: 'until its parts end', targets: [e.id] });
  }
}
// Does a Wind Wall (zones.js `windShot`) stand across this ranged attack, and may the engine say it deflects it? Returns the reason the attack automatically misses, or null. Only an ordinary projectile counts (weapons.js `projectile`: an
// Ammunition or thrown weapon, as the attack names it); a spell attack and a melee attack are not affected. A ranged attack the engine cannot tell is one (a monster's stat-block attack, which names no weapon) is not changed: it is rolled as
// usual and the DM is told once, for that attacker and attack while the wall stands, that the wall may deflect it (a partial `manual`: the DM alone). Docs/specs/rules-expansion.md, "Build notes: Wind Wall's barrier".
export function windMiss(s, e, t, atk, ev) {
  const kind = projectile(atk);
  if (kind === 'no') return null;
  const fx = windShot(s, e, t);
  if (!fx) return null;
  if (kind === 'yes') return `deflected upward by ${fx.name}`;
  // Said once for each attacker and attack while the wall stands: kept on the effect (a record players are sent only the named fields of, view.js `viewEffects`), not in the fight's flags, which are cleared at every turn.
  const key = `${e.id}:${atk.id ?? atk.name}`;
  if ((fx.told ??= []).includes(key)) return null;
  fx.told.push(key);
  ev.push({ type: 'manual', actor: e.id, name: fx.name, partial: true, text: `${fx.name} stands across ${atk.name}'s line from ${e.name} to ${t.name}. Ordinary projectiles (arrows, bolts, bullets, needles, thrown weapons) are deflected upward and miss automatically; boulders hurled by Giants and siege engines are not. The engine cannot tell whether ${atk.name} is one of them, so it rolled it as usual: the DM decides whether it was deflected and undoes the hit if so.` });
  return null;
}
// Duplicates that take a hit (`duplicates` on attack.received, Mirror Image; docs/specs/rules-expansion.md, "Build notes: #1336"): `t` has been hit by an attack roll of `e`. A d6 is rolled for
// each duplicate left; on any 3 or higher one is hit in its place and destroyed (the count on the part goes down by one, and the effect ends at 0). Nothing is rolled or changed for a
// creature that is Blinded or has Blindsight or Truesight, which the spell does not fool. Returns { name, rolls, left, fx } when the hit is turned aside (`fx`: the effect to end, when no duplicate is left; the caller ends it once the attack is told), else null.
export function duplicatesTake(s, e, t) {
  if (e.dead || e.melded) return null;
  const { duplicates: list } = modifiers(s, t, 'attack.received', { attacker: e, target: t, hit: true }, 'target');
  if (!list.length) return null;
  const senses = sensesOf(s, e);
  if (has(e, 'blinded') || senses.blindsight > 0 || senses.truesight > 0) return null;
  const { part, name } = list[0];
  const rolls = roll(s, `${part.modifier.value}d6`).rolls;
  if (!rolls.some((r) => r >= 3)) return null;
  part.modifier.value--;
  const left = part.modifier.value, fx = effectsOf(s).find((x) => x.parts.includes(part));
  return { name, rolls, left, ...(left <= 0 && fx ? { fx } : {}) };
}
