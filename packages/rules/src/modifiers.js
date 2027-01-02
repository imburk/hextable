// Modifiers: one way for anything to change a roll or a number.
//
// A condition, a monster's trait, a spell's lasting effect, and later an item or a feature all
// say what they change as data: { on: hook, op, value?, when?, types? }. This file gathers the
// ones that apply to a creature at a hook and adds them up. The engine asks once per roll and
// gets back the total and the reasons, which is what the log shows.
// Design: docs/specs/rules-expansion.md, decision 3.
import { CONTENT } from './content/index.js';
import { SKILLS } from './content/schema.js';
import { col, gridOf } from './grid.js';
import { apart, footprint, FT, gap, ground } from './space.js';
import { canSee, coverOf, seesArea } from './sight.js';
import { countsLoad, ladenSpeed, loadOf } from './carrying.js';
import { tableRule } from './tablerules.js';

// Things a creature can be that are not SRD conditions but work the same way.
const STATUSES = {
  // SRD Dodge: attacks have Disadvantage if the dodger can see the attacker; lost while Incapacitated or at Speed 0.
  dodging: { name: 'Dodging', visible: true,
    modifiers: [{ on: 'attack.received', op: 'disadvantage', when: ['attacker.seen', 'self.canDodge'] }, { on: 'save.dex', op: 'advantage', when: ['self.canDodge'] }] },
  disengaged: { name: 'Disengaged', visible: false, modifiers: [] },
  stable: { name: 'Stable', visible: false, modifiers: [] },
};
export const conditionDef = (id) => CONTENT.conditions[id] ?? STATUSES[id] ?? null;
export const conditionName = (id) => conditionDef(id)?.name ?? id;
// "is Prone", but "has Exhaustion".
export const conditionPhrase = (id) => `${conditionDef(id)?.levels ? 'has' : 'is'} ${conditionName(id)}`;

// Every condition a creature has, including those implied by another (Unconscious includes Prone).
export function conditionsOf(e) {
  const out = new Map();
  const add = (id, inst) => {
    if (out.has(id)) return;
    out.set(id, inst);
    for (const sub of conditionDef(id)?.includes ?? []) add(sub, inst);
  };
  for (const [id, inst] of Object.entries(e.cond ?? {})) if (inst) add(id, inst === true ? {} : inst);
  return out;
}
export const has = (e, id) => conditionsOf(e).has(id);
export const incapacitated = (e) => [...conditionsOf(e).keys()].some((id) => conditionDef(id)?.incapacitated);
// The condition that stops a creature acting, by name, for messages.
export const incapacitatedBy = (e) => { for (const id of Object.keys(e.cond ?? {})) if (e.cond[id] && (conditionDef(id)?.incapacitated || conditionDef(id)?.includes?.includes('incapacitated'))) return conditionName(id); return null; };
// Players may see these on a creature that is not theirs.
export const visibleConditions = (e) => Object.keys(e.cond ?? {}).filter((id) => e.cond[id] && conditionDef(id)?.visible);

const upright = (e) => !e.dead && e.hp > 0;
// The creatures that hold `e` (its Grappled condition's holds; docs/specs/grapple-shove.md, Decision 2), [] when it is not
// Grappled, or null when it is but has no holds (one the DM put on, or a monster action's, from before holds): the engine does not
// judge those, and the condition's `also` hands their Disadvantage to the DM, as before holds existed.
export function grapplersOf(e) {
  const g = e?.cond?.grappled;
  if (!g) return [];
  return Array.isArray(g.holds) ? g.holds.map((h) => h.by) : null;
}

// The `sleep` key of a spell's save ("magic" or "spell": schema.js SLEEPS), from its entry: the first save step that has one, else null. Durations.js asks it for the save of a part that does not carry the key itself (#1628, DEBT T362: a part laid since then does), a spell's from before. Here, not there, as this file already reads the content.
export const sleepOfSpell = (id) => CONTENT.spells[id]?.effects?.find((st) => st && typeof st === 'object' && 'save' in st && typeof st.sleep === 'string')?.sleep ?? null;

// Creatures the party does not know of, and what they are counted for (#1467, DEBT T232, T234): `ally.adjacentToTarget` and `enemy.adjacent` ask for creatures beside a target or an attacker, and the answer is a roll's mode
// (Pack Tactics) that players are sent. Where the party knows of the creature that attacks, one it does not know of is not counted, so the roll is that of the same table with no such creature (the same dice drawn); where it
// would have been, `someCounted` records it for the caller to tell the DM alone (`gathering`, and `realState` to ask again with every creature counted). Where the party does not know of the attacker, the real state as before.
// `counted(s, a, o)`: is creature `o` counted for the roll of `a`? It is lent by engine/rolls.js when that loads, as vision.js imports this file; until then (and in a state it cannot read) every creature counts.
let counted = () => true;
export const lendCounted = (fn) => { counted = fn; };
export const countsFor = (s, a, o) => counted(s, a, o);
let held = null;
// Run `fn`, noting in `into` each creature that would have made a tag hold but is not counted.
export function gathering(into, fn) {
  const was = held;
  held = into;
  try { return fn(); } finally { held = was; }
}
// Run `fn` with every creature counted: the state as it is.
export function realState(fn) {
  const was = counted;
  counted = () => true;
  try { return fn(); } finally { counted = was; }
}
function someCounted(s, a, test) {
  const all = Object.values(s.entities).filter(test);
  if (!all.length) return false;
  if (all.some((o) => counted(s, a, o))) return true;
  if (held) held.push(...all);
  return false;
}

// A strike at a wall (engine/hitspells.js `strikeWall`) is rolled against a stand-in that stands where the attacker does (engine/world.js `wallActor`, `wall: true`), and a wall is no creature (#1492, DEBT T257).
// A tag that asks where the target is, or which creatures stand beside it, does not hold there: Pack Tactics is Advantage "against a creature" with an ally "within 5 feet of the creature", Conjure Minor Elementals'
// extra damage is for "a creature in the Emanation", and the stand-in's place is the attacker's own. `enemy.adjacent` asks for the attacker's place and is read as at a creature; so are the tags of the target's
// nature (a wall is "any target other than the grappler" of the Grappled condition, and has no type, size or condition to match the rest).
const AT_TARGET = new Set(['within5', 'beyond5', 'ally.adjacentToTarget']);
const atTarget = (tag) => AT_TARGET.has(tag) || (typeof tag === 'string' && tag.startsWith('target.within:'));

