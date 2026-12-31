// Rolls and what they do to a creature (engine.js): healing, Temporary Hit Points, Advantage and
// Disadvantage, saving throws, conditions and modifiers, damage parts, checks, death saves, and the
// lasting effects an action leaves behind.
import { silentAt } from '../terrain.js';
import { areaCells } from '../zones.js';
import { col, parse } from '../grid.js';
import { sightRule, tileSent, unknown, withPartyView } from '../vision.js';
import { d20Faces, die, faceSum, negate, roll } from '../rng.js';
import { ABILITIES, COMMANDS, DAMAGE_TYPES, OUTSIDERS, SKILLS, STEPS } from '../content/schema.js';
import { CONTENT, SPELLS } from '../content/index.js';
import { walk as walkSteps, whileKid } from '../effects.js';
import { concentrationLost, effectsOf, endEffect, endPart, ON, savedBy, sourceDied, standBar, startEffect, turnKey, useUp } from '../durations.js';
import { apart, FT, submerged, under } from '../space.js';
import { canSee, COVER, coverOf, sees, hiddenFrom } from '../sight.js';
import { BARDIC_DIE, canReact, DIE_ROW, INSPIRATION, instruction, reactionsOf, RESISTANCE } from '../reactions.js';
import { bounded, breathOf, conditionDef, conditionName, conditionPhrase, finds, gathering, countsFor, healBarred, healsMax, immuneTo, incapacitated, lendCounted, modifiers, realState, speedOf, untrainedGear, wardName } from '../modifiers.js';
import { derive, spellWindow } from '../derive.js';
import { WATER } from '../tides.js';
import { ask, askDM, castAbilOf, contingent, heroOfNobody, ownerOf, RUN, current, dying, fail, hostile, inFight, living, mod, notAsked, resistLeft, rollDice, rolledOf, rollFor, setAside, tagged, up, tellDM } from './shared.js';
import { baked, weaponKey } from '../imbue.js';
import { srcOf } from '../homebrew.js';
import { inHand } from '../weapons.js';
import { materialsFor, materialWords } from '../materials.js';

// A creature has died: the game clock when it did is kept on the body (`diedAt`, minutes; a round in a fight is 0.1 of one), for Revivify's "died within
// the last minute" (`revive`). Not kept where the clock is not a number. Not for a creature that vanished (it was not killed).
export function died(s, t) { if (Number.isFinite(s.clock)) t.diedAt = s.clock; else delete t.diedAt; }
// A `kill` step: the creature dies, a character at 0 Hit Points as well (Disintegrate).
export function kill(s, t, ev) {
  if (t.dead || t.melded?.gone === true) return;               // one sent home for good this action (`banish` with `forever`) is not killed on its way out: whatever its Hit Points, it went
  // Death Ward (a modifier on `hp.zero`): "an effect that would kill it instantly without dealing damage ... is negated against the target, and the spell ends".
  const z = modifiers(s, t, 'hp.zero', { target: t });
  if (z.min !== null) {
    const name = effectsOf(s).find((fx) => z.used.some((p) => fx.parts.includes(p)))?.name ?? 'A ward';
    ev.push({ type: 'note', id: t.id, text: `${name}: not killed` });
    return useUp(s, ev, z.used);
  }
  t.dead = true; t.hp = 0; died(s, t);
  ev.push({ type: 'died', id: t.id });
  concentrationLost(s, ev, t, `${t.name} died`);
}
// A `cure` step: the conditions listed end on `t`, whatever put them there (a lasting effect's part
// that held one is ended with it). One it does not have is passed over.
// Two more words are not conditions (Greater Restoration; schema.js CURE_WORDS): `exhaustionLevel` lowers Exhaustion by one level (the condition ends at level 0, as a Long Rest does it), and `curse` ends the oldest lasting
// curse on `t` and `curses` (Remove Curse) every one of them (a lasting effect of a spell whose choice is of a curse, Bestow Curse, that has a part on `t`), whole, taking off all it put on anyone; a curse the engine does not keep is the DM's, whose `manual` step says so.
// The oldest lasting effect of a spell whose choice is of a curse (Bestow Curse) that has a part on `t`, if any.
const cursedBy = (s, t) => effectsOf(s).find((x) => SPELLS[x.spell]?.def.choice?.of === 'curse' && x.parts.some((p) => !p.ended && p.target === t.id));
// The creature type of the one who gave a condition (world.js `creatureType`, which this layer cannot import): a stat block's, a character is a Humanoid, any other is not known.
const typeOfGiver = (e) => e.type ?? CONTENT.monsters[e.tpl]?.type ?? (e.kind === 'pc' ? 'humanoid' : null);
// An `abilityDrop` step (#1158, docs/specs/rules-expansion.md): the creature's score in `ability` goes down by `dice` rolled, by no more than it has. The creature's own score is lowered (in a form, `form.kept.abil`:
// the form's is the stat block's); `abilLost` keeps the total taken, so a rebuild from the sheet and Greater Restoration have it. At 0 the creature dies, as a `kill` step does it.
// A creature with no sheet (a monster) has its saves and skills from the stat block outright (`saveBonus`, `skillBonus`): the one for the drained ability moves by the change of modifier. Its attacks it
// leaves (a stat block does not say which ability an attack used; the Swipe's `manual` step tells the DM). A character with a sheet is made again from it (sheets.js `redrain`).
const shiftBonuses = (t, ability, was, now) => {
  const d = Math.floor((now - 10) / 2) - Math.floor((was - 10) / 2), own = t.form?.kept ?? t;
  if (!d || t.sheet) return;
  if (Number.isInteger(own.saveBonus?.[ability])) own.saveBonus[ability] += d;
  for (const [k, a] of Object.entries(SKILLS)) if (a === ability && Number.isInteger(own.skillBonus?.[k])) own.skillBonus[k] += d;
};
export function abilityDrop(s, t, { ability, dice }, ev) {
  const own = t.form?.kept?.abil ?? t.abil, was = own?.[ability];
  if (!Number.isInteger(was) || was <= 0) return;
  const r = roll(s, dice), n = Math.min(was, Math.max(0, r.total));
  own[ability] = was - n;
  shiftBonuses(t, ability, was, was - n);
  if (n > 0) (t.abilLost ??= {})[ability] = (t.abilLost[ability] ?? 0) + n;
  ev.push({ type: 'abilDrop', id: t.id, ability, amount: n, score: own[ability], ...r });
  if (own[ability] > 0 || t.dead) return;
  t.dead = true; t.hp = 0; died(s, t);
  ev.push({ type: 'died', id: t.id });
  concentrationLost(s, ev, t, `${t.name} died`);
}
// `cureSave` (#1197, Contagion): a lasting effect's part for the condition that says an effect which would end it must first beat a saving throw (the ability, the spell's save DC as cast: the SRD names none). The
// creature rolls it as it rolls a repeated save (a spell's, so magical); on a failure the condition stays, with every part that holds it, and the cure does nothing to it. True when the cure may go on. The DM
// taking the condition off is no effect (dm.js calls `letGo` straight) and is not asked.
function cureHolds(s, t, c, ev) {
  for (const fx of effectsOf(s)) for (const p of fx.parts) {
    if (p.target !== t.id || p.cond !== c || p.ended || p.cureSave === undefined) continue;
    const { used, ...sv } = savingThrow(s, t, p.cureSave, p.cdc, null, null, null, null, ev, [c], fx.spell ? true : undefined);
    const saved = { type: 'save', id: t.id, abil: p.cureSave, dc: p.cdc, ...sv, against: fx.name, ...savedBy(s, fx, undefined, p), ...srcOf(s, fx.source, fx.id) };
    ev.push(saved);
    useUp(s, ev, used ?? []);
    resistFailure(s, t, sv, { matters: true }, ev, saved);
    if (sv.success !== true) { ev.push({ type: 'note', id: t.id, text: `${fx.name}: ${conditionName(c)} is not ended on ${t.name}` }); return false; }
  }
  return true;
}
// `byDM`: the DM's own hand (a record edit that makes a creature immune), no effect: a `cureSave` is not asked.
export function cure(s, t, list, ev, byDM = false) {
  for (const c of list) {
    if (c === 'abilityScore') {
      // Greater Restoration: the reduction to an ability score the engine keeps. With one ability lowered, it is given back whole; with several the caster's pick is the DM's (the cast's choice is one value: engine/casting.js), and nothing is done here.
      const own = t.form?.kept?.abil ?? t.abil, kinds = Object.keys(t.abilLost ?? {});
      if (kinds.length > 1) { ev.push({ type: 'manual', actor: t.id, name: t.name, text: `${t.name} has a reduction to several ability scores (${kinds.map((k) => `${k.toUpperCase()} −${t.abilLost[k]}`).join(', ')}). The engine does not know which the caster chose: the DM gives back one of them (editCharacter).` }); continue; }
      if (!kinds.length) continue;
      const k = kinds[0], n = t.abilLost[k];
      const back = Math.max(0, Math.min(n, 30 - own[k]));      // at most what was taken, and no score past 30 (the SRD's greatest), if a hand-typed record raised it since
      shiftBonuses(t, k, own[k], own[k] + back);
      own[k] += back; delete t.abilLost[k];
      if (!Object.keys(t.abilLost).length) delete t.abilLost;
      ev.push({ type: 'abilDrop', id: t.id, ability: k, amount: -back, score: own[k] });
      continue;
    }
    if (c === 'maxLost') {
      // Greater Restoration, "one effect that reduces the Hit Point maximum": the pool of drains (`maxLost`) is given back whole when it is of one drain (`maxLostHits`); of several, the DM splits it (a pool cannot be told apart). Hit Points are not raised.
      if (!(t.maxLost > 0)) continue;
      if ((t.maxLostHits ?? 1) > 1) { ev.push({ type: 'manual', actor: t.id, name: t.name, text: `${t.name}'s Hit Point maximum was lowered by ${t.maxLostHits} separate drains, ${t.maxLost} in all. The engine cannot tell them apart: the DM gives back the part of one effect (setHp, or the maximum in the character's record).` }); continue; }
      t.maxHp += t.maxLost; delete t.maxLost; delete t.maxLostHits;
      ev.push({ type: 'maxHp', id: t.id, maxHp: t.maxHp, hp: t.hp });
      continue;
    }
    if (c === 'exhaustionLevel') {
      const ex = t.cond.exhaustion;
      if (!ex) continue;
      if ((ex.level ?? 1) > 1) { ex.level = (ex.level ?? 1) - 1; ev.push({ type: 'cond', id: t.id, cond: 'exhaustion', level: ex.level }); }
      else cure(s, t, ['exhaustion'], ev);
      continue;
    }
    if (c === 'curse') {
      // "a curse": one, the oldest on it (Bestow Curse is one lasting effect; a second caster's curse stays, and the DM may pick another).
      const fx = cursedBy(s, t);
      if (fx) endEffect(s, ev, fx, `${t.name} was freed of the curse`);
      continue;
    }
    if (c === 'curses') {
      // Remove Curse: every one of them, each ended whole as `endEffect` does (the loop re-reads the list: ending one may end a caster's Concentration on another).
      for (let fx = cursedBy(s, t); fx; fx = cursedBy(s, t)) endEffect(s, ev, fx, `${t.name} was freed of the curse`);
      continue;
    }
    if (c === 'outsiderEnchantments') {
      // Break Enchantment: Charmed and Frightened that a creature of an outsider's type gave (`source` is the creature that put the condition on). One from another creature, or whose giver the engine does not know (the DM's, or one that has left the game), stays.
      for (const k of ['charmed', 'frightened']) {
        const by = t.cond[k]?.source !== undefined ? s.entities[t.cond[k].source] : undefined;
        if (by && OUTSIDERS.includes(typeOfGiver(by))) cure(s, t, [k], ev);
      }
      continue;
    }
    if (!t.cond[c]) continue;
    if (!byDM && !cureHolds(s, t, c, ev)) continue;
    delete t.cond[c];
    ev.push({ type: 'condEnd', id: t.id, cond: c });
    letGo(s, ev, t, c, `${t.name} was cured`);
  }
}

// ---------- breath ----------
// Holding breath under water (SRD "Suffocation"; docs/specs/fly-swim-control.md, "Build notes (E2)"). A creature under the surface (space.js `submerged`) that needs
// air holds its breath for `breathOf(...).hold` seconds, counted in the time the game clock passes (a round of a fight is 6 seconds of it: resolve.js moves the clock
// a round at the start of each round). Its record, `breath`, is `{ held, gave, out?, told? }`: seconds held, Exhaustion levels suffocation has given it, whether it has
// been said to be out of breath, whether the DM has been told that the engine cannot judge it. When it runs out it gains 1 Exhaustion level at the end of each of its
// turns (in a fight), or one for each 6 seconds it stays out (outside one: a turn is a round); a sixth level is death (Exhaustion). When it can breathe again (it is
// at or above the surface, or breathes water: Water Breathing, an Amphibious or Water Breathing trait), it removes the levels suffocation gave it (`gave`: kept
// apart from other Exhaustion, and no more than it has), and the count starts again. Observed where the clock moves (durations.js `tick`: `secs` is the time that
// passed) and at each end and start of its own turn (`secs` 0), which is also where surfacing is noticed.
// Nothing here is sent to a player of a creature that is not the party's: the events carry its id (view.js drops what names a hidden creature), a creature that is not
// the party's is never told in words but to the DM (a `manual` that is `partial`), and `breath` is a field the party's own creatures send (view-fields.js).
const ROUND_SECONDS = 6;
// Exhaustion that something else lowered meanwhile (a rest, Greater Restoration) took suffocation's levels first: `seen` is the level at the last look.
function sync(e) {
  const b = e.breath;
  if (!b?.gave) return;
  const lvl = e.cond?.exhaustion ? e.cond.exhaustion.level ?? 1 : 0;
  if (b.seen !== undefined && lvl < b.seen) b.gave = Math.max(0, b.gave - (b.seen - lvl));
  b.seen = lvl;
}
function breathless(s, ev, e) {
  const b = e.breath;
  if (!b) return;
  sync(e);
  const ex = e.cond?.exhaustion;
  if (b.gave > 0 && ex) {
    const was = ex.level ?? 1, now = Math.max(0, was - b.gave);
    if (now > 0) { ex.level = now; ev.push({ type: 'cond', id: e.id, cond: 'exhaustion', level: now, why: 'breathing again' }); }
    else { delete e.cond.exhaustion; ev.push({ type: 'condEnd', id: e.id, cond: 'exhaustion', why: 'breathing again' }); }
  }
  if (b.out && e.side === 'party') ev.push({ type: 'note', id: e.id, text: `${e.name} can breathe again` });
  if (b.told) e.breath = { held: 0, gave: 0, told: true }; else delete e.breath;
}
function suffocate(s, ev, e, b) {
  if (immuneTo(s, e, 'exhaustion')) return;
  const ex = e.cond.exhaustion;
  if (ex) ex.level = (ex.level ?? 1) + 1; else e.cond.exhaustion = { level: 1 };
  b.gave++; b.paid = (b.paid ?? 0) + 1;                       // `paid`: levels charged for the time over (never lowered); `gave`: what is still on it from suffocation
  b.seen = e.cond.exhaustion.level;
  ev.push({ type: 'cond', id: e.id, cond: 'exhaustion', level: e.cond.exhaustion.level, why: 'suffocation' });
  if (e.cond.exhaustion.level >= 6) kill(s, e, ev);        // Exhaustion level 6: death
}
export function breathe(s, ev, e, secs = 0, turnEnd = false) {
  if (!e || e.dead || e.melded || !e.pos) return;
  sync(e);
  const wet = submerged(s, e), air = wet ? breathOf(s, e) : null;
  if (!wet || air.water) return breathless(s, ev, e);
  if (!air.judged) return unsaid(s, e) ? tellBreath(ev, [e]) : undefined;
  const b = e.breath ??= { held: 0, gave: 0 };
  if (!turnEnd) b.held += secs;
  // In a fight the round whose turn is ending counts too (the clock moves a round at the start of the next): 30 rounds are held, the 31st is the first without breath.
  const fight = inFight(s, e.id);
  if (b.held + (fight && turnEnd ? ROUND_SECONDS : 0) <= air.hold) return;
  if (!b.out) {
    b.out = true;
    if (e.side === 'party') ev.push({ type: 'note', id: e.id, text: `${e.name} is out of breath` });
  }
  const owed = fight ? (turnEnd ? 1 : 0) : Math.max(0, Math.floor((b.held - air.hold) / ROUND_SECONDS) - (b.paid ?? 0));
  for (let n = 0; n < owed && !e.dead; n++) suffocate(s, ev, e, b);
}
// Is this a creature the DM is still to be told of: under water, and the engine cannot say whether it needs air. Suffocation does nothing but give Exhaustion (SRD "Suffocation"), so there is
// nothing to tell of a creature immune to that (most Constructs and many Undead and Elementals, by their stat blocks); the SRD says of no creature type that it needs no air.
function unsaid(s, e) {
  if (e.dead || e.melded || !e.pos || e.breath?.told || immuneTo(s, e, 'exhaustion') || !submerged(s, e)) return false;
  const air = breathOf(s, e);
  return !air.water && !air.judged;
}
function breathNote(who) {
  if (who.length === 1) return { type: 'manual', actor: who[0].id, name: 'Breath', partial: true, text: `${who[0].name} is under water. The SRD does not say whether a creature of its kind breathes, so the engine does not count its breath. The DM decides, and gives it Exhaustion by hand if it needs air (once the DM says it does, once is all it is told).` };
  const names = `${who.slice(0, -1).map((e) => e.name).join(', ')} and ${who.at(-1).name}`;
  return { type: 'manual', actor: null, name: 'Breath', partial: true, text: `${names} are under water. The SRD does not say whether creatures of their kinds breathe, so the engine does not count their breath. The DM decides, and gives Exhaustion by hand to any that needs air (this is said once of each).` };
}
// One note for an action names everyone it has to be said of: a change of the water, a round of the clock, or a creature going under by itself. `SAID` keeps it by the action's events, so a later
// look in the same action (a second tide, the next creature) joins it.
const SAID = new WeakMap();
function tellBreath(ev, more) {
  for (const e of more) e.breath = { held: 0, gave: 0, told: true };
  const said = SAID.get(ev), who = [...(said?.who ?? []), ...more], note = breathNote(who);
  if (said) Object.assign(said.note, note); else ev.push(note);
  SAID.set(ev, { who, note: said?.note ?? note });
}
WATER.changed = (s, ev) => {      // tides.js: the water has changed, and whoever it is over is said at once
  const more = Object.values(s.entities).filter((e) => unsaid(s, e));
  if (more.length) tellBreath(ev, more);
};
// The clock moved `secs` seconds: everyone under water holds its breath through it.
ON.breath = (s, ev, e, secs, turnEnd) => { if (e) breathe(s, ev, e, secs, turnEnd); else for (const x of Object.values(s.entities)) breathe(s, ev, x, secs); };

