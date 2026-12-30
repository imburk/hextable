// Weapon damage rolls, a strike at a wall, and the choices after a hit: how a hit spell may be cast, what an attack names ahead, what a hit adds.
import { d20Faces, roll } from '../rng.js';
import { CONTENT, SPELLS } from '../content/index.js';
import { chargeDice, walk as walkSteps, WORK, WorkLimit } from '../effects.js';
import { effectsOf, endActs, endWards, useUp } from '../durations.js';
import { apart, FT, footprint, WALL_HEIGHT } from '../space.js';
import { gridOf, col } from '../grid.js';
import { distToSegment } from '../walls.js';
import { coverOf, sees } from '../sight.js';
import { silentAt } from '../terrain.js';
import { incapacitatedBy, judge, modifiers, untrainedGear } from '../modifiers.js';
import { fitsHit, freeHitCasts, hitChoicesOf, hitMoment } from '../hitchoices.js';
import { ask, blocked, fail, ownerOf, rollDice, tagged, together } from './shared.js';
import { editMap, wallActor, unhide } from './world.js';
import { dealt, bestType, rescue, slotsFor, underwaterWeapon, grantNow, d20, inspireReroll, closeFoes, closeNote, packNote, realMode } from './rolls.js';
import { seenName, sightRule, tileSent, unknown, withPartyView } from '../vision.js';
import { armed, extrasOf } from '../imbue.js';
import { heavyWeak, isThrow, isUnarmed } from '../weapons.js';

// How `e` could cast hit spell `sp` now, after a hit with `atk`: { slots: [levels that may pay], free: [features that cast it with no slot] }, both empty
// when it cannot. A smite is a Bonus Action on the caster's own turn (`blocked`), so it is never offered on an Opportunity Attack, and one slot is spent
// on a spell a turn (`slotsFor` reads the turn's flag), while a feature's free cast spends none. `spare` Bonus Actions are already taken by the attack.
export function hitWays(s, e, sp, atk, spare = 0) {
  const none = { slots: [], free: [] };
  if (!s.encounter || e.object || e.bond?.noAttack || e.form || incapacitatedBy(e) || untrainedGear(e).length) return none;
  if (effectsOf(s).some((fx) => fx.source === e.id && fx.noSpells)) return none;
  if (sp.def.components?.includes('v') && silentAt(s, e.pos)) return none;       // Silence: no Verbal component can be spoken there
  if (!fitsHit(sp.def.hit.with, atk) || blocked(s, e, 'bonus') || s.encounter.budget.bonus - spare < 1) return none;
  return {
    slots: (e.spells ?? []).includes(sp.id) ? slotsFor(s, e, sp) : [],
    free: freeHitCasts(e).filter((x) => x.spell.id === sp.id && (e.uses?.[x.feat.id] ?? 0) > 0).map((x) => x.feat),
  };
}
// How `e` could take the feature or item choice `c` (hitchoices.js `hitChoicesOf`) now, after a hit with `atk` (docs/specs/on-hit.md, Decision 4): null when it cannot, else
// { counts?, modes? }. It is free, so it is not held to its creature's own turn (an Opportunity Attack's hit offers it); it needs a fight (`once: 'turn'` is a mark of the turn),
// a creature that can act, the attack its `hit.with` names, the mark of the turn not set, and its price left: a feature's uses or pool, an item's charges (`counts` are how many
// times the price may be paid, 1 to `upTo`, as far as the charges go). `about.flurry`: the attack is one Flurry of Blows gave.
export const struckKey = (c, e) => `struck:${c.id}:${e.id}`;
export function riderWays(s, e, c, atk, about = {}) {
  if (!s.encounter || e.object || e.actions || e.bond?.noAttack || e.dead || !(e.hp > 0) || incapacitatedBy(e)) return null;
  const def = c.kind === 'item' ? c.u : c.f.action, h = def.hit;
  if (!fitsHit(h.with, atk, e, { flurry: about.flurry === true, ...(c.kind === 'item' ? { item: c.item, melee: h.melee === true } : {}) })) return null;
  if (h.once === 'turn' && s.encounter.flags[struckKey(c, e)]) return null;
  if (c.kind === 'item') {
    const cost = def.cost ?? 0, have = c.def.charges ? c.x.charges ?? c.def.charges.max : 0, most = cost ? Math.min(def.upTo ?? 1, Math.floor(have / cost)) : def.upTo ?? 1;
    if (most < 1) return null;
    return def.upTo ? { counts: Array.from({ length: most }, (_, i) => i + 1) } : {};
  }
  const res = def.cost?.resource ?? (c.f.uses ? c.f.id : null), n = def.cost?.n ?? 1;
  if (res && (e.uses?.[res] ?? 0) < n) return null;
  return def.modes ? { modes: def.modes.map((m) => ({ id: m.id, name: m.name })) } : {};
}
// The words for what a `hit.with` goes with, for a refusal.
const WITH_WORDS = { melee: 'a Melee weapon or an Unarmed Strike', weapon: 'a weapon', monk: 'a Monk weapon or an Unarmed Strike', flurry: 'an attack of Flurry of Blows', pact: 'the pact weapon', this: 'an attack with the item itself' };