// Can the engine tell whether this situation holds? true, false, or null for "cannot judge yet".
// `sit` is { attacker, target, ranged, mode } with whatever is known.
export function judge(tag, sit, s) {
  const { attacker: a, target: t } = sit;
  if (t?.wall && atTarget(tag)) return false;
  const near = a && t ? apart(s, a, t) <= 1 : null;
  switch (tag) {
    case 'within5': return near;
    case 'beyond5': return near === null ? null : !near;
    case 'ranged': return sit.ranged ?? null;
    case 'melee': return sit.ranged === undefined ? null : !sit.ranged;
    case 'attack.advantage': return sit.mode === undefined ? null : sit.mode === 'adv';
    case 'attack.disadvantage': return sit.mode === undefined ? null : sit.mode === 'dis';
    case 'target.prone': return t ? has(t, 'prone') : null;
    case 'attack.hit': return sit.hit === undefined ? null : sit.hit;              // the damage comes from an attack roll that hit
    case 'attack.weapon': return sit.weapon === undefined ? null : sit.weapon;     // ... made with a weapon (not an Unarmed Strike)
    case 'attack.weaponOrUnarmed': return sit.weapon === undefined ? null : sit.weapon || sit.unarmed === true;   // ... made with a weapon or an Unarmed Strike (Radiant Strikes)
    case 'attack.nonmagical': return sit.magical === undefined ? null : !sit.magical;   // the attack is not magical: no spell, no `+n` or magic item or imbue that made the weapon magic (damage.taken: Investiture of Stone)
    case 'attack.str': return sit.str === undefined ? null : sit.str;              // an attack using Strength (Rage, Reckless Attack)
    case 'attack.spell': return sit.spell === undefined ? null : sit.spell;        // the attack roll of a spell (Innate Sorcery)
    case 'spell.cantrip': return sit.cantrip === undefined ? null : sit.cantrip;   // damage from a cantrip (Potent Spellcasting)
    case 'target.notFiend': return t ? (t.type ?? CONTENT.monsters[t.tpl]?.type ?? (t.kind === 'pc' ? 'humanoid' : null)) !== 'fiend' : null;   // Hurl Through Hell
    case 'target.largeOrLarger': return t ? ['large', 'huge', 'gargantuan'].includes(t.size ?? CONTENT.monsters[t.tpl]?.size ?? 'medium') : null;   // Ensnaring Strike's Advantage on the save
    case 'target.fiendOrUndead': return t ? ['fiend', 'undead'].includes(t.type ?? CONTENT.monsters[t.tpl]?.type ?? (t.kind === 'pc' ? 'humanoid' : null)) : null;   // Divine Smite's extra die
    case 'attack.opportunity': return sit.opportunity === undefined ? null : sit.opportunity;   // an Opportunity Attack (Escape the Horde)
    case 'check.proficient': return sit.proficient === undefined ? null : sit.proficient;   // a check with one of its skill or tool proficiencies (Reliable Talent)
    // A check with a skill that uses none of its proficiencies (Jack of All Trades). A tool it is proficient with, or a proficiency lent for a time, uses the bonus already.
    case 'check.unskilled': return sit.proficient === undefined ? null : sit.skill !== undefined && sit.proficient === false;
    case 'self.notIncapacitated': return sit.self ? !incapacitated(sit.self) : null; // whose modifier it is (Danger Sense)
    case 'target.unconscious': return t ? has(t, 'unconscious') : null;
    // Grapples (docs/specs/grapple-shove.md): who holds whom is on the held creature's `cond.grappled.holds`. A Grappled condition
    // without holds: the engine cannot judge, and the DM applies it (the condition's `also`).
    case 'target.notGrappler': { const g = a && t ? grapplersOf(a) : null; return g ? !g.includes(t.id) : null; }
    case 'target.grappledBySelf': return a && t ? (grapplersOf(t) ?? []).includes(a.id) : null;
    case 'check.escape': return sit.escape === undefined ? null : sit.escape === true;
    // "If you or your allies are fighting it": a fight is on, the target is in it, and it is hostile to the source.
    case 'target.fought': return a && t ? !!s.encounter && s.encounter.order.some((o) => o.id === t.id) && a.side !== t.side : null;
    // Who can see whom (sight.js). A thing on the map that attacks (a trap) has no eyes: it never
    // sees its target, and whether its target sees it changes nothing.
    case 'target.unseen': return a && t ? (a.object ? true : canSee(s, a, t) === 'no') : null;
    case 'target.seen': return a && t ? (a.object ? false : canSee(s, a, t) !== 'no') : null;       // the attacker can see the target (Faerie Fire: "if the attacker can see it")
    case 'target.ally': return a && t ? a.side === t.side : null;                                      // on the source's own side (Enlarge/Reduce: a willing creature takes no save)
    case 'target.enemy': return a && t ? a.side !== t.side : null;                                    // hostile to the source: another side (Guardian of Faith)
    // The target can see the source (Hypnotic Pattern: "each creature in the area who can see the pattern", read as the pattern's caster, #1566): `attacker.seen` below, from the other side, and engine-only. A source that is a thing on the map
    // (a trap) has no eyes but is seen like anything else: the target needs a line of sight to its space, in light it can use (`canSee` is physical, and does not ask whether the target knows the thing is there).
    // `sit.area` (#1571, effects.js: `{ hexes, z }`, the columns a spell's cast laid out): the source is the area, and the target sees it if it can see at least one space of it (sight.js `seesArea`): an Invisible or hidden caster exempts nobody, a creature whose
    // view of the whole area is blocked (Blinded, walls, Darkness) is exempt. With no area (an attack's hook, a spell with none, a cast that laid none out) the source is the creature or thing it comes from, as #1566 left it.
    case 'target.seesSource': return t && sit.area ? seesArea(s, t, sit.area) : a && t ? canSee(s, t, a) !== 'no' : null;
    case 'attacker.unseen': return a && t ? (a.object ? false : canSee(s, t, a) === 'no') : null;
    // Engine-only tags, for the statuses above: not in the content vocabulary.
    case 'attacker.seen': return a && t ? (a.object ? true : canSee(s, t, a) !== 'no') : null;
    case 'self.canDodge': return sit.self ? !incapacitated(sit.self) && speedOf(s, sit.self) > 0 : null;      // `self`: whose modifier it is
    case 'target.halfCover': return sit.cover === undefined ? null : sit.cover === 'half';
    case 'target.threeQuartersCover': return sit.cover === undefined ? null : sit.cover === 'threeQuarters';
    case 'ally.adjacentToTarget':
      return a && t ? someCounted(s, a, (o) => o.id !== a.id && upright(o) && !incapacitated(o) && o.side === a.side && apart(s, o, t) <= 1) : null;
    case 'enemy.adjacent':
      return a ? someCounted(s, a, (o) => upright(o) && o.side !== a.side && apart(s, o, a) <= 1) : null;
    default: {
      // `target.hpAtMost:N` / `target.hpAbove:N` (#907): the target's current Hit Points, never its Temporary Hit Points.
      // `target.within:N` (#916): the target is within N feet of the source, as `apart` measures an attack (a multiple of 5 up to 300; the lint holds the rest).
      const w = typeof tag === 'string' ? /^target\.within:([1-9]\d{0,2})$/.exec(tag) : null;
      if (w) return a && t ? apart(s, a, t) * FT <= +w[1] : null;
      const m = typeof tag === 'string' ? /^target\.hp(AtMost|Above):([1-9]\d{0,2})$/.exec(tag) : null;
      if (!m || !t || typeof t.hp !== 'number') return null;
      return m[1] === 'AtMost' ? t.hp <= +m[2] : t.hp > +m[2];
    }
  }
}