// Luck (docs/specs/species.md, S11; `grants.lucky`, the Halfling's): a 1 on the d20 of its creature's D20 Test (an attack roll, an ability check, a saving throw) is rolled
// again, once, and the new roll is used, whatever it shows. It is a rule, not a choice asked: a new roll is never worse than a 1. Each d20 of a roll with Advantage or
// Disadvantage that shows a 1 is rolled again. The dice come from the game's seed, so a game replays; a creature without the trait rolls exactly as before.
// `d20(s, e, luck)`: one d20 for `e`; `luck`, if given, gets `{ name, was: 1, now }` for each die rolled again, for the event.
export const luckOf = (e) => (e?.feats ?? []).find((f) => f.lucky === true) ?? null;
export function d20(s, e, luck = null) {
  const r = die(s, 20), f = r === 1 ? luckOf(e) : null;
  if (!f) return r;
  const now = contingent(() => tagged({ name: f.name }, () => die(s, 20)));      // a die thrown only because the one before showed a 1: an outside roller is asked for it after that one (shared.js `tapDie`)
  luck?.push({ name: f.name, was: 1, now });
  return now;
}
// Heroic Inspiration spent to reroll a d20 (#1312; SRD "Heroic Inspiration": "you can expend it to reroll any die immediately after rolling it, and you must use the new roll").
// Offered for a D20 Test of a creature that has it, after the d20 is rolled and before a die is added to it (`rescue`) or another reroll (Indomitable). `how` is its instruction (reactions.js):
// `never`; `always` rerolls a roll that would fail (never one that already passes); `ask` offers it on any attack roll and on a failed save, stopping the action for the creature's player
// (`ask`) or, for a creature of the DM's, for the DM (`askDM`), as Legendary Resistance does. It uses no Reaction. With Advantage or Disadvantage the creature rerolls one die and the question
// names each; `always` takes the lower one. The new die is rolled from the game's seed (a Halfling's Luck applies to it) and stands: the offer is not made again for it. Where the action cannot stop
// the roll stands and the DM is told (a `manual` note). `r` is the d20s as rolled, `[r1, r2 | null]`; returns the new `[r1, r2]` and what changed, or null (the caller keeps its roll).
// `free`: under `ask` offer it on any roll though nothing fails (Initiative has no DC; `always` then does nothing). `any`: offer it whatever the roll (a check whose result the player is not told; `always` then asks). `kind`: 'attack' | 'save' | 'check' | 'initiative'. `total`: the roll's total as it stands, for the words of the question. `fails`: whether it would fail; `could`: whether a new roll could still succeed (`always` does not spend it on one that cannot). `luck`: the caller's list for Luck.
// `hush` (#1514, DEBT T259 (2); hitspells.js `strikeWall`): the question belongs to a strike at a wall panel players are not sent, so it is marked `hush` and the table is not told to wait on it (view-events.js `viewPrompt`).
// `pair` (#1371; a Search by a creature that holds a mark to find a creature by, `abilityCheck` with `what.find`), `{ why: [names] }`: the roll itself is plain (`mode: 'normal'`) and `r[1]` is the second d20 its creature
// rolled, which counts only against a creature it has Advantage to find. Either may be rerolled, as the two d20s of a roll with Advantage may (the same two options, `heroic-inspiration:0` and `:1`), and each option's name
// says which it is: the name is all a player's client is sent of it, and it names the effect (`why`, which the check's event tells too) and never a creature. `always` rerolls the roll's own d20, the one a failure hangs on.
// ---------- the one question at a roll (docs/specs/prompts.md, "The question at a roll"; stage P1, #2314) ----------
// A creature whose `ask` is a question: one a player runs, or a party character nobody has claimed (the DM answers, shared.js `ask`). Any other creature of the DM's set to `ask`
// for a reroll feature or the Bardic die gets a `manual` note and nothing waits (the spec's "What it rides on"); Heroic Inspiration's own question for it is the DM's, as before.
const carded = (s, e) => !!ownerOf(s, e) || heroOfNobody(s, e);
const ROLL_WORDS = { attack: 'an attack roll', save: 'a saving throw', check: 'an ability check', initiative: 'Initiative' };
// The dice a creature may add to a roll once it is seen: the die it was given (a `part`, spent when rolled; instruction `bardic-die`) and what its features add for a use (`cost`;
// the instruction of the feature, stage P4).
const rescues = (s, t, hook) => [...modifiers(s, t, 'd20', { target: t }, '').rescue, ...modifiers(s, t, hook, { target: t }, '').rescue];
const adderId = (x) => (x.part ? BARDIC_DIE : x.feat);
const adderHow = (s, t, x) => { if (x.part) return instruction(t, DIE_ROW, s); const row = x.feat ? reactionsOf(t, s).find((y) => y.id === x.feat) : null; return row ? instruction(t, row, s) : 'always'; };
const adders = (s, t, hook) => (t && !t.object ? rescues(s, t, hook).filter((x) => typeof x.value === 'string' && !(x.cost && !((t.uses?.[x.cost] ?? 0) > 0))) : []);
const adderOption = (t, x) => (x.part ? dieOption(x) : { reaction: x.feat, name: `Add ${x.value} with ${x.name}: spends 1 of ${t.uses?.[x.cost] ?? 0}${x.after ? '' : ', kept if the roll still fails'}` });
const adderName = (x) => (x.part ? 'its Bardic Inspiration die' : x.name);
const dieOption = (x) => ({ reaction: BARDIC_DIE, name: `Roll the ${x.name} die (${x.value}) and add it: the die is spent` });
const rerollOption = (t, f) => ({ reaction: f.id, name: `${f.reroll.set ? `Turn the roll into a ${f.reroll.set} with ${f.name}` : `Reroll with ${f.name}${f.reroll.add ? ` (+${f.reroll.add})` : ''}`}: spends 1 of ${t.uses?.[f.reroll.cost] ?? 0}` });
// The features that replace the d20 of a roll other than a save (stage P4): Stroke of Luck on any D20 Test, Seeking Spell on a spell's attack roll.
const swapsOf = (t, spell) => (t.feats ?? []).filter((f) => f.reroll && (f.reroll.on === 'd20' || (spell && f.reroll.on === 'spellAttack')) && (t.uses?.[f.reroll.cost] ?? 0) > 0);
// Its options on a card: of one d20 where two were rolled and one is rolled again (as Heroic Inspiration's); a replaced die is the roll's.
const swapOptions = (t, f, r) => (f.reroll.set || r[1] === null ? [rerollOption(t, f)] : [0, 1].map((i) => ({ reaction: `${f.id}:${i}`, name: `Reroll the ${r[i]} with ${f.name}: spends 1 of ${t.uses?.[f.reroll.cost] ?? 0}` })));
// A creature's instruction is to ask and nobody can be: the DM alone is told what could have been used, and the roll stands.
function unasked(s, e, ev, kind, names) {
  const aside = setAside(s, e), list = names.join(' or ');
  const why = aside ? `${aside === e ? `${e.name} is set aside` : `${aside.name}, its master, is set aside`}, so nobody was asked` : !carded(s, e) ? 'it is the DM\'s creature, which is not asked' : 'this roll cannot stop to ask';
  ev.push({ type: 'manual', actor: e.id, name: names[0], partial: true, text: `${e.name} failed ${ROLL_WORDS[kind] ?? 'a roll'} and could use ${list}; its instruction is to ask, but ${why}. The roll stands; if it is used, the DM applies it by hand and takes off what it costs.` });
}
// The card with no Heroic Inspiration on it: the options left to the roller of a failed roll. Returns the option taken, null (let it stand) or undefined (nobody could be asked: the DM is told).
// `secret` (Q4): a roll whose result the player is not told; the card does not say that it failed.
function rollCard(s, e, ev, q, options, secret = false) {
  const full = { trigger: 'reroll', ...q, ...(secret ? {} : { failed: true }) };
  const a = notAsked(s, e, full.trigger) ? null : ask(s, e, full, options);
  if (!a) { unasked(s, e, ev, q.roll, options.map((o) => (o.reaction === BARDIC_DIE ? 'its Bardic Inspiration die' : s.entities[e.id]?.feats?.find((f) => f.id === o.reaction)?.name ?? o.reaction))); return undefined; }
  return a.take ?? null;
}
// What the first card of an attack roll settled about the die, for `rescue`, which the attack's own code calls next (engine/resolve.js, hitspells.js): `{ id, rng, die }`. It is read
// only for the same creature with no die drawn since (the game's seed as it stood), so it never reaches another roll; `die`: taken (true) or let stand (false).
let CARD = null;
export function inspireReroll(s, e, ev, o) {
  CARD = null;
  const pickOf = (d) => (o.mode === 'adv' ? Math.max(...d) : o.mode === 'dis' ? Math.min(...d) : d[0]);
  const bonus = o.total - pickOf(o.r), used = new Set();
  let r = o.r, fails = o.fails, out = null, die, closed = false;
  for (let first = true; ; first = false) {
    const nat = pickOf(r), can = carded(s, e);
    // Stroke of Luck and Seeking Spell (stage P4): at a failed attack roll or Death Saving Throw, on the same card.
    const swaps = (o.kind === 'attack' || o.kind === 'save') && fails && !o.any && !e.object ? swapsOf(e, o.spell).filter((f) => !used.has(f.id)) : [];
    const rows = swaps.length ? reactionsOf(e, s) : [];
    const howOf = (f) => instruction(e, rows.find((y) => y.id === f.id), s);
    const asks = closed ? [] : swaps.filter((f) => howOf(f) === 'ask');
    // An attack roll that misses offers the dice its roller may add on the same card (Q3: one card for a roll). Never beside a natural 1, which no die turns.
    const dice = closed || !can ? [] : o.kind === 'attack' && fails && nat !== 1 && !o.pair && !o.any ? adders(s, e, 'attack.roll').filter((x) => adderHow(s, e, x) === 'ask')
      // A check's card holds its dice and Stroke of Luck too (`checkDie` reads what was settled); where the result is not told, what is set to `always` as well.
      : o.kind === 'check' ? adders(s, e, 'check').filter((x) => (o.any ? adderHow(s, e, x) !== 'never' : adderHow(s, e, x) === 'ask')) : [];
    const stroke = !closed && can && o.kind === 'check' ? strokeOf(s, e) : null, onCard = stroke && (o.any || featHow(s, e, stroke) === 'ask') ? stroke : null;
    const more = [...(can ? asks.flatMap((f) => swapOptions(e, f, r)) : []), ...(onCard ? [rerollOption(e, onCard)] : []), ...dice.map((x) => adderOption(e, x))];
    if (first && asks.length && !can) unasked(s, e, ev, o.kind, asks.map((f) => f.name));
    let h = first ? inspireCard(s, e, ev, { ...o, more }) : null;
    if (!h && can && asks.length) {
      const take = rollCard(s, e, ev, { roll: o.kind, rolled: nat, total: nat + bonus, ...(o.hush ? { hush: true } : {}) }, more);
      h = take === undefined ? { stuck: true } : take ? { took: take } : { declined: true };
    }
    if (h?.r) { out = h; r = h.r; }
    else {
      if (h?.declined || h?.stuck) { closed = true; die = h.stuck && o.kind === 'check' ? undefined : false; }      // a check nobody was asked about: `checkDie` still acts on `always`
      const [id, n] = (h?.took ?? '').split(':');
      if (h?.took && (onCard?.id === h.took || dice.some((x) => adderId(x) === h.took))) die = h.took;
      // What is set to `always` acts where a new roll could pass.
      const f = h?.took ? asks.find((y) => y.id === id) : swaps.find((y) => howOf(y) === 'always' && (!o.passes || o.passes(20)));
      if (!f) break;
      used.add(f.id);
      const at = n !== undefined ? +n : r[1] !== null && r[1] < r[0] ? 1 : 0;
      const next = f.reroll.set ? r.map((d) => (d === null ? null : f.reroll.set)) : r.map((d, i) => (i === at ? d20(s, e, o.luck) : d));
      e.uses[f.reroll.cost]--;
      ev.push({ type: 'note', id: e.id, text: `${f.name}: the d20 of ${ROLL_WORDS[o.kind]} was ${pickOf(r)}, now ${pickOf(next)}`, ...(o.hush ? { hush: true } : {}) });
      out = { r: next, was: pickOf(r), now: pickOf(next), die: f.reroll.set || n === undefined ? 0 : at };
      r = next;
    }
    if (!o.passes) break;
    fails = !o.passes(pickOf(r));
  }
  if (die !== undefined) CARD = { id: e.id, rng: s.rng, die };
  return out;
}
// As `inspireReroll` was, with `more`: the other options of the same card (a `reroll` feature, the die), shown under `ask` when the roll fails. Returns the reroll (`{ r, was, now, die }`),
// `{ took }` (another option of the card was taken), `{ declined: true }` (the card was shown and the roll let stand), `{ stuck: true }` (nobody could be asked: the DM is told), or null (no card).
function inspireCard(s, e, ev, { kind, r, mode, total, fails, could = true, luck = null, any = false, free = false, pair = null, hush = false, more = [] }) {
  if (!e?.inspired || e.object || e.dead) return null;
  const rx = reactionsOf(e).find((x) => x.id === INSPIRATION);
  let how = rx ? instruction(e, rx, s) : 'never';
  if (how === 'never') return null;
  if (any && how === 'always') how = 'ask';      // `any`: the offer is made on every roll, pass or fail, so that offering it (or rerolling at once) tells nothing about the result (a secret check, #1315)
  if (how === 'always' && (!fails || !could)) return null;
  if (how === 'ask' && kind !== 'attack' && !fails && !any && !free) return null;
  const two = r[1] !== null;
  const lower = two && r[1] < r[0] ? 1 : 0;
  let die = pair ? 0 : lower;
  const counted = mode === 'adv' ? Math.max(...r) : mode === 'dis' ? Math.min(...r) : r[0];
  if (how === 'ask') {
    const said = pair ? [' (the check\'s own d20)', ` (the second d20, for ${pair.why.join(', ')}: it counts to find the marked creature)`] : ['', ''];
    const options = two ? [0, 1].map((i) => ({ reaction: `${INSPIRATION}:${i}`, name: `Reroll the ${r[i]}${said[i]}` })) : [{ reaction: INSPIRATION, name: `Reroll the ${r[0]}` }];
    options.push(...more);
    if (more.length) for (const x of options) if (x.reaction.startsWith(INSPIRATION)) x.name = `${x.name} with Heroic Inspiration`;
    const q = { trigger: 'reroll', roll: kind, rolled: counted, total, ...(more.length && fails && !any ? { failed: true } : {}), ...(hush ? { hush: true } : {}) };
    const a = notAsked(s, e, q.trigger) ? null : ownerOf(s, e) ? ask(s, e, q, options) : askDM(s, e, q, options);      // set aside: not even the DM is asked (`askDM` itself is left as it is for Legendary Resistance)
    if (!a) {
      const aside = setAside(s, e);
      ev.push({ type: 'manual', actor: e.id, name: 'Heroic Inspiration', partial: true, text: `${e.name} has Heroic Inspiration and its instruction is to ask, but ${!aside ? 'this roll cannot stop to ask' : `${aside === e ? `${e.name} is set aside` : `${aside.name}, its master, is set aside`}, so nobody was asked`}. The roll stands; if it rerolls the die, the DM does it by hand and takes Heroic Inspiration off with inspire.` });
      return { stuck: true };
    }
    if (!a.take) return { declined: true };
    if (!a.take.startsWith(INSPIRATION)) return { took: a.take };
    die = a.take === `${INSPIRATION}:1` ? 1 : 0;
  }
  const was = r[die], now = d20(s, e, luck);
  const next = die === 0 ? [now, r[1]] : [r[0], now];
  delete e.inspired;
  ev.push({ type: 'inspired', id: e.id, on: false, why: `rerolled ${kind === 'attack' ? 'an attack roll' : kind === 'check' ? (pair && die === 1 ? `the second d20 of an ability check (${pair.why.join(', ')})` : 'an ability check') : kind === 'initiative' ? 'Initiative' : 'a saving throw'}: ${was}, now ${now}` });
  return { r: next, was, now, die };
}
// A Death Saving Throw: a d20, with what modifiers add to saves (`save.death`, and `save` for any
// saving throw, such as Bless). A 1 or a 20 on the die counts as itself whatever is added.
export function deathSave(s, e, ev) {
  const m = modifiers(s, e, 'save.death', { target: e }, ''), all = modifiers(s, e, 'save', { target: e }, '');
  const adv = [...m.advantage, ...all.advantage], dis = [...m.disadvantage, ...all.disadvantage];
  const mode = adv.length && !dis.length ? 'adv' : dis.length && !adv.length ? 'dis' : 'normal';
  const luck = [];
  let r1 = d20(s, e, luck), r2 = mode === 'normal' ? null : d20(s, e, luck);
  const pick = () => (mode === 'adv' ? Math.max(r1, r2) : mode === 'dis' ? Math.min(r1, r2) : r1);
  let d = pick();
  const more = rollDice(s, [...m.dice, ...all.dice]);
  let total = d + m.add + all.add + more.total;
  // Heroic Inspiration (#1317): a Death Saving Throw is a D20 Test, so a failed one (a 1, or a total under 10) may have its d20 rerolled, before the 1 or the 20 and the counts are applied. A 20 can always follow, so a new roll could succeed.
  if (d !== 20 && (d === 1 || total < 10)) {
    const h = inspireReroll(s, e, ev, { kind: 'save', r: [r1, r2], mode, total, fails: true, luck, passes: (n) => n === 20 || (n !== 1 && n + total - d >= 10) });
    if (h) { [r1, r2] = h.r; d = pick(); total = d + m.add + all.add + more.total; }
  }
  if (d === 20 && healBarred(s, e)) { noRegain(e, ev); e.death.s++; }      // "you regain 1 Hit Point": it can't; the roll is still 10 or more, a success
  else if (d === 20) { e.hp = 1; delete e.cond.unconscious; e.death = { s: 0, f: 0 }; }
  else if (d === 1) e.death.f += 2;
  else if (total >= 10) e.death.s++;
  else e.death.f++;
  if (e.death.f >= 3) { e.dead = true; died(s, e); sourceDied(s, ev, e); }
  else if (e.death.s >= 3) { e.cond.stable = {}; e.death = { s: 0, f: 0 }; }   // both counts reset on becoming Stable
  ev.push({ type: 'deathSave', id: e.id, roll: d, ...(total !== d ? { total } : {}), ...(luck.length ? { luck } : {}), ...(r2 === null ? {} : { rolls: [r1, r2], mode }), ...(more.extra.length ? { extra: more.extra } : {}),
    dice: [...d20Faces(r1, r2, d), ...more.dice], bonus: m.add + all.add, s: e.death.s, f: e.death.f, dead: e.dead, stable: !!e.cond.stable, hp: e.hp });
}

// Time passing outside a fight (`advanceTime`, a rest) with a creature dying in the party: it makes a Death Saving Throw for each 6 seconds
// (a round, 0.1 minute) that passes, until it is Stable, dead or up, so a clock jump rolls the saves it skipped, in the order
// of the table's entities, each one told as it is rolled (docs/specs/rules-expansion.md, "Death Saving Throws outside a fight"). `minutes` is the time
// that is about to pass; the clock is moved to each save's moment while it is rolled (so `diedAt` is true) and put back. A third success is
// Stable, which then regains 1 Hit Point only across a Long Rest (rests.js). Five saves always settle a creature, so a long jump rolls at most five.
export function deathSavesOver(s, minutes, ev) {
  const rounds = Math.floor(minutes * 10 + 1e-9), from = s.clock;
  if (rounds < 1) return;
  for (const e of Object.values(s.entities)) {
    if (!dying(e) || e.side !== 'party' || !e.death) continue;
    ev.push({ type: 'note', id: e.id, text: `${e.name} is dying at 0 Hit Points and makes a Death Saving Throw for each 6 seconds that pass.` });
    for (let n = 1; n <= rounds && dying(e); n++) { s.clock = from + n / 10; deathSave(s, e, ev); }
    s.clock = from;
  }
}

// ---------- healing, rolls and their results ----------

// `r`, if given, is the roll the amount came from, for the event's dice.
// An amount of healing or Temporary Hit Points that is not a finite number (an action with no modifier to add: #421) is never applied:
// Hit Points would become NaN. The DM is told instead. Returns true if it was not applied.
const noAmount = (t, amount, what, ev, f) => {
  if (Number.isFinite(amount)) return false;
  ev.push({ type: 'manual', actor: f?.actor ?? t.id, name: f?.src?.name ?? what, partial: true, text: `${what} for ${t.name} has no amount the engine can work out, so none was applied. The DM applies it.` });
  return true;
};
const noRegain = (t, ev) => { ev.push({ type: 'note', id: t.id, text: `${t.name} can't regain Hit Points now, so the healing does nothing` }); };
// `f`, from an effect step, is its frame: a spell's healing says which spell (`f.src.spell`), for spellHealed below.
// Healing at its highest (Beacon of Hope, `{ on: 'healing', op: 'max' }`, #1367: "regains the maximum number of Hit Points possible from any healing"): healing that was rolled (`r` has its dice) counts each
// die at its highest number, its bonus added as rolled, whatever path rolled it (a spell's or a potion's step, a feature, a Hit Point Die). The faces say so (`max: true`, as Overchannel's do) and a note says it in
// words. The dice were rolled all the same, so the game's dice run the same whether or not the creature is under it. Healing with no dice (Lay on Hands, a drain, Life Bond's "the same number") is the most it can be already.
function maximized(s, t, amount, r) {
  const by = r?.dice?.length ? healsMax(s, t) : null;
  if (!by) return null;
  if (Number.isFinite(r.total) && amount < r.total) return null; // the caller already cut it to what the creature can take (features.js: a feature's heal): the most is no more, and the event keeps the true amount (#1367 review)
  const dice = r.dice.map((d) => (d.drop || d.neg ? d : { sides: d.sides, value: d.sides, max: true }));
  const top = faceSum(dice) + (r.bonus ?? 0);
  if (!(top > amount)) return null;
  return { amount: top, r: { ...r, dice } };
}
export function heal(s, t, amount, ev, r = null, f = null, byDM = false) {
  if (noAmount(t, amount, 'Healing', ev, f)) return;
  // Chill Touch (#2195): "it can't regain Hit Points", from any source in the game. `byDM`: the DM's Heal and Set HP are not the creature regaining them, and a `revive` step gives the Hit Points it brings the dead back with.
  if (!byDM && healBarred(s, t)) { noRegain(t, ev); return; }
  const most = maximized(s, t, amount, r);
  if (most) ({ amount, r } = most);
  const was = Math.max(0, t.hp);
  if (t.hp <= 0) { delete t.cond.unconscious; delete t.cond.stable; t.death = { s: 0, f: 0 }; }
  t.hp = Math.min(t.maxHp, t.hp + amount);
  ev.push({ type: 'heal', target: t.id, amount, hp: t.hp, ...rolledOf(r, amount) });
  if (most) {
    const sizes = new Map(); for (const d of r.dice) if (d.max) sizes.set(d.sides, (sizes.get(d.sides) ?? 0) + 1);
    const b = r.bonus ?? 0, dice = [...sizes].map(([sides, n]) => `${n}d${sides}`).join(' and ');
    ev.push({ type: 'note', id: t.id, text: `${t.name}'s healing counts every die at its highest: ${dice} at ${faceSum(r.dice)}${b ? `, ${b > 0 ? 'plus' : 'minus'} ${Math.abs(b)}` : ''}, ${amount} Hit Points` });
  }
  // In a fight a revived creature stays Prone until its turn, when standing costs half its Speed.
  // Outside one, movement isn't budgeted, so it simply gets up.
  if (t.cond.prone && !inFight(s, t.id) && !standBar(s, t)) { delete t.cond.prone; ev.push({ type: 'stood', id: t.id }); }
  if (f) spellHealed(s, t, t.hp - was, f, ev);
}

// The healing hook (#464): what happens when a creature regains Hit Points from a spell of level 1 or higher. `gained` is the
// number it regained (what its maximum let it take). Built: Life Bond (the Otherworldly Steed, SRD 26875-26877: "When you
// regain Hit Points from a level 1+ spell, the steed regains the same number of Hit Points if you're within 5 feet of it"),
// a companion's trait `masterHeal: { within }`. Blessed Healer (DEBT C8), healing another creature with a slot, would be
// read here too; it is not built.
function spellHealed(s, t, gained, f, ev) {
  const sp = typeof f.src?.spell === 'string' && Object.hasOwn(SPELLS, f.src.spell) ? SPELLS[f.src.spell] : null;
  if (!sp || !(sp.level >= 1) || !(gained > 0)) return;
  for (const x of Object.values(s.entities)) {
    if (x.bond?.to !== t.id || x.id === t.id || x.dead || !(x.hp > 0)) continue;
    const block = (Object.hasOwn(CONTENT.summons, x.tpl ?? '') ? CONTENT.summons[x.tpl] : null) ?? (Object.hasOwn(CONTENT.monsters, x.tpl ?? '') ? CONTENT.monsters[x.tpl] : null);
    const tr = (block?.traits ?? []).find((y) => y.masterHeal);
    if (!tr || apart(s, t, x) * FT > tr.masterHeal.within) continue;
    // Said by name for the party's own: a foe's bond is not told to players (docs/specs/companions.md, Decision 10).
    if (x.side === 'party') ev.push({ type: 'note', id: x.id, text: `${tr.name}: ${t.name} regained ${gained} Hit Points from ${sp.name}` });
    heal(s, x, gained, ev, { by: t.id });
  }
}

const UNSEEN = { dark: 'in darkness', 'out of sight': 'out of sight', hidden: 'hidden', obscured: 'heavily obscured' };
// Temporary Hit Points: they do not add up. A creature keeps the larger of what it has and what
// it is given (the SRD lets it choose; nobody would choose fewer). From a lasting effect, they
// vanish when it ends. They never wake a creature at 0 Hit Points.
// `opts.replace` (Polymorph): the Beast's Hit Points are the creature's Temporary Hit Points whatever it had, for the form is held by them and ends when they are gone.
export function tempHp(s, t, amount, ev, f = null, r = null, opts = {}) {
  if (t.dead) return;
  if (noAmount(t, amount, 'Temporary Hit Points', ev, f)) return;
  const had = t.tempHp ?? 0;
  if (amount <= had && !opts.replace) return ev.push({ type: 'tempHp', id: t.id, amount: 0, tempHp: had, kept: true, ...rolledOf(r, 0) });
  const fx = f?.src.fx ? effectsOf(s).find((x) => x.id === f.src.fx) : null;
  t.tempHp = amount;
  if (fx) { t.tempFx = fx.id; fx.parts.push({ target: t.id, temp: true }); } else delete t.tempFx;
  ev.push({ type: 'tempHp', id: t.id, amount, tempHp: amount, ...rolledOf(r, amount) });
}

// ---------- Advantage and Disadvantage the DM grants (`adv` on check, save, attack and act; docs/specs/prompts.md, "Call for a roll") ----------
// Only the DM may send it. It is one more source of Advantage or Disadvantage, combined with every other by the SRD's rule (any of each cancels).
export const GRANTS = { advantage: 'DM grants Advantage', disadvantage: 'DM grants Disadvantage' };
export function grantOf(a, ctx) {
  if (a.adv === undefined) return null;
  ctx.role === 'dm' || fail('Only the DM grants Advantage or Disadvantage.');
  return Object.hasOwn(GRANTS, a.adv) ? a.adv : fail("`adv` is 'advantage' or 'disadvantage'.");
}
// A grant for the attack rolls one creature makes while a handler runs (rollMode reads it). Cleared however the handler ends, a refusal included.
// Said to the DM if no attack roll was made to use it (a Shove has none), never dropped quietly.
let GRANT = null;
// The DM's grant for this creature's roll now, if one is running: marks it used. { mode, label } or null.
export function grantNow(e) {
  if (!GRANT || GRANT.who !== e.id) return null;
  GRANT.used = true;
  return { mode: GRANT.mode, label: GRANTS[GRANT.mode] };
}
export function withGrant(s, e, mode, ev, fn) {
  if (!mode) return fn();
  const own = { who: e.id, mode, used: false };
  GRANT = own;
  try { fn(); } finally { GRANT = null; }
  if (!own.used) ev.push({ type: 'manual', actor: e.id, name: GRANTS[mode], partial: true, text: `${GRANTS[mode]} on ${e.name}'s attack, but no attack roll was made, so it was not applied.` });
}

