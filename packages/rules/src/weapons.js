// Weapon properties the engine holds an attack to (issue #435): one place that says "may this creature make this attack now, and if
// not, why", shared by the `attack` handler (engine/attacks.js), the Opportunity Attack and Retaliation (reactions.js) and the
// monster AI (ai.js), so they cannot disagree. Only an attack that names its weapon (`atk.weapon`, a built character's) has
// properties: a monster's stat-block attack is the creature's own and is held to none.
import { CONTENT } from './content/index.js';
import { armed, weaponKey } from './imbue.js';
import { gearThing } from './market.js';
import { LIGHTS } from './content/lights.js';
import { incapacitatedBy } from './modifiers.js';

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
// Shield (`shield`, or put away `shieldStowed`: then `e.shield` is not set); what each hand holds is `e.hands` (docs/specs/hands.md, Decision 2; stage R10d), read below
// through `heldRefusal` for a creature that has them: a weapon must be in hand to attack with it. A Lance
// (`twoHandedUnlessMounted`) is one-handed while its wielder rides. Returns the reason, or ''. `hands`: the weapons in hand, or a list laid down to ask what a change
// would do (an attack's `first`); a creature with none kept (a monster, a hand-typed creature) is held to a Shield and its holds only, as before.
// A hand that holds a creature (a grapple with an Unarmed Strike, `with: 'hand'`; docs/specs/grapple-shove.md, Decision 4) is not
// free either: a Two-Handed weapon, or a Versatile weapon's two-handed attack (`<weapon>-two-handed`, derive.js), is refused while
// `e` holds one, and `grapple` (a new grapple with a hand) is refused when a Shield and one hold, or two holds, take both hands.
// The weapons in hand are asked only at a table whose rule `weaponsInHand` is on (`handsHeld`, below): off, the default, this answers exactly what it did before hands were kept.
export function handsFull(s, e, atk, grapple = false, hands = inHand(e)) {
  // A weapon item that is switched off (a Sun Blade's hilt) is no weapon until it is on: derive.js says why on its record.
  if (!grapple && atk?.off) return atk.off;
  const held = handHolds(s, e), mine = handsHeld(s) ? hands ?? [] : [];
  if (grapple) {
    // A new grapple with a hand counts the weapons in hand too (Decision 2, rule 5): the sword is stowed first.
    const lit = handsHeld(s) ? heldLight(e) : null, used = held.length + (e.shield ? 1 : 0) + (lit ? 1 : 0) + mine.length;
    if (used < 2) return '';
    const names = [...(e.shield ? ['a Shield'] : []), ...(lit ? [`a lit ${lightName(lit)}`] : []), ...mine.map((k) => weaponName(e, k) ?? k), ...held.map((t) => t.name)];
    return `${e.name} has no hand free to grapple: ${names.join(' and ')} ${used === 1 ? 'takes' : 'take'} both hands. ${mine.length ? `Stow ${weaponName(e, mine[0]) ?? mine[0]} first (wield).` : held.length ? `Let go of ${held[0].name} first (letGo).` : ''}`.trim();
  }
  const w = weaponOf(atk), twoHands = (!!w?.properties?.includes('two-handed') && !(w.twoHandedUnlessMounted && riding(s, e))) || /-two-handed$/.test(atk?.id ?? '');
  if (twoHands && held.length) return `${atk.name} needs both hands, and ${e.name} is holding ${held[0].name}. Let go first (letGo: no action needed).`;
  if (w?.properties?.includes('two-handed') && e.shield && !(w.twoHandedUnlessMounted && riding(s, e))) return e.sheet
    ? `${atk.name} is a Two-Handed weapon and needs both hands, and ${e.name} carries a Shield. ${e.name} can put the Shield away first (Put Shield away; in a fight it takes the Utilize action).`
    : `${atk.name} is a Two-Handed weapon and needs both hands, and ${e.name} carries a Shield, which only the DM can change.`;
  return handsHeld(s) ? heldRefusal(s, e, atk, hands) : '';          // the weapons in hand (rules 1 to 4), after the refusals that were there before them, whose words are unchanged
}
// The table rule `weaponsInHand` (engine/dm.js SETTINGS; docs/specs/hands.md, build notes of #1993): are attacks, a new grapple and taking up a Shield held to the weapons in hand?
// 'off' (the default, and what an absent setting or no game means): hands are kept, drawn, stowed and thrown from, and refuse nothing. 'on': Decision 2 is enforced.
export const handsHeld = (s) => s?.settings?.weaponsInHand === 'on';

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
// `held`: the weapons in hand as the attack's own change would leave them (`attack.first`, docs/specs/hands.md, Decision 4); left out, what it holds now.
export function attackRefusal(s, e, atk, pooled = false, held = inHand(e)) {
  const hands = handsFull(s, e, atk, false, held);
  if (hands) return hands;
  const load = reloadRefusal(s, e, atk);
  if (load) return load;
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
// hands. Nothing here changes a creature. `handsFull` reads it (stage R10d): these are the questions it, the `wield` action, the
// Hands row and (later) the brain ask. A creature with no `hands` (a monster, a hand-typed character) is held to nothing new.
// The weapon records a creature carries, one for each copy: [{ key, name, w (the weapon's entry), light }]. A creature in a form (Wild Shape, Polymorph) is read by the attacks it
// keeps, on purpose: its own weapons are merged into the form, it has no weapon record to attack with and `wield` is refused it, and its hands are as they were when it turns back.
const allRecords = (e) => (e?.form?.kept?.attacks ?? e?.attacks ?? [])
  .filter((a) => typeof a?.weapon === 'string' && !a.spell && a.id === weaponKey(a) && weaponOf(a))
  .map((a) => ({ key: a.id, name: a.name, magic: a.magic === true, w: weaponOf(a), light: weaponOf(a).properties?.includes('light') === true }));
// The weapons that lie on the ground where a creature dropped them (Decision 5): `e.loose`, `[{ key, at }]`, `at` being where each fell ({ q, r, z, level }). Each is one copy of its weapon, so it is
// not on the person: `carried` leaves one copy of its key out for each, and that is how "copies are counted" (a key can be drawn from the person only while the sheet lists more copies than are loose).
export const looseOf = (e, key) => (Array.isArray(e?.loose) ? e.loose.filter((l) => typeof l?.key === 'string' && (key === undefined || l.key === key)) : []);
const carried = (e) => {
  const list = allRecords(e);
  for (const l of looseOf(e)) { const i = list.findLastIndex((r) => r.key === l.key); if (i >= 0) list.splice(i, 1); }
  return list;
};
export const copiesOf = (e, key) => carried(e).filter((r) => r.key === key).length;
export const weaponName = (e, key) => carried(e).find((r) => r.key === key)?.name ?? null;
// The name of a weapon that lies loose (or is carried): for a sentence about a copy on the ground. null when the creature has no such weapon at all.
export const looseName = (e, key) => (looseOf(e, key).length ? allRecords(e).find((r) => r.key === key)?.name ?? null : null);
export const carriesWeapon = (e) => allRecords(e).length > 0;      // a weapon lying loose counts: it can be picked up (budget.swap)
// The weapons in hand that the rules are asked of: `e.hands`, less a key that names no weapon the creature carries (a save edited by hand: migrate.js checks only the list's shape), a copy
// more than it carries, and anything past two. null for a creature that keeps no hands. Every check below and `wield` read the hands through this, so such a key fills no hand and is
// gone at the next change.
export function inHand(e) {
  if (!Array.isArray(e?.hands)) return null;
  const recs = carried(e), out = [];
  for (const k of e.hands) if (out.length < 2 && out.filter((x) => x === k).length < recs.filter((r) => r.key === k).length) out.push(k);
  return out;
}
// Is this attack a throw of the weapon: a Melee weapon's `-thrown` record, or a Ranged weapon that has the Thrown property (a Dart, whose one record is the throw)?
export const isThrow = (atk) => { const w = weaponOf(atk); return !!w && !atk.spell && (/-thrown$/.test(atk.id ?? '') || (w.kind === 'ranged' && w.properties?.includes('thrown') === true)); };
// The hands after `atk` is made, when it is a throw of a weapon in hand ("either way the weapon is in no hand after the throw, hit or miss": Decision 2, rule 3); null when they do
// not change (not a throw; a weapon drawn as part of its throw was never in the list; a creature that keeps no hands).
export function afterThrow(e, atk, hands = inHand(e)) {
  if (!hands || !isThrow(atk)) return null;
  const i = hands.indexOf(weaponKey(atk));
  return i < 0 ? null : hands.filter((k, j) => j !== i);
}
// Question 2 of docs/specs/hands.md as a house rule, the table setting `loadBesideShield` (engine/dm.js SETTINGS; build notes of #2002): may a one-handed Ammunition weapon (Sling, Blowgun, Hand Crossbow,
// Pistol) be loaded while the other arm carries a Shield? Off (the default, and when absent): no, the SRD's words ("you need a free hand to load a one-handed weapon"). On: a Shield is not in the way of
// loading; a second weapon or a held creature still is. It matters only where the weapons in hand are asked (`handsHeld`).
export const loadsBesideShield = (s) => s?.settings?.loadBesideShield === 'on';

// What that house rule costs (#2089): beside a Shield such a weapon gives one shot from a load, and loading it again takes the creature's Action on its turn (`act` with `action: 'reload'`, engine/attacks.js).
// `e.unloaded` lists the keys of the weapons shot and not loaded since (absent: loaded). It is read only in a fight (outside one a weapon reloads freely) and dropped when the fight ends (engine/encounter.js),
// so a fight starts loaded. A weapon reloaded this turn does not shoot until the next: the turn's flag `reloaded:<creature>:<key>`.
export function oneShot(s, e, atk) {
  const w = weaponOf(atk);
  return !!w && !atk.spell && !!e?.shield && loadsBesideShield(s) && handsHeld(s) && w.properties?.includes('ammunition') === true && !w.properties.includes('two-handed');
}
export const isUnloaded = (e, key) => Array.isArray(e?.unloaded) && e.unloaded.includes(key);
// A shot paid for in a fight (an attack, or a spell's weapon attack) empties such a weapon beside a Shield; with no Shield in hand the creature loads as it shoots, as always.
export function spendLoad(s, e, atk) {
  if (!s.encounter) return;
  const key = weaponKey(atk), one = oneShot(s, e, atk);
  if (!one && !isUnloaded(e, key)) return;
  const rest = (e.unloaded ?? []).filter((k) => k !== key);
  if (one) rest.push(key);
  if (rest.length) e.unloaded = rest; else delete e.unloaded;
}
// Why this attack's weapon is not ready to shoot, under that rule, or ''.
export function reloadRefusal(s, e, atk) {
  if (!s?.encounter || !oneShot(s, e, atk)) return '';
  const key = weaponKey(atk), label = weaponName(e, key) ?? atk.name;
  if (isUnloaded(e, key)) return `${label} is not loaded. With a Shield held, ${e.name} loads it again with Reload, which takes its Action (table rule).`;
  if (s.encounter.flags?.[`reloaded:${e.id}:${key}`]) return `${label} was reloaded this turn. With a Shield held, it shoots again from ${e.name}'s next turn (table rule).`;
  return '';
}

// What a new creature holds: the first weapon of its record (a held magic weapon before the sheet's plain ones), and with no Shield, when that
// weapon is Light, another Light Melee weapon it carries; with no weapon, nothing.
export function defaultHands(e) {
  const recs = carried(e), first = recs.find((r) => r.magic) ?? recs[0];
  if (!first) return [];
  const second = !e.shield && first.light ? recs.find((r) => r !== first && r.light && r.w.kind === 'melee') : null;
  return second ? [first.key, second.key] : [first.key];
}

// Does the weapon `key` need both hands to attack with: Two-Handed (a Lance only while not riding)? Holding it costs one hand (Decision 2); for a screen's label.
export const needsBothHands = (s, e, key) => { const w = carried(e).find((r) => r.key === key)?.w; return !!w?.properties?.includes('two-handed') && !(w.twoHandedUnlessMounted && riding(s, e)); };
// A lit light that is held (hands.md, Decision 12, #2015): a Torch, a Lamp or a Lantern in the creature's hand. Candles and a light the DM gave as radii (no `item`) are not. Only a creature that keeps hands has one.
export const HELD_LIGHTS = new Set(['torch', 'lamp', 'hooded-lantern', 'hooded-lantern-lowered']);
export const heldLight = (e) => (Array.isArray(e?.hands) && HELD_LIGHTS.has(e.light?.item) ? e.light : null);
// What the Hands row calls it: "Torch" (a Lantern's hood is not part of its name here); the row adds " (lit)".
export const lightName = (light) => (LIGHTS[light?.item]?.name ?? 'Light').replace(/ \(.*\)$/, '');
// What else takes a hand besides the weapons: a Shield, each creature held, and (the rule on) a lit held light. `weaponsInHand` off: the light takes none.
const othersOf = (s, e, rule = true) => (e.shield ? 1 : 0) + handHolds(s, e).length + (rule && heldLight(e) ? 1 : 0);
// Hands in use: the weapons held, a Shield, a lit held light (at a table whose rule `weaponsInHand` is on) and each creature held by a hand; two at most.
export const handsUsed = (s, e) => Math.min(2, (inHand(e)?.length ?? 0) + (e ? othersOf(s, e, handsHeld(s)) : 0));

// The words of the refusal above (and the Hands row's note on a draw): "A Sling needs a hand free of your Shield to load (table rule)."
export const shieldLoads = (label) => `${/^[aeiou]/i.test(label) ? 'An' : 'A'} ${label} needs a hand free of your Shield to load (table rule).`;
// Is this attack the one that sentence is about: a one-handed Ammunition weapon, a Shield on the other arm, the house rule not allowing it? The words, or ''.
export function shieldLoadsRefusal(s, e, atk) {
  const w = weaponOf(atk);
  if (!w || atk.spell || !e?.shield || loadsBesideShield(s) || !w.properties?.includes('ammunition') || w.properties.includes('two-handed')) return '';
  return shieldLoads(weaponName(e, weaponKey(atk)) ?? w.name);
}

// Why `hands` (the weapons in hand: `e.hands`, or a list laid down to ask what a change would do) do not let `e` make `atk`, or '' (Decision 2, rules 1 to 4).
// An attack that names no weapon (an Unarmed Strike, a spell attack, a monster's) is held to none. Grapple and Shield (rule 5) are not asked here.
export function heldRefusal(s, e, atk, hands = inHand(e)) {
  const w = weaponOf(atk);
  if (!Array.isArray(hands) || !w || atk.spell) return '';
  const key = weaponKey(atk), props = w.properties ?? [], other = othersOf(s, e), label = weaponName(e, key) ?? w.name;
  if (isThrow(atk)) return hands.includes(key) || hands.length + other < 2 ? '' : `${e.name} has no hand free to throw ${label}.`;
  // A one-handed Ammunition weapon beside a Shield (house rule `loadBesideShield` off): drawing does not help, so this comes before "not in hand" (#2015).
  if (!hands.includes(key)) return shieldLoadsRefusal(s, e, atk) || `${label} is not in hand. Draw it first.`;
  const twoHands = (props.includes('two-handed') && !(w.twoHandedUnlessMounted && riding(s, e))) || /-two-handed$/.test(atk.id ?? '');
  if (twoHands && hands.length + other > 1) return `${atk.name} needs both hands, and ${e.name} has another hand in use.`;
  if (props.includes('ammunition') && !props.includes('two-handed') && hands.length + other - (e.shield && loadsBesideShield(s) ? 1 : 0) > 1) return `${atk.name} needs a free hand to load it, and ${e.name}'s other hand is in use.`;
  return '';
}

// The one change that would make a refused attack allowed, `{ draw: key }` or `{ stow: key }`, or null (allowed already, or no one change does it:
// a Shield or a held creature in the way, a weapon not carried). Pure; for the Hands row and the brain.
export function readyBy(s, e, atk) {
  const held = inHand(e);
  if (!held || !heldRefusal(s, e, atk, held)) return null;
  const key = weaponKey(atk), other = othersOf(s, e), tries = [];
  if (held.filter((k) => k === key).length < copiesOf(e, key)) tries.push({ draw: key });
  for (const k of new Set(held)) tries.push({ stow: k });
  for (const t of tries) {
    const next = t.draw !== undefined ? [...held, t.draw] : held.filter((k, i) => i !== held.indexOf(t.stow));
    if (next.length + other <= 2 && !heldRefusal(s, e, atk, next)) return t;
  }
  return null;
}

// ---------- readying a carried weapon (#2200; docs/specs/shops.md, "Build notes: #2200") ----------
// `sheet.weapons` is what a character has ready to draw, `gear` what they carry by name. `equip` moves one copy between the two.
// A sheet holds one of each weapon ready: two attack records of one id are refused by the record's linter (content/schema.js, DEBT T431).
const NAMES_MOST = 60;                      // the names a creature carries (engine/characters.js GEAR_MAX)
const weaponId = (name) => Object.values(CONTENT.weapons).find((w) => w.name.toLowerCase() === String(name).toLowerCase())?.id ?? null;
// What a name in `gear` is as a weapon: { id, count, rest? } ("Dagger", "Dagger x2", "4 Javelins"; `rest(k)` is the name with `k` left), or null.
export function gearWeapon(name) {
  const g = gearThing(String(name), null, null, { named: weaponId });
  return g.thing.item ? { id: g.thing.item, count: g.count, ...(g.rest ? { rest: g.rest } : {}) } : null;
}
const listing = (list, id) => (Array.isArray(list) ? list : []).findIndex((g) => gearWeapon(g)?.id === id);
// A sheet's own gear list may name a weapon that is readied too (the ready-made heroes: "Longsword" is in both). While it does, that listing is
// the readied weapon itself, so putting it away adds nothing: it is carried by name already.
const mirrored = (e, id) => listing(e.gear, id) >= 0 && listing(e.sheet.gear, id) >= 0;
// While `gear` and the sheet's own list both name a readied weapon (above), that name in `gear` is the weapon the attacks are made with. Selling, passing or dropping the last of it would leave
// the attacks with nothing carried behind them, so that the same weapon could be had again: refused, and it is put away first. `qty`: how many go (all that `name` says, when not given). '' when they may go.
export const standsFor = (e, id) => (e?.sheet?.weapons?.includes?.(id) === true && mirrored(e, id));
export function readiedRefusal(e, name, qty) {
  const w = gearWeapon(name);
  if (!w || !standsFor(e, w.id)) return '';
  const left = e.gear.reduce((n, g) => { const t = gearWeapon(g); return t?.id === w.id ? n + t.count : n; }, 0) - (qty ?? w.count);
  return left > 0 ? '' : `Put the ${CONTENT.weapons[w.id].name} away first: it is the one ${e.name} has ready.`;
}
// A creature that is down or can't act handles no weapon.
const cantHandle = (e) => { if (e.dead || e.hp <= 0) return `${e.name} is down.`; const by = incapacitatedBy(e); return by ? `${e.name} is ${by} and can't act.` : ''; };
// May `equip` ready (`on`) the carried name `item`, or put away (`!on`) the readied weapon `item`? null when `item` is no weapon to ready or put
// away (a magic item's key, a suit of armour, a name the creature has not got); else { why } with the refusal, or { id, name, why: '' }.
export function weaponChange(s, e, item, on) {
  if (typeof item !== 'string' || !e?.sheet) return null;
  const want = item.trim().toLowerCase(), ready = Array.isArray(e.sheet.weapons) ? e.sheet.weapons : [];
  const form = `${e.name} is in another form: its weapons can't be changed until it turns back.`;
  if (on) {
    const carriedName = (Array.isArray(e.gear) ? e.gear : []).find((g) => String(g).toLowerCase() === want);
    if (carriedName === undefined) return null;
    const w = gearWeapon(carriedName);
    if (!w) return { why: `${carriedName} is not one of the weapons in the rules, so it can't be readied.` };
    const name = CONTENT.weapons[w.id].name;
    if (e.form) return { why: form };
    const out = cantHandle(e);
    if (out) return { id: w.id, why: out };
    if (ready.includes(w.id)) return { id: w.id, ready: true, why: `${e.name} has a ${name} ready already. A sheet holds one of each weapon ready.` };
    return { id: w.id, name, why: '' };
  }
  const id = ready.includes(item.trim()) ? item.trim() : weaponId(want);
  if (!id || !ready.includes(id) || !Object.hasOwn(CONTENT.weapons, id)) return null;
  const name = CONTENT.weapons[id].name;
  if (e.form) return { why: form };
  const out = cantHandle(e);
  if (out) return { why: out };
  if (!copiesOf(e, id) && looseOf(e, id).length) return { why: `${name} lies on the ground where it was dropped. Pick it up first.` };
  // In a fight stowing has its own cost (`wield`), so putting away is no way round it.
  if (s.encounter?.order?.some((o) => o.id === e.id) && (inHand(e) ?? []).includes(id)) return { why: `${name} is in ${e.name}'s hand. Stow it first.` };
  if (listing(e.gear, id) < 0 && (e.gear?.length ?? 0) >= NAMES_MOST) return { why: `${e.name} carries ${NAMES_MOST} things by name already.` };
  return { id, name, why: '' };
}
// The lists after that change. `gear`: what it carries now; `sheetGear`, `weapons`: the sheet's. A listing that mirrored the readied weapon (above)
// stays as it is, and the sheet's own list then names that weapon no more: from there on `gear` and `weapons` hold each weapon once.
export function movedWeapon(e, id, on) {
  const gear = [...(Array.isArray(e.gear) ? e.gear : [])], name = CONTENT.weapons[id].name;
  let sheetGear = e.sheet.gear, weapons = [...(e.sheet.weapons ?? [])];
  const i = listing(gear, id), w = i >= 0 ? gearWeapon(gear[i]) : null;
  if (on) {
    if (w.count > 1) gear[i] = w.rest(w.count - 1); else gear.splice(i, 1);
    weapons.push(id);
    sheetGear = sheetGear?.filter((g) => gearWeapon(g)?.id !== id);
  } else {
    weapons = weapons.filter((x) => x !== id);
    if (mirrored(e, id)) sheetGear = sheetGear.filter((g) => gearWeapon(g)?.id !== id);
    else if (!w) gear.push(name);
    else gear[i] = w.rest ? w.rest(w.count + 1) : `${gear[i]} x2`;
  }
  return { gear, sheetGear, weapons };
}
