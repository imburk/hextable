// Reactions (docs/specs/rules-expansion.md, Decision 4: stage A, standing instructions; stage B,
// prompts).
//
// A creature has one Reaction a round: spent when it is used, back at the start of its own turn
// (engine/resolve.js, advanceTurn), and not usable while it is Incapacitated or down. What it can react
// with is worked out here from its record: the Opportunity Attack (any creature with a melee
// attack), spells whose data has a `reaction` trigger, built features that grant one, and a pack
// monster's traits that carry one (Parry).
//
// Each reaction carries a standing instruction, set in advance by whoever controls the creature
// (the `reactions` action) and kept on the creature as `reactions`: { [reaction id]: when }. The
// engine reads it at the trigger. `always`, `never` and `miss` resolve inside the action that set
// the trigger off. `ask` stops that action for a creature a player controls: the engine keeps it
// waiting in the game state (`pending`), tells that player (view.js, viewPrompt), and carries on
// when the player or the DM answers with the `react` action (engine.js, the react handler). For one of the DM's own
// creatures `ask` hands the moment to the DM with a `manual` event and nothing waits, so monster
// turns and the AI never stop on themselves. The one exception is a party character nobody has claimed (#1635, `heroOfNobody`): the question is put to the
// DM as a claimed hero's is put to its player (not while a stand-in plays it), and only where the DM set `ask`: its defaults do not change. An instruction is private to the creature's
// controller and the DM (view.js strips it from what everyone else is sent).
//
// Triggers (REACTION_TRIGGERS in content/schema.js):
//   leave    a creature it can see leaves its reach (the Opportunity Attack; built in, no data)
//   hit      it is hit by an attack roll (Shield, Uncanny Dodge, Deflect Attacks, Parry)
//   cast     it sees a hostile creature within the spell's range casting a spell (Counterspell)
//   damaged  it takes damage from a hostile creature it can see within the spell's range (Hellish Rebuke)
//   saveFailed  it or an ally within range fails a save against an effect that would apply one of
//            some conditions (Countercharm: rolled again with Advantage; by instruction only)
//   attacks  a hostile creature under a lasting effect the holder's feature made makes an attack (#537, addition I of docs/specs/homebrew-subclasses.md:
//            `reaction: { on: 'attacks', of, attack: 'melee' }`, Soul of Vengeance); one melee weapon attack against it, before its roll (engine/attacks.js, `reactToAttacker`)
//            Since docs/specs/species.md, S10: a feature's `reaction: { on: 'damaged', cut }` reduces any damage its creature takes (Stone's Endurance), and
//            `{ on: 'damaged', within, effects }` runs steps on the creature that dealt it, within so many feet (Storm's Thunder); each spends a use of its feature.
//   damagingHit  not a Reaction: its creature hits with an attack roll and deals damage, and a feature's rider goes with it (species.md, S9: `action.after:
//            'damagingHit'`, the Giant Ancestry boons); a choice made in advance (`always` or `never`), spending a use each time, as often as uses allow.
//   rolled   a creature within range makes a roll of the kinds its feature names (Cutting Words, Boon of Fate; docs/specs/prompts.md, stage P5; engine/resolve.js `reactToRolled`)
//   familiarDamaged  its familiar takes damage (Investment of the Chain Master: Resistance to it; #464, from `invest.ward`)
// Shield's "targeted by Magic Missile" is the spell's `blocks` list, checked when a spell is cast.
// Pure: no I/O, no randomness here.
import { CONTENT, SPELLS } from './content/index.js';
import { handsFull, isUnarmed, steadiest } from './weapons.js';
import { incapacitated, modifiers } from './modifiers.js';
import { SIZES } from './content/schema.js';
import { diceAskedOf, heroOfNobody, outsideRule, ownerOf, resistLeft, RUN, steering } from './engine/shared.js';
import { mayAskHit } from './hitchoices.js';
import { mayAskLight } from './zones.js';