// Magic Circle (docs/specs/rules-expansion.md, "Build notes: wave 5 part 3"): a lasting zone with `ward: { types, reverse }`, a Cylinder of the cast's own cells and height. What a circle does to a
// creature of one of its types: it cannot willingly move into it (`warded`; engine/world.js, movement), it has Disadvantage on attack rolls against targets within, and cannot give them the Charmed or Frightened
// condition (`wardGuards`, `immuneTo` below). Reversed, all of that holds the other way round: it cannot willingly leave, and protects targets outside. A creature whose type the engine cannot tell is bound by none.
// Hallow's ward is `zone.ward: 'bar'` (cast as `ward.bar`): the barrier and the Charmed and Frightened guard only, no Disadvantage, never reversed, and a sphere (it counts below its centre as well as above).
export const wardsOf = (s) => (s?.effects ?? []).filter((fx) => fx.zone?.ward);
export function inWard(s, fx, c, pos = c.pos) {
  const z = fx.zone, keys = new Set(z.hexes), tall = z.area.height ?? z.area.size, o = z.origin;
  if (!footprint(c, pos, gridOf(s.map)).some((f) => keys.has(col(f)))) return false;
  return z.area.shape === 'sphere' ? Math.abs(pos.z - o.z) <= z.area.size : pos.z > o.z - FT / 2 && pos.z <= o.z + tall;
}
const wardOfType = (fx, c) => { const ty = typeOf(c); return ty !== null && fx.zone.ward.types.includes(ty); };
// The circles whose type list includes this creature's.
export const wardsFor = (s, c) => wardsOf(s).filter((fx) => wardOfType(fx, c));
// What the party can know of (a leak guard): a circle binds a creature of the party only if its caster is known to the party or gone; otherwise it would show the players that something is there, and the DM is told
// at the cast and judges it. `shellSeen` (engine/world.js) is lent here when that module loads, as vision.js already imports this file.
let casterSeen = () => true;
export const lendCasterSight = (fn) => { casterSeen = fn; };
export const wardsBinding = (s, c) => wardsFor(s, c).filter((fx) => { if (c.side !== 'party') return true; const k = s.entities[fx.source]; return !k || casterSeen(s, k); });
// Would a step (or a teleport) of `c` from `from` to `to` cross the barrier of circle `fx` the way it bars: into it, or out of it if reversed?
export const warded = (s, fx, c, from, to) => (fx.zone.ward.reverse ? inWard(s, fx, c, from) && !inWard(s, fx, c, to) : !inWard(s, fx, c, from) && inWard(s, fx, c, to));
// Does circle `fx` protect target `t`: within it, or outside it if reversed?
export const wardCovers = (s, fx, t) => (fx.zone.ward.reverse ? !inWard(s, fx, t) : inWard(s, fx, t));
// Is `t` kept from the Charmed or Frightened condition by a circle, when the creature `giver` would give it? Only when the giver is known and is of a chosen type.
const wardGuards = (s, t, id, giver) => (id === 'charmed' || id === 'frightened') && !!giver && wardsBinding(s, giver).some((fx) => wardCovers(s, fx, t));
export const wardName = (s, t, id, giver) => wardsBinding(s, giver).find((fx) => wardCovers(s, fx, t) && wardGuards(s, t, id, giver))?.name;

// Auras (a built character's feature with `aura`: Aura of Protection, Aura of Courage): what
// reaches creature `e` from its own auras and those of its allies. An aura is an Emanation of
// `range` feet from its holder, inactive while the holder is Incapacitated (or down or dead), and
// blocked by total cover. Of several auras from features of one id (two paladins), `e` has the one
// that adds most, which is the one a creature would choose. Each is { name, modifiers?, immune? }.
export function aurasOn(s, e) {
  if (!s?.entities || !e?.pos) return [];
  const best = new Map();
  for (const o of Object.values(s.entities)) {
    if (!o.feats || !o.pos || o.dead || !(o.hp > 0) || incapacitated(o)) continue;
    if (o.id !== e.id && (o.side !== e.side || e.dead)) continue;
    for (const f of o.feats) {
      if (!f.aura) continue;
      if (o.id !== e.id && (apart(s, o, e) * FT > f.aura.range || coverOf(s, o, e) === 'total')) continue;
      const worth = (f.aura.modifiers ?? []).reduce((n, m) => n + (typeof m.value === 'number' ? m.value : 0), 0);
      const had = best.get(f.id);
      if (!had || worth > had.worth) best.set(f.id, { name: f.name, modifiers: f.aura.modifiers ?? [], immune: f.aura.immune ?? [], worth, from: o.id });
    }
  }
  return [...best.values()];
}
// The conditions a lasting effect makes a creature immune to for a while (a modifier step `{ on: 'condition', op: 'immune', scope: { condition } }`: Heroism).
// With `from` (Protection from Evil and Good: no Charmed or Frightened "from them") the immunity holds only against a condition a creature of one of those types gives: `giver` is that creature, and with none named (the DM puts it on, a
// condition the engine cannot say the source of) the immunity does not apply, and does not hide a condition the creature already has (`sources`, which asks with no giver and `unrestricted`).
const spellImmune = (s, e, giver = undefined, unrestricted = true, magic = false) => {
  const out = [];
  for (const fx of s?.effects ?? []) for (const p of fx.parts) {
    if (p.ended || p.target !== e?.id || p.modifier?.on !== 'condition' || p.modifier.op !== 'immune' || typeof p.modifier.scope?.condition !== 'string') continue;
    const m = p.modifier;
    if (m.from === undefined && m.magic === undefined) out.push(m.scope.condition);
    // `magic` (Freedom of Movement): only a condition a spell gave; `from`: only one a creature of those types gave. Both say what gives it, so neither hides a condition the creature has already.
    else if (!unrestricted && (m.from === undefined || ofTypes(giver, m.from)) && (m.magic !== true || magic)) out.push(m.scope.condition);
  }
  return out;
};
// A creature that gets nothing from the Invisible condition for a while (Faerie Fire, Starry Wisp, Shining Smite: "can't benefit from the Invisible condition"): a lasting effect's part
// `{ on: 'invisible', op: 'deny' }` on it. It keeps the condition (and a spell that ends on losing it is unchanged), and the condition's modifiers are left out in `sources`, so no Advantage on its
// attacks, no Disadvantage on attacks against it and none on Initiative; sight.js `sees` shows it to everyone, and hiding (Invisible against its enemies) hides nothing. Read straight from the parts,
// not through `modifiers`, which is where this is asked from.
export const denied = (s, e) => !!e && (s?.effects ?? []).some((fx) => fx.parts.some((p) => !p.ended && p.target === e.id && p.modifier?.on === 'invisible' && p.modifier.op === 'deny'));
// A creature's type, as far as the engine can tell (a pack monster's, its own, or Humanoid for a player character); null when it cannot say.
// A form never changes it: SRD 5.2.1 Wild Shape and Polymorph both say the creature retains its creature type.
export const typeOf = (t) => (t ? t.type ?? CONTENT.monsters[t.tpl]?.type ?? CONTENT.summons?.[t.tpl]?.type ?? (t.kind === 'pc' ? 'humanoid' : null) : null);
const ofTypes = (t, types) => { const ty = typeOf(t); return ty !== null && types.includes(ty); };
// Is a creature immune to a condition: its own immunity (a monster's), an ally's aura (Aura of Courage), or a spell on it (Heroism)? `giver`: the creature that would give it, for an immunity that is only against some creatures.
// `magic`: a spell gives the condition (a modifier with `magic: true` holds only then).
export const immuneTo = (s, e, id, giver = undefined, magic = false) => !!e.conditionImmune?.includes(id) || aurasOn(s, e).some((a) => a.immune.includes(id)) || spellImmune(s, e, giver, false, magic).includes(id) || wardGuards(s, e, id, giver);

