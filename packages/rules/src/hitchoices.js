// Hit choices (docs/specs/on-hit.md, Decisions 1, 2 and 5): what a creature may do because its attack just hit.
//
// Stage O1 has one kind: a spell cast right after the hit, as a Bonus Action, whose damage joins the attack's (Divine Smite). A spell is one when its
// data has `hit: { with }` (content/schema.js). What a creature may choose is worked out here from its record; the engine (engine/resolve.js,
// `hitChoicesAt`, `castOnHit`) offers it at the hit, checks it and pays for it.
//
// Each choice has a standing instruction, kept on the creature as `hitChoices: { [choice id]: when }` and set by the `hitChoices` action by whoever
// controls it, at any time. The choice id is the spell id. `ask`: the player is asked at the hit (the action stops, as it does for a reaction
// prompt: engine/shared.js `ask`); for a creature no player controls, the DM is told and nothing is taken. `crit`: taken without asking on a
// Critical Hit only. `always`: taken on every hit it fits. `never`: not offered. Taken without asking means the lowest slot, or the free use of a
// feature that casts it without one (Paladin's Smite) while one is left. The default is `ask` for a creature a player controls and `never` for
// any other, so a DM's creature never stops: the DM names a choice ahead on its attack or sets an instruction.
//
// A party character nobody has claimed (#1527, DEBT T270; `heroOfNobody`) is the one creature with no player that is asked: whoever runs it answers, and
// that is the DM, so its default is `ask` too and the question at its hit is put to the DM as a claimed hero's is put to its player (the same question,
// answered with `react`). In a solo game every hero is one of these and the solo player is the DM, so a solo paladin is asked at each hit. A monster, a
// companion and any other creature of the DM's keep `never`, and `ask` set on one of them is still only a note. Nothing is stored for a default, so a
// hero a player claims later keeps what was set and otherwise reads `ask` as before.
//
// Pure: no I/O, no randomness.
import { SPELLS, CONTENT } from './content/index.js';
import { isUnarmed } from './weapons.js';
import { isWeapon } from './imbue.js';
import { unknown } from './vision.js';
import { itemActive, itemName } from './derive.js';
import { heroOfNobody, ownerOf } from './engine/shared.js';
export { heroOfNobody };

export const HIT_OPTIONS = ['ask', 'crit', 'always', 'never'];

// What an attack must be for a `hit.with` (Decision 2). A Melee weapon is one by the weapon's kind, so a thrown handaxe counts (DEBT C11); an Unarmed Strike is a melee attack made
// with the body. Stage O3 adds the kinds a feature or an item names: `monk` (a Monk weapon or an Unarmed Strike: a Simple Melee weapon, or a Martial Melee weapon that is Light, of a
// creature whose Martial Arts is in force, which its Bonus Action Unarmed Strike record says), `flurry` (an attack Flurry of Blows gave: `about.flurry`, worked out where the attack is
// paid for, engine/hitspells.js `hitNamed`), `this` (the item itself: the record `item-<its id>`, two-handed or thrown too; with `about.melee`, a melee attack with it). `pact` fits
// nothing until the pact weapon is built.
export function fitsHit(withKind, atk, e = null, about = {}) {
  if (!atk || atk.spell) return false;
  if (withKind === 'melee') return isUnarmed(atk) || (isWeapon(atk) ? CONTENT.weapons[atk.weapon]?.kind === 'melee' || atk.type === 'melee' : atk.type === 'melee');
  if (withKind === 'weapon') return !isUnarmed(atk) && (isWeapon(atk) || atk.type === 'melee' || atk.type === 'ranged');
  if (withKind === 'monk') {
    if (isUnarmed(atk)) return true;
    const w = isWeapon(atk) ? CONTENT.weapons[atk.weapon] : null;
    return !!w && w.kind === 'melee' && (w.category === 'simple' || !!w.properties?.includes('light')) && !!e?.attacks?.some((x) => x.id === 'unarmed-strike-bonus');
  }
  if (withKind === 'flurry') return about.flurry === true;
  if (withKind === 'this') return typeof about.item === 'string' && weaponKeyOf(atk) === `item-${about.item}` && (!about.melee || atk.type === 'melee');
  return false;
}
// The record key of an attack's weapon: its id without the two-handed or thrown ending (as imbue.js names a weapon).
const weaponKeyOf = (atk) => String(atk.id ?? '').replace(/-(two-handed|thrown)$/, '');