// SRD "Underwater Combat", Impeded Weapons, as one rule for `rollMode` and a blow at a wall (resolve.js `strikeWall`; a wall has no "under" of its own, so `otherWet` is false for it).
// Returns { dis, miss }: the reason for Disadvantage, or the reason the attack automatically misses, or neither. `d` is the distance in cells.
export function underwaterWeapon(s, e, atk, d, otherWet = false) {
  const none = { dis: null, miss: null }, ranged = atk.type === 'ranged';
  if (atk.spell || e.object || atk.id === 'unarmed-strike' || atk.id === 'unarmed-strike-bonus') return none;
  const types = atk.dtypes ?? (atk.dtype ? [atk.dtype] : []);
  if (!ranged) return submerged(s, e) && speedOf(s, e, 'swim') <= 0 && types.length && !types.includes('piercing') ? { dis: 'weapon underwater', miss: null } : none;
  if (!(submerged(s, e) || otherWet)) return none;
  return Array.isArray(atk.range) && d * FT > atk.range[0] ? { dis: null, miss: 'beyond normal range underwater' } : { dis: 'ranged weapon underwater', miss: null };
}

// Advantage and Disadvantage for an attack, with the reasons. Any of each cancels to a normal roll.
// Conditions and traits supply theirs as data (modifiers.js); the two rules written out here
// belong to ranged attacks themselves. Also returns `add` (a bonus or penalty to the roll) and
// `crit` (a hit is critical whatever the die shows).
export function rollMode(s, e, t, atk) {
  const d = apart(s, e, t), ranged = atk.type === 'ranged';
  // A built character's attack says which ability it uses (`abil`), for Rage and Reckless Attack.
  const sit = { attacker: e, target: t, ranged, spell: !!atk.spell, opportunity: !!atk.opportunity, ...(atk.abil ? { str: atk.abil === 'str', ability: atk.abil } : atk.spell ? { str: false } : {}) };
  // Creatures the party does not know of are not counted where the party knows of the attacker (modifiers.js `someCounted`: Pack Tactics); `unseen` is the ones that would have been, and
  // `hidden` what they would have changed, for the caller to tell the DM (`packNote`).
  const unseen = [];
  // An attacker that took the Hide action is read as the party knows of it once the roll is made (`onceRolled`, #1476): the roll ends its hiding and players are sent it.
  const [theirs, mine] = rollingAs(e, () => gathering(unseen, () => [modifiers(s, t, 'attack.received', sit, 'target'), modifiers(s, e, 'attack.roll', sit, 'attacker')]));
  const adv = [...theirs.advantage, ...mine.advantage], dis = [...theirs.disadvantage, ...mine.disadvantage];
  let hidden = null;
  if (unseen.length) {
    const [rt, rm] = realState(() => [modifiers(s, t, 'attack.received', sit, 'target'), modifiers(s, e, 'attack.roll', sit, 'attacker')]);
    const more = (all, own) => { const left = [...own]; return all.filter((r) => { const i = left.indexOf(r); if (i >= 0) { left.splice(i, 1); return false; } return true; }); };
    const ga = more([...rt.advantage, ...rm.advantage], adv), gd = more([...rt.disadvantage, ...rm.disadvantage], dis);
    if (ga.length || gd.length) hidden = { adv: ga, dis: gd, by: [...new Map(unseen.map((o) => [o.id, o])).values()] };
  }
  if (ranged && d * FT > atk.range[0]) dis.push('long range');
  // SRD "Underwater Combat", Impeded Weapons: a melee attack roll with a weapon by a creature under the surface that lacks a Swim Speed has Disadvantage unless the weapon deals
  // Piercing damage; a ranged one automatically misses a target beyond the weapon's normal range and has Disadvantage within it. Our ruling (docs/specs/fly-swim-control.md,
  // "Build notes (E2)"): a melee attack is judged by where the attacker is (the SRD speaks of the one who makes it), a ranged one by where either end is; a spell attack and an
  // Unarmed Strike are not weapon attacks; a creature's own attack counts as one (its stat block calls it a weapon attack), by the damage types it deals, and one that names none is
  // left as it is. "Under" is below the surface (space.js `submerged`).
  const water = underwaterWeapon(s, e, atk, d, submerged(s, t));
  const miss = water.miss;
  if (water.dis) dis.push(water.dis);
  if (GRANT && GRANT.who === e.id) { GRANT.used = true; (GRANT.mode === 'advantage' ? adv : dis).push(GRANTS[GRANT.mode]); }
  // SRD Ranged Attacks in Close Combat: only an enemy within 5 feet who can see the attacker and is not Incapacitated counts. A creature the party does not know of is not counted where the party knows of the attacker
  // (`closeFoes`); `close` names the ones that would have given it, for the caller to tell the DM (`closeNote`).
  let close = null;
  if (ranged && !e.object) { const c = closeFoes(s, e); if (c.close) dis.push('enemy within 5 ft'); close = c.lost; }
  // SRD Unseen Attackers and Targets. Blinded and Invisible say so in their own data (as "attacker
  // blinded" and the like); darkness, something in the way, or hiding are said here. A trap has no eyes.
  if (!e.object) {
    const mine = sees(s, e, t), theirs = sees(s, t, e), own = ['blinded', 'invisible'];
    if (mine.see === 'no' && !own.includes(mine.why)) dis.push(`target ${UNSEEN[mine.why]}`);
    if (theirs.see === 'no' && !own.includes(theirs.why)) adv.push(`attacker ${UNSEEN[theirs.why]}`);
  }
  // A bonus to rolls against the target (Sundering Blow's +5) adds to the roll as the attacker's own do.
  return { mode: adv.length && !dis.length ? 'adv' : dis.length && !adv.length ? 'dis' : 'normal', adv, dis, miss, add: mine.add + theirs.add, dice: [...mine.dice, ...theirs.dice], crit: theirs.crit, used: [...mine.used, ...theirs.used], close, hidden };
}

// A failed save against an effect that would put one of some conditions on a creature: an ally
// within range with a feature reaction on `saveFailed` for those conditions (Countercharm) and a
// standing instruction of `always` takes its Reaction to have the save rolled again with Advantage.
// `onFail` is the steps the failure would run. Returns the new save, or null.
export function rerollSave(s, t, abil, dc, onFail, from, ev, magic = undefined, by = null) {
  const conds = (onFail ?? []).filter((x) => 'condition' in x).map((x) => x.condition);
  if (!conds.length) return null;
  for (const o of living(s)) {
    if (o.side !== t.side || !canReact(o)) continue;
    const r = reactionsOf(o).find((x) => x.on === 'saveFailed' && x.reaction.conditions.some((c) => conds.includes(c)) && instruction(o, x) === 'always');
    if (!r || (o.id !== t.id && apart(s, o, t) * FT > r.reaction.range)) continue;
    o.reactionUsed = true;
    ev.push({ type: 'reaction', id: o.id, reaction: r.id, name: r.name, trigger: 'saveFailed', against: t.id });
    return savingThrow(s, t, abil, dc, null, from, null, r.name, ev, conds, magic, by);
  }
  return null;
}

// The feature that casts Reaction spell `sp` for `e` with no slot, for one of its uses (the SRD Tiefling's Hellish Rebuke: `freeCast.spells`, once a
// Long Rest; `freeCast.level` says the level it is cast at), or null: it names the spell, has a use left (or is at will), and asks nothing the
// reaction cannot give (a slot or a use to pay with, a casting time of its own, the dark, a self-only cast of a spell aimed at others).
export function freeReaction(e, sp) {
  if (!sp?.def.reaction || sp.level < 1) return null;
  return (e.feats ?? []).find((f) => { const c = f.freeCast; return c?.spells?.includes(sp.id) && !c.cost && !c.list && !c.time && !c.dark && (!c.self || sp.aim === 'self') && (c.atWill || (e.uses?.[f.id] ?? 0) > 0); }) ?? null;
}
// The spell slot levels this creature could cast this reaction spell with now: it knows it, is
// not barred from spells (Rage), and has not spent a spell slot already this turn (SRD: one a
// turn). A cantrip needs none: [0]. Empty if it cannot. A leveled spell its feature casts without a slot (`freeReaction`) is `0` first in the list:
// a free use costs no slot, so the turn's one slot does not bar it, and it is what an instruction of `always` takes.
export function slotsFor(s, e, sp) {
  if (e.form?.whole) return [];                                // a whole form (Polymorph) can't speak or cast spells
  if (untrainedGear(e).length) return [];                      // armour worn without training bars spellcasting (SRD "Armor Training")
  if (effectsOf(s).some((fx) => fx.source === e.id && fx.noSpells)) return [];
  if (sp.def.components?.includes('v') && silentAt(s, e.pos)) return [];       // Silence: no Verbal component can be spoken in the sphere (a reaction spell is neither offered nor cast)
  // The table rule for spell materials (materials.js): a spell it cannot pay for is not offered. A free use that needs no Material component still is.
  if (!materialsFor(s, e, sp).ok) return freeReaction(e, sp)?.freeCast.components === 'none' ? [0] : [];
  if (sp.level === 0) return [0];
  const out = freeReaction(e, sp) ? [0] : [];
  if (s.encounter && (current(s) === e.id ? s.encounter.flags.slot : s.encounter.flags[`slot:${e.id}`])) return out;
  for (let l = sp.level; l <= 9; l++) if ((e.slots?.[l] ?? 0) > 0) out.push(l);
  return out;
}
// What a player is offered for a reaction spell: its id and name, and the slot levels it can use (`0`: the feature's free use).
export const spellOffer = (r, slots, extra = {}) => ({ reaction: r.id, name: r.name, ...extra, ...(slots[0] > 0 || (slots.length && SPELLS[r.id]?.level > 0) ? { slots } : {}) });

// The damage types an attack deals, as far as its data says.
export function attackTypes(atk) { return atk.dtypes ?? (atk.dtype ? [atk.dtype] : []); }
// Rage goes on while its creature keeps fighting: an attack roll against an enemy, or making an
// enemy save, carries it to the end of its next turn again (its parts are made new this turn).
export function renew(s, e, t) {
  if (!e || !t || !hostile(e, t) || !s.encounter) return;
  const now = turnKey(s);
  for (const fx of effectsOf(s)) if (fx.renew && fx.source === e.id) for (const p of fx.parts) if (!p.ended && p.ends?.on === 'turnEnd') p.born = now;
}

// Armor Class after anything that changes it.
// A `baseAc` modifier (Mage Armor: 13 + Dexterity) replaces the base of an unarmoured character's Armor Class when it is better than the base its
// own way of working it out gives (`acBase`, from derive: SRD "If you have multiple ways to calculate your Armor Class, you can benefit from only
// one at a time"); what is added to the base (a Shield, a magic item, a feature) stays. A creature with no `acBase` (a monster, a hand-typed
// record) is not known to wear nothing, so the modifier is never put on it (`modifier`, below) and nothing here changes its number.
// The base of a character's Armor Class (derive's `acBase`). A character saved before the record kept it has it worked out again from its sheet,
// with whatever content is lent at that moment (a table's homebrew, when called inside `using`). The answer is trusted only if that derive finds
// nothing missing and comes to the very `ac` and armour the creature has: a sheet with homebrew gear whose pack is not lent, or one the DM has
// edited by hand, gives null (not a built character as far as Mage Armor can tell; refreshing the character writes `acBase` for good). A null or a
// throw is never kept, so a later call with the content lent is asked again. A kept answer is for one sheet and the `ac` and armour it matched:
// sheet.items edited in place (vanishUnseen and the pocket dimension empty it, engine/resolve.js) leave the sheet object the same, which is why
// the match is checked on every use, not only when it was made.
const BASES = new WeakMap();
export function acBaseOf(t) {
  if (Number.isInteger(t.acBase)) return t.acBase;
  if (t.kind !== 'pc' || !t.sheet || typeof t.sheet !== 'object') return null;
  const had = BASES.get(t.sheet);
  if (had && had.ac === t.ac && had.armour === (t.armour ?? 'none')) return had.base;
  try {
    const d = derive(t.sheet, { lost: t.abilLost });
    if (d.missing?.length || !Number.isInteger(d.record.acBase) || d.record.ac !== t.ac || (d.record.armour ?? 'none') !== (t.armour ?? 'none')) return null;
    BASES.set(t.sheet, { ac: t.ac, armour: t.armour ?? 'none', base: d.record.acBase });
    return d.record.acBase;
  } catch { return null; }
}
export function acNow(s, t) {
  const m = modifiers(s, t, 'ac', { target: t });
  let ac = m.set ?? t.ac;
  const own = m.baseAc === null ? null : acBaseOf(t), base = own !== null && !t.form && (t.armour ?? 'none') === 'none' && m.baseAc > own;
  if (base) ac += m.baseAc - own;
  const now = bounded(m, ac + m.add);
  // The names of what made it differ from the creature's own number, for the sheet ("AC 15: Mage Armor").
  const why = now === t.ac ? [] : [...new Set([...(base ? [m.baseAcFrom] : []), ...m.from])];
  return { ac: now, why };
}
export const acOf = (s, t) => acNow(s, t).ac;
// The Armor Class to show: the DM has the whole state and works it out; a player is sent `acNow` (and `acWhy`) where it is not the creature's own number (view.js).
export const acShown = (s, e, dm) => (dm ? acNow(s, e) : { ac: e.acNow ?? e.ac, why: e.acWhy ?? [] });

// The ending a step gives its condition or modifier, as the part keeps it: with the DC it is rolled against (the ending's own,
// `ends.dc`: an entry says it for a creature's action, and runAction fills it in from the save that put the condition on when
// it does not; else the DC of the effect, a spell's save DC). A repeated save with no DC anywhere could never succeed, so it is
// not rolled at all: the DM is told, once, now, and the part carries no ending (the DM ends it). `told` is true then.
// The DC is marked as no creature's (`dcBy: null`, DEBT T344 (1)) where it is not one: a map object set the step off (`src.object`: a glyph, a trap; its DC is the object's, and the first save named no creature, T343 (2)),
// or it is a number fixed in a spell's own data (`ends.dc`, the step's `dc`), not the caster's spell save DC. A creature's action has no DC of its own but its block's (resolve.js `runAction` fills `ends.dc` from it): that is
// the creature's number and is not marked. Any other part's DC is its effect's caster's, as view-zones.js `dcOwner` and durations.js `savedBy` read it without a mark (the key is kept off what players are sent).
// A zone's frame (zones.js `fire`) and a feature's (engine/features.js, `src.feature`) are read as such too (DEBT T366 (4), #1637): a zone's frame names only its effect (`src.fx`), whose `spell` or `feature` says whose
// steps they are, so the zone's frame is not made a spell's (`src.spell` would make its damage magical and change its other readers). A feature's `ends.dc` is a number in its data (the linter takes no ability there),
// so it is marked; the step's `dc` of a feature may be its class's DC baked in (derive.js) and is not.
function ending(s, step, f, ev, t) {
  const fxOf = f?.src.fx !== undefined ? effectsOf(s).find((x) => x.id === f.src.fx) : undefined;
  const spellFrame = typeof f?.src.spell === 'string' || typeof fxOf?.spell === 'string', featureFrame = typeof f?.src.feature === 'string' || typeof fxOf?.feature === 'string';
  const fixed = f?.src.action === undefined && ((spellFrame && Number.isFinite(step?.ends?.dc ?? step?.dc)) || (featureFrame && Number.isFinite(step?.ends?.dc)));
  const free = f?.src.object !== undefined || fixed ? { dcBy: null } : {};
  // `cureSave` (#1197): the part also keeps the ability and the DC of the save a cure must beat (`cureHolds`); with no DC to roll against, it keeps nothing and the cure is not asked.
  const cdc = step?.ends?.dc ?? step?.dc ?? f?.src.dc;
  const guard = typeof step?.cureSave === 'string' && Number.isFinite(cdc) ? { cureSave: step.cureSave, cdc, ...free } : {};
  if (!step?.ends) return { told: false, part: guard };
  const dc = step.ends.dc ?? step.dc ?? f?.src.dc;
  if (step.ends.on === 'save' && !Number.isFinite(dc)) {
    // `orDamaged`: damage to it still ends it, with no save (an ending on damage, which durations.js runs).
    const dmg = step.ends.orDamaged === true;
    ev.push({ type: 'manual', actor: f?.actor ?? t.id, name: f?.src.name ?? t.name, partial: true, text: `${t.name}'s ${step.ends.save?.toUpperCase()} save to end this has no DC entered, so the engine does not roll it. The DM ends it${dmg ? ' (any damage it takes still ends it)' : ''}.` });
    return { told: true, part: { ...guard, ...(dmg ? { ends: { on: 'damaged', ...(step.ends.by !== undefined ? { by: step.ends.by } : {}) }, born: turnKey(s) } : {}) } };
  }
  // `second` (#1615): the save repeated once at the turn's end needs a DC as a repeated save does. With none the engine does not roll it: the part ends at the turn's end as it would without the save, and the DM is told (once, now) to roll it.
  if (step.ends.second === true && !Number.isFinite(dc)) {
    const { after, second, save, onFails, ...rest } = step.ends;
    const laid = (Array.isArray(onFails) ? onFails : []).map((x) => (typeof x?.condition === 'string' ? conditionName(x.condition) : 'something')).join(' and ');
    ev.push({ type: 'manual', actor: f?.actor ?? t.id, name: f?.src.name ?? t.name, partial: true, text: `${t.name}'s ${save?.toUpperCase()} save at the end of its next turn has no DC entered, so the engine does not roll it. The DM rolls it then, and on a failure puts ${laid || 'what the entry says'} on it.` });
    return { told: true, part: { ...guard, ends: rest, born: turnKey(s) } };
  }
  const { after, ...own } = step.ends;      // `after` is the effect's length (timedKid), not the part's ending
  // `of: 'current'` (#2295): "until the end of the current turn". `who` is whose turn it is, and there is no `born`, which would put it off a turn (durations.js `boundaryRun`).
  // `keeps`: the spell (its zone) goes on when this is all it had on anyone.
  if (own.of === 'current') return { told: false, part: { ...guard, ends: { on: own.on, of: own.of, keeps: true, ...(current(s) ? { who: current(s) } : {}) } } };
  // `sleep` (#1628, DEBT T362): a save step's key for magic that puts a creature to sleep (the frame of its `onFail` has it, effects.js `branch`) stays on the part that repeats that save, so that the repeat is made as the first was (durations.js `sleepOf`).
  return { told: false, part: { ...guard, ...(Object.keys(own).length ? { ends: own, dc, born: turnKey(s), ...(Number.isFinite(dc) ? free : {}), ...(typeof own.save === 'string' && typeof f?.sleep === 'string' ? { sleep: f.sleep } : {}) } : {}) } };
}

// What a Symbol's zone puts on a creature lasts the creature's own length (1 minute, Sleep 10), not the zone's 10: `f.src.child` ({ lasts, level }) says so, and the first thing put on
// a creature in the frame starts a lasting effect of that length, from now, for it alone (the spell's name, its caster as source), which the later things of the same frame share.
// docs/specs/rules-expansion.md, C3, decision 11a.
function kid(s, t, f, ev) {
  const c = f.src.child;
  return kidFx(s, t, f, ev, t.id, { name: f.src.name, spell: c.spell, source: c.source ?? f.actor ?? null, duration: c.lasts, level: c.level, byObject: f.src.object });
}
// A condition step's `ends.after` ("for 1 hour": an instant spell's condition that times out) is put on through the same kind of per-creature effect, of the step's own length, from now:
// one for each creature and each length in the frame (two conditions of one length share it), named after the spell with its caster as source, so the clock, `endEffect`, a passed save and a cure end it
// as they end any lasting effect. Dispel Magic does not (`fx.timed`, `dispel` below): an instantaneous spell leaves no ongoing spell to end. docs/specs/rules-expansion.md, "Build notes: timed end of an instant spell's condition".
function timedKid(s, t, f, ev, after) {
  return kidFx(s, t, f, ev, `${t.id}|${after}`, { name: f.src.name, spell: f.src.spell, source: f.actor ?? null, duration: after, level: f.src.slot, timed: true });
}
function kidFx(s, t, f, ev, key, spec) {
  f.kids ??= {};
  let fx = f.kids[key] ? effectsOf(s).find((x) => x.id === f.kids[key]) : null;
  if (!fx) {
    // An id of its own, from what every table shares (the creature, the spell, the length), not the next of the shared counter: a counter moved by an effect on a creature the party does not know of
    // would show in every id issued after it. A second such effect of the same kind on the creature (the first ended, or still there) takes the next free suffix.
    const base = `fk:${t.id}:${spec.spell ?? spec.name}:${spec.duration}`;
    let id = base;
    for (let n = 2; effectsOf(s).some((x) => x.id === id); n++) id = `${base}#${n}`;
    fx = startEffect(s, { ...spec, conc: false, here: true, id });
    if (spec.timed) fx.timed = true;      // an instant spell's own (timedKid): nothing a Dispel Magic ends, there is no ongoing spell
    f.kids[key] = fx.id;
    fx.kid = true;
    if (spec.byObject !== undefined) fx.byObject = spec.byObject;      // what a map object's step put on it (a Symbol's Sphere): its saves are the object's DC, as the first one was, and name no creature (durations.js `savedBy`)
    ev.push({ type: 'effectStart', fx: fx.id, name: fx.name, source: fx.source, conc: false, lasts: fx.lasts, targets: [t.id], kid: true });      // `kid`: view.js tells it only where the party knows of the creature it is on
  }
  return fx;
}

// The condition is gone from the creature (a cure, the DM): every effect's part for it on the creature is let go, whoever held it, so that a later end of an effect cannot take it for held; an effect
// left with nothing but ended parts ends too (a Concentration with it), unless it keeps an area (`zone` or `terrain`: the webs and the plants stay).
// `endEmpty`: a cure ends an effect it leaves with nothing to hold (its caster's Concentration goes with it); the DM taking a condition off does not end the spell (false): the DM ends that with endEffect.
export function letGo(s, ev, t, c, why, endEmpty = true) {
  const touched = [];
  // A part held only while the creature has `c` (`whileCond`) that is itself a condition (#1557: Hypnotic Pattern's Incapacitated while Charmed) takes its condition off with it (`endPart`); a modifier's part is only let go.
  for (const x of [...effectsOf(s)]) for (const p of x.parts) if (p.target === t.id && (p.cond === c || p.whileCond === c) && !p.ended) { if (p.whileCond === c && p.cond) endPart(s, ev, x, p); else p.ended = true; if (!touched.includes(x)) touched.push(x); }
  if (endEmpty) for (const x of touched) if (!x.zone && !x.terrain && effectsOf(s).includes(x) && x.parts.every((p) => p.ended)) endEffect(s, ev, x, why);
}

// A condition laid by a step of a map object that names an `escape` ({ skill, ends, helpers? }: a Falling Net's Restrained, #1552, DEBT T307 (5)) is held as a spell's hold is, by a lasting effect of its own for the
// creature (`kidFx`, the object's name, no end of its own, no caster): its part keeps the `escape`, the effect the DC the object's step ran with (`escapeDc`, the object's `dc.save`) and the object (`object`, with the
// map's id: the hold is read there only). The `escape` action (engine/features.js) rolls the check, a creature within reach may roll it (`helpers: 'reach'`), `breakFree` ends it, and `settleHolds` (grapples.js)
// ends it when the object is broken. Needs a DC to roll against: with none (a step run with no DC) the condition is the DM's, as before.
const objectHeld = (f, step) => f?.src.object !== undefined && !f.src.fx && !f.src.child && Number.isFinite(f.src.dc) && step?.escape !== null && typeof step?.escape === 'object' && !Array.isArray(step.escape);
function objectHold(s, t, f, step, ev) {
  const fx = kidFx(s, t, f, ev, `${t.id}|object:${f.src.object}`, { name: f.src.name, source: null, duration: 'until dispelled' });
  fx.object = f.src.object; fx.map = s.map?.id ?? null; fx.escapeDc = f.src.dc;
  return fx;
}
const objectEscape = (f, step) => (objectHeld(f, step) ? { escape: { skill: step.escape.skill, ends: step.escape.ends, ...(step.escape.helpers ? { helpers: step.escape.helpers } : {}) } } : {});