export const OPPORTUNITY = 'opportunity-attack';
// The answer to an Opportunity Attack prompt that Grapples with the Unarmed Strike instead of making its damage (stage G6 of
// docs/specs/grapple-shove.md, Decision 10). Only an answer, like OPPORTUNITY_RIDER (engine/movement.js): there is no standing
// instruction for it, so it is offered only to a creature whose instruction for the Opportunity Attack is `ask`.
export const OPPORTUNITY_GRAPPLE = 'opportunity-attack-grapple';
// What an instruction can say. `miss`: only when the reaction would turn the hit into a miss
// (for one that adds to Armor Class). `ask`: a player is asked in the moment; for the DM's own
// creatures the DM is told and decides by hand.
export const WHEN = {
  always: 'Always', never: 'Never', miss: 'Only if it turns the hit into a miss', ask: 'Ask',
  // A reaction spell set off by a cast (Counterspell): taken against a spell of level 1 or higher, never against a cantrip (#1594, DEBT T295 (2)).
  leveled: 'Spells of level 1 or higher',
  // A reaction to another creature's roll (Cutting Words, docs/specs/prompts.md, Q7): asked at damage rolls too, which `ask` leaves out.
  askDamage: 'Ask, at damage rolls too',
  // Legendary Resistance (docs/specs/legendary.md, Decision 6): spent by itself only when failing the save would change something for its creature.
  matters: 'Only if the failure matters',
};
// The instruction for Legendary Resistance is kept in `e.reactions` under this id, as any other (engine/rolls.js, resistFailure, reads it).
export const RESISTANCE = 'legendary-resistance';
// Heroic Inspiration spent to reroll a d20 of a D20 Test (docs/specs/rules-expansion.md, build note #1312; engine/rolls.js, `inspireReroll`). Kept in `e.reactions` as any other
// instruction. It uses no Reaction. Listed only while the creature has Heroic Inspiration (or an instruction was set), so a creature without it has nothing to ask.
export const INSPIRATION = 'heroic-inspiration';
// The Bardic Inspiration die a creature carries (docs/specs/prompts.md, "The question at a roll", stage P1; engine/rolls.js `rescue`): its holder's instruction for rolling it at a failed
// D20 Test. `always` is what the engine did before (rolled where it could turn the failure) and stays the default of the DM's creatures; a creature a player runs is asked (Q2).
// Listed while the creature holds a die (or an instruction was set). It uses no Reaction.
export const BARDIC_DIE = 'bardic-die';
export const DIE_ROW = Object.freeze({ id: BARDIC_DIE, name: 'Bardic Inspiration die', kind: 'free', on: 'reroll', options: Object.freeze(['never', 'always', 'ask']), dflt: 'always', dfltPlayer: 'ask' });
// Does `e` hold a die another creature gave it (a lasting part on it whose modifier is added only to a roll that failed and is spent when rolled)? Reads the effects without making the list.
export const holdsDie = (s, e) => !!e && !e.object && (s?.effects ?? []).some((fx) => (fx.parts ?? []).some((p) => !p.ended && p.target === e.id && p.modifier?.onFail === true));

// Actions the table may still take while an action waits for a reaction: the answer itself, and
// what changes nothing the waiting action could depend on (talk, notes, handouts, seats).
// `roll` and `diceOk` answer a question for dice (docs/specs/outside-dice.md, Decision 4); `diceFrom` is not here: a choice of dice applies to the next question, never to one that waits.
export const WHILE_WAITING = new Set(['react', 'roll', 'diceOk', 'say', 'ping', 'note', 'claim', 'release', 'handout', 'showHandout', 'hideHandout', 'removeHandout', 'askCheck', 'notebook']);