// What a built character wears without training (SRD "Armor Training": armour it lacks training with; a Shield without training only loses its Armor Class bonus), by name, as derive()
// worked it out (`untrained` on the record). A creature in a form wears none (it melds into the form), as armourWorn says.
export const untrainedGear = (e) => (e?.form || !Array.isArray(e?.untrained) ? [] : e.untrained);
// ... and what that does: Disadvantage on every D20 Test that uses Strength or Dexterity (attack rolls, saving throws, ability checks, and
// Initiative, which is a Dexterity check), as data for the modifiers below. The attack roll and the check say which ability they use
// (`sit.ability`); a roll that does not say is not judged. Spellcasting is barred by the cast action (casting.js, slotsFor).
const UNTRAINED = ['str', 'dex'].flatMap((ability) => [
  { on: `save.${ability}`, op: 'disadvantage' }, { on: 'check', op: 'disadvantage', scope: { ability } }, { on: 'attack.roll', op: 'disadvantage', scope: { ability } },
]).concat([{ on: 'initiative', op: 'disadvantage' }]);

// `from` on a modifier: does the other creature in the roll have one of those types? The attacker, for an attack roll made against `e`; for a save about a condition, the creature that gave `e` the condition it already has
// (its `cond[id].source`: a condition the engine cannot say the source of is not matched).
function fromHolds(s, e, m, hook, sit) {
  if (hook === 'attack.received') return ofTypes(sit.attacker, m.from);
  if (hook === 'save' || hook.startsWith('save.')) return (sit.conditions ?? []).some((c) => e.cond?.[c] && ofTypes(s?.entities?.[e.cond[c].source], m.from));
  return false;
}
// Does `viewer` perceive `target` with Blindsight (in range, not behind Total Cover) or Truesight (in range, and in sight)?
function perceivesTruly(s, viewer, target) {
  if (viewer.object || !viewer.pos || !target.pos) return false;
  const senses = sensesOf(s, viewer), d = apart(s, viewer, target) * FT;
  return ((senses.blindsight ?? 0) >= d && coverOf(s, viewer, target) !== 'total') || ((senses.truesight ?? 0) >= d && canSee(s, viewer, target) !== 'no');
}
// Is `e` inside the Emanation of `feet` that the spell of effect `fx` keeps round its caster (#1086)? The caster is in its own; the aura goes with the caster, so it is judged where both stand now,
// as `aurasOn` judges an aura: within `feet` of the caster as an attack measures, and not past total cover. Nobody is in the aura of a caster who is gone or dead (the spell ends with them).
// A caster that is merged with stone or banished (`melded`) holds nobody in its aura. A hidden caster's aura works as it is: its effect on a creature is the spell's own, as a hidden caster's Fireball is.
function inAuraOf(s, fx, e, feet) {
  const c = s.entities?.[fx.source];
  if (!c || c.dead || c.melded || e.melded || !c.pos || !e.pos) return false;
  if (c.id === e.id) return true;
  return apart(s, c, e) * FT <= feet && coverOf(s, c, e) !== 'total';
}
// `inZone: "allies"` (#1682, Aura of Life: "you and your allies"): the part sits on the caster and holds for every creature on the caster's side as well, the caster included; whether one is in the Emanation is `inAuraOf`, asked
// where everyone stands now, so an ally that walks in later is covered and one that walks out is not, with nothing stored about who they are. A dead creature is nobody's ally here.
export const alliesIn = (s, fx, e) => { const c = s.entities?.[fx.source]; return !!c && !e.dead && c.side === e.side; };
// Is `e` inside the Emanation of the lasting effect's spell that its part (`p.inZone`, the size in feet) keeps for the caster's allies? For the engine's own readers of an `allies` part (effects.js `turnSteps`).
export const inAllyAura = (s, fx, p, e) => p.allies === true && Number.isInteger(p.inZone) && alliesIn(s, fx, e) && inAuraOf(s, fx, e, p.inZone);
// Is `e`'s Hit Point maximum held up by a lasting effect (`{ on: 'hp.max', op: 'immune' }`, Aura of Life: "can't have your Hit Point maximums reduced")? The name of the effect, or null. durations.js `lowerMaxHp` asks.
export function maxHpHeld(s, e) {
  for (const src of sources(s, e)) for (const m of src.modifiers) if (m.on === 'hp.max' && m.op === 'immune') return src.name;
  return null;
}
// Is `e` shielded by a lasting effect from spells that read, sense, find or watch it or control its mind (`{ on: 'pry', op: 'immune' }`, #1556)? The name of the effect, or null. engine/casting.js asks
// for a spell with a `pry` key (content/schema.js PRIES). A dead creature keeps it as its effect lasts; the caller judges whether a dead one matters.
export function pryBarred(s, e) {
  for (const src of sources(s, e)) for (const m of src.modifiers) if (m.on === 'pry' && m.op === 'immune') return src.name;
  return null;
}
const value_ = (m, src) => (typeof m.value === 'object' && m.value !== null ? m.value.perLevel * src.level : m.value);
// Where a creature's modifiers come from, each with the name to show as the reason.
function* sources(s, e) {
  for (const fx of s?.effects ?? []) {
    // `against`: the modifier holds only against that creature (Hex, Hunter's Mark: the marked target).
    // `except`: it does not hold for rolls that creature makes (Sundering Blow: "another creature").
    for (const p of fx.parts) if (p.modifier && !p.ended && (p.target === e.id || (p.allies === true && alliesIn(s, fx, e))) && !(Number.isInteger(p.inZone) && !inAuraOf(s, fx, e, p.inZone))) yield { name: fx.name, modifiers: [p.modifier], level: 1, key: fx.id, against: p.against, except: p.except, part: p, magic: !!fx.spell, source: fx.source, help: p.help };
  }
  // A zone laid out from a space gives its caster a modifier while the caster is within `beside.feet` of that space (Conjure Animals: Advantage on Strength saves within 5 feet of the pack).
  for (const fx of s?.effects ?? []) {
    const b = fx.zone?.beside;
    if (!b || fx.source !== e.id || !e.pos || !fx.zone.body?.length) continue;
    const G = gridOf(s.map), n = b.feet / FT, z0 = fx.zone.origin.z ?? 0, mine = footprint(e, e.pos, G);
    if (mine.some((f) => fx.zone.body.some((k) => { const [q, r] = k.split(',').map(Number); return gap(s, f, { q, r, z: z0 }) <= n; }))) yield { name: fx.name, modifiers: [b.modifier], level: 1, key: fx.id };
  }
  const auras = aurasOn(s, e), spelled = spellImmune(s, e), noInvisible = denied(s, e);
  for (const [id, inst] of conditionsOf(e)) {
    const def = conditionDef(id);
    // A condition an aura makes it immune to has no effect while it is in the aura (Aura of Courage); nor one a spell makes it immune to while the spell lasts (Heroism).
    if (def && !auras.some((a) => a.immune.includes(id)) && !spelled.includes(id) && !(noInvisible && id === 'invisible')) yield { name: def.name, modifiers: def.modifiers, level: inst.level ?? 1, condition: id };
  }
  for (const a of auras) if (a.modifiers.length) yield { name: a.name, modifiers: a.modifiers, level: 1 };
  for (const trait of CONTENT.monsters[e.tpl]?.traits ?? []) yield { name: trait.name, modifiers: trait.modifiers, level: 1 };
  for (const gear of untrainedGear(e)) yield { name: `${gear}, no training`, modifiers: UNTRAINED, level: 1 };
  // A form's stat block brings its traits (a wolf's Pack Tactics in Wild Shape; forms.js).
  for (const trait of CONTENT.monsters[e.form?.block]?.traits ?? []) yield { name: trait.name, modifiers: trait.modifiers, level: 1 };
  // A built character's features that are always on (Danger Sense, Feral Instinct), as derive() made them.
  for (const f of e.feats ?? []) if (f.modifiers) yield { name: f.name, feat: f.id, modifiers: f.modifiers, level: 1, ...(f.own ? { own: f.id } : {}) };
}