// What an `attack` event says of the weapon, so that a screen can play its own move (docs/specs/model-packs.md, "Weapon attacks"): the weapon's id in the game (a magic weapon's record names the
// weapon it is made from; `unarmed-strike` for an Unarmed Strike) and how it is used here, 'one' hand, 'two' or 'thrown'. Nothing for a spell attack or a stat block's attack, which name no weapon.
// What a viewer who does not hold the attacker's record is told of the two is view-events.js's (`weaponTold`).
export function weaponSaid(e, atk) {
  if (isUnarmed(atk)) return { weapon: 'unarmed-strike', use: 'one' };
  if (atk.spell || typeof atk.weapon !== 'string') return {};
  const w = CONTENT.weapons[atk.weapon];
  const both = /-two-handed$/.test(atk.id ?? '') || (w?.properties?.includes('two-handed') === true && !(w.twoHandedUnlessMounted && e.riding?.on));
  return { weapon: atk.weapon, use: isThrow(atk) ? 'thrown' : both ? 'two' : 'one' };
}

// The choices an `attack` names ahead (`onHit`), checked before anything is spent: [{ spell, slot?, via?, on }], and since stage O3 { feature, mode?, on } and { item, n?, on }
// too. A refusal refuses the attack. Returns the plan `resolveAttack` reads: { named: the choices or null when none was named, flurry: is this an attack Flurry of Blows gave }.
// The attack is not yet paid for here (engine/attacks.js), so the Flurry of Blows attacks still wait in the budget, and the one this attack will take is seen as attacks.js sees it.
export function hitNamed(s, e, atk, list, spare = 0) {
  const b = s.encounter?.budget, flurry = !!b?.bonusAttacks && b.bonusAttacks.with === atk.id && b.bonusAttacks.left > 0;
  if (list === undefined) return { named: null, flurry };
  (Array.isArray(list) && list.length <= 3) || fail('`onHit` is a list of what to do if the attack hits: [{ spell, slot?, via?, on? }, { feature, mode?, on? }, { item, n?, on? }].');
  s.encounter || fail('A choice named for a hit goes with an attack on a turn in a fight.');
  const out = [], mine = hitChoicesOf(e);
  for (const c of list) {
    (c && typeof c === 'object' && !Array.isArray(c)) || fail('A choice for a hit is { spell, slot?, via?, on? }, { feature, mode?, on? } or { item, n?, on? }.');
    (c.on === undefined || c.on === 'hit' || c.on === 'crit') || fail('`on` is "hit" (the default) or "crit".');
    if (c.feature !== undefined || c.item !== undefined) {
      const isItem = c.item !== undefined;
      Object.keys(c).every((k) => (isItem ? ['item', 'n', 'on'] : ['feature', 'mode', 'on']).includes(k)) || fail(isItem ? 'An item named for a hit is { item, n?, on? }.' : 'A feature named for a hit is { feature, mode?, on? }.');
      const id = isItem ? c.item : c.feature;
      const x = (typeof id === 'string' && mine.find((y) => y.kind === (isItem ? 'item' : 'feature') && (isItem ? y.item : y.feature) === id)) || fail(isItem ? `${e.name} has no such item to use after a hit.` : `${e.name} has no such feature to use after a hit.`);
      !out.some((o) => o.id === x.id) || fail(`${x.name} is named once for a hit.`);
      const ways = riderWays(s, e, x, atk, { flurry });
      if (!ways) {
        const h = (isItem ? x.u : x.f.action).hit;
        fail(!fitsHit(h.with, atk, e, { flurry, ...(isItem ? { item: x.item, melee: h.melee === true } : {}) }) ? `${x.name} goes with ${WITH_WORDS[h.with] ?? 'another attack'}${h.melee ? ', made in melee' : ''}.`
          : h.once === 'turn' && s.encounter.flags[struckKey(x, e)] ? `${e.name} has already used ${x.name} this turn.` : `${e.name} can't use ${x.name} after this hit now (nothing is left to pay for it).`);
      }
      if (c.n !== undefined) (ways.counts?.includes(c.n)) || fail(ways.counts ? `${x.name} takes ${ways.counts.join(', ')} at a hit.` : `${x.name} is used once at a hit: leave out n.`);
      if (ways.modes) (typeof c.mode === 'string' && ways.modes.some((m) => m.id === c.mode)) || fail(`Choose what ${x.name} does: ${ways.modes.map((m) => m.id).join(', ')}.`);
      else c.mode === undefined || fail(`${x.name} has no modes to choose from.`);
      out.push({ id: x.id, kind: x.kind, ...(c.n !== undefined ? { n: c.n } : {}), ...(c.mode !== undefined ? { mode: c.mode } : {}), on: c.on ?? 'hit', moment: hitMoment(x) });
      continue;
    }
    Object.keys(c).every((k) => ['spell', 'slot', 'via', 'on'].includes(k)) || fail('A choice for a hit is { spell, slot?, via?, on? }.');
    const sp = typeof c.spell === 'string' && Object.hasOwn(SPELLS, c.spell) && SPELLS[c.spell].def.hit ? SPELLS[c.spell] : fail('Name a spell that is cast right after a hit.');
    const ways = hitWays(s, e, sp, atk, spare);
    if (!ways.slots.length && !ways.free.length) {
      const why = blocked(s, e, 'bonus') || (!fitsHit(sp.def.hit.with, atk) ? `${sp.name} goes with ${sp.def.hit.with === 'melee' ? 'a Melee weapon or an Unarmed Strike' : 'a weapon'}.` : `${e.name} can't cast ${sp.name} after this hit now (it needs a Bonus Action and a spell slot not yet spent this turn).`);
      fail(why);
    }
    if (c.via !== undefined) {
      (typeof c.via === 'string' && ways.free.some((f) => f.id === c.via)) || fail(`${e.name} has no use of a feature that casts ${sp.name} that way left.`);
      c.slot === undefined || fail('A cast through a feature uses no spell slot: leave out the slot.');
    } else {
      (Number.isInteger(c.slot ?? ways.slots[0]) && ways.slots.includes(c.slot ?? ways.slots[0])) || fail(ways.slots.length ? `${sp.name} can be cast with a level ${ways.slots.join(', ')} slot.` : `${e.name} has no spell slot to cast ${sp.name} with: name the feature that casts it (via).`);
    }
    out.push({ spell: sp.id, ...(c.via === undefined ? { slot: c.slot ?? ways.slots[0] } : { via: c.via }), on: c.on ?? 'hit', moment: 'hit' });      // no slot named: the lowest that may pay (as an instruction takes it)
  }
  out.filter((o) => o.spell).length <= 1 || fail('A creature has one Bonus Action a turn: name one spell to cast after a hit.');
  return { named: out, flurry };
}
// A `withHit` step's dice, `n` times over (Staff of Striking: 3 charges make 1d6 into 3d6; Decision 4, `upTo`).
export const diceTimes = (expr, n) => (n > 1 ? String(expr).replace(/(\d+)d(\d+)/g, (_, a, d) => `${a * n}d${d}`).replace(/([+-])(\d+)$/, (_, sign, k) => `${sign}${k * n}`) : expr);
// What a choice at a hit adds to the attack's damage: one part for each of its `withHit` damage steps (whose `when` holds), rolled now with `{ crit }`, so a Critical
// Hit doubles its dice, and dealt in the same `damage()` call as the weapon's, where Resistance applies by type and Uncanny Dodge's half takes it too. `k` is a cast
// (`sp`) or a feature's or an item's use (`name`, and `n` times the price paid).
export function hitParts(s, e, t, casts, crit) {
  const parts = [];
  for (const k of casts) for (const st of k.steps) {
    if (!('damage' in st) || !st.withHit) continue;
    if (st.when && !st.when.every((tag) => judge(tag, { attacker: e, target: t }, s) === true)) continue;
    const r = tagged({ name: k.sp?.name ?? k.name }, () => roll(s, diceTimes(st.damage, k.n ?? 1), { crit }));      // named in a damage question put to an outside roller (shared.js `tagged`)
    parts.push({ amount: r.total, type: st.type, dice: r.dice, bonus: r.bonus, by: e.id, from: k.sp?.name ?? k.name, spell: true });
  }
  return parts;
}
// The extra dice an imbued weapon adds to a hit (imbue.js `extrasOf`: Elemental Weapon, Flame Arrows), and the uses they spend. A use is spent by a hit, or (`per: 'attack'`) by every attack, hit or miss.
// Returns the parts the hit adds and the parts that ran out of uses, which the caller ends once the damage is dealt.
export function spendExtras(s, e, atk0, hit, ev) {
  const spent = [], used = [];
  for (const x of extrasOf(s, e, atk0)) {
    if (x.uses !== undefined) { if (!hit && x.per !== 'attack') continue; x.p.imbue.uses--; if (x.p.imbue.uses <= 0) spent.push(x.p); }
    if (hit) used.push(x);
  }
  return { used, spent, left: (x) => x.p.imbue.uses };
}
// A weapon's damage dice, rolled as an attack does: counted in the action's work (effects.js `chargeDice`, as a step's are). An attack that would roll more than the work
// allows is refused as a rule failure naming the attack, so the action changes nothing, the dice seed included, and not stopped half-way with a note (#1380). Dice `roll` will
// not throw (a saved game or an import that never went through the checker) are refused by `roll` itself, a RuleError since #1407.
export function damageRoll(s, expr, crit, name = 'That attack') {
  try { chargeDice(expr, crit); return roll(s, expr, { crit }); } catch (err) {
    if (err instanceof WorkLimit) fail(`${name} would roll more than ${WORK.dice.toLocaleString('en-US')} dice, which is more than the engine allows.`);
    throw err;
  }
}
// The weapon's own damage roll of a hit. Savage Attacker (the feat, SRD 5.2.1 "Feats"): once per turn, on a hit with a weapon, the weapon's damage dice are rolled twice and either
// roll is used. The engine rolls both from the seeded dice on the creature's first weapon hit of a turn and keeps the higher total: more damage is always the better choice for the
// attacker, so nobody is asked. Which hit of a turn to save it for, and taking the lower roll, are not offered (the feat is `assist` for that). Only `atk.damage` is rolled twice (the
// weapon's dice, doubled on a Critical Hit, and its flat bonus once), never the dice a feature or a spell adds. Not a spell's attack and not an Unarmed Strike (weapons.js `isUnarmed`),
// which is no weapon. The roll set aside stays in the event's `dice` as `drop` faces (docs/specs/dice.md), and `notes` gets a line with both totals. Once per turn is a flag of the
// fight's turn (cleared when any turn starts, so an Opportunity Attack on another's turn has it again); out of a fight there are no turns to count, as with Sneak Attack.
export function weaponRoll(s, e, atk, crit, notes) {
  const first = damageRoll(s, atk.damage, crit, atk.name), key = `savage:${e.id}`;
  if (atk.spell || isUnarmed(atk) || !first.dice.length || s.encounter?.flags[key] || !(e.feats ?? []).some((f) => f.id === 'feat-savage-attacker')) return first;
  const second = damageRoll(s, atk.damage, crit, atk.name), [kept, aside] = second.total > first.total ? [second, first] : [first, second];
  if (s.encounter) s.encounter.flags[key] = true;
  notes.push(`Savage Attacker: rolled ${first.total} and ${second.total}, kept ${kept.total}`);
  return { ...kept, dice: [...kept.dice, ...aside.dice.map((d) => ({ ...d, drop: true }))] };
}
// `hitWall` (docs/specs/rules-expansion.md, C2 "Build notes (hitWall)"): one attack made at a wall of the map, after the handler (attacks.js) has picked it, checked its reach and
// taken what the attack costs. `picked` is world.js `pickWall`. A panel (a wall with `hp` and `ac`, from Wall of Stone) is rolled against: the attacker's own Advantage, Disadvantage and
// bonuses apply and nothing of a target does (the stand-in has no condition, trait or cover; world.js `wallActor`); a hit rolls damage as an attack does, Poison and Psychic do nothing, the
// rest lowers `hp`, and 0 removes the wall by the map's own `unwall` edit. Any other wall has no Armor Class to roll against: the roll and the damage are made and told, the DM judges
// it (`manual`), and the map is not changed. `more`: damage the attack deals besides `atk.damage`, [{ damage, type }]; `left`: what of the attack the engine did not apply (text for the DM).
export function strikeWall(s, e, atk0, picked, ev, opts = {}) {
  const from = ev.length, hush = wallHushed(s, e, picked), out = strikeAt(s, e, atk0, picked, ev, { ...opts, hush });
  if (hush) wallHush(e, ev, from);
  return out;
}
// `hush`: the strike is one players are told nothing of (`wallHushed`), so the question it asks (Heroic Inspiration's reroll) is the DM's alone as well (#1514, DEBT T259 (2)).
function strikeAt(s, e, atk0, picked, ev, { more = [], left = [], hush = false } = {}) {
  const w = picked.wall, panel = !!w && Number.isInteger(w.hp) && Number.isInteger(w.ac) && w.hp > 0;
  const stand = wallActor(panel ? w : { hp: 0, maxHp: 0, ac: undefined }, e.pos);
  endWards(s, ev, e.id, `${e.name} made an attack roll`);
  const atk0b = armed(s, e, atk0), atk = atk0b.alt ? { ...atk0b, dtype: bestType(s, stand, [atk0b.dtype, ...atk0b.alt]) } : atk0b;
  if (!Number.isFinite(atk.bonus)) {
    ev.push({ type: 'manual', actor: e.id, name: atk.name, partial: true, text: `${atk.name} has no attack bonus the engine can use, so the roll at the wall was not made. The DM rolls it.` });
    return { hit: false, crit: false };
  }
  const ranged = atk.type === 'ranged', sit = { attacker: e, target: stand, ranged, spell: !!atk.spell, opportunity: false, ...(atk.abil ? { str: atk.abil === 'str', ability: atk.abil } : atk.spell ? { str: false } : {}) };
  // An attacker the party does not know of (in the dark under `light`, hidden by the DM, hiding) rolls as if the other creatures the party does not know of were not there, as at a creature the party knows of (#1487,
  // DEBT T253 (5); resolve.js `rollAlone`): a wall is a thing of the map, known to the party, so the read of the real state (one d20 for two, a creature beside the archer) is not made. `alone` is what they give by the rules.
  const lurk = wallLurkers(s, e), view = lurk ? wallWithout(s, lurk, []) : s, alone = lurk ? wallLost(s, e, sit, ranged, lurk, picked) : null;
  const mine = modifiers(view, e, 'attack.roll', sit, 'attacker'), adv = [...mine.advantage], dis = [...mine.disadvantage];
  if (ranged && picked.feet > atk.range[0]) dis.push('long range');
  let close = null;                                                                  // the creatures the party does not know of that would have given it by the rules (rolls.js `closeFoes`)
  if (ranged) { const c = closeFoes(view, e); if (c.close) dis.push('enemy within 5 ft'); close = lurk ? (c.close ? null : alone.close) : c.lost; }
  // SRD Unseen Attackers and Targets, as rolls.js `rollMode` reads it for a creature (sight.js `sees`): an attacker that cannot see the panel's place has Disadvantage (#1494, DEBT T256 (1)). Read from the state with the creatures
  // the party does not know of left out, as the rest of this roll is; where a light such a creature carries would change it, the DM alone is told (`lit`).
  const glow = lurk ? null : wallGlow(s, e), look = wallSeen(glow ? wallWithout(s, glow, []) : view, e, stand, picked), real = glow ? wallSeen(s, e, stand, picked) : look;
  if (look) dis.push(look);
  // Underwater Combat (rolls.js `underwaterWeapon`): judged by the attacker alone; a wall is under nothing.
  const water = underwaterWeapon(s, e, atk, picked.feet / FT, false), miss = water.miss;
  if (water.dis) dis.push(water.dis);
  const heavy = heavyWeak(e, atk);
  if (heavy) dis.push(heavy);
  const grant = grantNow(e);                                                         // the DM's `adv` (rolls.js `withGrant`)
  if (grant) (grant.mode === 'advantage' ? adv : dis).push(grant.label);
  const mode = adv.length && !dis.length ? 'adv' : dis.length && !adv.length ? 'dis' : 'normal';
  unhide(s, e, ev, 'attack');                                                        // an attack roll gives away where it is
  // Luck (docs/specs/species.md, S11; rolls.js `d20`): a 1 on a d20 of the attack roll of a creature that has it is rolled again, and the new roll is used.
  const luck = [];
  let r1 = d20(s, e, luck), r2 = mode === 'normal' ? null : d20(s, e, luck);
  const pick = () => (mode === 'adv' ? Math.max(r1, r2) : mode === 'dis' ? Math.min(r1, r2) : r1);
  let nat = pick();
  const extra = rollDice(s, mine.dice), bonus = atk.bonus + mine.add + extra.total;
  let critRoll = nat === 20 || (!atk.spell && e.critOn && nat >= e.critOn);
  let hit = panel ? !miss && nat !== 1 && (critRoll || nat + bonus >= w.ac) : undefined, lift = null, rerolled = false;
  // Heroic Inspiration (#1319), as `rollToHit` offers it: before a die is added. A wall with no Armor Class has nothing to miss, so `always` leaves its roll.
  if (!miss) {
    const passes = panel ? (n) => n !== 1 && (n === 20 || (!atk.spell && !!e.critOn && n >= e.critOn) || n + bonus >= w.ac) : undefined;
    const h = inspireReroll(s, e, ev, { kind: 'attack', r: [r1, r2], mode, total: nat + bonus, fails: panel && !hit, luck, hush, spell: !!atk.spell, passes });
    if (h) {
      [r1, r2] = h.r; nat = pick(); rerolled = true;
      critRoll = nat === 20 || (!atk.spell && e.critOn && nat >= e.critOn);
      if (panel) hit = nat !== 1 && (critRoll || nat + bonus >= w.ac);
    }
  }
  if (panel && !hit && !miss && nat !== 1) { lift = rescue(s, e, 'attack.roll', w.ac - (nat + bonus), ev, undefined, { rolled: nat, total: nat + bonus, hush }); if (lift?.success) hit = true; }
  const total = nat + bonus + (lift?.add ?? 0), crit = miss ? false : panel ? !!(hit && critRoll) : !!critRoll;
  ev.push({ type: 'attack', actor: e.id, target: null, wall: true, name: atk.name, ...weaponSaid(e, atk), rolls: r2 ? [r1, r2] : [r1], nat, total, ...(luck.length ? { luck } : {}), ...(panel ? { ac: w.ac, hit, crit } : { crit }), mode,
    why: miss ? [miss] : mode === 'adv' ? adv : mode === 'dis' ? dis : [], ...(lift ? { rescued: { name: lift.name, dice: lift.dice, add: lift.add } } : {}), ...(extra.extra.length ? { extra: extra.extra } : {}),
    dice: [...d20Faces(r1, r2, nat), ...extra.dice], bonus: atk.bonus + mine.add });
  // Only where the Disadvantage could have changed the roll (#1472, T242 (1); rolls.js `coverMoot` says what `open` is): a miss of a panel stays one. A wall with no Armor Class has no miss: the DM judges every roll at it.
  const open = { cannot: !!miss, spent: rerolled || !!lift, landed: panel ? !!hit : true, crit: !!critRoll, reads: !!atk.bonusOnAdv };
  const noted = { mode, rolls: r2 ? [r1, r2] : [r1], total, against: panel ? `Armor Class ${w.ac}` : 'a wall with no Armor Class', open }, hidden = alone?.hidden ?? null;
  if (hidden && close?.length) packNote(ev, e, stand, atk, hidden, realMode(adv, dis, hidden, close), { ...noted, close });
  else {
    if (close) closeNote(ev, e, atk, close, { ...noted, adv });
    if (hidden) packNote(ev, e, stand, atk, hidden, realMode(adv, dis, hidden), noted);
  }
  // Where those creatures take a reason away instead (#1489, DEBT T255 (3); resolve.js `rollToHit`'s `odd`): the mode by the rules is what the real state gives, with what this roll added to its own after (long range, a Heavy weapon,
  // the DM's grant); the DM alone is told where it is not the mode the roll was made with.
  // Where the light of such a creature changes whether the attacker sees the panel (the attacker is one the party knows of; for one it does not know of `wallLost` says so, as `odd`): the roll was made without it.
  if (glow && !!real !== !!look) ev.push({ type: 'manual', actor: e.id, name: atk.name, partial: true, text: `${e.name} ${real ? `can't see the wall it strikes (${real.replace('target ', '')})` : 'sees the wall it strikes'} by the rules, with the light of ${glow.map((o) => o.name).join(' and ')} counted, which the party does not know of. The engine rolled ${noted.rolls.length === 2 ? `two d20s (${noted.rolls.join(' and ')})` : 'one d20'} for ${WALL_MODE[mode]}, as if ${glow.length === 1 ? 'that creature were' : 'they were'} not there, and the total was ${noted.total} against ${noted.against}, so the players learn nothing; the DM settles what the roll did, with Disadvantage ${real ? 'added' : 'taken away'} if the rules say so.` });
  const odd = alone?.odd;
  if (odd) {
    const ra = [...odd.adv, ...wallBeyond(adv, odd.own.adv)], rd = [...odd.dis, ...wallBeyond(dis, odd.own.dis)];
    const by = ra.length && !rd.length ? 'adv' : rd.length && !ra.length ? 'dis' : 'normal', why = by === 'adv' ? ra : by === 'dis' ? rd : [];
    if (by !== mode) ev.push({ type: 'manual', actor: e.id, name: atk.name, partial: true, text: `${e.name}'s ${atk.name} against the wall is ${WALL_MODE[by]} by the rules${why.length ? ` (${why.join(', ')})` : ''}, with ${odd.by.map((o) => o.name).join(' and ')} counted, which the party does not know of. The engine rolled ${noted.rolls.length === 2 ? `two d20s (${noted.rolls.join(' and ')})` : 'one d20'} for ${WALL_MODE[mode]}, as if ${odd.by.length === 1 ? 'that creature were' : 'they were'} not there, and the total was ${noted.total} against ${noted.against}, so the players learn nothing; the DM settles what the roll did.` });
  }
  useUp(s, ev, mine.used);
  endActs(s, ev, e.id, `${e.name} made an attack roll`);
  if (s.encounter) s.encounter.flags[`attacked:${e.id}`] = true;
  // An imbued weapon's extra dice (imbue.js `extrasOf`) and their uses, as a hit on a creature has them (#1054, T128 (2)). A wall with no Armor Class is never rolled against, so its damage is rolled and counts as a hit.
  const boost = spendExtras(s, e, atk0, miss ? false : panel ? !!hit : true, ev);
  if (miss) { useUp(s, ev, boost.spent); return { hit: panel ? false : undefined, crit: false }; }                  // under water, beyond the weapon's normal range: no roll can hit
  if (panel && !hit) { useUp(s, ev, boost.spent); return { hit, crit: false }; }
  // Damage as an attack rolls it (a critical hit doubles the dice), what its features add (`dealt`), then what the wall takes.
  const savage = [], rs = [weaponRoll(s, e, atk, crit, savage)];
  if (savage.length) ev.push({ type: 'note', id: e.id, text: savage.join(', ') });
  if (atk.bonusOnAdv && mode === 'adv') rs.push(roll(s, atk.bonusOnAdv, { crit }));
  const unarmed = isUnarmed(atk), r = together(...rs);
  const extras = boost.used.map((x) => { const y = roll(s, x.dice, { crit }); return { amount: y.total, type: x.type, dice: y.dice, bonus: y.bonus, by: e.id }; });
  if (boost.used.length) ev.push({ type: 'note', id: e.id, text: boost.used.map((x) => `${x.name}: +${x.dice} ${x.type}${x.uses !== undefined ? ` (${Math.max(0, boost.left(x))} left)` : ''}`).join(', ') });
  const parts = dealt(s, e, stand, [{ amount: r.total, type: atk.dtype, dice: r.dice, bonus: r.bonus, by: e.id }, ...extras, ...more.map((m) => { const x = roll(s, m.damage, { crit }); return { amount: x.total, type: m.type, dice: x.dice, bonus: x.bonus, by: e.id }; })],
    { hit: true, weapon: !atk.spell && !unarmed, unarmed, ranged, ...(atk.abil ? { str: atk.abil === 'str' } : {}) }, crit);
  const told = parts.filter((p) => p.amount > 0).map((p) => `${p.amount} ${p.type}`).join(' and ') || '0';
  useUp(s, ev, boost.spent);                                                         // the last use of an imbue's extra dice is spent with this hit
  if (!panel) {
    ev.push({ type: 'manual', actor: e.id, name: atk.name, partial: true, text: `${e.name} attacked a wall with ${atk.name}: ${total} to hit${crit ? ' (a natural critical)' : ''}, ${told} damage${crit ? ', critical dice' : ''} if it hurts it. This wall has no Armor Class or Hit Points on the map, so the engine does not know what it is made of or whether the attack touches it. The DM judges it; nothing was changed.${left.length ? ` ${left.join(' ')}` : ''}` });
    return { hit: undefined, crit };
  }
  const taken = parts.reduce((n, p) => n + (stand.immune.includes(p.type) ? 0 : p.amount), 0);
  // The wall's record is replaced, never written to: `apply()` keeps the terrain (`map.walls`) by reference for its restore copy unless the action is in TERRAIN_ACTIONS (engine.js).
  const hp = Math.max(0, w.hp - taken);
  if (taken > 0) s.map = { ...s.map, walls: s.map.walls.map((x) => (x.id === w.id ? { ...x, hp } : x)) };
  ev.push({ type: 'note', id: e.id, text: taken > 0 ? `${atk.name} hits the wall: ${taken} damage` : `${atk.name} hits the wall and does nothing to it` });
  if (left.length) ev.push({ type: 'manual', actor: e.id, name: atk.name, partial: true, text: left.join(' ') });
  if (hp <= 0) editMap(s, [{ op: 'unwall', id: w.id }], ev, { footing: false });
  return { hit, crit };
}
// What players are told of a strike at a panel none of them is sent (#1494, DEBT T256 (2)): a strike by a creature that is not the party's, at a panel in no hex players are sent (a hex they have not made out, under `light`), is
// told as an attack at a creature the party cannot see is: not at all (view-events.js drops an event whose `unseen` names its actor). Otherwise a creature the party sees (a lit archer) was sent whether the shot hit and for how
// much, of a panel whose Hit Points it is not sent. The party's own strike is told in full, as ever, and the DM is sent everything.
// What the attack roll itself ended or spent is hushed with it (#1495, DEBT T258 (2)): `HUSHED` below. Everything else the strike pushes is told as it was: a hider's `unhidden`, and what the fall of a destroyed panel
// does (`editMap`'s `lookAround`: a region the party now sees into, `region`, and who joins the fight from it). The state is not hushed: an effect of the party's own on the attacker that the roll ended (its cleric's
// Sanctuary) is gone from `effects` in the view, with no event to say why (DEBT T259 (1)).
// The types the roll's own endings push, by where they come from: `effectEnd` (durations.js `endEffect`, from `endWards`: Sanctuary; `endActs`: Invisibility; `useUp`: a part the roll used, from the roll's modifiers, from
// `spendExtras`' last use and from `rescue`'s die), `condEnd` (`endPart`: the condition such a part held, Invisible) and `inspired` (rolls.js `inspireReroll`: Heroic Inspiration spent on the roll). An `effectEnd` names no
// actor for `unseen` to catch, and its words say the roll was made ("Archer made an attack roll"), so these are the DM's alone (`hush`, which view-events.js sends no player), as what a secret save spent is (engine/dm.js
// `save`). `endPart` pushes other types for parts no ward or `acts` part of the SRD holds (`maxHp`, `form`, `size`): not listed, so told as before.
const HUSHED = new Set(['effectEnd', 'condEnd', 'inspired']);
// Whether a strike is one players are told nothing of, read before the roll is made (#1514): the question the roll asks (`inspireReroll`, with `hush`) is marked with it, as the events are after it (`wallHush`).
function wallHushed(s, e, picked) {
  if (e.side === 'party' || e.object || !s.map || !e.pos || !picked.seg) return false;
  const rule = sightRule(s);
  return !wallPlaces(s, e, picked).some((h) => tileSent(s, picked.level, h, rule));
}
function wallHush(e, ev, from) {
  let roll = true;                                                                   // up to the map's change (`mapEdit`, a destroyed panel): what follows it is the fall's, not the roll's
  for (const x of ev.slice(from)) {
    if (x.type === 'mapEdit') roll = false;
    if (x.type === 'attack' || x.type === 'note') x.unseen = [...new Set([...(Array.isArray(x.unseen) ? x.unseen : []), e.id])];
    else if (roll && HUSHED.has(x.type)) x.hush = true;
  }
}
// Can `e` see the panel it strikes? The reason it cannot, as rolls.js `rollMode` words it ("target in darkness"), or null (#1494, DEBT T256 (1)). Read by sight.js `sees`, the read every attack roll at a creature uses, for a stand-in
// (`stand`, world.js `wallActor`) put in each hex the struck segment touches: the panel is seen if the attacker sees it in any of them (a wall runs through the middle of a hex or along its edge, and sight is blocked by the panel itself on
// the far side), else for the reason it gives for the nearest. Blinded and Invisible are said by their own data (modifiers.js), as there; a segment with no tile of the level beside it is not asked.
const WALL_UNSEEN = { dark: 'in darkness', 'out of sight': 'out of sight', obscured: 'heavily obscured' };
function wallSeen(s, e, stand, picked) {
  if (e.object || !s.map || !picked.seg || !e.pos) return null;
  let first = null;
  for (const pos of wallPlaces(s, e, picked)) {
    const r = sees(s, e, { ...stand, pos });
    if (r.see !== 'no') return null;
    first ??= r;
  }
  return first && first.why !== 'blinded' ? `target ${WALL_UNSEEN[first.why] ?? first.why}` : null;
}
// The positions of the hexes the struck segment touches, those nearest the attacker first, at the attacker's own height, or the top of the wall (a panel is `WALL_HEIGHT` above its floor) if it is higher.
function wallPlaces(s, e, picked) {
  const G = gridOf(s.map), lv = s.map.levels.find((l) => l.id === picked.level), { a, b } = picked.seg;
  if (!lv) return [];
  const mine = footprint(e, e.pos, G).map((h) => G.center(h)), at = (c) => mine.reduce((m, x) => Math.min(m, Math.hypot(x[0] - c[0], x[1] - c[1])), Infinity);
  const from = mine.reduce((m, c) => (distToSegment(c, [a, b]) < distToSegment(m, [a, b]) ? c : m)), dx = b[0] - a[0], dy = b[1] - a[1], len = dx * dx + dy * dy;
  const u = len ? Math.max(0, Math.min(1, ((from[0] - a[0]) * dx + (from[1] - a[1]) * dy) / len)) : 0, near = [a[0] + u * dx, a[1] + u * dy];
  return G.range(G.cell(near[0], near[1]), 2).filter((h) => lv.tiles[col(h)] && distToSegment(G.center(h), [a, b]) <= G.cornerReach + 0.02)
    .sort((x, y) => at(G.center(x)) - at(G.center(y))).map((h) => { const floor = lv.z + (lv.tiles[col(h)].h ?? 0); return { q: h.q, r: h.r, z: Math.min(e.pos.z ?? floor, floor + WALL_HEIGHT) }; });
}
// The creatures the party does not know of that carry a light, where the attacker is one the party knows of (`wallLurkers` is null for it): what they light is left out of the attacker's sight of the panel, as the rest of the roll leaves
// them out. Null where there are none.
function wallGlow(s, e) {
  if (e.object || !s.map || !e.id || !Object.hasOwn(s.entities, e.id)) return null;
  return withPartyView(s, () => {
    const tied = new Set([e.id, e.riding?.on, e.rider]);
    const out = Object.values(s.entities).filter((o) => !o.object && !tied.has(o.id) && o.light && unknown(s, o));
    return out.length ? out : null;
  });
}
// The creatures an attacker the party does not know of would count for a strike at a wall, as the party does not know of them (#1487, DEBT T253 (5)): every other creature the party does not know of, but for what rides
// or is ridden by the attacker. Null where the party knows of the attacker (its own included: the lent test of modifiers.js and `closeFoes` already leave them out) or there are none.
function wallLurkers(s, e) {
  if (e.object || e.side === 'party' || !s.map || !e.id || !Object.hasOwn(s.entities, e.id)) return null;
  return withPartyView(s, () => {
    if (!unknown(s, e)) return null;
    const tied = new Set([e.id, e.riding?.on, e.rider]);
    const out = Object.values(s.entities).filter((o) => !o.object && !tied.has(o.id) && unknown(s, o));
    return out.length ? out : null;
  });
}
// The state with the creatures the party does not know of left out, but for `keep`. A shallow copy: nothing in `s` is changed.
const wallWithout = (s, lurk, keep) => ({ ...s, entities: Object.fromEntries(Object.entries(s.entities).filter(([, o]) => !lurk.includes(o) || keep.includes(o))) });
const wallBeyond = (all, own) => { const left = [...own]; return all.filter((r) => { const i = left.indexOf(r); if (i >= 0) { left.splice(i, 1); return false; } return true; }); };
// What those creatures give a strike at a wall by the rules, worked out beside the roll on the real state (no die is drawn): `hidden` is the Advantage and Disadvantage they would add ({ adv, dis, by }, as `packNote` takes it)
// and `close` the ones that would give Ranged Attacks in Close Combat, each put back alone to say who. Null where they give nothing. `odd` (#1489, DEBT T255 (3)), as resolve.js `rollAlone` hands it: where they take a reason away
// that the roll as with nobody there has (an aura one of them holds makes the attacker immune to a condition that gives it Disadvantage), what the real state gives and what the roll's own read gave (the close-combat Disadvantage
// counted in `dis` as `strikeWall` pushes it), and who; then nothing is added, as `rollAlone` adds nothing.
const WALL_CLOSE = 'enemy within 5 ft', WALL_MODE = { adv: 'Advantage', dis: 'Disadvantage', normal: 'a normal roll' };
function wallLost(s, e, sit, ranged, lurk, picked) {
  const read = (keep) => { const v = wallWithout(s, lurk, keep), m = modifiers(v, e, 'attack.roll', sit, 'attacker'); return { adv: m.advantage, dis: m.disadvantage, close: ranged && closeFoes(v, e).close, see: wallSeen(v, e, sit.target, picked) }; };
  const own = read([]), all = read(lurk), dis = (x) => [...x.dis, ...(x.close ? [WALL_CLOSE] : []), ...(x.see ? [x.see] : [])];
  if (wallBeyond(own.adv, all.adv).length || wallBeyond(dis(own), dis(all)).length) {
    const by = lurk.filter((o) => !o.dead || o.light);
    return { hidden: null, close: null, odd: { adv: all.adv, dis: dis(all), own: { adv: own.adv, dis: dis(own) }, by: by.length ? by : lurk } };
  }
  const more = { adv: wallBeyond(all.adv, own.adv), dis: [...wallBeyond(all.dis, own.dis), ...(all.see && !own.see ? [all.see] : [])] }, nearer = all.close && !own.close;
  if (!more.adv.length && !more.dis.length && !nearer) return { hidden: null, close: null };
  const by = [], near = [];
  for (const o of lurk) {
    const x = read([o]);
    if (nearer && x.close) near.push(o);
    if (wallBeyond(x.adv, own.adv).length || wallBeyond(x.dis, own.dis).length || (x.see && !own.see)) by.push(o);
  }
  return { hidden: more.adv.length || more.dis.length ? { ...more, by: by.length ? by : lurk } : null, close: nearer ? (near.length ? near : lurk) : null };
}
// A creature's action has no save DC of its own (a spell has the caster's): a condition or a modifier it puts on that ends on a
// repeated save is rolled against the entry's `ends.dc` if it has one, else the DC of the save that put it on (the SRD's "repeats
// the save": the same DC). Written on the action's own copy of its steps, so the entry is not changed. The innermost save wins.
export function endingsTakeSaveDc(steps) {
  const saves = [];
  walkSteps(steps, (st) => { if ('save' in st && Number.isInteger(st.dc)) saves.push(st); });
  for (const sv of saves.reverse()) walkSteps([sv], (st) => { if (st.ends?.on === 'save' && st.ends.dc === undefined) st.ends.dc = sv.dc; });
}

// Chromatic Orb's leap (`leap` on an attack step, #2295; SRD 5.2.1: "If you roll the same number on two or more of the d8s, the orb leaps to a different target of your choice within 30 feet of the target"). Asked after the damage, so the
// action stops there and is run again with the answer (engine/shared.js `ask`). It leaps at most as many times as the slot's level, and never to a creature this casting has had.
// Returns the frame that runs the same attack at the chosen creature, with a new attack roll and new damage; null when it does not leap. The DM is asked for a caster no player controls.
// A player asked is offered only what the party knows of, by the names players are told; so is the DM for a party caster, or whether anything waits would tell. The new creature's ward (Sanctuary) is saved against: `wardDone` covers the cast's own targets only.
export function leap(s, ev, f, caster, t, dice) {
  const step = f.leap, src = f.src, left = src.leaps?.left ?? src.slot ?? 1, values = (dice ?? []).map((d) => d.value);
  if (!caster || left < 1 || new Set(values).size === values.length || !t.pos) return null;
  const had = [...(src.leaps?.had ?? []), t.id], player = !!ownerOf(s, caster), guarded = player || caster.side === 'party';
  const near = Object.values(s.entities).filter((c) => !c.dead && !c.object && !c.melded && !c.bond?.thing && c.pos && c.id !== caster.id && !had.includes(c.id)
    && apart(s, t, c) * FT <= step.leap && !(guarded && c.side !== 'party' && (c.hidden || c.hiding || unknown(s, c))) && coverOf(s, t, c) !== 'total');
  if (!near.length) return null;
  const a = ask(s, caster, { trigger: 'leap', target: t.id, ...(src.spell ? { spell: src.spell } : {}) }, near.map((c) => ({ reaction: c.id, name: player ? seenName(c) : c.name })), true, false);
  if (!a) { ev.push({ type: 'manual', actor: caster.id, name: src.name, partial: true, text: `${src.name} can leap to another creature within ${step.leap} feet of ${t.name}, and nobody can be asked which: the DM makes that attack by hand.` }); return null; }
  if (!a.take) return null;
  const { wardDone, ...own } = src;
  return { kind: 'seq', steps: [step], path: f.leapPath, i: 0, actor: f.actor, target: a.take, src: { ...own, leaps: { left: left - 1, had } }, shared: {}, told: f.told };
}