// Which part a creature has in the question the table waits on (`s.pending`), for `release` (engine/dm.js; DEBT T278 (1), #1591). The waiting action is run again
// from the start, as the person who sent it (`pending.ctx`), when the question is answered; that works only while that person still controls the creature the action
// is for. `sent`: the creature that sent the action's `actor` (or `id`) is this one, or goes by it: a companion's master, the rider of a controlled mount (what `control` lets
// a player send for it). For a `harm` or `mend` of several (#2371) the creature being dealt with (`ask.of`) stands in for `actor`. `asked`: the same for the creature the question is put to. Both false when nothing waits.
const leansOn = (s, x, e, depth = 0) => {
  if (typeof x !== 'string' || depth > 4 || !Object.hasOwn(s.entities, x)) return false;
  const c = s.entities[x], to = c.bond?.to, rider = steering(s, c);
  return c.id === e.id || leansOn(s, to, e, depth + 1) || (!!rider && leansOn(s, rider.id, e, depth + 1));
};
export function questionOn(s, e) {
  const p = s.pending;
  if (!p) return { sent: false, asked: false };
  return { sent: leansOn(s, p.action?.actor ?? p.ask?.of, e) || leansOn(s, p.action?.id, e), asked: leansOn(s, p.ask?.kind === 'dice' ? p.ask.roller : p.ask?.reactor, e) };      // a dice question is put to its roller (outside dice)
}

// Actions the table may take while a window for legendary actions is open (docs/specs/legendary.md, Decision 3): nobody has a turn, so only what
// changes nothing about whose turn it is. What waits for a reaction is allowed too (a legendary action may ask), and the DM may end the fight.
export const BETWEEN_OK = new Set([...WHILE_WAITING, 'legendary', 'legendarySet', 'reactions', 'harm', 'mend', 'setHp', 'condition', 'setAc', 'inspire', 'place', 'save', 'todoDone', 'endEncounter']);

// Addition H of docs/specs/homebrew-subclasses.md: the feature of `o` that lets it move after its Opportunity Attack hits (`triggers.opportunityHit`), or null.
// What it gives is feet of movement, kept on the fight's turn flags as `rmove:<creature>` until the next turn begins (engine/movement.js).
export const OWED_MOVE = 'rmove';
export const afterOpportunity = (o) => (o?.feats ?? []).find((f) => f.triggers?.opportunityHit?.move === 'half') ?? null;

// What a creature makes an Opportunity Attack with: its first melee attack action, or for a
// creature with flat attack records, its first melee attack.
// A companion that can't attack (`bond.noAttack`, a familiar) has none, so nobody walking away from it is threatened.
// With the game state `s`, a melee attack the creature may make (weapons.js: a Two-Handed weapon beside a Shield is not one); without it,
// the list of reactions says what the creature has.
export function opportunityAttack(o, s = null) {
  return opportunityAttacks(o, s)[0] ?? null;
}
// Every melee attack the creature could make as an Opportunity Attack, the one it prefers first: for a creature that plays from actions, its
// melee attack actions in order (the walk takes the first whose part is not full: engine/movement.js, DEBT T74); for one with flat
// records, the one `steadiest` picks.
export function opportunityAttacks(o, s = null) {
  if (o.bond?.noAttack) return [];
  if (s && modifiers(s, o, 'opportunity').autoFail) return [];      // Shocking Grasp, Staggering Blow: it can't make them now (the walk and the monster AI both ask here)
  if (o.actions) return o.actions.filter((a) => !a.multiattack && a.target?.creature?.reach && a.effects[0]?.attack === 'melee');
  const a = steadiest(o, (o.attacks ?? []).filter((x) => x.type === 'melee' && !handsFull(s, o, x)), s);
  return a ? [a] : [];
}