// A step held only while another condition lasts (`whileCond`, #1589: a creature's action puts Paralyzed on a creature only while the action's Poisoned is on it) names no ending of its own, and the bound effect of the
// action keeps it all the same: its ending is the part of the condition it follows (`endPart`, durations.js, ends it with that part). The linter lets such a step follow only a step that has an ending.
const whileOwn = (step) => typeof step.whileCond === 'string';

// `noActions` (#2295, Stinking Cloud): the part bars its creature's action and Bonus Action for as long as it lasts (durations.js `actBar`). A turn already under way loses what is left of them.
function barring(s, t, step) {
  if (step?.noStand === true) return { noStand: true };
  if (step?.noActions !== true) return {};
  if (current(s) === t.id && s.encounter.budget) Object.assign(s.encounter.budget, { action: 0, bonus: 0, extraUsed: true });
  return { noActions: true };
}

// A creature that has the condition already is held by one more lasting effect: the effect gets its part (its own ending, DC and turn), with no second `cond` event. A part that names no ending
// of its own shortens nothing; an effect already holding it on this creature adds nothing.
function alsoHeld(s, t, id, ev, f, step) {
  const held = (step && whileOwn(step) && f && whileKid(s, t, f, step.whileCond)) || (step?.ends?.after && f ? timedKid(s, t, f, ev, step.ends.after) : f?.src.child ? kid(s, t, f, ev) : objectHeld(f, step) ? objectHold(s, t, f, step, ev) : effectsOf(s).find((x) => x.id === f.src.fx));
  const end = ending(s, step, f, ev, t);
  if (!held || (held.bound && !held.kid && step && !whileOwn(step) && (!step.ends || (end.told && !end.part.ends)))) return;
  if (held.parts.some((p) => p.target === t.id && p.cond === id && !p.ended)) return;
  held.parts.push({ target: t.id, cond: id, ...end.part, ...objectEscape(f, step), ...(step?.whileIn === true ? { whileIn: true } : {}), ...(typeof step?.whileCond === 'string' ? { whileCond: step.whileCond } : {}), ...barring(s, t, step) });
}

// A creature that falls Unconscious drops the weapons it holds (SRD "Unconscious": "you drop whatever you're holding"; docs/specs/hands.md, Decision 5; the Shield stays donned, question 3). They lie
// loose where it stands: `e.loose` gains `{ key, at }` for each (`at`: { q, r, z, level }, the level it stood on), and its hands are empty. A creature that keeps no hands (a monster, a hand-typed
// character) or holds nothing drops nothing and says nothing. `cause`: 'fell' (it went Unconscious), 'dm' (the DM's `wield` with `drop`); not `by`, which no player event may carry (dice.test.js: who rolled is not sent). Called after the condition or the Hit Points are set, so a creature
// that dropped is told once. Returns the keys dropped.
export function dropHeld(s, e, ev, cause = 'fell', keys = null) {
  const held = inHand(e);
  if (!held) return [];
  const drop = keys ? keys.filter((k, i) => held.includes(k) && keys.indexOf(k) === i) : held;
  if (!drop.length || !e.pos) return [];
  const sf = under(s.map, e.pos), at = { q: e.pos.q, r: e.pos.r, z: e.pos.z, ...(sf ? { level: sf.level.id } : {}) };
  const rest = [...held];
  for (const k of drop) rest.splice(rest.indexOf(k), 1);
  e.loose = [...(Array.isArray(e.loose) ? e.loose : []), ...drop.map((key) => ({ key, at: { ...at } }))];
  e.hands = rest;
  ev.push({ type: 'hands', id: e.id, hands: [...rest], dropped: [...drop], cause });
  return drop;
}

// Put a condition on a creature. What the condition does is data (content/srd52/conditions.js).
// `f` is the effect frame that caused it, if any, and `step` the step. If the frame belongs to
// a lasting effect the condition is tied to it and ends when it does; otherwise only the DM
// (or standing up, for Prone) ends it, and the DM is told so.
// `ended`: a grapple's hold (`grip`): the engine ends it and runs what `also` hands the DM for a Grappled condition with no hold
// (the Disadvantage is a modifier for a hold; a holder drags what it holds when it walks, movement.js), so the DM is told neither.
export function condition(s, t, id, ev, f = null, step = null, level = undefined, ended = false) {
  if (!up(t) || t.melded?.gone === true) return;      // not a creature sent home for good this action (`banish` with `forever`): it is already on its way out of the game
  // Already has it: a step tied to a lasting effect still gives that effect its part (a second holder, T158 (5)); `t.cond[id]` stays as it is, so the first holder is the one it names until
  // that ends (durations.js `endPart` then points it at the next). Exhaustion (levels) and Grappled (a hold) are not held this way.
  if (t.cond[id]) return id === 'exhaustion' || id === 'grappled' || !f || !(f.src.fx || f.src.child || step?.ends?.after || objectHeld(f, step)) ? undefined : alsoHeld(s, t, id, ev, f, step);
  const giver = f?.actor !== undefined ? s.entities[f.actor] : undefined;
  if (immuneTo(s, t, id, giver, f?.src?.spell !== undefined)) {
    // Magic Circle (modifiers.js `wardName`): said with its name, and carrying the giver as `actor`, so the players are told nothing of a giver they cannot see (view.js drops an event whose actor is hidden).
    const ward = giver ? wardName(s, t, id, giver) : undefined;
    return ev.push({ type: 'note', id: t.id, ...(ward ? { actor: giver.id } : {}), text: ward ? `${ward} keeps ${t.name} from being ${conditionName(id)}` : `Immune to ${conditionName(id)}` });
  }
  // An instant spell's effect that exists only to hold the endings of its other steps (`bound`) cannot end a condition
  // whose step names no ending: tied to it, the condition would never end and no one would say so. It is kept off the
  // effect instead, and the DM is told below that nothing ends it (T32).
  // A step held while a condition of a timed length lasts (`whileCond`, #1617) is held by the effect that holds that condition, so that it goes with it.
  const held = (step && whileOwn(step) && f && whileKid(s, t, f, step.whileCond)) || (step?.ends?.after && f ? timedKid(s, t, f, ev, step.ends.after) : f?.src.child ? kid(s, t, f, ev) : f?.src.fx ? effectsOf(s).find((x) => x.id === f.src.fx) : objectHeld(f, step) ? objectHold(s, t, f, step, ev) : null);
  // The ending of a step is judged first: a repeated save with no DC is not an ending the engine can run (the DM is told here).
  const end = ending(s, step, f, ev, t);
  const fx = held && !(held.bound && !held.kid && step && !whileOwn(step) && (!step.ends || (end.told && !end.part.ends))) ? held : null;
  t.cond[id] = { ...(f ? { source: f.actor } : {}), ...(level ? { level } : {}), ...(fx ? { effect: fx.id } : {}) };
  if (fx) fx.parts.push({ target: t.id, cond: id, ...end.part, ...objectEscape(f, step), ...(step?.whileIn === true ? { whileIn: true } : {}), ...(typeof step?.whileCond === 'string' ? { whileCond: step.whileCond } : {}), ...barring(s, t, step) });
  ev.push({ type: 'cond', id: t.id, cond: id });
  if (id === 'unconscious') dropHeld(s, t, ev);                          // "you drop whatever you're holding" (docs/specs/hands.md, Decision 5)
  const def = conditionDef(id), name = conditionName(id);
  const rest = def?.also && !ended ? ` The engine applies what it can; the DM applies the rest: ${def.also}` : '';
  const nothing = fx || id === 'prone' || end.told || ended ? '' : ' Nothing ends it yet: the DM removes it.';
  if (rest || nothing) ev.push({ type: 'manual', actor: f?.actor ?? t.id, name: f?.src.name ?? name, partial: true, text: `${t.name} ${conditionPhrase(id)}.${rest}${nothing}` });
  concentrationLost(s, ev, t, `${t.name} ${conditionPhrase(id)}`);
}

// A hold on `t` (docs/specs/grapple-shove.md, Decision 2): `hold` is { by, with, escape, range, escapeDis? }. The first puts the
// Grappled condition on (`condition`, which says when it is immune or down and puts nothing on); another adds to its list, since
// one creature may be held by more than one grappler. `source` always names the first hold's grappler. A Grappled condition with
// no holds is one the DM put on (or a monster's, from a game saved before holds): the engine does not end it and adds nothing to
// it, and the DM is told. Returns true when the hold was put on.
export function grip(s, t, hold, ev) {
  const g = t.cond.grappled, by = s.entities[hold.by], name = by?.name ?? 'someone';
  if (g && !Array.isArray(g.holds)) {
    ev.push({ type: 'manual', actor: hold.by, name: 'Grapple', partial: true,
      text: `${t.name} is already Grappled by a grapple the engine does not keep (the DM's). ${name}'s grapple is not added to it: the DM decides whether ${t.name} is now held by ${name} too, and ends both by hand.` });
    return false;
  }
  if (g) {
    if (g.holds.some((h) => h.by === hold.by)) return false;
    g.holds.push({ ...hold });
    ev.push({ type: 'hold', id: t.id, by: hold.by });
    return true;
  }
  condition(s, t, 'grappled', ev, null, null, undefined, true);
  if (!t.cond.grappled) return false;                                     // immune, or down: condition() said so where it says anything
  t.cond.grappled.source = hold.by;
  t.cond.grappled.holds = [{ ...hold }];
  const c = ev.findLast((x) => x.type === 'cond' && x.id === t.id && x.cond === 'grappled');
  if (c) c.by = hold.by;
  return true;
}

// Attach a modifier to a creature for as long as a lasting effect runs. Returns false if there
// is no lasting effect to carry it, in which case the step is handed to the DM.
// A step with `to: 'caster'` puts the modifier on the caster instead, and one whose modifier says
// `against: 'target'` holds only against this target (Hex's extra damage). A Hit Point maximum
// raised or lowered (`hp.max`) moves current Hit Points with it, and back when the effect ends.
export function modifier(s, t, mod_, ev, f, step = {}) {
  const fx = f?.src.child ? kid(s, t, f, ev) : f?.src.fx ? effectsOf(s).find((x) => x.id === f.src.fx) : null;
  if (!fx) return false;
  // A bound effect (an instant spell's) holds only what ends: by its own `ends`, or by use (`uses`). Another modifier
  // would stay on forever, so it is handed to the DM (effects.js says so).
  if (fx.bound && !step.ends && !Number.isInteger(mod_.uses) && mod_.fades !== 'longRest') return false;
  const holder = step.to === 'caster' ? s.entities[f.actor] : t;
  if (!holder) return false;
  // `baseAc` (Mage Armor, "a willing creature who isn't wearing armor"): put on only where the engine knows the creature wears no armour and how it
  // works its Armor Class out (a built character, `acBase`, not in a form). Any other creature is the DM's: it is told, and nothing is put on.
  // A monster whose stat block's Armor Class already counts the spell (`inAc` on the block's casting trait: the SRD's Mage and Archmage, "Mage Armor (included in AC)"; #1536, docs/specs/rules-expansion.md,
  // "Build notes: Light on an object and Mage Armor on a monster"): the spell is in effect on it as the block stands, so casting it changes nothing about the number. The DM alone is told (the
  // table is not told what a creature's block counts). The SRD prints no Armor Class for the creature without the spell, so the engine holds none: that is the DM's if the spell is ever taken off it.
  if (mod_.op === 'baseAc' && !holder.form && typeof holder.tpl === 'string' && typeof f.src.spell === 'string' && Object.hasOwn(CONTENT.monsters, holder.tpl) && (CONTENT.monsters[holder.tpl].traits ?? []).some((tr) => tr?.cast?.inAc?.includes(f.src.spell))) {
    ev.push({ type: 'manual', actor: f.actor ?? holder.id, name: f.src.name, partial: true, text: `${holder.name}'s Armor Class already counts ${f.src.name} (its stat block says so), so the engine changed nothing: the number stands. The SRD gives no Armor Class for it without the spell, so if ${f.src.name} is dispelled or suppressed on it the DM sets the number.` });
    return true;
  }
  if (mod_.op === 'baseAc' && !(acBaseOf(holder) !== null && !holder.form && (holder.armour ?? 'none') === 'none')) {
    ev.push({ type: 'manual', actor: f.actor ?? holder.id, name: f.src.name, partial: true, waits: true, text: `${holder.name} ${holder.form ? 'is in a form' : (holder.armour ?? 'none') !== 'none' ? 'is wearing armor' : holder.sheet ? 'has a sheet the engine could not work its Armor Class out from' : 'is not a built character, so the engine does not know whether it wears armor or how its Armor Class is worked out'}. The engine did not change its Armor Class: the DM decides whether ${f.src.name} works and sets the number.` });
    return true;
  }
  const end = ending(s, step, f, ev, t);
  if (fx.bound && end.told && !end.part.ends && !Number.isInteger(mod_.uses) && mod_.fades !== 'longRest') return false;       // nothing could end it: the DM applies it and ends it
  const { against, except, inZone, ...m } = mod_;
  // `inZone` (#1086): the part keeps the size of the spell's Emanation, and modifiers.js holds the modifier only while its creature is in it. A cast with no Emanation of a size, or no caster to follow, is the DM's.
  const aura = inZone === true ? (typeof fx.spell === 'string' && Object.hasOwn(SPELLS, fx.spell) ? SPELLS[fx.spell].def.target?.area : null) : null;
  if (inZone === true && !(aura?.shape === 'emanation' && Number.isInteger(aura.size) && s.entities[fx.source])) return false;
  if (against === 'source' && !f.actor) return false;                 // a limit to the caster, and no caster: never a modifier that holds against everyone
  // A Hit Point maximum raised by dice (Heroes' Feast: 2d10) is rolled once for this creature, and the number is what the part keeps.
  if (m.on === 'hp.max' && m.op === 'add' && typeof m.value === 'string') m.value = Math.max(0, rollDice(s, [{ dice: m.value, name: f?.src.name ?? 'Hit Point maximum' }]).total);
  const part = { target: holder.id, modifier: m, ...(against === 'target' ? { against: t.id } : against === 'source' && f.actor ? { against: f.actor } : {}), ...(except === 'source' && f.actor ? { except: f.actor } : {}), ...(inZone === true ? { inZone: aura.size } : {}), ...(typeof step.whileCond === 'string' ? { whileCond: step.whileCond } : {}), ...end.part };
  if (m.on === 'hp.max' && m.op === 'add' && typeof m.value === 'number' && !holder.dead) {
    holder.maxHp += m.value;
    holder.hp = m.value > 0 && holder.hp > 0 ? holder.hp + m.value : Math.min(holder.hp, holder.maxHp);
    part.hpMax = m.value;
    ev.push({ type: 'maxHp', id: holder.id, maxHp: holder.maxHp, hp: holder.hp });
  }
  fx.parts.push(part);
  return true;
}

// The `eachTurn` step (Heroism, Regenerate; effects.js `turnSteps`): a part on the lasting effect that runs the step's list on the creature at the start of
// each of its turns, with the numbers this cast had (its name, spell and spellcasting modifier; not its DC, which no step in the list uses). The steps are run
// without the effect's id, so Temporary Hit Points they give are the creature's own and last as the SRD says, after the spell ends. False when there is
// no lasting effect to hang it on (an instant spell's bound effect ends only by its own parts), and the step is handed to the DM.
// `whileCond` (#1566, effects.js does not lay the part when the creature lacks the condition): the part keeps it, and `letGo` and `endPart` (durations.js) end the part when the condition goes (Ensnaring Strike's 1d6 while Restrained).
export function eachTurn(s, t, step, f, ev) {
  const fx = f?.src.fx ? effectsOf(s).find((x) => x.id === f.src.fx) : null;
  if (!fx || fx.bound || t.dead) return false;
  fx.parts.push({ target: t.id, turn: { ...(step.atZero === true ? { atZero: true } : {}), steps: structuredClone(step.eachTurn), src: { name: f.src.name, ...(f.src.healMod !== undefined ? { healMod: f.src.healMod } : {}), ...(f.src.spell ? { spell: f.src.spell } : {}), ...(f.src.magic ? { magic: true } : {}), ...(f.src.dc !== undefined ? { dc: f.src.dc } : {}) } }, ...(typeof step.whileCond === 'string' ? { whileCond: step.whileCond } : {}) });
  void ev;
  return true;
}

// The `command` step (Command): a part on the lasting effect, carried out at the start of the creature's next turn (resolve.js `commandsOn`) and gone with that turn (`ends: turnEnd`, of the creature). `born` is
// the turn it was made in, so a command given in the creature's own turn waits for the next. False when there is no effect to hang it on, and the step is handed to the DM.
export function command(s, t, step, f, ev) {
  const fx = f?.src.fx ? effectsOf(s).find((x) => x.id === f.src.fx) : null;
  if (!fx || t.dead || !COMMANDS.includes(step.command)) return false;
  fx.parts.push({ target: t.id, command: step.command, ends: { on: 'turnEnd' }, born: turnKey(s) });
  ev.push({ type: 'manual', actor: f.actor ?? t.id, name: f.src.name, partial: true, text: `${t.name} will ${COMMAND_WORDS[step.command]} on its next turn.` });   // for the DM alone: a note would name the creature to players
  return true;
}
export const COMMAND_WORDS = { approach: 'approach the caster', drop: 'drop what it holds and end its turn', flee: 'flee from the caster', grovel: 'fall Prone and end its turn', halt: 'do nothing and not move' };

// The `confuse` step (Confusion): a part on the lasting effect, with the ending the step gives (a Wisdom save at the end of each of the creature's turns: durations.js `boundary`). While it holds the creature can take no Bonus Action
// and no Reaction (its Reaction is marked spent, `reactionUsed`, which `canReact` reads; resolve.js `confusedOn` keeps that, and zeroes the Bonus Action, at the start of each turn, and rolls its behaviour). `had` is what its Reaction was when
// it was put on, so that ending the last such part gives it back as it was. False when there is no lasting effect to hang it on, and the step is handed to the DM.
export function confuse(s, t, step, f, ev) {
  const fx = f?.src.fx ? effectsOf(s).find((x) => x.id === f.src.fx) : null;
  if (!fx || fx.bound || t.dead || t.object) return false;
  const held = effectsOf(s).flatMap((x) => x.parts).find((p) => !p.ended && p.confuse && p.target === t.id);
  if (held && effectsOf(s).find((x) => x.parts.includes(held))?.id === fx.id) return true;      // already confused by this casting
  const end = ending(s, step, f, ev, t);
  fx.parts.push({ target: t.id, confuse: { had: held ? held.confuse.had : !!t.reactionUsed }, ...end.part });
  t.reactionUsed = true;
  if (s.encounter && current(s) === t.id) s.encounter.budget.bonus = 0;
  ev.push({ type: 'manual', actor: f.actor ?? t.id, name: f.src.name, partial: true, text: `${t.name} is Confused: it can take no Bonus Action or Reaction, and rolls 1d10 at the start of each of its turns for its behavior (the engine rolls it and takes away what it can).` });   // for the DM alone
  return true;
}

// The `ward` step (Sanctuary): a part on the lasting effect that makes a creature targeting this one with an attack roll or a damaging spell save first (resolve.js `wardCheck`, casting.js) and ends the effect when this one attacks, casts or deals
// damage (durations.js `endWards`). The save is against the spell's save DC. False when there is no lasting effect to hang it on (the step is handed to the DM).
export function ward(s, t, step, f, ev) {
  const fx = f?.src.fx ? effectsOf(s).find((x) => x.id === f.src.fx) : null;
  if (!fx || fx.bound || t.dead || !ABILITIES.includes(step.ward) || !Number.isFinite(f.src.dc)) return false;
  fx.parts.push({ target: t.id, ward: { save: step.ward, dc: f.src.dc } });
  void ev;
  return true;
}

// The `endSpell` step (Searing Smite: "On a successful save, the spell ends"), run inside an `eachTurn`: the lasting effect those steps belong to ends, taking off everything it
// put on anyone (`src.fxEnd`, which `turnSteps` names). Nothing happens when there is none (the effect has already ended).
export function endSpell(s, f, ev) {
  const fx = f?.src.fxEnd ? effectsOf(s).find((x) => x.id === f.src.fxEnd) : null;
  if (fx) endEffect(s, ev, fx, `${s.entities[f.target]?.name ?? 'its creature'} made the save`);
}

// The `arm` step (Flame Blade; effects.js `scaleSteps` grew its dice): the creature gets one more action for as long as the lasting effect holds: a melee spell attack with the
// caster's spell attack bonus, as the cast had it (`src.attack`), in the form of a creature's action (`e.actions`), so the Attack command takes it with `attack: <the spell's id>`.
// The action is marked `armed: <effect id>` and the part `arm`, and durations.js `endPart` takes it away again. Casting it again replaces the earlier one. False when there is
// no lasting effect to hang it on, and the step is handed to the DM.
export function arm(s, t, step, f, ev) {
  const fx = f?.src.fx ? effectsOf(s).find((x) => x.id === f.src.fx) : null;
  if (!fx || fx.bound || t.dead || !Number.isFinite(f.src.attack)) return false;
  const a = step.arm, add = a.addMod ? f.src.healMod ?? 0 : 0, id = f.src.spell ?? fx.spell;
  t.actions = (t.actions ?? []).filter((x) => x.id !== id);
  t.actions.push({ id, name: f.src.name, time: a.time ?? 'action', armed: fx.id, target: { creature: a.range ? { range: [a.range, a.range] } : { reach: 5 } },
    effects: [{ attack: a.range ? 'ranged' : 'melee', kind: 'spell', bonus: f.src.attack, onHit: [{ damage: add ? `${a.damage}${add > 0 ? '+' : ''}${add}` : a.damage, type: a.type }] }],
    text: `${f.src.name}: a ${a.range ? `ranged spell attack within ${a.range} ft` : 'melee spell attack'}, ${a.damage}${add ? (add > 0 ? `+${add}` : `${add}`) : ''} ${a.type} damage.` });
  fx.parts.push({ target: t.id, arm: id });
  ev.push({ type: 'note', id: t.id, text: `${f.src.name}: ${t.name} can make a ${a.range ? 'ranged' : 'melee'} spell attack with it` });
  return true;
}

// The `imbue` step (imbue.js; docs/specs/on-hit.md, Decision 8): a part on the lasting effect, naming the weapon the cast or the use named (`src.weapon`, the key
// of one of the holder's weapon records). An earlier imbue of the same spell or feature by the same creature ends ("ends if cast again", "or until you use this
// feature again"). Returns false when there is nothing to hang it on or no weapon, and the step is handed to the DM.
export function imbue(s, t, step, f, ev) {
  const fx = f?.src.fx ? effectsOf(s).find((x) => x.id === f.src.fx) : null, key = f?.src.weapon, spec = step.imbue;
  if (!fx || typeof key !== 'string' || !spec) return false;
  const rec = (t.attacks ?? []).find((a) => a.weapon && weaponKey(a) === key);
  if (!rec) return false;
  const caster = s.entities[f.actor] ?? t, level = caster.level ?? 1;
  const reach = (map, n) => { const k = Object.keys(map ?? {}).map(Number).filter((l) => l <= n).sort((x, y) => y - x)[0]; return k === undefined ? null : map[k]; };
  for (const x of [...effectsOf(s)]) if (x !== fx && x.source === fx.source && x.name === fx.name && x.parts.some((p) => p.imbue && !p.ended)) endEffect(s, ev, x, `${fx.name} was used again`);
  const die = typeof spec.die === 'string' ? spec.die : spec.die ? reach(spec.die.byLevel, level) : null;
  const plus = typeof spec.plus === 'number' ? spec.plus : spec.plus ? reach(spec.plus.bySlot, f.src.slot ?? 0) : null;
  const abil = spec.abil === 'spell' ? castAbilOf(caster, f.src.spell) : null;
  // Extra dice of a damage type on each hit (Elemental Weapon, Flame Arrows): by the slot the cast was made with. A type "chosen" that the cast never filled in gives none, and the DM is told.
  const extra = typeof spec.extra === 'string' ? spec.extra : spec.extra ? reach(spec.extra.bySlot, f.src.slot ?? 0) : null;
  const extraOk = !!extra && DAMAGE_TYPES.includes(spec.extraType);
  if (extra && !extraOk) ev.push({ type: 'manual', actor: f.actor, name: f.src.name, partial: true, text: `${f.src.name} adds ${extra} damage to the weapon's hits, but its type was not chosen: the DM applies it.` });
  fx.parts.push({ target: t.id, imbue: { weapon: key, name: f.src.name, ...(abil ? { abil } : {}), ...(die ? { die } : {}), ...(plus ? { plus } : {}),
    ...(extraOk ? { extra, extraType: spec.extraType, ...(spec.uses ? { uses: spec.uses, per: spec.per ?? 'hit' } : {}) } : {}),
    ...(spec.attackAdd !== undefined ? { attackAdd: typeof spec.attackAdd === 'number' ? spec.attackAdd : Math.max(spec.attackAdd.min ?? -Infinity, mod(caster.abil?.[spec.attackAdd.mod] ?? 10)) } : {}),
    ...(spec.types ? { types: [...spec.types] } : {}) } });
  if (!baked(rec)) ev.push({ type: 'manual', actor: f.actor, name: f.src.name, partial: true, text: `${t.name}'s ${rec.name} was made before the engine could change a weapon, so ${f.src.name} does not change its numbers yet (they change at its next remake: equipping, resting or levelling). The DM applies ${f.src.name} to ${rec.name} until then.` });
  return true;
}

