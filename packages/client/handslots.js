// Which hand of a 3D figure holds what (docs/specs/model-packs.md, Decision 6; #2128). Pure: it reads one creature's record as this screen holds it and
// answers for the drawing only. The rules keep `e.hands`, a list with no left and right, and know nothing of this; nothing here is saved.
//
//   sidesOf(e, was, { eyes })  -> { l, r } (each { kind: 'weapon' | 'shield' | 'light', key } or null), or null for a creature whose hands are not shown
//   itemKeys(e, slot)          -> the lines of a pack's `byItem` table that may draw it, the first that is there wins
//
// A hand is closed when it holds one of these and open when it does not.
import { heldLight, inHand } from './shared/weapons.js';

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
// (`item-flame-tongue` for a Flame Tongue), and the weapon it is made from comes after it. Its key among the attacks (`item-i1`) is only a number of the sheet's list, so it is never a line.
// `carriedLines` of the rules' modelpack.js says the same of everything a creature carries (a test holds the two together).
export function itemKeys(e, slot) {
  if (!slot) return [];
  if (slot.kind !== 'weapon') return [slot.key];
  const base = (Array.isArray(e?.attacks) ? e.attacks : []).find((a) => typeof a?.weapon === 'string' && !a.spell && a.id === slot.key)?.weapon;
  const own = (Array.isArray(e?.sheet?.items) ? e.sheet.items : []).find((x) => `item-${x?.id}` === slot.key)?.item;
  return [...(typeof own === 'string' ? [`item-${own}`] : []), ...(base ? [base] : [])];
}