// The Unarmed Strike `o` may Grapple `t` with as its Opportunity Attack (SRD "Opportunity Attacks": "a weapon or an Unarmed Strike";
// "Unarmed Strike", Grapple: no more than one size larger, a hand free), or null. A creature that plays from actions (a pack monster)
// has no Unarmed Strike (docs/specs/grapple-shove.md, Q5), and one that already holds `t` has nothing to grab. Offered only where the
// engine would take it, so a refusal never tells a player anything about `t`: a target immune to Grappled is not left out.
export function grappleInstead(s, o, t, named = true) {
  if (!s?.entities || o.bond?.noAttack || o.actions || t.dead) return null;
  const strikes = (o.attacks ?? []).filter((a) => a.type === 'melee' && isUnarmed(a));
  const atk = strikes.find((a) => a.id === 'unarmed-strike') ?? strikes[0];
  if (!atk || handsFull(s, o, atk, true)) return null;
  // A mover the question does not name (one only its senses found) is offered it whatever its size, so the list tells nothing of it; if
  // it is too big when the answer comes, the Grapple is refused then, with the Reaction spent (engine/movement.js).
  if (named && SIZES.indexOf(t.size ?? 'medium') > SIZES.indexOf(o.size ?? 'medium') + 1) return null;
  return (t.cond?.grappled?.holds ?? []).some((h) => h.by === o.id) ? null : atk;
}

// How much a spell's own steps add to Armor Class (Shield: 5), or 0.
function acGain(def) {
  return (def.effects ?? []).reduce((n, st) => n + (st.modifier?.on === 'ac' && st.modifier.op === 'add' && typeof st.modifier.value === 'number' ? st.modifier.value : 0), 0);
}

// Addition I: is `c` under a lasting effect that `holder` made with its feature `of`? The effect is the holder's own, from that feature, and still holds something on `c`: a part
// put on it, or a part put on the holder against it only (a modifier `against: 'target'`). Reads the state without touching it (`effectsOf` would make the list).
export function underEffect(s, holder, of, c) {
  if (!c || !holder || c.id === holder.id) return false;
  return (s.effects ?? []).some((fx) => fx.source === holder.id && fx.feature === of && (fx.parts ?? []).some((p) => !p.ended && (p.target === c.id || p.against === c.id)));
}

