// Weapon properties the engine holds an attack to (issue #435): one place that says "may this creature make this attack now, and if
// not, why", shared by the `attack` handler (engine/attacks.js), the Opportunity Attack and Retaliation (reactions.js) and the
// monster AI (ai.js), so they cannot disagree. Only an attack that names its weapon (`atk.weapon`, a built character's) has
// properties: a monster's stat-block attack is the creature's own and is held to none.
import { CONTENT } from './content/index.js';
import { armed, weaponKey } from './imbue.js';

const weaponOf = (atk) => (typeof atk?.weapon === 'string' ? CONTENT.weapons[atk.weapon] ?? null : null);
export const isLoading = (atk) => !!weaponOf(atk)?.properties?.includes('loading');

// Is this creature riding? With the game state, the pair must be whole (as shared.js mountOf says); without it (a list of a
// creature's reactions), a rider's own record is taken at its word.
const riding = (s, e) => {
  if (!e.riding?.on) return false;
  if (!s) return true;
  const m = Object.hasOwn(s.entities ?? {}, e.riding.on) ? s.entities[e.riding.on] : null;
  return !!m && m.rider === e.id;
};

// Two-Handed (SRD "Weapons", Properties): "A Two-Handed weapon requires two hands when you attack with it." The sheet records a
// Shield (`shield`, or put away `shieldStowed`: then `e.shield` is not set) and not what each hand holds, so only a Shield is checked; another weapon in hand is the DM's. A Lance
// (`twoHandedUnlessMounted`) is one-handed while its wielder rides. Returns the reason, or ''.
// A hand that holds a creature (a grapple with an Unarmed Strike, `with: 'hand'`; docs/specs/grapple-shove.md, Decision 4) is not
// free either: a Two-Handed weapon, or a Versatile weapon's two-handed attack (`<weapon>-two-handed`, derive.js), is refused while
// `e` holds one, and `grapple` (a new grapple with a hand) is refused when a Shield and one hold, or two holds, take both hands.
export function handsFull(s, e, atk, grapple = false) {
  const held = handHolds(s, e);
  if (grapple) {
    const used = held.length + (e.shield ? 1 : 0);
    if (used < 2) return '';
    return `${e.name} has no hand free to grapple: ${[...(e.shield ? ['a Shield'] : []), ...held.map((t) => t.name)].join(' and ')} ${used === 1 ? 'takes' : 'take'} both hands. ${held.length ? `Let go of ${held[0].name} first (letGo).` : ''}`.trim();
  }
  const w = weaponOf(atk), twoHands = (!!w?.properties?.includes('two-handed') && !(w.twoHandedUnlessMounted && riding(s, e))) || /-two-handed$/.test(atk?.id ?? '');
  if (twoHands && held.length) return `${atk.name} needs both hands, and ${e.name} is holding ${held[0].name}. Let go first (letGo: no action needed).`;
  if (!w?.properties?.includes('two-handed') || !e.shield) return '';
  if (w.twoHandedUnlessMounted && riding(s, e)) return '';
  return e.sheet
    ? `${atk.name} is a Two-Handed weapon and needs both hands, and ${e.name} carries a Shield. ${e.name} can put the Shield away first (Put Shield away; in a fight it takes the Utilize action).`
    : `${atk.name} is a Two-Handed weapon and needs both hands, and ${e.name} carries a Shield, which only the DM can change.`;
}

// The creatures `e` holds with a hand (engine/world.js, holdsOf, keeps the full list; this one is here so the checks above need
// nothing from engine/). Without the game state (a list of a creature's reactions) none is known. A dead creature fills no hand:
// its hold ends after the action that killed it (settleHolds), and this does not wait for that.
export function handHolds(s, e) {
  if (!s?.entities || !e) return [];
  return Object.values(s.entities).filter((t) => !t.dead && (t.cond?.grappled?.holds ?? []).some((h) => h.by === e.id && h.with === 'hand'));
}

// Loading (SRD "Weapons", Properties): "You can fire only one piece of ammunition from a Loading weapon when you use an action,
// a Bonus Action, or a Reaction to fire it, regardless of the number of attacks you can normally make." `budget.loaded` lists
// the Loading attacks fired in this turn's action (`action:<id>`) and Bonus Action (`bonus:<id>`); a new action clears its own.
// A Reaction is one a round, so it needs nothing. When the Attack action's other attacks are left but another action is
// available (Action Surge), a Loading weapon already fired may be fired in that new action: `freshAction` says so.
export const freshAction = (b) => b?.action > 0 && b.attacks?.length === 1 && b.attacks[0].length === 1 && b.attacks[0][0].action === null;
const loadedAgain = (b, atk, pooled) => isLoading(atk) && !!b?.loaded?.includes(`${atk.time === 'bonus' ? 'bonus' : 'action'}:${atk.id}`) && (atk.time === 'bonus' || (pooled && !freshAction(b)));