// Flyby (a trait with `flyby: true`; SRD: "doesn't provoke an Opportunity Attack when it flies out of an enemy's reach"): does a move of `e` provoke none? It must have the trait, from its pack monster or
// summon block or from the stat block of the form it has taken (Wild Shape lays a beast's traits over the druid); a Speed to fly in its present shape (a flyer with no Fly Speed provokes); and the move must
// be a flight (#1521, DEBT W42). `way`: the places the move goes through, in order (none: asked of the creature where it is, as the brain asks before it picks a move). It is a flight when it sets off in
// the air or goes through the air anywhere on the way (`ground`: a place on no surface and not in water), or when the caller says so (`far`: `walk` in movement.js, for a move along the ground longer than
// the feet it has without flying). SRD "Speed": a creature with more than one speed chooses which to use when it moves, "fly 10 feet, walk 10 feet, and leap into the air to fly 20 feet more"; "Fly Speed":
// it can "travel through the air" and "stay aloft until you land". So a move that leaves the ground or comes down to it is flown (taking off is the leap into the air; a flyer coming down is aloft until it
// has landed), and one that keeps to the ground from end to end, within the feet it has for walking, is walked and provokes as anyone's does. The engine picks the steps of a move, not the mover, so a move
// that is a flight anywhere is read as flown from its first step to its last: a step along the ground before the take-off or after the landing is not held against it.
export const flyby = (s, e, way = [], far = false) => !!e?.pos && speedOf(s, e, 'fly') > 0 && [e.tpl, e.form?.block].some((id) => id !== undefined && [CONTENT.monsters[id], CONTENT.summons?.[id]].some((d) => d?.traits?.some((t) => t.flyby === true)))
  && (far || [e.pos, ...way].some((h) => !ground(s.map, h)));

// Does a modifier's `scope` hold for this roll? `scope.skill` or `scope.ability` limits a check
// (or a save) to one skill or ability; `sit.skill` and `sit.ability` say what the roll is.
function inScope(m, sit) {
  if (!m.scope) return true;
  if (m.scope.skill !== undefined && m.scope.skill !== sit.skill) return false;
  if (m.scope.ability !== undefined && m.scope.ability !== sit.ability) return false;
  // A check made with that tool (`sit.tool`); a check with no tool is not in the scope of a tool.
  if (m.scope.tool !== undefined && m.scope.tool !== sit.tool) return false;
  // A save to avoid or end a condition: `sit.conditions` are those the save is about.
  if (m.scope.condition !== undefined && !(sit.conditions ?? []).includes(m.scope.condition)) return false;
  // A save against magic that puts a creature to sleep (`sit.sleep`, #1617: a save step's `sleep`): the Elf's Trance.
  if (m.scope.sleep !== undefined && !sit.sleep) return false;
  // A check made to find a creature (#1358, Hunter's Mark) is no part of what `modifiers()` adds up: one Search is rolled against everything hidden, and `finds` says which creatures it is made against with Advantage.
  if (m.scope.find !== undefined) return false;
  return true;
}
// `scope: { find: true }` with `against` (#1358; docs/specs/rules-expansion.md, "Build notes: Hunter's Mark finds, Faerie Fire's colour"): the creatures `e` has Advantage to find when it makes this check
// (`sit.skill`: the Search action's Perception), as [{ id, name }]: the creature each lasting part is held against and the effect's name. It reads the searcher's own lasting effects and nothing else:
// not where the marked creature is, whether it hides, lives, or is in play at all, so that what a roll shows of the mark never hangs on a creature the party may not know of.
export function finds(s, e, sit = {}) {
  const out = [];
  for (const src of sources(s, e)) {
    if (typeof src.against !== 'string') continue;
    for (const m of src.modifiers) {
      if (m.on !== 'check' || m.op !== 'advantage' || m.scope?.find !== true) continue;
      if (m.scope.skill !== undefined && m.scope.skill !== sit.skill) continue;
      if (!(m.when ?? []).every((tag) => judge(tag, { ...sit, self: e }, s) === true)) continue;
      out.push({ id: src.against, name: src.name });
    }
  }
  return out;
}

// The armour a built character wears, from its sheet: the suit named on it, or a worn magic suit's base (a magic suit is
// worn only when equipped and, if it needs it, attuned). A creature in a form wears none (it melds into the form), and a
// record with no sheet (a monster, a hand-typed starter) is not known to wear anything: the engine does not guess.
export function armourWorn(e) {
  if (!e?.sheet || e.form) return null;
  // (derive.js has the same rule as itemBase; it cannot be imported here without a new import cycle.)
  for (const x of Array.isArray(e.sheet.items) ? e.sheet.items : []) {
    const def = x && typeof x === 'object' ? CONTENT.items[x.item] : null;
    if (def?.wear !== 'armour' || x.equipped !== true || (def.attune && x.attuned !== true)) continue;
    const want = def.base?.armour, pool = CONTENT.armour, ok = (id) => Object.hasOwn(pool, id) && (want === 'any' ? pool[id].category !== 'shield' : Array.isArray(want) && want.includes(id));
    const base = x.base !== undefined ? (ok(x.base) ? pool[x.base] : null) : Array.isArray(want) && want.length === 1 ? pool[want[0]] : null;
    // Mithral (SRD "Mithral Armor"): the suit has no Stealth Disadvantage.
    if (base && def.mithral === true && base.stealth !== undefined) { const { stealth, ...rest } = base; return rest; }
    return base;
  }
  return e.sheet.armour ? CONTENT.armour[e.sheet.armour] ?? null : null;
}