const spellOf = (id) => (typeof id === 'string' && Object.hasOwn(SPELLS, id) ? SPELLS[id] : null);

// The features of `e` that cast a spell of the hit kind without a slot, for one of their uses (Paladin's Smite): [{ feat, spell }].
export function freeHitCasts(e) {
  const out = [];
  for (const f of e.feats ?? []) for (const id of f.freeCast?.spells ?? []) if (spellOf(id)?.def.hit && !f.freeCast.cost) out.push({ feat: f, spell: SPELLS[id] });
  return out;
}

// Every spell `e` could cast after a hit: the ones it knows and the ones a feature of its casts.
export function hitSpellsOf(e) {
  const out = [], seen = new Set();
  for (const id of [...(e.spells ?? []), ...freeHitCasts(e).map((x) => x.spell.id)]) {
    const sp = spellOf(id);
    if (sp?.def.hit && !seen.has(id)) { seen.add(id); out.push(sp); }
  }
  return out;
}

// What the hit alone did, read from the events of a trial run of its damage on a copy of the game (engine/resolve.js `previewStrike`; docs/specs/on-hit.md, Decision 5): the
// weapon's own damage that landed on `t` (after Resistance, as the damage event says it) and its type, the other parts of the hit each by its dice and type (`more`: Divine Favor's 1d4
// radiant), and whether it left `t` down (dead, or at 0 Hit Points: a creature kept up by Relentless Rage or the like is not). `t` is the copy's creature, after the damage.
// The weapon's dice are rolled first, before any smite's, so its number is the one the strike deals. The other parts' dice may fall after a smite's in the strike (the dice a lasting effect
// adds are rolled with the damage, after the smite's), so they are told by their dice, not by a number the strike may not roll (#2102, 3: "12 bludgeoning" said where 7 bludgeoning and 3 radiant landed).
const diceText = (dice, bonus) => {
  const by = new Map();
  for (const d of Array.isArray(dice) ? dice : []) by.set(d.sides, (by.get(d.sides) ?? 0) + 1);
  const s = [...by].map(([sides, n]) => `${n}d${sides}`).join(' + ');
  return s ? `${s}${bonus > 0 ? `+${bonus}` : bonus < 0 ? `${bonus}` : ''}` : String(bonus ?? 0);
};
// `dtype` is the weapon's own type (the attack's, as dealt): its part is the first of that type that no spell or feature names (`from`), and where the foe took none of it (Immunity, or Resistance to 0), the weapon
// dealt 0 of it and every part that landed is one of the others (#2102, review 3: "So far it deals 3 radiant" said of a foe immune to the weapon).
export function strikeAlone(events, t, dtype = null) {
  const all = events.filter((x) => x?.type === 'damage' && x.target === t.id && x.amount > 0);
  const own = dtype ? all.find((x) => x.dtype === dtype && x.from === undefined) ?? null : all[0] ?? null, hits = all.filter((x) => x !== own);
  return { total: own?.amount ?? 0, dtype: own?.dtype ?? dtype ?? null, more: hits.map((x) => ({ dice: diceText(x.dice, x.bonus), dtype: x.dtype ?? null, ...(typeof x.from === 'string' ? { from: x.from } : {}) })), down: !!t.dead || !(t.hp > 0) };
}

// Is this a creature whose hit may be previewed, and the question after it spared when the hit alone puts it down? Only a foe the party knows of: what the players are sent of a damage
// to it (amount, type, that it is down) is the same, so a missing question or a line of damage in it tells them nothing. Anything the party does not know of is asked as before.
export const previewable = (s, t) => !!t && !t.object && t.side !== 'party' && !t.dead && t.hp > 0 && !t.hidden && !unknown(s, t);