// Every reaction this creature has, in the order the engine considers them at a trigger:
// { id, name, kind: 'attack' | 'spell' | 'feature' | 'trait', on, options, dflt, ... }. The default
// for a reaction that spends a spell slot is `never`, so nothing is spent that nobody chose to
// spend (a pack monster's Shield cast for a use of its stat block's line is `miss`: below); one that costs only the Reaction is `always`, as the Opportunity Attack is (`ask` for
// a player's creature that holds a Reaction spell, #2288), but one that only adds to Armor Class (Parry) is `miss`, so the Reaction is not thrown away on a hit
// it cannot turn. Reactions that add to Armor Class come before those that cut damage.
// `s`: the game, for what only it can say (a Bardic die held is a lasting effect, not a field of the creature). Left out inside an action, it is the game the action runs on (`RUN.s`,
// engine.js), so that the `reactions` action and every older caller list the same; outside one (a client that hands no view) the die's row is listed only once an instruction was set.
export function reactionsOf(e, s = null) {
  const out = [];
  s ??= RUN?.s ?? null;
  // A companion that can't attack (a familiar) makes no Opportunity Attack and no attack as a Reaction.
  const strikes = !e.bond?.noAttack;
  if (opportunityAttack(e)) out.push({ id: OPPORTUNITY, name: 'Opportunity Attack', kind: 'attack', on: 'leave', options: ['always', 'never', 'ask'], dflt: 'always' });
  // A Reaction spell held only through a feature's `freeCast.spells` (the owner's 2014 Tiefling's Hellish Rebuke) is a reaction too; the SRD Tiefling's is also an innate spell.
  const held = new Set(e.spells ?? []), byBlock = new Set();
  // A pack monster's own line (DEBT M6, stage 3; docs/specs/ai-casting.md, "Build notes: M6 stage 3"): a Reaction spell its stat block casts for a use of the line, not known the ordinary way.
  const monster = e.kind !== 'pc' && typeof e.tpl === 'string' && Object.hasOwn(CONTENT.monsters, e.tpl);
  for (const f of e.feats ?? []) for (const id of f.freeCast?.spells ?? []) if (SPELLS[id]?.def.reaction && !f.freeCast.cost) { if (monster && !held.has(id)) byBlock.add(id); held.add(id); }
  for (const id of held) {
    const sp = SPELLS[id], r = sp?.def.reaction;
    if (!r) continue;
    const ac = acGain(sp.def);
    // Such a spell that adds to Armor Class (the Archmage's Shield, from Protective Magic) starts at `miss`, as Parry does: a use is spent only on a hit it turns,
    // so the AI-run monster uses it as a careful DM would and spends nothing on a hit it cannot change. A spell set off by a cast (Counterspell) may be set to `leveled`: taken only against a
    // spell of level 1 or higher, so a cantrip does not spend a use (#1594). A pack monster's own line of it starts there (the Archmage's Protective Magic); the stat block's data cannot say a default, so it is
    // read here, as `miss` is. A hero's stays `never` for the DM's and `ask` for a player's. Anything else stays `never` until the DM sets it.
    const cast = r.on === 'cast';
    out.push({ id, name: sp.name, kind: 'spell', on: r.on, options: ['never', ...(ac ? ['miss'] : []), ...(cast ? ['leveled'] : []), 'always', 'ask'], dflt: ac && byBlock.has(id) ? 'miss' : cast && byBlock.has(id) ? 'leveled' : 'never', dfltPlayer: 'ask', ac, ...(r.blocks ? { blocks: [...r.blocks] } : {}), ...(r.of ? { of: [...r.of] } : {}) });
  }
  // A creature a player runs that holds a Reaction spell is asked before its Opportunity Attack (#2288): taking it unasked spends the Reaction the spell needs.
  if (out[0]?.id === OPPORTUNITY && out.some((r) => r.kind === 'spell')) out[0].dfltPlayer = 'ask';
  for (const t of CONTENT.monsters[e.tpl]?.traits ?? []) {
    const r = t.reaction;
    if (!r || (r.attack && !strikes)) continue;
    out.push({ id: t.id, name: t.name, kind: 'trait', on: r.on, options: ['never', 'miss', 'always', 'ask'], dflt: 'miss', ac: r.ac, ...(r.attack ? { attack: r.attack } : {}), ...(r.manual ? { manual: r.manual } : {}) });
  }
  // Not Reactions, but choices made in advance the same way (#224): a feature used on rolling
  // Initiative (Persistent Rage, Uncanny Metabolism) is taken by instruction, `always` or `never`.
  // `free`: it does not spend the Reaction, and no trigger above looks at it. Each spends a use or a
  // Focus Point, so, like a reaction that spends a spell slot (Shield), it is `never` until its
  // player says otherwise.
  for (const f of e.feats ?? []) if (f.initiative && f.uses) out.push({ id: f.id, name: f.name, kind: 'free', on: 'initiative', options: ['never', 'always'], dflt: 'never' });
  // A rider on a hit that deals damage (species.md, S9: Fire's Burn, Frost's Chill, Hill's Tumble), likewise: `never` until its player says otherwise (question Q7).
  for (const f of e.feats ?? []) if (f.action?.after === 'damagingHit') out.push({ id: f.id, name: f.name, kind: 'free', on: 'damagingHit', options: ['never', 'always'], dflt: 'never' });
  // A failed save rolled again for a use (Indomitable, Disciplined Survivor), likewise; a creature a player runs is asked at the failure (docs/specs/prompts.md, Q2; stage P1).
  for (const f of e.feats ?? []) if (f.reroll) out.push({ id: f.id, name: f.name, kind: 'free', on: 'reroll', options: ['never', 'always', 'ask'], dflt: 'never', dfltPlayer: 'ask' });
  // A die a feature adds to a roll once it is seen (Peerless Skill, Tactical Mind: a failed one, `onFail`; Dark One's Own Luck: `after`; stage P4). A player's creature is asked; the DM's
  // keeps what it did before: rolled by itself on a missed attack roll (Peerless Skill), else never.
  for (const f of e.feats ?? []) if (f.modifiers?.some((m) => (m.onFail || m.after) && m.cost)) out.push({ id: f.id, name: f.name, kind: 'free', on: 'reroll', options: ['never', 'always', 'ask'], dflt: f.modifiers.some((m) => m.onFail && m.on === 'attack.roll') ? 'always' : 'never', dfltPlayer: 'ask' });
  if (e.reactions?.[BARDIC_DIE] !== undefined || holdsDie(s, e)) out.push({ ...DIE_ROW, options: [...DIE_ROW.options] });
  // Legendary Resistance (a creature with a `legendary.resistance` block): a choice made in advance, not a Reaction (`free`), taken at a failed save while a use is left.
  // `matters` is the starting value; `ask` is applied as `manual` note until the question is built (docs/specs/legendary.md, stage L2b).
  if (e.legendary?.resistance) out.push({ id: RESISTANCE, name: 'Legendary Resistance', kind: 'free', on: 'save', options: ['matters', 'ask', 'always', 'never'], dflt: 'matters' });
  // Heroic Inspiration (#1312): `ask` for a creature a player runs, `never` for the DM's: nothing a foe has is spent unless the DM says so.
  if (!e.object && (e.inspired || e.reactions?.[INSPIRATION] !== undefined)) out.push({ id: INSPIRATION, name: 'Heroic Inspiration', kind: 'free', on: 'reroll', options: ['never', 'ask', 'always'], dflt: 'never', dfltPlayer: 'ask' });
  for (const f of e.feats ?? []) {
    if (!f.reaction) continue;
    // A reroll of an ally's failed save (Countercharm) is taken by instruction only: no prompt is built for it.
    // A Reaction to damage that spends one of its feature's uses (species.md, S10: Stone's Endurance, Storm's Thunder) is `never` until set, as a reaction that
    // spends a spell slot is: nothing is spent that nobody chose to spend.
    // Another creature's roll (docs/specs/prompts.md, stage P5: Cutting Words, Boon of Fate): `never` until its player says otherwise; a player's creature is asked at a foe's attack
    // roll that hits and a foe's check that succeeds, and at damage rolls only under `askDamage` (Q7). The DM's creatures are not asked.
    if (f.reaction.on === 'rolled') {
      out.push({ id: f.id, name: f.name, kind: 'feature', on: 'rolled', options: ['never', 'ask', ...(f.reaction.of?.includes('damage') ? ['askDamage'] : [])], dflt: 'never', dfltPlayer: 'ask', reaction: f.reaction, tier: f.tier, text: f.text });
      continue;
    }
    const spends = f.reaction.on === 'damaged' && !!f.uses && (f.reaction.cut !== undefined || f.reaction.effects !== undefined);
    out.push({ id: f.id, name: f.name, kind: 'feature', on: f.reaction.on, options: f.reaction.on === 'saveFailed' ? ['never', 'always'] : ['never', 'always', 'ask'], dflt: spends ? 'never' : 'always', ...(spends ? { dfltPlayer: 'ask' } : {}), reaction: f.reaction, tier: f.tier, text: f.text });
  }
  // Investment of the Chain Master's Resistance (`invest.ward`; docs/specs/companions.md, C9c): its master's Reaction when its
  // familiar made by `spell` takes damage (engine/resolve.js, wardFor). It costs only the Reaction, but a familiar is hit nearly every
  // round, so for a master a player runs the default is `ask` (`dfltPlayer`), not `always`: the Reaction is not spent on every scratch
  // unasked (review of #467, 1). The DM's masters keep `always`, so their turns never stop. Nothing is stored for the default.
  for (const f of e.feats ?? []) {
    if (!f.invest?.ward) continue;
    out.push({ id: f.id, name: f.name, kind: 'feature', on: 'familiarDamaged', spell: f.invest.spell, options: ['never', 'always', 'ask'], dflt: 'always', dfltPlayer: 'ask', reaction: { on: 'familiarDamaged', resist: true }, tier: f.tier, text: f.text });
  }
  return out;
}