// A `stabilize` step (Spare the Dying): a creature at 0 Hit Points that is not dead becomes Stable, as when its third Death Saving Throw succeeds
// (both counts start again). Any other creature is left as it is, and the table is told why.
export function stabilise(s, t, ev, f = null) {
  const why = t.dead ? 'is dead' : t.hp > 0 ? 'is not at 0 Hit Points' : t.cond.stable ? 'is Stable already' : null;
  if (why) return ev.push({ type: 'note', id: t.id, ...(f?.actor ? { actor: f.actor } : {}), text: `${t.name} ${why}, so ${f?.src.name ?? 'the spell'} does nothing.` });
  t.cond.stable = {}; t.death = { s: 0, f: 0 };
  ev.push({ type: 'cond', id: t.id, cond: 'stable' });
}

// A `dispel` step (Dispel Magic; SRD 5.2.1: "Any ongoing spell of level 3 or lower on the target ends. For each ongoing spell of level 4 or higher on the
// target, make an ability check using your spellcasting ability (DC 10 plus that spell's level). On a successful check, the spell ends. ... You
// automatically end a spell on the target if the spell's level is equal to or less than the level of the spell slot you use."). A spell is on `t` if a
// part of its lasting effect is (a condition, a modifier, a light, Temporary Hit Points, a form, the bond of a creature a spell made), or if it was aimed at
// `t` and the engine put no part on anyone it was aimed at (`fx.aimed`: a spell the DM applies, such as a `manual` one); its level is the
// one it was cast at (`fx.level`), else the spell's own. The spell ends whole, on every creature it is on, as the SRD's words say. What is not a spell's
// (a feature's effect, a creature's action) is left. A spell with nothing on a creature (a zone, changed ground) is dispelled by a place, not a creature: `dispelArea`, below.
export function dispel(s, t, step, ev, f) {
  if (t === null) return dispelArea(s, step, ev, f);
  const name = f.src.name;
  // Aimed at a glyph the party has found (`src.object`; Glyph of Warding, Symbol): the spell the glyph holds is the one that ends, by its level as any other. `t` is the caster.
  const glyph = f.src.object !== undefined ? s.map?.objects.find((o) => o.id === f.src.object) : null;
  if (f.src.object !== undefined) {
    const gx = glyph && glyph.state !== 'spent' ? effectsOf(s).find((x) => x.id === glyph.glyph?.fx && x.glyph) : null;
    if (!gx) return ev.push({ type: 'note', id: t.id, ...(f.actor ? { actor: f.actor } : {}), text: `${name}: no spell ends` });
  }
  const live = (fx, id) => fx.parts.some((p) => !p.ended && p.target === id);
  // On it: a part of the spell is, or the spell was aimed at it and the engine put no part on anyone it was aimed at (the DM applies that spell).
  const on = f.src.object !== undefined ? [effectsOf(s).find((x) => x.id === glyph.glyph.fx)] : effectsOf(s).filter((fx) => typeof fx.spell === 'string' && !fx.timed && (live(fx, t.id) || (Array.isArray(fx.aimed) && fx.aimed.includes(t.id) && !fx.aimed.some((id) => live(fx, id)))));
  let ended = 0;
  for (const fx of on) {
    if (!effectsOf(s).includes(fx)) continue;                                 // ended with another (its caster lost Concentration)
    if (dispelOne(s, step, ev, f, fx, glyph ? 'the glyph' : t.name, t.id)) ended++;
  }
  ev.push({ type: 'note', id: t.id, ...(f.actor ? { actor: f.actor } : {}), text: `${name}: ${ended === 0 ? 'no spell ends' : ended === 1 ? '1 spell ends' : `${ended} spells end`}` });
}

// One ongoing spell met by a dispel: a level `step.dispel` or lower, or no higher than the slot used, ends outright; a higher one by the caster's spellcasting ability check
// against `step.dc` plus its level. Returns true if it ended. `where` is how the table is told what it is on ("Bree", "the glyph", "that place"); `id` the creature the notes are about.
// `quiet` (an effect the party does not know of, dispelled by one of the party): no die is rolled and nothing is told to a player, since a roll that happens only where such a spell
// stands would tell them it is there (and take a die from the seed the other world keeps); a check it needs is handed to the DM alone.
function dispelOne(s, step, ev, f, fx, where, id, quiet = false) {
  const caster = s.entities[f.actor] ?? null, name = f.src.name, outright = step.zones !== undefined ? step.dispel : Math.max(step.dispel, f.src.slot ?? 0);      // the slot raises Dispel Magic's ceiling only: Daylight and Sunburst name theirs
  const level = Number.isInteger(fx.level) ? fx.level : SPELLS[fx.spell]?.level ?? 0;
  if (level > outright) {
    if (step.zones !== undefined) return false;                                 // Daylight and Sunburst end what they name by level, with no check: a higher one stands
    if (quiet) { ev.push({ type: 'manual', actor: f.actor ?? id, name, partial: true, text: `${name}: ${fx.name} (level ${level}, cast by ${s.entities[fx.source]?.name ?? 'someone'}) is in the way, and the party does not know of it. It takes an ability check with the caster's spellcasting ability against DC ${step.dc + level}: the engine rolled nothing, so as to tell the players nothing. The DM rolls it and ends the spell with endEffect on a success.` }); return false; }
    const ability = caster ? castAbilOf(caster, f.src.spell) : null;
    if (!ability) { ev.push({ type: 'manual', actor: f.actor ?? id, name, partial: true, text: `${name}: ${fx.name} on ${where} is a level ${level} spell, which takes an ability check with the caster's spellcasting ability against DC ${step.dc + level}. The engine does not know that ability here: the DM rolls it and ends the spell on a success.` }); return false; }
    const dc = step.dc + level, r = abilityCheck(s, caster, { ability }, false, [], [], { ev, dc });      // Heroic Inspiration (#1324): offered on a failure only, the caster sees whether the spell ended
    ev.push({ type: 'check', id: caster.id, ability, ...r, dc, success: r.total >= dc, what: name });
    if (r.total < dc) return false;
  }
  endEffect(s, ev, fx, 'it was dispelled');
  return true;
}

// A dispel with no creature to aim at (`t` is null), run once for the cast: Dispel Magic aimed at a place (`src.at`: every lasting spell whose zone or changed ground covers it) and a
// step with `zones` (Daylight, Sunburst: the lasting spells it names, of the level it names or lower, whose area overlaps the cast's own, which the cast event lists). A spell that keeps
// no area (Darkness is a spell whose steps the DM applies) cannot be judged to overlap: the DM is told, alone. What the party does not know of (an effect of a creature it does not
// know of) is dispelled, or left, without a word to the players and without a die (`dispelOne`), and is not counted in what they are told.
// The point the areas are judged from (#1438, DEBT T198): Dispel Magic's place, or the origin of the cast's own area. An area with a floor between it and that point is not reached (zones.js `areaCells`). For
// a player's cast the floor is read on the ground players are sent (`sentGround`), so that a level they are not sent changes nothing they are told; where the real map has a floor there that the sent ground
// lacks, the engine ends the spell as players would expect and the DM alone is told, as for a place whose line only such a blocker stops (casting.js `aimPoint`, DEBT W106 (2)).
// Built afresh for each party dispel at a place or by overlap (a copy of every level's tiles, once a cast): not kept, since the tiles players are sent change with what they see.
const sentGround = (s) => { const rule = sightRule(s); return { ...s.map, levels: s.map.levels.map((l) => ({ ...l, tiles: Object.fromEntries(Object.entries(l.tiles).filter(([k]) => tileSent(s, l.id, parse(k), rule))) })) }; };
function dispelArea(s, step, ev, f) {
  const caster = s.entities[f.actor] ?? null, name = f.src.name, at = f.src.at, from = at ?? f.src.origin ?? null;
  let cells;
  if (at) cells = new Set([col(at)]);
  else {
    const cast = ev.findLast((x) => x.type === 'cast' && x.actor === f.actor && x.spell === f.src.spell);
    if (!Array.isArray(cast?.hexes)) return ev.push({ type: 'manual', actor: f.actor, name, text: `${name} ends spells whose area overlaps its own, which the engine cannot find here. The DM ends them with endEffect.` });
    cells = new Set(cast.hexes.map(col));
  }
  const party = caster?.side === 'party', judge = party && from ? sentGround(s) : s.map;
  const known = (fx) => !party || ((x) => !!x && !(x.hidden || unknown(s, x)))(s.entities[fx.source]);      // an effect whose caster is not on the table is judged unknown: nothing may be said of it
  let ended = 0;
  for (const fx of [...effectsOf(s)]) {
    if (!effectsOf(s).includes(fx) || fx.glyph || fx.id === f.src.fx || typeof fx.spell !== 'string') continue;
    if (step.zones !== undefined && !step.zones.includes(fx.spell)) continue;
    const area = areaCells(s, fx, from, judge);       // an area with a floor between it and the point (Dispel Magic's, or the cast area's origin) does not cover it (#1438)
    if (!area) {
      // A lasting spell of the kind the step names that keeps no area: the engine cannot tell whether it overlaps.
      if (step.zones !== undefined && (Number.isInteger(fx.level) ? fx.level : SPELLS[fx.spell]?.level ?? 0) <= step.dispel) ev.push({ type: 'manual', actor: f.actor, name, partial: true, text: `${name}: ${fx.name} (cast by ${s.entities[fx.source]?.name ?? 'someone'}) is still going, and the engine keeps no area for it, so it cannot tell whether it overlaps ${name}. If it does, the DM ends it with endEffect.` });
      continue;
    }
    if (![...cells].some((k) => area.has(k))) continue;
    const plain = known(fx);
    if (judge !== s.map && ![...cells].some((k) => areaCells(s, fx, from, s.map).has(k))) ev.push({ type: 'manual', actor: null, name, partial: true, text: `${name}: a floor of a level the party has not made out lies between ${fx.name} (cast by ${s.entities[fx.source]?.name ?? 'someone'}) and the place it was aimed at, so by the rules it does not reach that spell; the engine judged it as the players see the place, so that they learn nothing. The DM settles it: a spell this dispel ended that the floor should have kept is put back by hand.` });
    if (dispelOne(s, step, ev, f, fx, 'that place', f.actor, !plain) && plain) ended++;
  }
  ev.push({ type: 'note', id: f.actor, ...(f.actor ? { actor: f.actor } : {}), text: `${name}: ${ended === 0 ? 'no spell ends' : ended === 1 ? '1 spell ends' : `${ended} spells end`}` });
}

// A `revive` step (Revivify; SRD 5.2.1: "You touch a creature that has died within the last minute. That creature revives with 1 Hit Point. This spell can't
// revive a creature that has died of old age, nor does it restore any missing body parts."). `t` is dead (the cast refused a creature that is not, and a body
// that is gone). The time of death is the game clock when it died (`diedAt`): a body that died longer ago than `within` minutes is an invalid target, so the slot
// is spent and nothing happens (SRD, "Invalid Targets"); a body with no time kept (it died before the engine kept one) is the DM's to judge. What the engine
// cannot know (death of old age, missing body parts, the diamond the spell uses up where the table does not track materials) is handed to the DM in a `manual` event, never guessed.
// How long ago, in words and in minutes (`within` of the step's `unit`: a day is 1,440 minutes, a year 365 days).
export const MINUTES_IN = { minute: 1, day: 1440, year: 525600 };
export const lastWords = (step) => (step.within === 1 ? (step.unit ?? 'minute') : `${step.within} ${step.unit ?? 'minute'}s`);
export const agoWords = (step) => (step.within === 1 ? `a ${step.unit ?? 'minute'}` : lastWords(step));
const hitPointsWords = (step) => (step.revive === 'max' ? 'all its Hit Points' : `${step.revive} Hit Point${step.revive === 1 ? '' : 's'}`);
export function revive(s, t, step, ev, f) {
  const name = f.src.name, actor = f.actor ?? t.id, limit = step.within * (MINUTES_IN[step.unit ?? 'minute'] ?? 1);
  f.unrevived = true;                                         // until it has brought the creature back: the steps after this one then do nothing to a body that is still dead
  if (!t.dead) return ev.push({ type: 'note', id: t.id, ...(f.actor ? { actor: f.actor } : {}), text: `${t.name} is not dead, so ${name} does nothing.` });
  if (!Number.isFinite(t.diedAt)) return ev.push({ type: 'manual', actor, name, text: `${name} was cast on ${t.name}, but the engine does not know when ${t.name} died (it died before the engine kept the time), so it did not revive it. If it died within the last ${lastWords(step)} and not of old age, the DM brings it back with ${hitPointsWords(step)} (setHp) and applies the rest of ${name} by hand as its text says (any cure, any penalty, the material it takes).` });
  const ago = s.clock - t.diedAt;
  if (!(ago <= limit + 1e-6)) return ev.push({ type: 'note', id: t.id, ...(f.actor ? { actor: f.actor } : {}), text: `${t.name} died more than ${agoWords(step)} ago, so ${name} does nothing to it.` });
  const spell = SPELLS[f.src.spell], cost = spell ? materialWords(spell).map((m) => m.words.replace(/^(an? )([A-Z])/, (_, x, y) => x + y.toLowerCase())).join(' and ') : '';       // Revivify's diamond is 300 GP, Raise Dead's 500
  delete f.unrevived;
  t.dead = false; delete t.diedAt; t.hp = 0;
  ev.push({ type: 'note', id: t.id, ...(f.actor ? { actor: f.actor } : {}), text: `${name}: ${t.name} returns to life` });
  heal(s, t, step.revive === 'max' ? t.maxHp : Math.min(step.revive, t.maxHp), ev, null, f, true);
  // #2391: one note for the DM, in three parts `oneRevivalNote` may join others between: what was brought back, what was not taken (what was is spendMaterials' sentence), and what to judge. A spell with a by-hand
  // step of its own says what to judge itself.
  const back = `${name} brought ${t.name} back.`;
  const nothing = f.src.took ? '' : ` It took nothing for the spell${cost ? ` (it uses up ${cost})` : ''}: a table that tracks materials takes it from the party's gear.`;
  const judge = spell?.def.effects.some((x) => x.manual !== undefined) ? '' : ` The DM judges what the engine cannot see: if ${t.name} died of old age the spell should not have worked, so undo this cast. Missing body parts stay missing.`;
  ev.push({ type: 'manual', actor, name, partial: true, revival: { back, nothing, judge }, text: back + nothing + judge });
}

// #2391: one revival, one note. Run when the cast is over: what spendMaterials told the DM (what was taken, or that nothing is checked: it then stands for `revive`'s own words on that) and the spell's own
// by-hand step are joined to `revive`'s note, each said once. The note is the DM's alone, and waits for the DM where the step did.
export function oneRevivalNote(ev, name) {
  const lead = ev.find((x) => x.type === 'manual' && x.revival && x.name === name);
  if (!lead) return;
  const rest = ev.filter((x) => x !== lead && x.type === 'manual' && x.name === name && !x.standing && !x.revival);
  const material = rest.filter((x) => /^The engine took |Material component/.test(x.text)), own = rest.filter((x) => !material.includes(x));
  const { back, nothing, judge } = lead.revival;
  lead.text = [back + (material.length ? material.map((x) => ` ${x.text.replace(` for ${name}:`, ':')}`).join('') : nothing) + judge, ...own.map((x) => x.text.replace(`${name}: the DM`, 'The DM'))].join(' ');
  if (own.some((x) => !x.partial)) lead.waits = true;
  for (const x of rest) ev.splice(ev.indexOf(x), 1);
}

// A `light` step (Light): `t` carries a light for as long as the lasting effect that ran the step does, and it goes out with it (durations.js, endPart).
// `replaces`: the caster casting it again ends the earlier one ("The spell ends if you cast it again"). A creature carries one light in the engine (`setLight`): one it
// already carries, from elsewhere, is not put out or taken for this one, and the DM is told. Returns false where there is no lasting effect to hang it on.
// `to: "caster"` (Sunbeam; effects.js): `t` is the caster, and a later action of the spell, which runs the step again on the effect that already lights it, adds nothing.
// `ends` (Starry Wisp: "until the end of your next turn"): the part keeps its own turn boundary, as a condition's or a modifier's does (`ending`), so an instant spell's `bound` effect
// holds it (the effect ends when its parts do). A bound effect holds only what ends, so a light with no `ends` is still refused there. The light of the same spell and caster that a creature
// still carries from an earlier cast (a hit again before its end) is put out first: the new hit lights it to the end of the caster's next turn from now, and it is one light, not two.
export function shine(s, t, step, ev, f) {
  const fx = f?.src.fx ? effectsOf(s).find((x) => x.id === f.src.fx) : null;
  if (!fx || (fx.bound && !step.ends)) return false;
  if (step.replaces) for (const old of [...effectsOf(s)]) if (old !== fx && old.spell === fx.spell && old.source === fx.source) endEffect(s, ev, old, `${f.src.name} was cast again`);
  if (t.light?.fx === fx.id) return true;
  if (t.light && step.ends) {
    const old = effectsOf(s).find((x) => x.id === t.light.fx);
    if (old && old !== fx && typeof fx.spell === 'string' && old.spell === fx.spell && old.source === fx.source) for (const p of old.parts) if (p.light && !p.ended && p.target === t.id) endPart(s, ev, old, p);
  }
  if (t.light) {
    ev.push({ type: 'manual', actor: f.actor ?? t.id, name: f.src.name, partial: true, text: `${t.name} already carries a light, and the engine keeps one light for a creature. It did not add ${f.src.name}'s: the DM tracks both, and sets the larger with setLight if they should show.` });
    return true;
  }
  const end = step.ends ? ending(s, step, f, ev, t) : { part: {} };
  t.light = { bright: step.light.bright, dim: step.light.dim, fx: fx.id };
  fx.parts.push({ target: t.id, light: true, ...end.part });
  ev.push({ type: 'light', id: t.id, bright: step.light.bright, dim: step.light.dim, name: f.src.name });
  return true;
}

// Extra damage a creature deals, from its `damage.dealt` modifiers: a modifier with `types` adds a
// part of that type (Hex's 1d6 necrotic), one without is added to the first part. Extra dice are
// doubled on a critical hit like the rest. `sit` says whether it came from a hit and a weapon.
export function dealt(s, e, t, parts, sit, crit) {
  if (!e || e.object) return parts;
  const m = modifiers(s, e, 'damage.dealt', { attacker: e, target: t, ...sit }, 'attacker');
  if (!m.dealt.length) return parts;
  const out = parts.map((p) => ({ ...p })), first = out[0]?.amount ?? 0;
  let floor = 0;
  for (const x of m.dealt) {
    // `once`: once on each of its own turns (Divine Strike, Primal Strike); outside a fight there are no turns.
    if (x.once && s.encounter) {
      if (current(s) !== e.id || s.encounter.flags[`once:${x.key}`]) continue;
      s.encounter.flags[`once:${x.key}`] = true;
    }
    const neg = typeof x.value === 'string' && x.value.startsWith('-');
    const r = typeof x.value === 'string' ? tagged({ ...(x.name ? { name: x.name } : {}), ...(neg ? { neg: true } : {}) }, () => roll(s, x.value.replace(/^[+-]/, ''), { crit })) : null;      // named in a question put to an outside roller (shared.js `tagged`)
    const n = r ? r.total * (neg ? -1 : 1) : x.value;
    const dice = r ? (neg ? negate(r.dice) : r.dice) : [], bonus = r ? r.bonus * (neg ? -1 : 1) : x.value;
    if (x.types) out.push({ amount: Math.max(0, n), type: x.types.length > 1 ? bestType(s, t, x.types) : x.types[0], from: x.name, dice, bonus, by: e.id });
    else if (out.length) {
      const p = out[0];
      p.amount = Math.max(0, p.amount + n);
      if (x.atLeast) floor = Math.max(floor, x.atLeast);        // `atLeast` (Reduce): the floor is on the total, applied after every add (below)
      if (p.dice) { p.dice = [...p.dice, ...dice]; p.bonus = (p.bonus ?? 0) + bonus; }
    }
  }
  // "This can't reduce the damage below 1": the first part ends at least at 1 (or at what it was, if that was less), whatever order the adds came in. A critical hit doubles the dice of the -1d4 as it does any damage dice.
  if (floor && out.length) out[0].amount = Math.max(out[0].amount, Math.min(floor, first));
  // A rider with one use (`uses: 1`: Absorb Elements' extra die on its next melee hit) is spent by the damage it added to.
  if (m.used.length) useUp(s, [], m.used);
  return out;
}