// Everything that applies to creature `e` at `hook` in this situation, added up:
//   { add, mul (what a Speed is multiplied by), set, advantage: [reasons], disadvantage: [reasons], autoFail, autoSucceed, crit,
//     resist, vulnerable, immune,   (the last three: true for all damage, or a list of types)
//     dice: [{ dice, name }],       dice to roll and add when the roll is made
//     min, max,                     the least and the most the number may be (Barkskin: AC at least 17)
//     baseAc, baseAcFrom            the best base Armor Class a `baseAc` modifier gives (Mage Armor: 13 + Dexterity), or null, and whose it is
//     unsure: [names]               on a save, the traits like Magic Resistance that could not be judged because the save's source is not said (`sit.magic`)
//     from                          on the ac hook, the names of the effects whose other modifiers applied
//     dealt: [{ value, types, name }]   for damage.dealt: extra damage of those types, or added to the damage
//     used: [parts]                 single-use modifiers that applied, for the roll's maker to use up
//     floor, floorBy                a d20 lower than `floor` counts as it (Reliable Talent), and whose it is
//     lent: [{ name, skill? | tool? }]  for a check: the skill or tool a `proficient` modifier makes it proficient with (docs/specs/homebrew-subclasses.md, addition C);
//                                   `checkBonus` adds the Proficiency Bonus for it once, and only if the creature is not proficient already
//     retort: [{ dice, type, name }]    for attack.received: damage the attacker takes when the attack hits (Fire Shield; `retort`, `opposite` turns Cold and Fire round)
//     mirror: [{ by, within, name, fx }]  for damage.taken: the creature (`by`, the effect's caster) that takes the same damage, while within `within` feet (Warding Bond; `mirror`, engine/resolve.js `damage`)
//     duplicates: [{ part, name }]      for attack.received: the lasting parts that hold a count of duplicates (Mirror Image; `duplicates`, `part.modifier.value` is the number left; engine/resolve.js `rollToHit`)
//     taken: [{ value, types, name, once, key }] }   for damage.taken: an amount (or dice) added
//                                   to damage of those types (all, if none), at most once a turn if `once`
// `side` says which end of an attack `e` is on, for wording the reasons as the log always has
// ("target prone"). Pass '' where there are no sides, such as a saving throw ("Restrained").
// The hooks a plain number on `d20` is added at: the D20 Tests. A death save and a Concentration save ask for `save` as well.
// The skills a creature is proficient in: its own, a stat block's listed bonuses, and one a lasting effect lends it for a while. What it can Help an ally's check with (the `help` action).
export const proficientSkills = (s, e) => Object.keys(SKILLS).filter((k) => e.skills?.includes(k) || e.skillBonus?.[k] !== undefined
  || modifiers(s, e, 'check', { target: e, skill: k, ability: SKILLS[k] }, '').lent.some((x) => x.skill === k));