// The instruction a creature has for a reaction: what was set, or the default.
// The default of a reaction for this creature: `dfltPlayer` where one is given and a player runs it (ownerOf), else `dflt`. Without
// the game state `s` (or a reaction with no `dfltPlayer`) it is `dflt`.
// A creature with its own `owner` (a claimed character) counts without `s`, so a caller that has no state to hand reads the same default; a
// companion's master is found only through `s`. Unowned creatures (monsters, the DM's NPCs) always have `dflt`: the monster AI is unchanged.
export const defaultOf = (r, s = null, e = null) => (r.dfltPlayer && e && ownerOf(s ?? {}, e) ? r.dfltPlayer : r.dflt);
// The instruction a creature has for a reaction: what was set, or the default (worked out from `s` where it depends on who runs it).
export const instruction = (e, r, s = null) => {
  const w = e.reactions?.[r.id];
  return r.options.includes(w) ? w : defaultOf(r, s, e);
};

// Can it take a Reaction now? Not if it has used one since its turn began, is down or dead, or
// has a condition that stops reactions (Incapacitated, and what includes it: SRD "Inactive").
export const canReact = (e) => !!e && !e.dead && e.hp > 0 && !e.reactionUsed && !incapacitated(e);

// Could anything at this table stop an action to ask a player? Only a creature a player controls
// with a standing instruction of `ask`. The engine takes a copy of the state before an action
// only then (engine.js, apply), so the rest of the time asking costs nothing.
// A companion is asked through its master's player (ownerOf).
// A default of `ask` counts too (Investment of the Chain Master's Resistance for a master a player runs: `dfltPlayer`), read from the
// reaction's `dfltPlayer` (a spell reaction such as Shield, a feature that may ask, Investment of the Chain Master's Resistance) when nothing was set.
// Legendary Resistance (docs/specs/legendary.md, Decision 6): while the table setting is on, a creature in play with a use left that is set to `ask`, or to `matters` (which asks
// when it cannot tell), could stop an action to ask the DM, so a copy is taken. With the setting off this is false at once: no extra copy, nothing changes.
export const mayAskLegendary = (s) => s.settings?.legendaryResistance !== false && Object.values(s.entities).some((e) => !e.dead && e.legendary?.resistance && resistLeft(e) > 0
  && !['always', 'never'].includes(e.reactions?.[RESISTANCE]));