// A die added to a D20 Test that failed (`onFail` modifiers: a Bardic Inspiration die on the
// creature, `d20`; Peerless Skill, `attack.roll`, paid from a feature's uses only if it succeeds).
// Used only where it could turn the failure (`short`, how much the roll fell short, is no more
// than the dice can make), as a player would; the first that fits is rolled. Returns
// { add, name, dice, success } or null.
const diceMax = (d) => { const m = /^(\d+)d(\d+)([+-]\d+)?$/.exec(d); return m ? +m[1] * +m[2] + (+m[3] || 0) : 0; };
// Which die `rescue` would roll for a roll that fell `short` (its place in the list, -1 for none): asked without rolling, to tell whether something left out of the roll would have changed which die is spent
// (`savingThrow`'s cover note).
function rescuer(s, t, hook, short) {
  if (!t || t.object || !(short > 0)) return -1;
  return adders(s, t, hook).findIndex((x) => diceMax(x.value) >= short && adderHow(s, t, x) === 'always');
}
// A die goes by its holder's instruction for it (`bardic-die`, or the feature's; reactions.js; docs/specs/prompts.md, stages P1 and P4): `always` as above, `never` not at all, and
// under `ask` its controller is asked at the failure, without weighing whether the die could turn it (the weighing would use numbers the player is not sent: a foe's Armor Class), and
// the die is rolled if taken. `settled`: the card of this roll was already shown by the caller (`savingThrow`), so nothing is asked here: the option it took, or false.
// Left out (an attack roll or a check), the card Heroic Inspiration shared with the dice is read (`CARD`), and without one the question is asked here.
// `said`: `{ rolled, total, hush? }`, the d20 as it counts and the roll's total, for the words of that question (its roller's own numbers, never how far it fell short), and `hush` for a
// strike players are told nothing of (hitspells.js `strikeWall`), as Heroic Inspiration's question is marked there.
export function rescue(s, t, hook, short, ev, settled = undefined, said = null) {
  const card = CARD; CARD = null;
  if (!t || t.object || !(short > 0)) return null;
  const list = adders(s, t, hook), asks = list.filter((x) => adderHow(s, t, x) === 'ask'), kind = hook === 'save' ? 'save' : hook === 'check' ? 'check' : 'attack';
  let take = settled;
  if (take === undefined && asks.length) {
    if (card && card.id === t.id && card.rng === s.rng) take = card.die;
    else if (!carded(s, t)) unasked(s, t, ev, kind, asks.map(adderName));
    else take = rollCard(s, t, ev, { roll: kind, ...(said ? { rolled: said.rolled, total: said.total, ...(said.hush ? { hush: true } : {}) } : {}) }, asks.map((x) => adderOption(t, x)));
  }
  const x = asks.find((y) => adderId(y) === take) ?? list.find((y) => adderHow(s, t, y) === 'always' && diceMax(y.value) >= short);
  if (!x) return null;
  const r = roll(s, x.value), success = r.total >= short;
  if (x.part) useUp(s, ev, [x.part]);                      // a die given is spent when it is rolled
  if (x.cost && (success || x.after)) t.uses[x.cost]--;    // Peerless Skill, Tactical Mind: not spent on a failure
  return { add: r.total, name: x.name, dice: r.dice, success };
}
const featHow = (s, e, f) => instruction(e, reactionsOf(e, s).find((y) => y.id === f.id), s);
const strokeOf = (s, e) => (e.object ? null : swapsOf(e, false).find((f) => f.reroll.set && featHow(s, e, f) !== 'never') ?? null);
// The dice a roller may add to an ability check (stage P4). A failed one with a DC it is told goes as any other roll (`rescue`). A check the engine has no DC for cannot be told to
// have failed, and one whose result is not told (`secret`, Q4) must not tell: the card is shown on every such check, and what is taken is rolled and added whatever the result. On a
// secret check that had passed, a "when you fail" die or feature is not spent. Returns what `rescue` does, or null.
function checkDie(s, e, { ev, dc, secret = false }, rolled, total) {
  const card = CARD; CARD = null;
  const shown = card && card.id === e.id && card.rng === s.rng ? card.die : undefined;      // what Heroic Inspiration's card settled (Q3: one card for a roll)
  const known = Number.isInteger(dc);
  if (known && total >= dc && !secret) return null;
  const luck = strokeOf(s, e), luckHow = luck ? featHow(s, e, luck) : 'never';
  // The note is the same whether or not the use is paid: a player is sent it, and must not learn from it that a secret check had failed (Q4).
  const swap = (pay = true) => { if (pay) e.uses[luck.reroll.cost]--; ev.push({ type: 'note', id: e.id, text: `${luck.name}: the d20 of an ability check was ${rolled}, now ${luck.reroll.set}` }); };
  if (known && (!secret || (!carded(s, e) && total < dc))) {
    if (total >= dc) return null;
    if (!luck) return rescue(s, e, 'check', dc - total, ev, shown, { rolled, total });
    let settled;
    if (luckHow === 'ask' && shown !== undefined) {
      if (shown !== luck.id) return rescue(s, e, 'check', dc - total, ev, shown);
      settled = true;
    } else if (luckHow === 'ask') {
      const asks = adders(s, e, 'check').filter((x) => adderHow(s, e, x) === 'ask');
      if (!carded(s, e)) unasked(s, e, ev, 'check', [luck.name]);
      else {
        const take = rollCard(s, e, ev, { roll: 'check', rolled, total }, [rerollOption(e, luck), ...asks.map((x) => adderOption(e, x))]);
        if (take !== luck.id) return rescue(s, e, 'check', dc - total, ev, take ?? false);
        settled = true;
      }
    } else settled = total - rolled + luck.reroll.set >= dc;
    if (!settled) return rescue(s, e, 'check', dc - total, ev, shown);
    swap();
    const now = total - rolled + luck.reroll.set, more = now < dc ? rescue(s, e, 'check', dc - now, ev, undefined, { rolled: luck.reroll.set, total: now }) : null;
    return { ...more, set: luck.reroll.set };
  }
  const list = adders(s, e, 'check').filter((x) => adderHow(s, e, x) !== 'never');
  if ((!list.length && !luck) || !carded(s, e)) return null;
  const failed = !known || total < dc;
  let take = shown;
  if (take === undefined && (notAsked(s, e, 'reroll') || !RUN?.canPause)) {
    // Nobody can be asked: what is set to `always` acts (Q6), as if taken on the card, so rolled whatever the result; what is set to `ask` is noted for the DM.
    const asks = [...(luckHow === 'ask' ? [luck.name] : []), ...list.filter((x) => adderHow(s, e, x) === 'ask').map(adderName)];
    if (asks.length && failed) unasked(s, e, ev, 'check', asks);
    const auto = list.find((x) => adderHow(s, e, x) === 'always');
    take = luckHow === 'always' ? luck.id : auto ? adderId(auto) : null;
  } else if (take === undefined) take = rollCard(s, e, ev, { roll: 'check', rolled, total }, [...(luck ? [rerollOption(e, luck)] : []), ...list.map((x) => adderOption(e, x))], true);
  if (luck && take === luck.id) {
    swap(failed);                                        // on a check that had passed it is shown, and not spent (Q4)
    if (!known) ev.push({ type: 'manual', actor: e.id, name: luck.name, partial: true, text: `${e.name} turned the d20 into a ${luck.reroll.set} with ${luck.name} and spent a use. The engine has no DC for this check: if it had passed anyway, the DM gives the use back.` });
    return { set: luck.reroll.set };
  }
  const x = list.find((y) => adderId(y) === take);
  if (!x) return null;
  const r = roll(s, x.value), success = !known || total + r.total >= dc;
  if (x.part && (failed || x.after)) { const from = ev.length; useUp(s, ev, [x.part]); if (secret) for (const y of ev.slice(from)) y.hush = true; }
  if (x.cost && (x.after || (failed && success))) e.uses[x.cost]--;
  if (!known && x.cost && !x.after) ev.push({ type: 'manual', actor: e.id, name: x.name, partial: true, text: `${e.name} added ${r.total} with ${x.name} and spent a use. The engine has no DC for this check: if it fails anyway, the DM gives the use back.` });
  return { add: r.total, name: x.name, dice: r.dice, success };
}

// Of the damage types a creature may choose among (Divine Strike: Necrotic or Radiant), the one
// that hurts the target most: one it is Vulnerable to, then one it does not resist, then the first.
export function bestType(s, t, types) {
  if (!t) return types[0];
  const m = modifiers(s, t, 'damage.taken', { target: t });
  const has = (list, own, k) => list === true || list.includes(k) || (own ?? []).includes(k);
  const worth = (k) => (has(m.immune, t.immune, k) ? 0 : has(m.resist, t.resist, k) ? 1 : 2) * (has(m.vulnerable, t.vuln, k) ? 2 : 1);
  return types.reduce((a, k) => (worth(k) > worth(a) ? k : a), types[0]);
}

// ---------- cover, as if creatures the party does not know of were not there (#1462, DEBT T226) ----------
// The cover a roll is made with: an attack roll's Armor Class, a Dexterity save's bonus (the lead's ruling, as #1456 for a move and #1461 for a push). sight.js `coverOf` counts every creature it is handed, and
// cannot ask who the party knows of (vision.js imports sight.js), so its engine callers ask here. Where the party knows of the creature that attacks or of the one aimed at (the party's own included), a creature
// the party does not know of (vision.js `unknown`, the view's own test) gives no cover: the `attack` event's `cover` and `ac`, a save's `cover` and total, and then the hit or the save itself, are those of the
// same table with no such creature. Where it would have given cover by the rules, `lost` names it and the caller tells the DM alone (`coverNote`). Where the party knows of neither, the real state as before.
// `by` is the creature that attacks or makes the effect. For a save judged from a point (an area's point of origin) it is the caster, handed beside the point (#1470, T231 (1): `savingThrow`'s `by`): it stands
// somewhere else, so it is a creature like any other for the cover, and only decides whether the party knows of either end. Where a save from a point is handed no caster (a zone's own save, or a hold whose
// caster is no longer there), the target alone is read (#1476, T248): the real state where the party does not know of it, and otherwise no cover from such a creature. Walls and objects are read as before: a creature in the way only ever makes no cover Half Cover, so any other answer
// is theirs and is given back untouched (as is Half Cover the walls give with nobody in the way), and the party's view is asked for only when a creature is what gave the cover. No die is drawn.
export function knownCover(s, from, t, others, by = null) {
  const real = coverOf(s, from, t, others);
  if (real !== 'half' || coverOf(s, from, t) === real) return { cover: real, lost: null };
  return withPartyView(s, () => {
    const lurk = others.filter((o) => o.id !== from.id && o.id !== t.id && unknown(s, o));      // `from.id`: the attacker itself; a point has none, and the caster of an area is then one of the others
    if (!lurk.length || ((!by || unknown(s, by)) && unknown(s, t))) return { cover: real, lost: null };      // no `by`: a point with no caster, so the target alone decides (T248)
    const known = others.filter((o) => !lurk.includes(o)), cover = coverOf(s, from, t, known);
    if (cover === real) return { cover, lost: null };
    // Who gave it: each one that gives it standing alone among the creatures the party knows of; on squares, where every open line must be covered, it may take several together (the fewest that do).
    let lost = lurk.filter((o) => coverOf(s, from, t, [...known, o]) === real);
    if (!lost.length) { lost = lurk; for (const o of lurk) { const rest = lost.filter((x) => x !== o); if (coverOf(s, from, t, [...known, ...rest]) === real) lost = rest; } }
    return { cover, lost };
  });
}
// The DM is told that a roll was made without the Half Cover a creature the party does not know of gives by the rules (`knownCover`): a `manual` for the DM alone (`partial`; players are sent none), no dice.
// `roll` says what was rolled and how it stands with the cover, in words.
export function coverNote(ev, actor, t, lost, roll) {
  const one = lost.length === 1;
  ev.push({ type: 'manual', actor, name: 'Cover', partial: true, text: `${t.name} has Half Cover by the rules: ${lost.map((o) => o.name).join(' and ')} ${one ? 'stands' : 'stand'} in the way, which the party does not know of. ${roll} The engine rolled as if ${one ? 'that creature were' : 'they were'} not there, so the players learn nothing; the DM settles what the roll did.` });
}

// ---------- a note only for a roll the thing left out could have changed (#1470, DEBT T231 (2)) ----------
// The notes above and below were sent for every roll made without what a creature the party does not know of gives by the rules, also one it could not have changed (a natural 20 against cover, a miss against
// a Disadvantage). `rollToHit` hands them what the roll left open, `open`:
//   `cannot`  no roll can hit (a ranged weapon under water beyond its normal range, Wind Wall): nothing changes it;
//   `spent`   Heroic Inspiration rerolled a d20 of it or a rescue die was rolled for it (Bardic Inspiration): what would have been spent with the creature counted is not worked out, so the note is sent;
//   `landed`  it hit when first compared with the Armor Class, before Mirror Image and the target's reaction (a duplicate destroyed or a Shield cast is something the roll did);
//   `crit`    the d20 kept is a Critical Hit, which hits whatever the Armor Class;
//   `reads`   the damage reads the roll's mode (Sneak Attack, an attack's `bonusOnAdv`), so the mode matters though the d20 kept is the same.
// A caller that hands none is told as before (a strike at a wall, hitspells.js, hands one since #1472). Nothing here draws a die.
// Half Cover (2 more Armor Class) changes nothing for a miss, a Critical Hit, or a hit by 2 or more that the target would have answered in the same way: `wards` is what each reaction the target could have
// taken to a hit adds to its Armor Class (one taken under the instruction `miss` only when it would turn the hit may be taken with the cover and not without), `warded` whether it took one, `ac` the Armor
// Class the roll was first compared with, `ac2` the one it ended against, `aside` a hit that went to a duplicate.
export function coverMoot(open, { total, ac, ac2, hit, aside = false, warded = false, wards = [] }) {
  if (!open) return false;
  if (open.cannot) return true;
  if (open.spent) return false;
  if (!open.landed || open.crit) return true;
  if (total < ac + COVER.half) return false;
  if (aside) return true;
  return warded ? !hit || total >= ac2 + COVER.half : !wards.some((w) => total < ac + COVER.half + w);
}

// ---------- a ranged attack in close combat, as if creatures the party does not know of were not there (#1464, DEBT T229) ----------
// SRD Ranged Attacks in Close Combat: a ranged attack roll has Disadvantage if an enemy within 5 feet can see the attacker and is not Incapacitated. `rollMode` (and a strike at a wall, hitspells.js) asked every living creature, so
// a goblin the DM hid on a cell beside the party's fighter gave the javelin Disadvantage and players were sent `mode: "dis"` with the reason: two dice drawn and the lower kept, where with the goblin dead or gone one die. Now, where the
// party knows of the attacker (the party's own included), a creature the party does not know of (vision.js `unknown`, the view's own test) is not counted: the roll is that of the same table with no such creature, the same dice drawn,
// and where it would have given the Disadvantage by the rules, `lost` names the creatures that would have and the caller tells the DM alone (`closeNote`). Where the party does not know of the attacker, the real state as before.
// Another enemy beside the attacker that the party does know of gives the Disadvantage as ever, and nothing is lost. No die is drawn here.
export function closeFoes(s, e) {
  const near = living(s).filter((o) => up(o) && hostile(o, e) && !incapacitated(o) && apart(s, o, e) <= 1 && canSee(s, o, e) !== 'no');
  if (!near.length) return { close: false, lost: null };
  return withPartyView(s, () => {
    if (onceRolled(s, e)) return { close: true, lost: null };      // an attacker that took the Hide action: as the party knows of it once the roll is made (#1476)
    return near.some((o) => !unknown(s, o)) ? { close: true, lost: null } : { close: false, lost: near };
  });
}
// The DM is told that an attack roll was made without the Disadvantage creatures the party does not know of give by the rules (`closeFoes`), where it would have changed the roll: a `manual` for the DM alone (`partial`; players are
// sent none), no dice. `mode`, `adv` are what the roll was made with (as the `attack` event gives them; the lost reason is in neither), `rolls` its d20s, `total` what it came to and `against` what it was against.
// `open` (see `coverMoot`): the Disadvantage only makes a roll worse, so a miss stays one; and where it would have cancelled Advantage and the first d20 is the one that was kept, the roll is the same.
export function closeNote(ev, e, atk, lost, { mode, adv, rolls, total, against, open = null }) {
  if (!lost || (adv.length ? 'normal' : 'dis') === mode) return;
  if (open && (open.cannot || (!open.spent && (!open.landed || (mode === 'adv' && rolls[0] >= rolls[1] && !open.reads))))) return;
  const one = lost.length === 1, names = lost.map((o) => o.name).join(' and ');
  const rule = `${e.name}'s ${atk.name} is a ranged attack roll with ${names} within 5 feet of ${e.name}, which the party does not know of: by the rules that is Disadvantage.`;
  const roll = mode === 'adv'
    ? `The engine rolled two d20s (${rolls.join(' and ')}) with Advantage, which the Disadvantage would have cancelled, leaving the first, ${rolls[0]}: the roll came to ${total} against ${against}, and with the first d20 it comes to ${total - Math.max(...rolls) + rolls[0]}.`
    : `The engine rolled one d20 and the total was ${total} against ${against}; with Disadvantage the DM rolls a second d20 and, if it is lower than ${rolls[0]}, takes it, which lowers the total by the difference.`;
  ev.push({ type: 'manual', actor: e.id, name: 'Disadvantage', partial: true, text: `${rule} ${roll} The engine rolled as if ${one ? 'that creature were' : 'they were'} not there, so the players learn nothing; the DM settles what the roll did.` });
}

// ---------- an ally or an enemy beside, as if creatures the party does not know of were not there (#1467, DEBT T232, T233, T234) ----------
// Pack Tactics ("an ally of the attacker is within 5 feet of the target"), the Sneak Attack rule's "an enemy of the target is within 5 feet of it" and `enemy.adjacent` asked every living creature, so a wolf the party sees biting the wizard with
// a second wolf the DM hid beside the wizard rolled with Advantage (two dice, `adv: ["Pack Tactics"]`, players were sent both), and with that wolf dead or gone with one die; a creature of the DM's with Sneak Attack, with an ally the DM hid
// beside the party creature it hit, dealt the extra dice and said `Sneak Attack`. Now, where the party knows of the attacker (the party's own included), a creature the party does not know of (vision.js `unknown`) is not counted: the roll or
// the damage is that of the same table with no such creature (the same dice drawn), and where it would have counted by the rules the DM alone is told (`packNote`, `sneakNote`). Where the party does not know of the attacker, the real state.
// The lent test: creature `o` counts for the roll of `a` unless the party knows of `a` and not of `o`. The party's view is worked out once for the call (`withPartyView`); a state it cannot be read from counts everyone.
// A creature that took the Hide action and makes an attack roll (#1476, T241): the roll ends its hiding (`unhide`, before the roll is recorded) and players are sent it, with its mode and its reasons, so for the roll
// the attacker is read as the party knows of it once the roll is made, without `hiding`: one the players knew of before it hid is known, and a creature the party does not know of gives its roll nothing (a second
// wolf the DM hid beside the target gave the bite of a wolf that had hidden `why: ["Pack Tactics", "attacker hidden"]`, and with that wolf dead or gone only the second). One that is unknown for another reason too
// (the DM hid it, or it is where players have not seen) stays so. The state is not changed: the party's view is asked of a copy whose attacker does not hide. `rollMode` says whose roll is being read (`rollingAs`);
// any other question put to the lent test (the Hide action's own, engine/features.js) reads the creature as it is.
let rolling = null;
const rollingAs = (e, fn) => { const before = rolling; rolling = e; try { return fn(); } finally { rolling = before; } };
// Exported for the other reads of a creature as the party knows of it but for its hiding (#1486, DEBT T253 (2), (3)): resolve.js `finishTurn` (Stealth Attack's test at the end of the turn) and world.js
// `unknownTo` (where it walks). True where the party does not know of `a` even without its hiding.
export function onceRolled(s, a) {
  if (!unknown(s, a)) return false;
  if (!a.hiding || !a.id || !Object.hasOwn(s.entities, a.id)) return true;
  const { hiding, ...bare } = a;
  return unknown({ ...s, entities: { ...s.entities, [a.id]: bare } }, bare);
}
lendCounted((s, a, o) => {
  if (!s.map || !o || !a) return true;
  return withPartyView(s, () => !unknown(s, o) || (a === rolling ? onceRolled(s, a) : unknown(s, a)));
});
const modeOf = (adv, dis) => (adv.length && !dis.length ? 'adv' : dis.length && !adv.length ? 'dis' : 'normal');
// What the roll of a creature would have been by the rules, from the Advantage and Disadvantage it had (`adv`, `dis`) and what `hidden` (rollMode) adds: its mode. With `close` (rollMode's: the creatures that
// would have given the Disadvantage of a ranged attack in close combat, `closeFoes`), that Disadvantage is counted too (#1472, T243): the mode Sneak Attack is read from. Null where nothing was left out.
export const realMode = (adv, dis, hidden, close = null) => (hidden || close?.length ? modeOf([...adv, ...(hidden?.adv ?? [])], [...dis, ...(hidden?.dis ?? []), ...(close?.length ? ['enemy within 5 ft'] : [])]) : null);
// The DM is told that an attack roll was made without the Advantage or Disadvantage creatures the party does not know of give by the rules (`rollMode`'s `hidden`), where it would have changed the roll: a `manual` for the DM alone
// (`partial`; players are sent none), no dice. `real` is the mode by the rules, `mode` and `rolls` what the roll was made with and its d20s, `total` what it came to and `against` what it was against.
// `open` (see `coverMoot`): what makes the roll worse (Disadvantage; the first d20 for the higher of two) leaves a miss a miss; what makes it better (Advantage; the first d20 for the lower of two) leaves a
// Critical Hit one; and where two dice become the first and the first is the one kept, the roll is the same. The last two are still told where the damage reads the mode (`reads`).
// `close` (#1475, T245): the creatures that would have given the Ranged Attacks in Close Combat Disadvantage (rollMode's `close`), where the roll lost that too: then `real` is the mode counting both (`realMode`'s `close`) and the one
// note tells both, where `closeNote` and this each told half of it (one said Disadvantage, the other what the rules give without it). Called with `close` only with `hidden`; a roll that lost only the close-combat Disadvantage is `closeNote`'s.
export function packNote(ev, e, t, atk, hidden, real, { mode, rolls, total, against, open = null, close = null }) {
  if (!hidden || real === mode) return;
  if (open) {
    const worse = real === 'dis' || (mode === 'adv' && real === 'normal'), better = real === 'adv' || (mode === 'dis' && real === 'normal');
    const same = real === 'normal' && rolls.length === 2 && (mode === 'adv' ? rolls[0] >= rolls[1] : rolls[0] <= rolls[1]);
    if (open.cannot || (!open.spent && ((worse && !open.landed) || (!open.reads && ((better && open.crit) || same))))) return;
  }
  const lostClose = close?.length ? close : [], who = [...new Map([...hidden.by, ...lostClose].map((o) => [o.id, o])).values()];
  const names = who.map((o) => o.name).join(' and '), why = [...hidden.adv, ...hidden.dis, ...(lostClose.length ? ['Ranged Attacks in Close Combat'] : [])].join(' and ');
  const rule = `${e.name}'s ${atk.name} against ${t.name} has ${why} by the rules, because of ${names}, which the party does not know of: ${real === 'adv' ? 'Advantage' : real === 'dis' ? 'Disadvantage' : 'a normal roll'}.`;
  const first = rolls[0], kept = mode === 'adv' ? Math.max(...rolls) : mode === 'dis' ? Math.min(...rolls) : first;
  let roll;
  if (mode === 'normal') roll = real === 'adv'
    ? `The engine rolled one d20 and the total was ${total} against ${against}; with Advantage the DM rolls a second d20 and, if it is higher than ${first}, takes it, which raises the total by the difference.`
    : `The engine rolled one d20 and the total was ${total} against ${against}; with Disadvantage the DM rolls a second d20 and, if it is lower than ${first}, takes it, which lowers the total by the difference.`;
  else if (real === 'normal') roll = `The engine rolled two d20s (${rolls.join(' and ')}) with ${mode === 'adv' ? 'Advantage' : 'Disadvantage'}, which that would have cancelled, leaving the first, ${first}: the roll came to ${total} against ${against}, and with the first d20 it comes to ${total - kept + first}.`;
  else roll = `The engine rolled ${rolls.length === 2 ? `two d20s (${rolls.join(' and ')})` : 'one d20'} and the total was ${total} against ${against}; by the rules the roll is made with ${real === 'adv' ? 'Advantage' : 'Disadvantage'}, which the DM works out from the d20s.`;
  ev.push({ type: 'manual', actor: e.id, name: [...hidden.adv, ...hidden.dis][0], partial: true, text: `${rule} ${roll} The engine rolled as if ${who.length === 1 ? 'that creature were' : 'they were'} not there, so the players learn nothing; the DM settles what the roll did.` });
}
// Sneak Attack: the creatures of the attacker's side within 5 feet of the target that can act, and of them the ones the party's view counts (the rest are `lost`). Where the party does not know of the attacker, all of them count.
export function flankers(s, e, t, others) {
  const near = others.filter((o) => o.id !== e.id && up(o) && !incapacitated(o) && hostile(o, t) && apart(s, o, t) <= 1);
  const known = near.filter((o) => countsFor(s, e, o));
  return { flank: known.length > 0, lost: known.length ? null : near.length ? near : null };
}
// The DM is told that an attack did not deal Sneak Attack damage that the rules give it, because the one that would have made it so is a creature the party does not know of (`flankers`): a `manual` for the DM alone (`partial`),
// no dice. `dice` is the Sneak Attack dice the attack would have dealt (as its feature says them, doubled on a Critical Hit).
// `cunning`: the Cunning Strike options named for the attack (#1476, T241): with no Sneak Attack the engine applied none ("No Sneak Attack, so no Cunning Strike"), and by the rules their cost comes off the dice and their effects happen.
export function sneakNote(ev, e, t, atk, lost, dice, crit, how, cunning = null) {
  const names = (lost ?? []).map((o) => o.name).join(' and ');
  const cost = (cunning ?? []).reduce((n, o) => n + o.cost, 0), m = /^(\d+)d(\d+)$/.exec(dice);
  const strikes = cunning?.length ? ` ${e.name} named Cunning Strike (${cunning.map((o) => o.name).join(', ')}), which the engine did not apply: by the rules it costs ${cost} of those dice${m ? `, so the DM rolls ${+m[1] - cost}d${m[2]}` : ''}, and the DM applies what it does.` : '';
  const because = how === 'flank' ? `${names} ${lost.length === 1 ? 'is' : 'are'} within 5 feet of ${t.name} and not Incapacitated, which the party does not know of`
    : `its attack roll is ${how === 'adv' ? 'made with Advantage' : 'not made with Disadvantage'} by the rules (see the note on the roll)`;
  ev.push({ type: 'manual', actor: e.id, name: 'Sneak Attack', partial: true, text: `${e.name}'s ${atk.name} hit ${t.name}, and by the rules it deals Sneak Attack damage (${dice}${crit ? ', doubled on a Critical Hit' : ''}) because ${because}. The engine dealt none and rolled as if ${how === 'flank' ? (lost.length === 1 ? 'that creature were' : 'they were') : 'that creature were'} not there, so the players learn nothing; the DM rolls the dice and adds them to the damage.${strikes}` });
}
// The reverse (#1472, T243, T237): the attack dealt Sneak Attack damage that the rules do not give it, because a creature the party does not know of gives its roll a Disadvantage (a ranged attack in close combat, `closeFoes`;
// `enemy.adjacent`) that was not counted, so that by the rules the roll has Disadvantage (`how` 'dis') or has neither Advantage nor an ally beside the target (`how` 'normal'). A `manual` for the DM alone (`partial`), no dice:
// the engine dealt the dice as at the same table with nobody there, so the players learn nothing. `dice` is what the feature rolled, `total` what those dice came to, `cunning` the Cunning Strike options paid from them.
export function sneakOwedNote(ev, e, t, atk, { dice, total, crit, how, cunning = null }) {
  const because = how === 'dis' ? 'its attack roll has Disadvantage by the rules (see the note on the roll)' : 'by the rules its attack roll has no Advantage (see the note on the roll) and no ally of it is within 5 feet of the target';
  const strikes = cunning?.length ? ` The Cunning Strike paid from those dice (${cunning.map((o) => o.name).join(', ')}) is not owed either; the DM undoes what it did.` : '';
  ev.push({ type: 'manual', actor: e.id, name: 'Sneak Attack', partial: true, text: `${e.name}'s ${atk.name} hit ${t.name}, and the engine dealt Sneak Attack damage (${dice}${crit ? ', doubled on a Critical Hit' : ''}, ${total} on the dice), which by the rules it does not deal: ${because}. The engine rolled as if the creature the party does not know of were not there, so the players learn nothing; the DM takes the Sneak Attack damage off.${strikes} By the rules Sneak Attack was not used this turn; the engine counts it as used, so a later hit this turn that should deal it is the DM's to settle.` });
}