// The reason an attack roll's Advantage is given when the Help came from a creature the party does not know of: the DM reads it, and players are sent the roll without it (view-events.js).
export const UNSEEN_HELP = 'Help (unseen helper)';
// The type that answers another, for a `retort` with `opposite` (Fire Shield: a warm shield resists Cold and burns with Fire, a chill shield the other way).
export const OPPOSITE = { cold: 'fire', fire: 'cold' };
const D20_TESTS = ['attack.roll', 'check', 'save', 'initiative'];
export function modifiers(s, e, hook, sit = {}, side = 'attacker') {
  const out = { add: 0, mul: 1, set: null, advantage: [], disadvantage: [], autoFail: false, autoSucceed: false, crit: false, critDie: 0,
    resist: [], vulnerable: [], immune: [], dice: [], taken: [], dealt: [], retort: [], mirror: [], duplicates: [], min: null, max: null, used: [], rescue: [], floor: null, floorBy: null, lent: [], baseAc: null, from: [], unsure: [] };
  // The Sleep spell's own words (#1617): "Creatures that don't sleep, such as elves, or that have Immunity to the Exhaustion condition automatically succeed on saves against this spell." A creature with that immunity (a monster's
  // condition immunities, or a spell or aura that lends it) succeeds; the elf's Trance is a modifier of its species (`scope: { sleep: true }`). Only the Sleep spell's save says `'spell'`: the same magic from a Symbol is the Trance's alone.
  if (sit.sleep === 'spell' && (hook === 'save' || hook.startsWith('save.')) && immuneTo(s, e, 'exhaustion')) out.autoSucceed = true;
  // Proficiency for a time (addition C): found first, so that a modifier that asks `check.proficient` (Reliable Talent) counts it, whichever comes first.
  if (hook === 'check') {
    for (const src of sources(s, e)) {
      if (src.against && sit.target?.id !== src.against) continue;
      for (const m of src.modifiers) {
        if (m.on !== 'check' || m.op !== 'proficient' || !inScope(m, sit)) continue;
        // A proficiency names its skill or its tool (the gate says so); `chosen` that was never filled in matches nothing, and anything else that skipped the gate is not read.
        const skill = typeof m.scope?.skill === 'string' && m.scope.skill === sit.skill ? m.scope.skill : undefined, tool = typeof m.scope?.tool === 'string' && m.scope.tool === sit.tool ? m.scope.tool : undefined;
        if ((skill === undefined) === (tool === undefined)) continue;
        out.lent.push({ name: src.name, ...(skill !== undefined ? { skill } : { tool }) });
      }
    }
    if (out.lent.length) sit = { ...sit, proficient: true };
  }
  // SRD "Armor": if the Armor table shows Disadvantage in the Stealth column, the wearer has Disadvantage on Dexterity (Stealth) checks.
  if (hook === 'check' && sit.skill === 'stealth') { const suit = armourWorn(e); if (suit?.stealth === 'disadvantage') out.disadvantage.push(suit.name); }
  const once = new Set();
  for (const src of sources(s, e)) {
    if (src.against && sit.target?.id !== src.against) continue;
    if (src.except && sit.attacker?.id === src.except) continue;
    // The Help action (engine/features.js `help`): a distraction holds for an attack roll by an ally of the helper, never the helper's own; no Help raises a passive score, which is no roll.
    if (src.help && (sit.passive || (hook === 'attack.received' && !(sit.attacker && sit.attacker.id !== src.source && sit.attacker.side === src.help.side)))) continue;
    for (const m of src.modifiers) {
      if (m.on !== hook && !(m.on === 'd20' && !m.onFail && D20_TESTS.includes(hook) && !sit.passive)) continue;      // `d20`: a number added to every D20 Test (Raise Dead's penalty); a passive score is no roll
      if (!(m.when ?? []).every((tag) => judge(tag, { ...sit, self: e }, s) === true)) continue;      // not known to hold: not applied
      if (m.spell !== undefined && sit.spellId !== m.spell) continue;                                 // only that spell's damage (Agonizing Blast)
      if (src.own && m.on === 'damage.dealt' && m.when?.includes('attack.weapon') && sit.item !== src.own) continue;      // a magic weapon's own damage: only for a hit with it
      if (m.from !== undefined && !fromHolds(s, e, m, hook, sit)) continue;                          // only against creatures of those types (Protection from Evil and Good)
      // `unsensed: true` (Blur, #2295: "An attacker is immune to this effect if it perceives you with Blindsight or Truesight").
      if (m.unsensed === true && sit.attacker && perceivesTruly(s, sit.attacker, e)) continue;
      if (!inScope(m, sit)) continue;
      // Magic Resistance (`magic: true` on a saving throw): Advantage only when the save's source is magical (`sit.magic`, said by the one rolling it). A source the engine cannot classify
      // (`sit.magic` left out) gives none, and is listed in `unsure` so the roll's maker can tell the DM; a source known to be mundane gives none and says nothing.
      if (m.magic === true && m.op === 'advantage' && (hook === 'save' || hook.startsWith('save.')) && sit.magic !== true) { if (sit.magic === undefined) out.unsure.push(src.name); continue; }
      // Freedom of Movement: a Speed the creature keeps against spells (`speedOf`) leaves out what a spell's lasting effect takes off it.
      if (sit.keepSpeed && hook === 'speed' && src.magic && (m.op === 'set' || (m.op === 'add' && typeof value_(m, src) === 'number' && value_(m, src) < 0))) continue;
      // `stack: false`: of several of one name, the first applies and the rest wait (Sundering Blow).
      if (m.stack === false) { if (once.has(src.name)) continue; once.add(src.name); }
      // `baseAc` (Mage Armor): the best base Armor Class any of them gives, from the creature's own score (acOf, engine/rolls.js, says whether it is better than its own).
      if (m.op === 'baseAc') { const sc = e.abil?.[m.value?.ability]; if (Number.isInteger(sc)) { const n = m.value.base + Math.floor((sc - 10) / 2); if (out.baseAc === null || n > out.baseAc) { out.baseAc = n; out.baseAcFrom = src.name; } } continue; }
      // `retort` (Fire Shield): the attacker of a hit takes `value` dice of the type; the roll's maker (engine/resolve.js `retort`) rolls and deals it. A type that is not cold or fire under `opposite` (never from a linted spell) is no retort.
      if (m.op === 'retort') { const type = m.types?.[0], dealt = m.opposite === true ? OPPOSITE[type] : type; if (typeof m.value === 'string' && typeof dealt === 'string') out.retort.push({ dice: m.value, type: dealt, name: src.name }); continue; }
      // `duplicates` (Mirror Image): a count kept on the lasting part (`value`, counted down as duplicates are hit); the roll's maker (engine/resolve.js `rollToHit`) rolls for them and counts them down. A part with no count left holds none.
      if (m.op === 'duplicates') { if (src.part && Number.isInteger(m.value) && m.value > 0) out.duplicates.push({ part: src.part, name: src.name }); continue; }
      // `mirror` (Warding Bond): the effect's caster takes the same damage this creature takes; the damage's maker (engine/resolve.js `damage`) deals it. An effect with no caster, or a distance that is no number, shares nothing.
      if (m.op === 'mirror') { if (typeof src.source === 'string' && Number.isFinite(m.within)) out.mirror.push({ by: src.source, within: m.within, name: src.name, fx: src.key }); continue; }
      if (hook === 'ac') out.from.push(src.name);                  // what changed an Armor Class, for the sheet to name
      // `{ speed: 1 }` on a `speed.fly`, `speed.climb` or `speed.swim` set: the creature's own walking Speed as it is now, before anything changes it (Spider Climb); a species' Fly Speed has it baked in already.
      const value = m.value && typeof m.value === 'object' ? (m.value.speed === 1 ? e.speed ?? 0 : m.value.perLevel * src.level) : m.value;
      const reason = src.help?.quiet ? UNSEEN_HELP : src.condition && side ? `${side} ${src.condition}` : src.name;
      // `onFail`: dice added only after the roll failed (Bardic Inspiration, Peerless Skill); the
      // roll's maker decides (engine/rolls.js, rescue), so nothing is added or used up here.
      if (m.onFail || m.after) { out.rescue.push({ value, name: src.name, ...(src.part ? { part: src.part } : {}), ...(src.feat ? { feat: src.feat } : {}), ...(m.after ? { after: true } : {}), ...(m.cost ? { cost: m.cost } : {}) }); continue; }
      if (m.uses && src.part) out.used.push(src.part);         // one use: the roll that takes it ends it (durations.useUp)
      if (m.op === 'add' && hook === 'damage.dealt') out.dealt.push({ value, types: m.types ?? null, name: src.name, ...(m.atLeast ? { atLeast: m.atLeast } : {}), ...(m.once === 'turn' ? { once: true, key: `${src.name}:${e.id}` } : {}) });
      else if (m.op === 'add' && hook === 'damage.taken') out.taken.push({ value, types: m.types ?? null, name: src.name, once: m.once === 'turn', key: `${src.key ?? src.name}:${e.id}` });
      else if (m.op === 'add' && typeof value === 'string') out.dice.push({ dice: value, name: src.name });
      else if (m.op === 'add') out.add += value;
      else if (m.op === 'set') out.set = out.set === null ? value : Math.min(out.set, value);
      else if (m.op === 'mul') out.mul *= value;                              // a Speed doubled (Haste)
      else if (m.op === 'min') out.min = out.min === null ? value : Math.max(out.min, value);
      else if (m.op === 'max') out.max = out.max === null ? value : Math.min(out.max, value);
      else if (m.op === 'floor') { if (value > (out.floor ?? 0)) { out.floor = value; out.floorBy = src.name; } }
      else if (m.op === 'advantage') { if (!(src.help && out.advantage.includes(reason))) out.advantage.push(reason); }      // two Helps on one creature are said once (both are used)
      else if (m.op === 'disadvantage') out.disadvantage.push(reason);
      else if (m.op === 'autoFail') out.autoFail = true;
      else if (m.op === 'autoSucceed') out.autoSucceed = true;
      else if (m.op === 'crit') out.crit = true;
      else if (m.op === 'critDie') out.critDie += value;                    // more of the weapon's die on a Critical Hit (resolveAttack)
      else if (m.op === 'resist' || m.op === 'vulnerable' || m.op === 'immune') {
        if (!m.types) out[m.op] = true; else if (out[m.op] !== true) out[m.op].push(...m.types);
      }
    }
  }
  // Magic Circle: a creature of a chosen type has Disadvantage on attack rolls against targets the circle protects.
  if (hook === 'attack.roll' && sit.target) for (const fx of wardsBinding(s, e)) if (!fx.zone.ward.bar && wardCovers(s, fx, sit.target)) out.disadvantage.push(fx.name);
  return out;
}

// A creature's senses and what lasting effects lend it for a while (True Seeing: `{ on: 'senses', op: 'set', value: 120, scope: { sense: 'truesight' } }`): the longer range of each wins.
export function sensesOf(s, e) {
  const out = { ...(e.senses ?? {}) };
  for (const src of sources(s, e)) for (const m of src.modifiers) {
    if (m.on !== 'senses' || m.op !== 'set' || typeof m.scope?.sense !== 'string' || typeof m.value !== 'number') continue;
    if (m.value > (out[m.scope.sense] ?? 0)) out[m.scope.sense] = m.value;
  }
  return out;
}

