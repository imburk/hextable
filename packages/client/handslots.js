// Which hand of a 3D figure holds what (docs/specs/model-packs.md, Decision 6; #2128). Pure: it reads one creature's record as this screen holds it and
// answers for the drawing only. The rules keep `e.hands`, a list with no left and right, and know nothing of this; nothing here is saved.
//
//   sidesOf(e, was, { eyes })  -> { l, r } (each { kind: 'weapon' | 'shield' | 'light', key } or null), or null for a creature whose hands are not shown
//   itemKeys(e, slot)          -> the lines of a pack's `byItem` table that may draw it, the first that is there wins
//   swingSides(e, sides, ev)   -> what the hands show while an `attack` event's swing plays: the weapon it names is in the right hand
//   swingHand(e, shown, ev)    -> the hand that swings that weapon ('r', 'l' or null)
//   stanceOf(stances, e, sides) -> the line of a model's `stances` for what is in the hands, or null for the ordinary clips
//
// A hand is closed when it holds one of these and open when it does not.
import { heldLight, inHand } from './shared/weapons.js';
import { weaponKey } from './shared/imbue.js';

const same = (a, b) => (a?.kind === b?.kind && a?.key === b?.key);
export const sameSides = (a, b) => same(a?.l, b?.l) && same(a?.r, b?.r);

// `was` is this function's last answer for the same creature: a weapon stays in the hand it was drawn in for as long as it is held.
// `eyes`: this screen looks as the players do (a player's seat, or a DM who has asked to see what they see): then only the party's creatures are told of, by the
// record's own side and not by whether a record happens to have `hands`.
export function sidesOf(e, was = null, { eyes = true } = {}) {
  if (!e || !Array.isArray(e.hands) || e.form || (eyes && e.side !== 'party')) return null;
  const out = { l: e.shield ? { kind: 'shield', key: 'shield' } : null, r: null };
  const left = inHand(e).slice();                                  // at most two, each one the creature really carries
  const take = (side, key) => { const i = left.indexOf(key); if (i < 0) return; left.splice(i, 1); out[side] = { kind: 'weapon', key }; };
  // What was held stays where it was. The right first: with two of one weapon and one put away, the one in the right hand is the one kept.
  if (was?.r?.kind === 'weapon') take('r', was.r.key);
  if (was?.l?.kind === 'weapon' && !out.l) take('l', was.l.key);
  // A new one: the right hand if it is free of weapons, else the left. A weapon the Shield turned out of the left hand comes here too.
  for (const key of left) {
    if (!out.r) out.r = { kind: 'weapon', key };
    else if (!out.l) out.l = { kind: 'weapon', key };
  }
  // A lit Torch, Lamp or Lantern: where it was if that hand is still free, else the left, else the right, else it is not drawn.
  const lit = heldLight(e);
  if (lit) {
    const light = { kind: 'light', key: String(lit.item).replace(/-lowered$/, '') };
    const side = was?.r?.kind === 'light' && !out.r ? 'r' : !out.l ? 'l' : !out.r ? 'r' : null;
    if (side) out[side] = light;
  }
  return out;
}

// The lines of a pack's `byItem` that may draw what a hand holds, the first that is there wins. A magic weapon's own line is `item-` and the magic item's id in the game
// (`item-sun-blade` for a Sun Blade), and the weapon it is made from comes after it. Its key among the attacks (`item-i1`) is only a number of the sheet's list, so it is never a line.
// `carriedLines` of the rules' modelpack.js says the same of everything a creature carries (a test holds the two together).
export function itemKeys(e, slot) {
  if (!slot) return [];
  if (slot.kind !== 'weapon') return [slot.key];
  const base = (Array.isArray(e?.attacks) ? e.attacks : []).find((a) => typeof a?.weapon === 'string' && !a.spell && a.id === slot.key)?.weapon;
  const own = (Array.isArray(e?.sheet?.items) ? e.sheet.items : []).find((x) => `item-${x?.id}` === slot.key)?.item;
  return [...(typeof own === 'string' ? [`item-${own}`] : []), ...(base ? [base] : [])];
}