// Why `e` may not make `atk` now, or ''. `pooled`: it would be one of the attacks an Attack action or Multiattack left (fromPool).
export function attackRefusal(s, e, atk, pooled = false) {
  const hands = handsFull(s, e, atk);
  if (hands) return hands;
  if (loadedAgain(s.encounter?.budget, atk, pooled)) return `${atk.name} is a Loading weapon: it fires one piece of ammunition each time ${e.name} uses ${atk.time === 'bonus' ? 'a Bonus Action' : 'an action'}, however many attacks ${e.name} can make. Attack with something else, or end the turn.`;
  return '';
}

// Heavy (SRD "Weapons", Properties): "You have Disadvantage on attack rolls with a Heavy weapon if it's a Melee weapon and your
// Strength score isn't at least 13 or if it's a Ranged weapon and your Dexterity score isn't at least 13." It goes by the weapon's
// own kind, not by how it is used (a thrown Melee weapon is still a Melee weapon). Only an attack that names its weapon (`atk.weapon`,
// a built character's) has one: a monster's stat-block attack is the creature's own and names none. Returns the reason, or ''.
export function heavyWeak(e, atk) {
  const w = weaponOf(atk);
  if (!w?.properties?.includes('heavy')) return '';
  const abil = w.kind === 'ranged' ? 'dex' : 'str', score = e.abil?.[abil];
  return Number.isFinite(score) && score < 13 ? `Heavy weapon, ${abil === 'str' ? 'Strength' : 'Dexterity'} ${score}` : '';
}

// Wind Wall ("Arrows, bolts, and other ordinary projectiles launched at targets behind the wall are deflected upward and miss automatically"; docs/specs/rules-expansion.md, "Build notes: Wind Wall's barrier"):
// is this attack an ordinary projectile? 'yes' for a ranged attack made with a weapon that has the Ammunition property (bows, crossbows, the Sling, the Blowgun) or the Thrown property (a thrown
// Dagger, a Dart, a Javelin): the attack names its weapon (`atk.weapon`, a built character's, as `armed` reads it). 'no' for a melee attack, a spell attack and an Unarmed Strike, and for a
// weapon with neither property. 'unknown' for a ranged attack the engine cannot tell the weapon of (a monster's stat-block attack names none: a hurled rock, a spine, a spit, a bow), or one whose
// weapon is not in the content: the wall is not applied to it and the DM is told.
export function projectile(atk) {
  if (!atk || atk.spell || atk.type !== 'ranged' || isUnarmed(atk)) return 'no';
  const w = weaponOf(atk);
  if (!w) return 'unknown';
  return w.properties?.includes('ammunition') || w.properties?.includes('thrown') ? 'yes' : 'no';
}

// The Unarmed Strike every built character has (derive.js) is only a last resort: with any allowed weapon attack the choice is
// exactly what it was without it. A Monk, or a sheet that lists it, had it before: that one is a weapon attack.
// Is this attack an Unarmed Strike (derive.js builds `unarmed-strike`, and a Monk's Bonus Action one)?
export const isUnarmed = (a) => a?.id === 'unarmed-strike' || a?.id === 'unarmed-strike-bonus';
export const spareStrike = (e, a) => a.id === 'unarmed-strike' && !e.sheet?.weapons?.includes('unarmed-strike') && !e.attacks?.some((x) => x.id === 'unarmed-strike-bonus');

// Among attacks a creature may make (in its own order), the one it takes: the first, unless that swings a Heavy weapon with
// Disadvantage and another allowed weapon attack does not, then the first of those. The spare Unarmed Strike is not another weapon
// to prefer: a character with only a Heavy weapon still swings it. Returns the first when none is better, undefined for none.
// With the game (`s`), an attack with a weapon a spell or feature has changed (imbue.js) comes before the plain ones: a Druid's Opportunity Attack is made with the Shillelagh staff.
const avgDamage = (d) => { const m = /^(?:(\d+)d(\d+))?([+-]\d+)?$/.exec(String(d ?? '').replace(/\s/g, '')); return m ? (m[1] ? +m[1] * (+m[2] + 1) / 2 : 0) + (m[3] ? +m[3] : 0) : 0; };
export const steadiest = (e, list, s = null) => {
  const ok = (a) => !heavyWeak(e, a) && !spareStrike(e, a);
  const plain = list.find(ok) ?? list[0];
  if (!s) return plain;
  // An imbued weapon is chosen only when it is no worse than the plain pick (a +1 dagger does not replace a greatsword).
  const now = (a) => armed(s, e, a), best = plain && now(plain);
  const imb = list.find((a) => now(a).imbued && ok(a));
  return imb && best && avgDamage(now(imb).damage) >= avgDamage(best.damage) && now(imb).bonus >= best.bonus ? imb : plain;
};