// The longest leap a lasting effect lends for 10 feet of movement once a turn (Jump: `{ on: 'leap', op: 'set', value: 30 }`), in feet, or 0.
export function leapOf(s, e) {
  let best = 0;
  for (const src of sources(s, e)) for (const m of src.modifiers) if (m.on === 'leap' && m.op === 'set' && Number.isInteger(m.value) && m.value > best) best = m.value;
  return best;
}

// Whether the healing a creature regains counts its dice at their highest (Beacon of Hope: `{ on: 'healing', op: 'max' }`, #1367): the name of the first lasting effect that says so, or null.
// engine/rolls.js `heal` asks it for every healing that was rolled.
export function healsMax(s, e) {
  if (!e) return null;
  for (const src of sources(s, e)) for (const m of src.modifiers) if (m.on === 'healing' && m.op === 'max') return src.name;
  return null;
}

// Is the creature unable to regain Hit Points (Chill Touch: `{ on: 'healing', op: 'deny' }`, #2195)? engine/rolls.js asks it wherever Hit Points are regained.
export function healBarred(s, e) {
  return !!e && sources(s, e).some((src) => src.modifiers.some((m) => m.on === 'healing' && m.op === 'deny'));
}

// Does a lasting effect let the creature walk on this surface (Water Walk: `{ on: 'surface', op: 'immune', scope: { surface: 'water' } }`)? Only water is known so far.
export function walksOn(s, e, surface = 'water') {
  for (const src of sources(s, e)) for (const m of src.modifiers) if (m.on === 'surface' && m.op === 'immune' && m.scope?.surface === surface) return true;
  return false;
}

// How a creature breathes, for the breath rule under water (SRD "Suffocation"; docs/specs/fly-swim-control.md, "Build notes (E2)"):
//   `water`: it breathes water as well as whatever it breathes otherwise, so under water it does not run out of breath. A lasting effect of a `breath`
//            modifier (Water Breathing), or a trait of its stat block (or of the form it has taken) with the id `amphibious` or `water-breathing`.
//   `judged`: whether the engine can say that it needs air. A character, and a creature of a living kind (beast, humanoid, dragon, monstrosity, giant,
//            fey) breathes air. For any other kind (an Undead, a Construct, an Elemental, an Ooze, a Plant, an Aberration, a Celestial, a Fiend)
//            the SRD says nothing either way, and a creature with no stat block of its own says nothing at all: the engine does not guess, and the DM is told.
//   `hold`:  the seconds it holds its breath: 1 minute plus its Constitution modifier in minutes, 30 seconds at least; 1 hour for a `hold-breath` trait.
const LIVING = ['beast', 'humanoid', 'dragon', 'monstrosity', 'giant', 'fey'];
export function breathOf(s, e) {
  let water = false;
  for (const src of sources(s, e)) for (const m of src.modifiers) if (m.on === 'breath' && m.op === 'immune') water = true;
  const blocks = [e.tpl, e.form?.block].filter((id) => typeof id === 'string').map((id) => (Object.hasOwn(CONTENT.monsters, id) ? CONTENT.monsters[id] : Object.hasOwn(CONTENT.summons ?? {}, id) ? CONTENT.summons[id] : null)).filter(Boolean);
  const traits = blocks.flatMap((b) => b.traits ?? []);
  if (traits.some((t) => t.id === 'amphibious' || t.id === 'water-breathing')) water = true;
  const kind = typeOf(e);                          // a form never changes the creature's type (SRD Wild Shape)
  const judged = e.kind === 'pc' || (typeof kind === 'string' && LIVING.includes(kind));
  const con = Math.floor(((e.abil?.con ?? 10) - 10) / 2);
  // A Hold Breath trait states its time in its text ("for 10 minutes", "for 1 hour": the SRD's hippopotamus, whale and the rest); the longest, in seconds.
  let held = 0;
  for (const t of traits) if (t.id === 'hold-breath') { const m = /(\d+) (hour|minute)/.exec(t.text ?? ''); held = Math.max(held, m ? +m[1] * (m[2] === 'hour' ? 3600 : 60) : 3600); }
  return { water, judged, hold: held ? Math.max(30, held) : Math.max(30, (1 + con) * 60) };
}

// A number kept within what `min` and `max` modifiers allow.
export const bounded = (m, n) => Math.min(m.max ?? Infinity, Math.max(m.min ?? -Infinity, n));

// Can `e` hover because of something lasting? A `speed.fly` modifier that says `hover: true` (Fly, Wind Walk) lends hovering with the Fly Speed and takes it away when it ends: nothing is written to the creature (#1206).
export function hoversBy(s, e) {
  for (const src of sources(s, e)) for (const m of src.modifiers) if (m.on === 'speed.fly' && m.op === 'set' && m.hover === true) return true;
  return false;
}
// Encumbrance (rules-expansion.md, R12; carrying.js): what `e` carries under the table's rule, its `band` the one the rule acts on; null where
// nothing is counted (the rule off, or not a hero). The `carry` hook's `add` is how many sizes larger it counts as (Powerful Build).
export function burdenOf(s, e) {
  const rule = tableRule(s, 'encumbrance');
  if ((rule !== 'capacity' && rule !== 'strict') || !countsLoad(e)) return null;
  const load = loadOf(e, CONTENT, modifiers(s, e, 'carry').add);
  return load.band === 'half' && rule !== 'strict' ? { ...load, band: 'clear' } : load;
}

// A creature's Speed after everything that changes it. Never below 0.
// `mode` is walk (the default), climb, swim, fly or burrow; a creature without that way of moving has 0.
export function speedOf(s, e, mode = 'walk') {
  const speed = freeSpeedOf(s, e, mode);
  // What it carries, after every other change, every way of moving. With the rule off this is one lookup.
  return speed > 0 && tableRule(s, 'encumbrance') !== 'off' ? ladenSpeed(burdenOf(s, e)?.band, speed) : speed;
}
// The same before what it carries (engine/burden.js reads it, to move a turn's feet by what the load alone changed).
export function freeSpeedOf(s, e, mode = 'walk') {
  let base = mode === 'walk' ? e.speed ?? 0 : e.speeds?.[mode] ?? 0;
  // A Fly, Climb or Swim Speed something gives for a while (Dragon Wings: `speed.fly` set 60; Spider Climb: `speed.climb` set `{ speed: 1 }`), if it is more than its own.
  if (mode === 'fly' || mode === 'climb' || mode === 'swim') { const f = modifiers(s, e, `speed.${mode}`); if (f.set !== null) base = Math.max(base, f.set); }
  let m = modifiers(s, e, 'speed');
  // Freedom of Movement (`{ on: 'speed', op: 'immune', magic: true }`): what the lasting effect of a spell takes off the Speed is left out.
  if (m.immune === true) m = modifiers(s, e, 'speed', { keepSpeed: true });
  return base > 0 ? Math.max(0, bounded(m, (m.set !== null ? m.set : base + m.add) * m.mul)) : 0;
}