// Every weapon a creature carries, as a hand would hold it (for a screen that is told of its hands: the files are asked for ahead of the draw).
export const carriedWeapons = (e) => (Array.isArray(e?.attacks) ? e.attacks : []).filter((a) => typeof a?.weapon === 'string' && !a.spell).map((a) => ({ kind: 'weapon', key: weaponKey(a) }));

// The weapon an attack names is in the right hand when the swing begins, and the one it replaces is not (docs/specs/model-packs.md, "Stances and hands"). `drew`: the key of a weapon this
// same update drew, if any: a second weapon that was already in the left hand stays there, one drawn now does not. Drawing only: the state says what is held, before and after.
export function swingSides(e, sides, ev, drew = null) {
  const key = swingKey(e, ev);
  if (!sides || key === null) return sides;
  const two = ev.use === 'two';
  const is = (slot) => slot?.kind === 'weapon' && slot.key === key;
  if (is(sides.r)) return two && sides.l?.kind === 'weapon' ? { l: null, r: sides.r } : sides;
  if (is(sides.l) && key !== drew) return sides;
  const l = is(sides.l) || (two && sides.l?.kind !== 'shield') ? null : sides.l;
  return { l, r: { kind: 'weapon', key } };
}

// The key, among what the creature carries, of the weapon an `attack` event names; null for none (Unarmed Strike, a weapon it no longer has).
function swingKey(e, ev) {
  if (typeof ev?.weapon !== 'string' || ev.weapon === 'unarmed-strike') return null;
  const own = (Array.isArray(e?.attacks) ? e.attacks : []).filter((a) => a?.weapon === ev.weapon && !a.spell);
  const record = own.find((a) => a.name === ev.name) ?? own[0];
  return record ? weaponKey(record) : null;
}

// Which hand of `shown` (`swingSides`' answer) swings the event's weapon, 'r' or 'l', or null: that hand holds the shape in use and throws.
export function swingHand(e, shown, ev) {
  const key = swingKey(e, ev);
  return key === null ? null : ['r', 'l'].find((s) => shown?.[s]?.kind === 'weapon' && shown[s].key === key) ?? null;
}

// Weapons that are long to stand and walk with (the pack's art side: a staff, a polearm, a spear, a bow, a great weapon). A hand crossbow is not one.
const LONG = new Set(['quarterstaff', 'glaive', 'halberd', 'spear', 'trident', 'pike', 'lance', 'shortbow', 'longbow', 'light-crossbow', 'heavy-crossbow', 'musket', 'greatsword', 'greataxe', 'greatclub', 'maul']);

// The line that serves where a model has none of its own for the case.
const INSTEAD = { longShield: 'long', two: 'one' };

// Which line of a model's `stances`: a weapon in each hand `two`; a spear or trident with a Shield `longShield`; another long weapon `long`; any other weapon, or bare hands, `one`.
// A model with no `longShield` line uses its `long`, one with no `two` line its `one`. null where the hands are not told (`sides` null), the model has no such line,
// or the line leaves out a weapon held (`except`).
export function stanceOf(stances, e, sides) {
  if (!stances || !sides) return null;
  const held = [sides.r, sides.l].filter((s) => s?.kind === 'weapon').map((s) => itemKeys(e, s).at(-1));
  const which = held.length === 2 ? 'two' : !LONG.has(held[0]) ? 'one' : (held[0] === 'spear' || held[0] === 'trident') && sides.l?.kind === 'shield' ? 'longShield' : 'long';
  const line = Object.hasOwn(stances, which) ? stances[which] : Object.hasOwn(stances, INSTEAD[which] ?? '') ? stances[INSTEAD[which]] : null;
  return line && !held.some((w) => line.except?.includes(w)) ? line : null;
}