// ---------- hands (docs/specs/hands.md, stage R10a) ----------
// A creature made from a sheet keeps `e.hands`: a list of at most two weapon keys (`weaponKey` of one of its attack records), the weapons in its
// hands. Nothing here changes a creature, and until stage R10d `handsFull` does not read it: these are the questions the `wield` action, the
// Hands row and (later) the brain ask. A creature with no `hands` (a monster, a hand-typed character) is held to nothing new.
// The weapon records a creature carries, one for each copy: [{ key, name, w (the weapon's entry), light }]. A creature in a form is read by the attacks it keeps.
const carried = (e) => (e?.form?.kept?.attacks ?? e?.attacks ?? [])
  .filter((a) => typeof a?.weapon === 'string' && !a.spell && a.id === weaponKey(a) && weaponOf(a))
  .map((a) => ({ key: a.id, name: a.name, magic: a.magic === true, w: weaponOf(a), light: weaponOf(a).properties?.includes('light') === true }));
export const copiesOf = (e, key) => carried(e).filter((r) => r.key === key).length;
export const weaponName = (e, key) => carried(e).find((r) => r.key === key)?.name ?? null;

// What a new creature holds: the first weapon of its record (a held magic weapon before the sheet's plain ones), and with no Shield, when that
// weapon is Light, another Light Melee weapon it carries; with no weapon, nothing.
export function defaultHands(e) {
  const recs = carried(e), first = recs.find((r) => r.magic) ?? recs[0];
  if (!first) return [];
  const second = !e.shield && first.light ? recs.find((r) => r !== first && r.light && r.w.kind === 'melee') : null;
  return second ? [first.key, second.key] : [first.key];
}

// Hands in use: the weapons held, a Shield, and each creature held by a hand; two at most.
export const handsUsed = (s, e) => Math.min(2, (Array.isArray(e?.hands) ? e.hands.length : 0) + (e?.shield ? 1 : 0) + handHolds(s, e).length);

// Why `hands` (the weapons in hand: `e.hands`, or a list laid down to ask what a change would do) do not let `e` make `atk`, or '' (Decision 2, rules 1 to 4).
// An attack that names no weapon (an Unarmed Strike, a spell attack, a monster's) is held to none. Grapple and Shield (rule 5) are not asked here.
export function heldRefusal(s, e, atk, hands = e?.hands) {
  const w = weaponOf(atk);
  if (!Array.isArray(hands) || !w || atk.spell) return '';
  const key = weaponKey(atk), props = w.properties ?? [], other = (e.shield ? 1 : 0) + handHolds(s, e).length, label = weaponName(e, key) ?? w.name;
  if (/-thrown$/.test(atk.id ?? '')) return hands.includes(key) || hands.length + other < 2 ? '' : `${e.name} has no hand free to throw ${label}.`;
  if (!hands.includes(key)) return `${label} is not in hand. Draw it first.`;
  const twoHands = (props.includes('two-handed') && !(w.twoHandedUnlessMounted && riding(s, e))) || /-two-handed$/.test(atk.id ?? '');
  if (twoHands && hands.length + other > 1) return `${atk.name} needs both hands, and ${e.name} has another hand in use.`;
  if (props.includes('ammunition') && !props.includes('two-handed') && hands.length + other > 1) return `${atk.name} needs a free hand to load it, and ${e.name}'s other hand is in use.`;
  return '';
}

// The one change that would make a refused attack allowed, `{ draw: key }` or `{ stow: key }`, or null (allowed already, or no one change does it:
// a Shield or a held creature in the way, a weapon not carried). Pure; for the Hands row and the brain.
export function readyBy(s, e, atk) {
  if (!Array.isArray(e?.hands) || !heldRefusal(s, e, atk)) return null;
  const key = weaponKey(atk), held = e.hands, other = (e.shield ? 1 : 0) + handHolds(s, e).length, tries = [];
  if (held.filter((k) => k === key).length < copiesOf(e, key)) tries.push({ draw: key });
  for (const k of new Set(held)) tries.push({ stow: k });
  for (const t of tries) {
    const next = t.draw !== undefined ? [...held, t.draw] : held.filter((k, i) => i !== held.indexOf(t.stow));
    if (next.length + other <= 2 && !heldRefusal(s, e, atk, next)) return t;
  }
  return null;
}