// The features of `e` whose action is a choice at a hit (Decision 4: `action.hit`; Stunning Strike, Open Hand Technique).
export const hitFeaturesOf = (e) => (e.feats ?? []).filter((f) => f?.action?.hit && typeof f.id === 'string');
// The uses of `e`'s magic items that are a choice at a hit (an activation with `hit`: Staff of Striking), for the items that work now (held, and attuned if they need it):
// [{ x, def, u, which, name }]. One use an item at most (the first), so the choice id `item:<its id>` names it.
export function hitItemsOf(e) {
  const out = [];
  for (const x of Array.isArray(e.sheet?.items) ? e.sheet.items : []) {
    const def = typeof x?.item === 'string' && Object.hasOwn(CONTENT.items, x.item) ? CONTENT.items[x.item] : null;
    const which = def?.activate?.findIndex((u) => u?.hit) ?? -1;
    if (which < 0 || typeof x.id !== 'string' || !itemActive({ x, def })) continue;
    out.push({ x, def, u: def.activate[which], which, name: itemName(def, x) });
  }
  return out;
}
// Is a choice offered after the damage (the second moment, Decision 1)? One with a `withHit` damage step joins the hit's damage and is offered before it; any other after it.
const joins = (lists) => lists.some((steps) => (steps ?? []).some((st) => st && 'damage' in st && st.withHit));
export const hitMoment = (c) => (c.kind === 'spell' ? 'hit' : joins(c.kind === 'item' ? [c.u.effects] : c.f.action.modes ? c.f.action.modes.map((m) => m?.effects) : [c.f.action.effects]) ? 'hit' : 'damaged');

// What a creature can choose at a hit: [{ id, name, kind, spell | feature | item, options }] (the same shape as reactions.js, reactionsOf). The id is the spell id, the feature id, or
// `item:<item id>`. A feature with modes is never taken without asking (nobody said which mode), so it is `ask` or `never`.
const NO_AUTO = ['ask', 'never'];
export const hitChoicesOf = (e) => [
  ...hitSpellsOf(e).map((sp) => ({ id: sp.id, name: sp.name, kind: 'spell', spell: sp.id, options: HIT_OPTIONS })),
  ...hitFeaturesOf(e).map((f) => ({ id: f.id, name: f.name, kind: 'feature', feature: f.id, f, options: f.action.modes ? NO_AUTO : HIT_OPTIONS })),
  ...hitItemsOf(e).map((y) => ({ id: `item:${y.x.id}`, name: y.name, kind: 'item', item: y.x.id, ...y, options: HIT_OPTIONS })),
];

// `heroOfNobody` (engine/shared.js, re-exported here): a party character (`kind: 'pc'`, on the party's side) that no player has claimed (#1527): the DM runs it, and is asked at its hit as its player would be. A foe built as a character is not one.
// Is somebody asked at this creature's hit when its instruction says `ask`: its player, or the DM for a party character nobody has claimed?
export const askedAtHit = (s, e) => !!ownerOf(s, e) || heroOfNobody(s, e);

// The instruction for a choice: what was set, or the default (`ask` for a creature a player controls and for a party character nobody has claimed, else `never`).
export const hitInstruction = (s, e, c) => {
  const w = e.hitChoices?.[c.id];
  return (c.options ?? HIT_OPTIONS).includes(w) ? w : askedAtHit(s, e) ? 'ask' : 'never';
};

// Could any creature stop an action to ask at a hit: one a player controls, or a party character nobody has claimed (the DM is asked)? Read by `mayAsk`
// (reactions.js), so the engine takes a copy of the game before an action only when something could wait (docs/specs/on-hit.md, Decision 5; DEBT T55 gives the cost of a copy).
export const mayAskHit = (s) => Object.values(s.entities).some((e) => !e.dead && !e.object && askedAtHit(s, e) && hitChoicesOf(e).some((c) => hitInstruction(s, e, c) === 'ask'));

// Check a `hitChoices` action's settings against what the creature has. Returns an error text, or null.
export function checkHitChoices(e, set) {
  if (!set || typeof set !== 'object' || Array.isArray(set)) return 'Say which choices to set: { choice: when }.';
  const keys = Object.keys(set);
  if (!keys.length || keys.length > 20) return 'Say which choices to set: { choice: when }.';
  const mine = hitChoicesOf(e);
  for (const k of keys) {
    const c = mine.find((x) => x.id === k);
    if (!c) return `${e.name} has nothing to choose after a hit called ${String(k).slice(0, 40)}.`;
    if (!c.options.includes(set[k])) return `${c.name} can be set to ${c.options.join(', ')}.`;
  }
  return null;
}