// `extra` names a second hook to gather modifiers from, such as 'concentration'. The result carries
// `used`, the single-use parts the save took: the caller leaves it out of its event and passes it to useUp.
// `from` is the creature or the point the effect comes from: cover against it helps a Dexterity save.
// `about`: the conditions the save is to avoid or end, for a modifier scoped to one (Protection from Poison).
// `magic`: whether the save's source is magical (a spell, a magic item's effect): true, false (a breath, a trap, damage: known not to be), or left out (not known). Magic Resistance
// (`{ on: 'save', op: 'advantage', magic: true }`) gives Advantage only on true; on a source not known it gives none, and with `ev` the DM is told once for the action (a partial `manual` note).
// `by`: the creature that made an effect whose `from` is a point (an area's caster), so that cover from the point follows the same ruling as cover from a creature (`knownCover`; #1470, T231 (1)).
// `sleep` (#1617): a save step's `sleep` ("magic" or "spell"), when the save is against magic that puts a creature to sleep (modifiers.js: the Elf's Trance, and for "spell" Immunity to Exhaustion).
export function savingThrow(s, t, abil, dc, extra = null, from = null, dis = null, adv = null, ev = null, about = null, magic = undefined, by = null, sleep = null) {
  const sit = { target: t, ability: abil, ...(about?.length ? { conditions: about } : {}), ...(magic === undefined ? {} : { magic }), ...(sleep ? { sleep } : {}) };
  const m = modifiers(s, t, `save.${abil}`, sit, '');
  if (dis) m.disadvantage.push(dis);                       // Disadvantage from the caster's side (Heightened Spell)
  if (adv) m.advantage.push(adv);                          // Advantage on a reroll (Countercharm)
  // Cover against where the effect comes from helps a Dexterity save: read as if creatures the party does not know of were not there (#1462, `knownCover`); the DM is told below, once the save is rolled.
  const { cover, lost } = abil === 'dex' && from && !from.object ? knownCover(s, from, t, living(s), from.id ? from : by && !by.object ? by : null) : { cover: 'none', lost: null };
  m.add += COVER[cover] ?? 0;
  // Could the cover left out have changed the save (#1470, T231 (2))? Only where one of the comparisons the save turns on goes the other way with its 2: `turns(x)` is asked of every total that is compared
  // with the DC (the save itself, and whether a reroll could succeed), and a rescue die is looked at for whether another would have been rolled. A save that passes at once, or fails either way with nothing
  // spent differently, is not told of.
  let turned = false;
  const turns = (x) => { if (lost && x < dc && x + COVER.half >= dc) turned = true; };
  // `save` applies to every saving throw (Bless, Bane); `extra` names one more hook, such as 'concentration'.
  for (const hook of ['save', ...(extra ? [extra] : [])]) {
    const x = modifiers(s, t, hook, sit, '');
    m.add += x.add; m.advantage.push(...x.advantage); m.disadvantage.push(...x.disadvantage); m.dice.push(...x.dice); m.used.push(...x.used);
    m.autoFail ||= x.autoFail; m.autoSucceed ||= x.autoSucceed;
    m.unsure.push(...x.unsure);
  }
  // Magic Resistance on a save whose source the engine cannot classify: no Advantage, and the DM is told, once for each creature in an action's events.
  if (m.unsure.length && ev && !ev.some((x) => x.type === 'manual' && x.unsure === t.id)) {
    ev.push({ type: 'manual', actor: t.id, name: m.unsure[0], partial: true, unsure: t.id, text: `${t.name} has ${m.unsure[0]} (Advantage on saving throws against spells and other magical effects), and the engine cannot tell whether this ${abil.toUpperCase()} save is against one. It was rolled without the Advantage; if the source is magical, the DM has it rolled again with Advantage.` });
  }
  // A single-use modifier is spent by this save. `used` goes back to the caller, which records
  // the save and then ends what it used up (durations.useUp), so the log reads in that order.
  const used = m.used;
  if (m.autoFail) return { roll: 0, total: 0, success: false, used };
  if (m.autoSucceed) return { roll: 0, total: dc, success: true, used };
  const mode = m.advantage.length && !m.disadvantage.length ? 'adv' : m.disadvantage.length && !m.advantage.length ? 'dis' : 'normal';
  const luck = [];
  let r1 = d20(s, t, luck), r2 = mode === 'normal' ? null : d20(s, t, luck);
  const pick = () => (mode === 'adv' ? Math.max(r1, r2) : mode === 'dis' ? Math.min(r1, r2) : r1);
  let r = pick();
  const more = rollDice(s, m.dice);
  // A monster's stat block gives its save outright (`saveBonus`); anyone else adds Proficiency to the modifier for a saving throw they are proficient in.
  const base = t.saveBonus?.[abil] ?? mod(t.abil[abil]) + (t.saveProf.includes(abil) ? t.prof : 0);
  let total = r + base + m.add + more.total;
  turns(total);
  // The roller's choices about a failed save (docs/specs/prompts.md, "The question at a roll"; stage P1): Heroic Inspiration, a `reroll` feature (Indomitable adds the Fighter level;
  // Disciplined Survivor for a Focus Point) and the Bardic die it was given, each by its standing instruction. What is set to `ask` is one card (Q3): Heroic Inspiration is on the
  // first card only ("immediately after rolling"); a reroll makes a new roll, and if that still fails and something is left the card comes again without the one taken; the die is
  // added once and is the card's last word. A card let stand closes it: nothing set to `ask` is used. Then what is set to `always` acts as it always did, where it could turn the
  // failure: a `reroll` feature, then the die. Paid in the run that reads the answer; a declined question spends nothing.
  // A secret save (Q4; the DM's `save` with `secret`, read from the action that runs: this call is handed nothing of it): the first card is shown on every roll, pass or fail, with no
  // `failed`, so that it tells nothing, and it comes again after a `reroll` feature is taken, whether or not the save had failed or fails still. On a roll that had passed, Heroic
  // Inspiration rerolls its d20 as it may any die, and anything else taken is not spent.
  const secret = !!ev && !extra && RUN?.action?.type === 'save' && RUN.action.secret === true;
  let again = null, faces = d20Faces(r1, r2, r), lift = null, dieDone;
  if (ev && (total < dc || secret)) {
    const mine = reactionsOf(t, s), can = carded(s, t), spent = new Set();
    const howOf = (f) => instruction(t, mine.find((y) => y.id === f.id), s);
    const feats = () => (t.feats ?? []).filter((x) => x.reroll && (x.reroll.on ?? 'save') !== 'spellAttack' && !spent.has(x.id) && (t.uses?.[x.reroll.cost] ?? 0) > 0);
    const rerollWith = (f, pay = true) => {
      if (pay) t.uses[f.reroll.cost]--;
      spent.add(f.id);
      const one = () => f.reroll.set ?? d20(s, t, luck), n1 = one(), n2 = mode === 'normal' ? null : one(), n = mode === 'adv' ? Math.max(n1, n2) : mode === 'dis' ? Math.min(n1, n2) : n1, add = f.reroll.add ?? 0;
      again = { name: f.name, was: again ? again.n : r, ...(add ? { add } : {}), n, rolls: n2 === null ? null : [n1, n2] };
      total = n + base + m.add + more.total + add;
      faces = d20Faces(n1, n2, n);
      turns(total);
    };
    if (lost) for (const x of t.feats ?? []) if (x.reroll) turns(20 + base + m.add + more.total + (x.reroll.add ?? 0));
    for (let first = true; total < dc || secret; first = false) {
      const asks = feats().filter((f) => howOf(f) === 'ask'), dice = adders(s, t, 'save').filter((y) => adderHow(s, t, y) === 'ask');
      if (!can && (asks.length || dice.length)) { if (first && total < dc) unasked(s, t, ev, 'save', [...asks.map((f) => f.name), ...dice.map(adderName)]); if (dice.length) dieDone = false; }
      const opts = can ? [...asks.map((f) => rerollOption(t, f)), ...dice.map((y) => adderOption(t, y))] : [];
      let take = null;
      // Heroic Inspiration (#1312): the d20 rerolled at once, before Indomitable or a die added to it. The new d20 stands.
      const h = first && t.inspired ? (turns(20 + base + m.add + more.total), inspireCard(s, t, ev, { kind: 'save', r: [r1, r2], mode, total, fails: total < dc, could: 20 + base + m.add + more.total >= dc, luck, more: opts, any: secret })) : null;
      if (h?.r) { [r1, r2] = h.r; r = pick(); total = r + base + m.add + more.total; faces = d20Faces(r1, r2, r); turns(total); continue; }
      if (h?.took) take = h.took;
      else if (h?.declined || h?.stuck) { if (dice.length) dieDone = false; break; }
      else if (!opts.length) break;
      else take = rollCard(s, t, ev, { roll: 'save', rolled: again ? again.n : r, total }, opts, secret);
      const f = asks.find((y) => y.id === take);
      // A secret save that had passed (Q4): the feature taken is for a failure, so it is not paid; it leaves the card as one that was paid does, and the card comes again, so that the
      // cards a player is shown are the same whether the save had passed or failed.
      if (f) { if (total < dc) rerollWith(f); else if (f.reroll.set) rerollWith(f, false); else spent.add(f.id); continue; }      // a die set to 20 is shown either way
      if (dice.length) dieDone = total < dc && dice.some((y) => adderId(y) === take) ? take : false;      // the die, taken or let stand, is settled: `rescue` asks nothing more (on a secret save that had passed it is not rolled)
      break;
    }
    // By instruction (`always`), where the new roll could succeed. The new d20 (or two, with Advantage or Disadvantage) stands; other dice are kept.
    if (total < dc && !dieDone) {
      const f = feats().find((x) => howOf(x) === 'always' && 20 + base + m.add + more.total + (x.reroll.add ?? 0) >= dc);
      if (f) rerollWith(f);
    }
    // A die that may turn a failure (Bardic Inspiration), with `ev` to say what was spent.
    if (lost && total < dc && rescuer(s, t, 'save', dc - total) !== rescuer(s, t, 'save', dc - total - COVER.half)) turned = true;
    if (total < dc) { lift = rescue(s, t, 'save', dc - total, ev, dieDone ?? false); if (lift) { total += lift.add; turns(total); } }
  }
  const { n: rolled = r, rolls: rolledTwo = r2 === null ? null : [r1, r2], ...rerolled } = again ?? {};
  if (ev) total -= reactToRolled(s, t, { roll: 'save', total, dc, secret }, ev);      // Boon of Fate, after the roller's own choices (docs/specs/prompts.md, stage P5)
  if (lost && ev && turned) coverNote(ev, t.id, t, lost, `It adds 2 to this Dexterity saving throw: the total was ${total} against DC ${dc}, and with the cover it is ${total + COVER.half}.`);
  return { roll: rolled, total, success: total >= dc, ...(luck.length ? { luck } : {}), ...(again ? { reroll: rerolled } : {}), ...(lift ? { rescued: { name: lift.name, dice: lift.dice, add: lift.add } } : {}), dice: [...faces, ...more.dice], bonus: base + m.add, ...(cover !== 'none' && cover !== 'total' ? { cover } : {}), ...(rolledTwo === null ? {} : { rolls: rolledTwo, mode, why: mode === 'adv' ? m.advantage : m.disadvantage }), ...(more.extra.length ? { extra: more.extra } : {}), used };
}

// ---------- Legendary Resistance (docs/specs/legendary.md, Decisions 6 and 7; stage L2a) ----------
// What failing a save changes for a creature, judged without touching the state: true (it matters), false (it changes nothing) or null (the engine cannot read it).
// `site` says what the failure does: `matters: true` for a site whose failure always costs the creature something (a repeated save that would end what holds it, a
// Concentration save, a ward, a fall off a mount, the end of Relentless Rage); `unread: true` for one the engine cannot read (a called save with neither damage nor a
// condition: the DM decides what it does); otherwise `onFail`, the steps a failure runs (with `half`: a success runs them at half damage; with `margin`: how far the save missed, which a step guarded by `failedBy` / `failedByLess` is read against).
// The five rules of Decision 6: a condition it is not immune to (and has not already), the end of its Concentration, a `kill`, `teleport`, `set` or `summon` on it or a change of
// its form, damage of a type it neither resists nor is immune to (the difference between failing and succeeding: all of it where a success takes none), otherwise no;
// a `manual` step is not read, so it is not guessed. Beyond the list (the spec's "changes something for this creature"): a lasting modifier, a push, a fall, a new size,
// and the other holds the steps can put on it count as well, for a failure that leaves it so is not one that changes nothing.
const MATTERS = new Set(['kill', 'teleport', 'set', 'summon', 'polymorph', 'endConcentration', 'modifier', 'move', 'fall', 'resize', 'confuse', 'command', 'ward', 'eachTurn', 'arm', 'imbue', 'counter', 'light']);   // `counter`: its spell is lost (Counterspell); `light`: it is outlined (Faerie Fire)
export function failureMatters(s, t, site = {}) {
  if (site.matters === true) return true;
  if (site.unread === true) return null;
  const steps = site.onFail ?? [];
  let matters = false, unread = false;
  const m = modifiers(s, t, 'damage.taken', { target: t });
  const has = (list, own, k) => list === true || list.includes(k) || (own ?? []).includes(k);
  // A step directly under the failure with a margin guard (`failedBy` / `failedByLess`, #1605) is read as `exec` (effects.js) reads it: with `site.margin`, the save's DC less its total (`Infinity` for a save no die was rolled for), it counts only if
  // the failure reaches it, so a Poisoned that matters only for a failure by 5 or more does not make a failure by 4 matter (DEBT T349). Without a margin (a site that has none to give) it is read as always run, the safe side. A guard deeper down
  // is a nested save's own, with a margin of its own, and is read as always run too.
  const reached = (st) => typeof site.margin !== 'number' || ((st.failedBy === undefined || site.margin >= st.failedBy) && (st.failedByLess === undefined || site.margin < st.failedByLess));
  walkSteps(steps.filter(reached), (st) => {
    const kind = STEPS.find((k) => k in st);
    if (kind === 'manual') unread = true;
    else if (kind === 'condition') { if (!immuneTo(s, t, st.condition) && !t.cond?.[st.condition]) matters = true; }
    else if (kind === 'damage') {
      if (st.type === 'chosen' || !DAMAGE_TYPES.includes(st.type)) unread = true;      // a type its caster picks, or none: not guessed
      else if (!has(m.resist, t.resist, st.type) && !has(m.immune, t.immune, st.type)) matters = true;
    } else if (MATTERS.has(kind)) matters = true;
  });
  return matters ? true : unread ? null : false;
}

// A creature that fails a saving throw may spend a use of its Legendary Resistance to succeed instead (SRD "Legendary Resistance"). Called at every save whose outcome is final,
// after every reroll and rescue, so it is the last word on a save. `sv` is the save as `savingThrow` returned it; `site` says what failing does (`failureMatters`); `evt` is the
// `save` event already pushed for it, if any. Returns true when it was spent: `sv` (and `evt`) then say `success: true, resisted: true` with the roll kept, the creature's
// `resisted` count is one up, and the caller goes on with the success.
// Off (the table setting `legendaryResistance` is `false`; absent means on) it returns at once and changes nothing. The instruction is the creature's own (`reactionsOf`): `always`, `never`, or `matters`
// (the default); `ask`, and a `matters` failure the engine cannot read, stop the action and ask the creature's controller (`askDM`, stage L2b); where the action cannot stop (no copy was
// taken) the failure applies and the DM is told with a `manual` note that a use is left (Decision 7).
// A legendary creature on the party's side (a homebrew ally) is no exception: its instruction is its controller's, set with `reactions` as for any creature, and
// `matters` is its default too (Decision 6). Its player is asked, as the DM is for a monster (`askDM`).
export function resistFailure(s, t, sv, site, ev, evt = null) {
  if (s.settings?.legendaryResistance === false) return false;
  if (sv.success || !t?.legendary?.resistance || t.dead || resistLeft(t) < 1) return false;
  const r = reactionsOf(t).find((x) => x.id === RESISTANCE), how = r ? instruction(t, r, s) : 'matters';
  if (how === 'never') return false;
  let spend = how === 'always', stopped = false;
  if (how === 'matters') {
    // The save's margin, for a guarded step (`failedBy`): its DC less its total, or without end for a save no die was rolled for (an automatic failure), as effects.js `marginOf` has it. A site that says its own margin keeps it.
    const dc = evt?.dc, margin = site.margin ?? (sv.roll === 0 ? Infinity : typeof dc === 'number' && typeof sv.total === 'number' ? dc - sv.total : undefined);
    const w = failureMatters(s, t, margin === undefined ? site : { ...site, margin });
    if (w === false) return false;
    spend = w === true;
    stopped = w === null;
  }
  // `ask`, and a `matters` failure the engine cannot read: stop and ask the creature's controller (askDM). The answer comes back on the re-run (`react` with
  // `take: 'legendary-resistance'` spends, `null` lets the failure stand); the dice up to here are the same. Where the action cannot stop, `answer` is null and the note below stands.
  let answered = false;
  if (!spend && (how === 'ask' || stopped)) {
    const a = askDM(s, t, { trigger: 'save', total: sv.total, left: resistLeft(t), ...(typeof evt?.dc === 'number' ? { dc: evt.dc } : {}) }, [{ reaction: RESISTANCE, name: 'Legendary Resistance' }]);
    if (a) { answered = true; spend = a.take === RESISTANCE; }
  }
  if (!spend) {
    if (answered) return false;                      // the DM declined: the failure applies, and nothing more is said
    const left = resistLeft(t);
    ev?.push({ type: 'manual', actor: t.id, name: 'Legendary Resistance', partial: true, text: `${t.name} failed the saving throw and has ${left} use${left === 1 ? '' : 's'} of Legendary Resistance left. The DM decides whether it spends one to succeed instead; the engine has applied the failure.` });
    return false;
  }
  const lg = (t.legend ??= { acts: 0, resisted: 0, again: {}, lair: false, show: false });
  lg.resisted = (lg.resisted ?? 0) + 1;
  sv.success = true; sv.resisted = true;
  if (evt) { evt.success = true; evt.resisted = true; }
  return true;
}

// Of several abilities a creature may save with, the one it has the best chance with (the SRD lets the target of a Grapple or a
// Shove "choose which" of Strength or Dexterity, and the engine chooses for it; docs/specs/grapple-shove.md, Decision 1). Judged as
// savingThrow() judges a save, without rolling: an automatic success first (never an automatic failure when another ability has
// none), then Advantage over neither over Disadvantage, then the higher bonus, then the first listed. `from` is where the effect
// comes from, for cover on a Dexterity save.
export function bestSave(s, t, abils, from = null, about = null, ev = null) {
  let best = null, hid = null;
  const better = (a, b) => !b || a[0] > b[0] || (a[0] === b[0] && (a[1] > b[1] || (a[1] === b[1] && a[2] > b[2])));
  for (const abil of abils) {
    const sit = { target: t, ability: abil, ...(about?.length ? { conditions: about } : {}) };
    const m = modifiers(s, t, `save.${abil}`, sit, ''), x = modifiers(s, t, 'save', sit, '');
    const { cover, lost } = abil === 'dex' && from && !from.object ? knownCover(s, from, t, living(s), from.id ? from : null) : { cover: 'none', lost: null };      // as `savingThrow` reads it (#1462)
    const fail = m.autoFail || x.autoFail, win = m.autoSucceed || x.autoSucceed;
    const adv = m.advantage.length + x.advantage.length > 0, dis = m.disadvantage.length + x.disadvantage.length > 0;
    const base = t.saveBonus?.[abil] ?? mod(t.abil[abil]) + (t.saveProf.includes(abil) ? t.prof : 0);
    const rank = [fail ? 0 : win ? 2 : 1, adv && !dis ? 2 : dis && !adv ? 0 : 1, base + m.add + x.add + (COVER[cover] ?? 0)];
    if (lost) hid = { abil, lost, rank: [rank[0], rank[1], rank[2] + COVER.half] };
    if (better(rank, best?.rank)) best = { abil, rank };
  }
  // The choice was made without the cover a creature the party does not know of gives: where that cover would have made it Dexterity, the DM is told (`savingThrow` tells of a Dexterity save itself).
  if (hid && ev && best.abil !== hid.abil && better(hid.rank, best.rank)) coverNote(ev, t.id, t, hid.lost, `It adds 2 to a Dexterity saving throw, which would have made Dexterity the better save for ${t.name}; the engine chose ${best.abil.toUpperCase()}.`);
  return best.abil;
}