// Heroic Inspiration (#1312): a creature that has it and whose instruction is `ask`, or `always` (#1319: a secret-DC check asks under `always` too, so that the question tells nothing; `always` asks nowhere else, since `inspireReroll` turns it into a question only for `any`) (the default for a creature a player runs) could stop an action to ask its controller, or the DM for a creature of the DM's.
export const mayAskInspired = (s) => Object.values(s.entities).some((e) => e.inspired && !e.dead && !e.object && ['ask', 'always'].includes(instruction(e, { id: INSPIRATION, options: ['never', 'ask', 'always'], dflt: 'never', dfltPlayer: 'ask' }, s)));
// A zone whose caster picks its light (Conjure Celestial, #1395; zones.js `mayAskLight`): while one cast by a creature a player controls is up, an action may stop to ask that player which light.
// A party character nobody has claimed (#1635, DEBT T278 (2); engine/shared.js `heroOfNobody`) counts for what was set to `ask` only: its defaults stay the DM's (`never`, `always`), so the DM is asked where it chose to be.
// Outside dice (docs/specs/outside-dice.md, Decision 2, X5): at a table that allows them, a creature whose controller rolls some kind of roll outside could stop any action of
// its own to ask for dice, so a copy is taken. With the rule `off` (the default) this is false at once: no extra copy, and nothing changes.
export const mayAskDice = (s) => outsideRule(s) !== 'off' && Object.values(s.entities).some((e) => !e.dead && diceAskedOf(s, e) !== null);
// A die set to `always` on a check whose result is not told is still a card (rolls.js `checkDie`, Q4), so a copy is taken for it.
const alwaysDie = (e) => e.reactions?.[BARDIC_DIE] === 'always' || (e.feats ?? []).some((f) => e.reactions?.[f.id] === 'always' && (f.reroll?.on === 'd20' || f.modifiers?.some((m) => m.cost)));
export const mayAsk = (s) => mayAskDice(s) || mayAskHit(s) || mayAskLegendary(s) || mayAskInspired(s) || mayAskLight(s) || Object.values(s.entities).some((e) => !e.dead && !e.object
  && ((ownerOf(s, e) && ((e.reactions && Object.values(e.reactions).some((w) => w === 'ask' || w === 'askDamage')) || alwaysDie(e) || reactionsOf(e, s).some((r) => r.dfltPlayer === 'ask' && !r.options.includes(e.reactions?.[r.id]))))
    || (heroOfNobody(s, e) && !!e.reactions && (Object.values(e.reactions).includes('ask') || alwaysDie(e)))));

