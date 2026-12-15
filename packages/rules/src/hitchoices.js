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
import { heroOfNobody, ownerOf } from './engine/shared.js';
export { heroOfNobody };

export const HIT_OPTIONS = ['ask', 'crit', 'always', 'never'];

// What an attack must be for a `hit.with` of a spell (Decision 2). The ones the spec lists for later stages (`monk`, `flurry`, `pact`, `this`) fit nothing yet.
// A Melee weapon is one by the weapon's kind, so a thrown handaxe counts (DEBT C11); an Unarmed Strike is a melee attack made with the body.
export function fitsHit(withKind, atk) {
  if (!atk || atk.spell) return false;
  if (withKind === 'melee') return isUnarmed(atk) || (isWeapon(atk) ? CONTENT.weapons[atk.weapon]?.kind === 'melee' || atk.type === 'melee' : atk.type === 'melee');
  if (withKind === 'weapon') return !isUnarmed(atk) && (isWeapon(atk) || atk.type === 'melee' || atk.type === 'ranged');
  return false;
}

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
// damage that landed on `t` (after Resistance, as the damage event says it) and its main type, and whether it left `t` down (dead, or at 0 Hit Points: a creature kept up by
// Relentless Rage or the like is not). `t` is the copy's creature, after the damage.
export function strikeAlone(events, t) {
  const hits = events.filter((x) => x?.type === 'damage' && x.target === t.id && x.amount > 0);
  const best = hits.reduce((m, x) => (!m || x.amount > m.amount ? x : m), null);
  return { total: hits.reduce((n, x) => n + x.amount, 0), dtype: best?.dtype ?? null, down: !!t.dead || !(t.hp > 0) };
}

// Is this a creature whose hit may be previewed, and the question after it spared when the hit alone puts it down? Only a foe the party knows of: what the players are sent of a damage
// to it (amount, type, that it is down) is the same, so a missing question or a line of damage in it tells them nothing. Anything the party does not know of is asked as before.
export const previewable = (s, t) => !!t && !t.object && t.side !== 'party' && !t.dead && t.hp > 0 && !t.hidden && !unknown(s, t);

// What a creature can choose at a hit: [{ id, name, kind, spell, options }] (the same shape as reactions.js, reactionsOf).
export const hitChoicesOf = (e) => hitSpellsOf(e).map((sp) => ({ id: sp.id, name: sp.name, kind: 'spell', spell: sp.id, options: HIT_OPTIONS }));

// `heroOfNobody` (engine/shared.js, re-exported here): a party character (`kind: 'pc'`, on the party's side) that no player has claimed (#1527): the DM runs it, and is asked at its hit as its player would be. A foe built as a character is not one.
// Is somebody asked at this creature's hit when its instruction says `ask`: its player, or the DM for a party character nobody has claimed?
export const askedAtHit = (s, e) => !!ownerOf(s, e) || heroOfNobody(s, e);

// The instruction for a choice: what was set, or the default (`ask` for a creature a player controls and for a party character nobody has claimed, else `never`).
export const hitInstruction = (s, e, c) => {
  const w = e.hitChoices?.[c.id];
  return HIT_OPTIONS.includes(w) ? w : askedAtHit(s, e) ? 'ask' : 'never';
};

// Could any creature stop an action to ask at a hit: one a player controls, or a party character nobody has claimed (the DM is asked)? Read by `mayAsk`
// (reactions.js), so the engine takes a copy of the game before an action only when something could wait (docs/specs/on-hit.md, Decision 5; DEBT T55 gives the cost of a copy).
export const mayAskHit = (s) => Object.values(s.entities).some((e) => !e.dead && !e.object && askedAtHit(s, e) && hitSpellsOf(e).some((sp) => hitInstruction(s, e, { id: sp.id }) === 'ask'));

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