// ---------- ability checks ----------
// What a creature adds to a d20 for a check: its ability modifier, its Proficiency Bonus if it
// is proficient in the skill or with the tool (twice for Expertise), or a monster's listed bonus.
// `lent`: the proficiencies a lasting effect gives for a time (`modifiers(...).lent`, addition C of docs/specs/homebrew-subclasses.md). One lends the Proficiency Bonus once, to a
// skill or tool the creature is not proficient in; a skill or tool it has already (Expertise too) takes nothing more, and a monster's listed bonus stands as it is.
export function checkBonus(e, { ability, skill, tool }, lent = []) {
  if (skill && e.skillBonus?.[skill] !== undefined) return e.skillBonus[skill];
  let b = mod(e.abil[ability ?? SKILLS[skill]] ?? 10);
  const own = skill && e.skills?.includes(skill);
  if (own || (skill && lent.some((x) => x.skill === skill))) b += e.prof * (own && e.expertise?.includes(skill) ? 2 : 1);
  else if (tool && (e.tools?.includes(tool) || lent.some((x) => x.tool === tool))) b += e.prof;
  return b;
}
// Can `t` see `e` for a reaction whose trigger says "that you can see" (Counterspell: "when you see a creature ... casting a
// spell"; Hellish Rebuke: "a creature that you can see"; Uncanny Dodge: "an attacker that you can see"; the Opportunity
// Attack: "a creature that you can see leaves your reach", SRD 2093-2094)? Its senses must find it (`canSee`), and a
// party creature never sees a creature the party does not know of: one the DM has hidden, one hiding, one in a place not
// yet revealed, or under `los`/`light` one nobody in the party sees (vision.js `unknown`; fix round 1 of #373, M1). A
// creature is never asked, and never reacts, against what its side does not know is there.
export const seesFor = (s, t, e) => !!e && !e.object && canSee(s, t, e) !== 'no' && !(t.side === 'party' && unknown(s, e));
// Does master (or watcher) `m` know of `o`, as casting.js and companions.js ask it: not hidden from it, and for the party not a creature the DM hid or one the party has no way to know of. (world.js lends it on.)
export const knownTo = (s, m, o) => !hiddenFrom(o, m) && !(m.side === 'party' && (o.hidden || unknown(s, o)));

// ---------- another creature's roll (docs/specs/prompts.md, "Another creature's roll"; stage P5, #2347) ----------
// `e` made a roll (`o`: { roll: 'attack', target, total, ac, name }, { roll: 'check' | 'save', total, dc?, secret? } (`ac` or `dc` is what `total` had to reach) or { roll: 'damage', total, target? }). Each other creature with a `rolled` reaction that answers it is asked, one at a time,
// in turn order starting after the roller (outside a fight, by id). Returns what was taken off the roll.
//   - `when: 'success'` (Cutting Words): only a foe's roll that succeeds is asked about (Q7); used on an ally's roll it is the DM's by hand, and nothing is said. A secret roll
//     is never asked about, as the question would tell that it had passed. `when: 'either'` (Boon of Fate): any D20 Test, its holder's own too, passed or not, and the holder chooses
//     with the option's `mode` to add the dice or take them off.
//   - Whether a question is asked never hangs on anything hidden: a roller its party does not know of asks nobody (`seesFor`, `knownTo`), and so does a target it does
//     not know of (`knownTo`); for a reaction with no sight rule the DM alone is told with a `manual` event.
//   - Whether a roll succeeds is judged with what has been added or taken off so far, so once it no longer does nobody else is asked to take from it.
//   - The question tells its player nothing the roll's own event would not: the total and the Armor Class only where the attack is at a creature of that player's.
//   - The die is rolled after the choice; the Reaction and the use are spent in the run that reads the answer, so a declined or lapsed question spends nothing.
const ROLLED_WORDS = { attack: 'attack roll', check: 'ability check', save: 'saving throw', damage: 'damage roll' };
const rolledDie = (t, x) => (typeof x.dice === 'string' ? x.dice : t.feats?.find((f) => f.id === x.dice?.die)?.action?.effects?.find((st) => typeof st.modifier?.value === 'string')?.modifier.value ?? null);
function askOrder(s, e) {
  const all = living(s).filter((t) => t !== e && !t.object), ord = inFight(s) ? s.encounter.order.map((o) => o.id) : [];
  const at = ord.indexOf(e.id), turn = (t) => { const i = ord.indexOf(t.id); return i < 0 ? ord.length : (i - at - 1 + ord.length) % ord.length; };
  return [...all.sort((a, b) => turn(a) - turn(b) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)), e];      // the roller last: only a reaction to either outcome answers its own roll
}
export function reactToRolled(s, e, o, ev) {
  if (RUN?.trial) return 0;                 // a trial run on a copy (resolve.js `previewStrike`) asks nobody
  let off = 0;
  for (const t of askOrder(s, e)) {
    for (const r of reactionsOf(t, s)) {
      if (r.on !== 'rolled') continue;
      const x = r.reaction, w = instruction(t, r, s);
      if (w === 'never' || !x.of.includes(o.roll) || (o.roll === 'damage' && w !== 'askDamage')) continue;
      const either = x.when === 'either', need = o.roll === 'attack' ? o.ac : o.dc;
      // A foe's roll that succeeds (Q7), or its damage roll while there is damage left to take off.
      if (!either && (!hostile(t, e) || (o.roll === 'damage' ? o.total - off <= 0 : need === undefined || o.total - off < need))) continue;
      if (t.dead || !(t.hp > 0) || incapacitated(t)) continue;
      if (!x.free && !canReact(t)) continue;
      if (x.cost && !((t.uses?.[x.cost] ?? 0) > 0)) continue;
      const die = rolledDie(t, x);
      if (!die || !t.pos || !e.pos || apart(s, t, e) * FT > x.within) continue;
      const unseen = t !== e && (x.sees ? !seesFor(s, t, e) : !knownTo(s, t, e)), blind = t !== e && t.side === 'party' && !!o.target && !knownTo(s, t, o.target);
      if (unseen || blind) {
        if (!x.sees) ev.push({ type: 'manual', actor: t.id, name: r.name, partial: true, text: `${e.name}${unseen ? `, which ${t.name}'s party does not know of,` : ''} made ${o.roll === 'attack' ? 'an' : 'a'} ${ROLLED_WORDS[o.roll]}${blind ? ` against ${o.target.name}, which the party does not know of,` : ''} within ${x.within} feet of ${t.name}, who has ${r.name}. Nobody was asked, so the players learn nothing; the DM decides whether it is used.` });
        continue;
      }
      // Nobody is asked about a roll their player is not sent: another creature's secret roll (a party member's secret save too), and a check of a creature that is not the party's, of
      // which players are told only an escape from a grapple (`sent`; view-events.js). The DM alone is told.
      if (t !== e && (o.secret || (o.roll === 'check' && e.side !== 'party' && !o.sent))) {
        ev.push({ type: 'manual', actor: t.id, name: r.name, partial: true, text: `${e.name} made ${o.roll === 'attack' ? 'an' : 'a'} ${ROLLED_WORDS[o.roll]} that ${r.name} could answer, one ${t.name}'s player is not shown. Nobody was asked; the DM decides whether it is used.` });
        continue;
      }
      const cost = `${x.free ? '' : 'your Reaction'}${x.cost ? `${x.free ? '' : ' and '}1 of ${t.uses[x.cost]} uses` : ''}`;
      const own = t === e, mine = !own && !!o.target && !!ownerOf(s, t) && ownerOf(s, o.target) === ownerOf(s, t);
      const q = { trigger: 'rolled', by: e.id, roll: o.roll, ...(o.target && (own ? knownTo(s, t, o.target) : true) ? { target: o.target.id } : {}), ...(o.name && o.roll === 'attack' ? { attack: o.name } : {}), ...(mine ? { total: o.total - off, ac: o.ac } : own && !o.secret ? { total: o.total - off } : {}) };
      const option = either ? { reaction: r.id, name: `${r.name}: ${die} on the roll, added or taken off${cost ? `: spends ${cost}` : ''}`, modes: [{ id: 'bonus', name: `Add ${die}` }, { id: 'penalty', name: `Take off ${die}` }] }
        : { reaction: r.id, name: `Take ${die} off the roll with ${r.name}${cost ? `: spends ${cost}` : ''}` };
      const a = notAsked(s, t, 'rolled') ? null : ask(s, t, q, [option]);
      if (a === null) { tellDM(t, r, `${e.name} made ${o.roll === 'attack' ? 'an' : 'a'} ${ROLLED_WORDS[o.roll]} that ${r.name} could answer.`, ev); continue; }
      if (a.take !== r.id || (either && !a.mode)) continue;
      if (!x.free) t.reactionUsed = true;
      if (x.cost) t.uses[x.cost]--;
      const rr = roll(s, die), n = Math.max(0, rr.total), add = either && a.mode === 'bonus';
      off += add ? -n : n;
      ev.push({ type: 'reaction', id: t.id, reaction: r.id, name: r.name, trigger: 'rolled', against: e.id, amount: n, ...(either ? { mode: a.mode } : {}), dice: rr.dice, bonus: rr.bonus, by: t.id });
    }
  }
  return off;
}

// `dimToo` also works out the total with Disadvantage for Dim Light from the same dice, as `dimTotal`
// (Search uses it for what it can see only dimly); it is not part of what is shown.
// `what.escape`: a check made to escape a grapple (the tag `check.escape`). `dis` adds reasons for Disadvantage that are not modifiers.
export const checkSit = (e, what, ability, proficient) => ({ target: e, ability, proficient, escape: what.escape === true, ...(what.skill ? { skill: what.skill } : {}), ...(what.tool ? { tool: what.tool } : {}) });
// `offer`, if given as `{ ev, dc, secret? }` (`secret`: the player is not told the DC or the result, so the offer is made on every roll), lets a creature with Heroic Inspiration reroll a failed check's d20 (#1312; `inspireReroll`): its caller passes the events and the DC it judges the total by.
// Without it no offer is made (the roll stands and the DM rerolls by hand). For a check also worked out for Dim Light (`dimToo`: Search) the new d20 stands in both totals; the question names only the dice of the normal total, so it tells nothing of Dim Light.
// A check with a find pair that is otherwise plain (#1371) offers the second d20 of the pair too (`inspireReroll`, `pair`): it is one of the check's own two dice, so its new roll stands wherever that die counts (the mark's
// total, and the Dim Light total, which is never shown), and the check's own `roll` and `total` do not change by it. The offer hangs on the mark being held, as `find` does, never on where the marked creature is.
// `what.find: true` (#1358; Search): the check is made to find creatures. One creature may be sought with Advantage the rest of the check does not have (Hunter's Mark: `scope: { find: true }`, modifiers.js `finds`), and it
// is not rolled again for it: the pair of d20s is the check's own, the first counting for everything else and, for a marked creature, the higher of the two (the first alone if the check has Disadvantage, which the Advantage
// cancels; in Dim Light too, whose Disadvantage it cancels). The answer then has `find: { ids, why, mode: 'adv' | 'normal', roll, total, dimTotal, rolls? }`: `ids` and `dimTotal` are the caller's to use and take off, the rest
// is for the event. It is there whenever the searcher holds such a mark, whatever has become of the marked creature, and the second d20 is one the check rolls with or without the mark (Dim Light's, or its own Advantage or
// Disadvantage), so neither the dice used nor what is shown tells where the marked creature is.
// What a check is called in the question put to an outside roller ("Sleight of Hand check", "Strength check").
const ABIL_WORDS = { str: 'Strength', dex: 'Dexterity', con: 'Constitution', int: 'Intelligence', wis: 'Wisdom', cha: 'Charisma' };
const SKILL_WORDS = (id) => String(id).split('-').map((w) => (w === 'of' ? w : w.charAt(0).toUpperCase() + w.slice(1))).join(' ');
export function abilityCheck(s, e, what, dimToo = false, dis = [], adv = [], offer = null) {
  const ability = what.ability ?? SKILLS[what.skill];
  // Whether the check uses one of its skill or tool proficiencies (Reliable Talent); a monster's listed skill bonus counts as one.
  const proficient = !!((what.skill && (e.skills?.includes(what.skill) || e.skillBonus?.[what.skill] !== undefined)) || (what.tool && e.tools?.includes(what.tool)));
  const m = modifiers(s, e, 'check', checkSit(e, what, ability, proficient), ''), bonus = checkBonus(e, what, m.lent) + m.add;
  if (dis.length) m.disadvantage = [...m.disadvantage, ...dis];
  if (adv.length) m.advantage = [...m.advantage, ...adv];
  if (m.autoFail) return { roll: 0, total: 0, bonus };
  // SRD Tool Proficiency: proficient with the tool and in the skill used with it gives Advantage too.
  const lends = (k, v) => m.lent.some((x) => x[k] === v);      // a proficiency lent for a time counts as one (addition C of docs/specs/homebrew-subclasses.md)
  if (what.tool && what.skill && (e.tools?.includes(what.tool) || lends('tool', what.tool)) && (e.skills?.includes(what.skill) || lends('skill', what.skill))) m.advantage = [...m.advantage, 'tool and skill'];
  const mode = m.advantage.length && !m.disadvantage.length ? 'adv' : m.disadvantage.length && !m.advantage.length ? 'dis' : 'normal';
  const dimMode = !dimToo ? 'normal' : m.advantage.length ? 'normal' : 'dis';
  const marks = what.find === true ? finds(s, e, checkSit(e, what, ability, proficient)) : [], findMode = marks.length && !m.disadvantage.length ? 'adv' : 'normal';
  // Reliable Talent: each d20 under its `floor` counts as it.
  const luck = [], lift = (d) => (d !== null && m.floor !== null ? Math.max(d, m.floor) : d);
  // Outside dice (docs/specs/outside-dice.md, Decision 5; stage O1a): a check with an event of its own (`offer`) is put to a roller who rolls checks outside, in its own action. The second d20
  // is asked for only where the check itself has Advantage or Disadvantage: one thrown for Dim Light (Search) or for a marked creature is never shown to the player, and asking for it would
  // tell them the light counts against them or that the mark is read, so it stays the game's (`kept`). The question holds no DC.
  let raw1, raw2, more;
  const [, outside] = rollFor(s, e, 'check', { label: `${what.skill ? SKILL_WORDS(what.skill) : ABIL_WORDS[ability] ?? 'Ability'} check`, ev: offer?.ev ?? null, keep: mode === 'adv' ? 'high' : mode === 'dis' ? 'low' : null, bonus }, () => {
    luck.length = 0;
    raw1 = d20(s, e, luck);
    raw2 = mode === 'normal' && dimMode === 'normal' && findMode === 'normal' ? null : mode === 'normal' ? tagged({ kept: true }, () => d20(s, e, luck)) : d20(s, e, luck);
    more = rollDice(s, m.dice);
  });
  let r1 = lift(raw1), r2 = lift(raw2);
  const floored = m.floor !== null && (raw1 < m.floor || (raw2 !== null && raw2 < m.floor));
  const pickOf = (md) => (md === 'adv' ? Math.max(r1, r2) : md === 'dis' ? Math.min(r1, r2) : r1);
  let r = pickOf(mode);
  // Heroic Inspiration (#1312): a failed check's d20 rerolled at once, before a die is added to it. The new d20 stands (Reliable Talent still lifts it).
  if (offer?.ev && (offer.secret || r + bonus + more.total < offer.dc) && e.inspired) {
    const pair = mode === 'normal' && findMode === 'adv' ? { why: [...new Set(marks.map((x) => x.name))] } : null;
    const h = inspireReroll(s, e, offer.ev, { kind: 'check', r: [r1, mode === 'normal' && !pair ? null : r2], mode, total: r + bonus + more.total, fails: true, could: 20 + bonus + more.total >= offer.dc, luck, any: offer.secret === true, pair });
    if (h) { if (h.die === 0) { raw1 = h.now; r1 = lift(raw1); } else { raw2 = h.now; r2 = lift(raw2); } r = pickOf(mode); }
  }
  // A die added once the roll is seen (stage P4): the Bardic die, Tactical Mind, Peerless Skill, Dark One's Own Luck. It goes into every total the check is read by.
  const added = offer?.ev ? checkDie(s, e, offer, r, r + bonus + more.total) : null, plus = added?.add ?? 0;
  if (added?.set) { raw1 = r1 = r = added.set; if (raw2 !== null) raw2 = r2 = added.set; }      // Stroke of Luck: the roll is a 20
  if (m.used.length) useUp(s, [], m.used);
  // A reaction to this roll (docs/specs/prompts.md, stage P5: Cutting Words, Boon of Fate), after the roller's own choices. `less` is what comes off the total (below 0: added).
  const less = offer?.ev ? reactToRolled(s, e, { roll: 'check', total: r + bonus + more.total + plus, ...(Number.isInteger(offer.dc) ? { dc: offer.dc } : {}), secret: offer.secret === true || offer.hiddenDc === true, sent: what.escape === true }, offer.ev) : 0;
  // The dice are the faces rolled; `roll` is the d20 as it counts, and `floor.was` what it showed.
  const shown = pickOf(mode) === r1 ? raw1 : raw2;
  return { roll: r, total: r + bonus + more.total + plus - less, bonus, ...(added?.name ? { rescued: { name: added.name, dice: added.dice, add: added.add } } : {}), ...(luck.length ? { luck } : {}), dice: [...d20Faces(raw1, mode === 'normal' ? null : raw2, shown), ...more.dice], ...(floored ? { floor: { name: m.floorBy, value: m.floor, was: shown } } : {}), ...(mode === 'normal' ? {} : { rolls: [r1, r2], mode, why: mode === 'adv' ? m.advantage : m.disadvantage }), ...(more.extra.length ? { extra: more.extra } : {}), ...outside,
    ...(dimToo ? { dimTotal: pickOf(dimMode) + bonus + more.total + plus - less } : {}),
    ...(marks.length ? { find: { ids: marks.map((x) => x.id), why: [...new Set(marks.map((x) => x.name))], mode: findMode, roll: pickOf(findMode), total: pickOf(findMode) + bonus + more.total + plus - less, dimTotal: r1 + bonus + more.total + plus - less, ...(findMode === 'adv' ? { rolls: [r1, r2] } : {}) } } : {}) };
}
// What finishing a Short Rest gives back by itself (engine/rests.js `shortRest`, and Prayer of Healing below): features and Pact Magic. Hit Point Dice are spent apart.
export function shortRestBenefits(s, e, ev) {
  for (const f of e.feats ?? []) {
    if (f.relentless) delete e.uses[f.id];                              // Relentless Rage's DC is 10 again
    if (!f.uses) continue;
    if (f.uses.recharge === 'short') e.uses[f.id] = f.uses.max;
    else if (f.uses.short) e.uses[f.id] = Math.min(f.uses.max, (e.uses[f.id] ?? 0) + f.uses.short);
  }
  if (e.features?.secondWind && !e.feats) e.uses.secondWind = Math.min(e.features.secondWind, (e.uses.secondWind ?? 0) + 1);   // SRD: one use back
  if (e.pact) e.slots = { ...e.slotsMax };
  // Tireless: Exhaustion, if any, decreases by 1.
  const ex = e.cond.exhaustion;
  if (ex && (e.feats ?? []).some((f) => f.restExhaustion === 'short')) {
    if ((ex.level ?? 1) > 1) { ex.level = (ex.level ?? 1) - 1; ev.push({ type: 'cond', id: e.id, cond: 'exhaustion', level: ex.level }); }
    else { delete e.cond.exhaustion; ev.push({ type: 'condEnd', id: e.id, cond: 'exhaustion' }); }
  }
}

// A spell that gives the benefits of a Short Rest (`rest: 'short'` on a heal step, #2295: Prayer of Healing), and can't work on the creature again until it finishes a Long Rest
// (`e.prayed`, cleared by engine/rests.js). Out of a fight the creature joins the open Short Rest, so that it spends its Hit Point Dice one at a time (`spendHitDie`).
export function restedBySpell(s, e, name, ev) {
  e.prayed = true;
  if (e.hp <= 0) return;
  shortRestBenefits(s, e, ev);
  ev.push({ type: 'note', id: e.id, text: `${e.name} gains the benefits of a Short Rest` });
  // The party's alone: the open rest is sent to players, so another side's creature in it (even with its id left out) would tell them of one they may not know of. Its Hit Point Dice are the DM's.
  if (!s.encounter && e.side === 'party') {
    s.restOpen = { ids: [...new Set([...(s.restOpen?.ids ?? []), e.id])] };
    if (e.kind === 'pc' && e.sheet && spellWindow(e.sheet, 'short')) e.respell = { after: 'short', used: {} };
  }
  const own = (e.feats ?? []).filter((f) => (f.recover || f.restore) && (e.uses?.[f.id] ?? 0) > 0).map((f) => f.name);
  const dice = (s.encounter || e.side !== 'party') && (e.hd ?? 0) > 0 ? [`its Hit Point Dice${s.encounter ? ' (none can be spent in a fight)' : ''}`] : [];
  if (own.length || dice.length) ev.push({ type: 'manual', actor: e.id, name, partial: true, text: `${name}: the engine leaves to the DM ${[...own, ...dice].join(' and ')} for ${e.name}.` });
}

// A passive score: 10 plus the bonus, 5 more with Advantage, 5 less with Disadvantage.
// Dice from modifiers (Guidance) are not rolled for a passive score: it is not a roll.
// `dis` adds reasons for Disadvantage that are not modifiers, such as Dim Light.
export function passive(s, e, skill, dis = []) {
  const proficient = !!(e.skills?.includes(skill) || e.skillBonus?.[skill] !== undefined);      // as `abilityCheck` judges it (engine/features.js)
  const m = modifiers(s, e, 'check', { target: e, skill, ability: SKILLS[skill], proficient, passive: true }, '');      // `passive`: not a D20 Test (a `d20` modifier is not added)
  m.disadvantage = [...m.disadvantage, ...dis];
  return 10 + checkBonus(e, { skill }, m.lent) + m.add + (m.advantage.length && !m.disadvantage.length ? 5 : 0) - (m.disadvantage.length && !m.advantage.length ? 5 : 0);
}
// At the start of its turn a creature rolls for each spent action with a recharge.
export function recharge(s, e, ev) {
  for (const def of e.actions ?? []) {
    if (!def.recharge || !e.spent?.[def.id]) continue;
    const d = die(s, 6), ready = d >= def.recharge[0];
    if (ready) delete e.spent[def.id];
    ev.push({ type: 'recharge', id: e.id, action: def.id, name: def.name, roll: d, ready, dice: [{ sides: 6, value: d }], bonus: 0 });
  }
}

// Something with no duration of its own whose steps end at a turn boundary ("Blinded until the
// end of the mephit's next turn", Ray of Frost's slowing) needs an effect to hang that on: one
// `bound` to its parts, which ends when they do. Null if no step has an `ends`.
export function boundEffect(s, name, source, steps, spell = null) {
  let timed = false;
  walkSteps(steps, (st) => { if (st.command !== undefined) timed = true; if (st.modifier?.fades === 'longRest') timed = true; if (st.ends && (st.ends.on === 'turnStart' || st.ends.on === 'turnEnd' || st.ends.on === 'save' || st.ends.on === 'damaged')) timed = true; });
  if (!timed) return null;
  const fx = startEffect(s, { name, spell, source, conc: false, duration: 'special' });
  fx.bound = true;
  return fx;
}
// After the steps ran: a bound effect that put nothing on anyone is dropped unannounced; one that
// did is announced with what it holds.
export function settle(s, ev, fx, targets) {
  if (!fx.parts.length) { s.effects = effectsOf(s).filter((x) => x !== fx); return; }
  ev.push({ type: 'effectStart', fx: fx.id, name: fx.name, source: fx.source, conc: false, lasts: 'until its parts end', targets: [...new Set(fx.parts.map((p) => p.target))] });
  void targets;
}