// Check a `reactions` action's settings against what the creature has. Returns an error text, or null.
export function checkInstructions(e, set) {
  if (!set || typeof set !== 'object' || Array.isArray(set)) return 'Say which reactions to set: { reaction: when }.';
  const keys = Object.keys(set);
  if (!keys.length || keys.length > 20) return 'Say which reactions to set: { reaction: when }.';
  const mine = reactionsOf(e);
  for (const k of keys) {
    const r = mine.find((x) => x.id === k);
    if (!r) return `${e.name} has no reaction called ${String(k).slice(0, 40)}.`;
    if (!r.options.includes(set[k])) return `${r.name} can be set to ${r.options.join(', ')}.`;
  }
  return null;
}

// Is a waiting reaction's record whole? (migrate.js, and nothing else trusts a saved one.)
export function validPending(p) {
  const isObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
  // A question for dice (docs/specs/outside-dice.md, "State"): `kind: 'dice'`, its roller, what the roll is for, the dice in order, and whom it is put to. A question with no `kind` is a reaction, as every older one is.
  if (isObj(p) && isObj(p.ask) && p.ask.kind === 'dice') {
    const q = p.ask, die_ = (x) => isObj(x) && Number.isInteger(x.n) && x.n > 0 && Number.isInteger(x.sides) && x.sides > 0;
    return Number.isInteger(p.n) && isObj(p.action) && typeof p.action.type === 'string' && isObj(p.ctx) && typeof p.ctx.role === 'string' && Array.isArray(p.answers) && p.answers.every(isObj)
      && typeof q.roller === 'string' && typeof q.rollKind === 'string' && typeof q.label === 'string' && Array.isArray(q.parts) && q.parts.length > 0 && q.parts.every(die_)
      && typeof q.to === 'string' && Array.isArray(q.sofar) && (q.answer === undefined || (isObj(q.answer) && Array.isArray(q.answer.faces)));
  }
  return isObj(p) && Number.isInteger(p.n) && isObj(p.action) && typeof p.action.type === 'string' && isObj(p.ctx) && typeof p.ctx.role === 'string'
    && Array.isArray(p.answers) && p.answers.every(isObj) && isObj(p.ask) && typeof p.ask.reactor === 'string' && typeof p.ask.trigger === 'string'
    && Array.isArray(p.ask.options) && p.ask.options.length > 0 && p.ask.options.every((o) => isObj(o) && typeof o.reaction === 'string');
}
