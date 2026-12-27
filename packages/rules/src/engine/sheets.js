// Making creatures from templates and character sheets, and remaking one when its sheet changes
// (engine.js).
import { CONTENT, MONSTER_ACTIONS, MONSTERS, SPELLS } from '../content/index.js';
import { lintRecord, monsterCastIds } from '../content/schema.js';
import { gridOf } from '../grid.js';
import { ground, overlapAt } from '../space.js';
import { xpFor } from '../rewards.js';
import { barriers } from '../walls.js';
import { copiesOf, defaultHands, looseOf } from '../weapons.js';
import { classesOf, derive, itemName, itemReady, missingOf, missingSpeciesOf, switchUse, validate } from '../derive.js';
import { fail, featOf, hbId, hpOpts, living, RuleError } from './shared.js';
import { fitsOn } from './world.js';
import { effectsOf, endEffect } from '../durations.js';
import { FORM_FIELDS, WHOLE_FIELDS } from '../forms.js';

// A creature now in Heavy armor (its sheet or record changed) ends what it can't keep up in it: a
// feature's lasting effect whose action is `unless: 'heavy'` (Rage: "it ends early if you don Heavy armor").
export function donned(s, e, ev) {
  // A modifier that says `ends: { on: 'armour' }` (Mage Armor: "The spell ends early if the target dons armor") ends with the effect it is part of as soon as the
  // creature is made again wearing any armour: it cannot have been put on over armour, so armour found on it is armour donned.
  if (e.armour && e.armour !== 'none') for (const fx of [...effectsOf(s)]) if (fx.parts.some((p) => !p.ended && p.target === e.id && p.ends?.on === 'armour')) endEffect(s, ev, fx, `${e.name} donned armor`);
  if (e.armour !== 'heavy') return;
  for (const fx of [...effectsOf(s)]) if (fx.source === e.id && fx.feature && featOf(e, fx.feature)?.action?.unless === 'heavy') endEffect(s, ev, fx, `${e.name} donned Heavy armor`);
}

// A pack monster's spellcasting (DEBT M6, stage 1; docs/specs/ai-casting.md, "Monster spellcasting (M6), stage 1"): each group of a trait's `cast`
// (content/schema.js) is a feature with `freeCast`, as a hero's Magic Initiate or Fey Touched is, so the one way a feature casts without a slot
// (engine/casting.js with `via`; a Reaction spell by `freeReaction`, engine/rolls.js) casts the monster's spells too: at will, or a pool of uses
// that a Long Rest gives back (rests.js, as any feature's), at the level the stat block says (`freeCast.level`). The ability is the creature's
// `castAbil`, so its DC and attack bonus are 8 + Proficiency Bonus + the modifier and Proficiency Bonus + the modifier, which the linter holds
// equal to the numbers the stat block prints. The feature takes the trait's id (one group) or `<trait id>-<n>` (schema.js, `monsterCastIds`).
// { feats, castAbil } for a monster with a casting trait, or null.
export function blockCasts(m) {
  const feats = [];
  let castAbil = null;
  for (const t of Array.isArray(m?.traits) ? m.traits : []) {
    const c = t?.cast;
    if (!c || !Array.isArray(c.groups)) continue;
    castAbil ??= c.ability;
    const ids = monsterCastIds(t);
    c.groups.forEach((g, i) => feats.push({
      id: ids[i], name: t.name,
      freeCast: { spells: [...g.spells], ...(g.atWill ? { atWill: true } : {}), ...(g.level ? { level: g.level } : {}), ...(g.self ? { self: true } : {}) },
      ...(g.day ? { uses: { max: g.day, recharge: 'long' } } : {}),
    }));
  }
  return feats.length ? { feats, castAbil } : null;
}

export function makeEntity(tpl, over = {}) {
  const t = structuredClone(tpl);
  // A creature made from a pack monster carries its own copy of the monster's actions.
  if (!t.actions && over.tpl && MONSTER_ACTIONS[over.tpl]) t.actions = structuredClone(MONSTER_ACTIONS[over.tpl]);
  // And the features of its spellcasting, with the ability they use (above).
  const casts = !t.feats && over.tpl && Object.hasOwn(CONTENT.monsters, over.tpl) ? blockCasts(CONTENT.monsters[over.tpl]) : null;
  if (casts) { t.feats = casts.feats; t.castAbil ??= casts.castAbil; }
  if (over.pos && over.pos.z === undefined) over = { ...over, pos: { ...over.pos, z: 0 } };
  return {
    kind: 'npc', side: 'foe', owner: null, level: 0, size: 'medium', speeds: {}, senses: {}, saveProf: [], saveBonus: {}, skills: [], expertise: [], tools: [], skillBonus: {}, features: {}, attacks: [], spells: [],
    slots: {}, resist: [], vuln: [], immune: [], gear: [], ...t,
    maxHp: t.hp, slotsMax: { ...(t.slots || {}) }, uses: { secondWind: t.features?.secondWind || 0, ...featureUses(t) },
    ...(t.hitDie ? { hd: t.level } : {}),
    ...(t.hitDice ? { hdBy: { ...t.hitDice } } : {}),                 // Hit Dice of several sizes, left of each (several classes)
    // A creature with a legendary block (docs/specs/legendary.md, Decision 2) starts with everything: nothing spent, not in its lair, its uses not shown.
    ...(t.legendary ? { legend: freshLegend() } : {}),
    cond: {}, death: { s: 0, f: 0 }, dead: false, reactionUsed: false, ...over,
    // A party character's Experience Points: the total its level starts at, unless it has its own.
    ...((over.kind ?? t.kind) === 'pc' ? { xp: Number.isInteger(over.xp ?? t.xp) ? (over.xp ?? t.xp) : xpFor(over.level ?? t.level ?? 1) } : {}),
    // The weapons a party character made from a sheet's record holds (docs/specs/hands.md, Decision 1; nothing is refused by them yet): what its record's weapons give (`defaultHands`). A creature of any other kind (a monster, a DM's
    // character of the foe side) has none, and a record that names no weapon leaves the field out; `migrate` gives hands to exactly the same (a character with a sheet and a weapon to hold), so a save and a load give the same creature.
    // A built character that holds nothing is given the empty list where its sheet is set (`carryPlay`, `setSheet`).
    ...((over.kind ?? t.kind) === 'pc' && defaultHands(t).length ? { hands: defaultHands(t) } : {}),
  };
}
// A built character's features with uses (Rage, Second Wind, Channel Divinity) start full. Kept in
// `uses` by feature id, beside the hand-typed record's `secondWind`.
// What a creature has spent of its legendary block (`e.legendary`): uses since its last turn began, Legendary Resistance since its last Long Rest,
// the options that cannot be taken again until its next turn, the DM's marks. Spent, not left, so that a lair mark moves nothing that was spent.
export const freshLegend = () => ({ acts: 0, resisted: 0, again: {}, lair: false, show: false });
const featureUses = (t) => Object.fromEntries((t.feats ?? []).filter((f) => f.uses).map((f) => [f.id, f.uses.max]));

// Make a character again from a new record, carrying over what play has done to it. Validates
// everything before it changes anything.
// A built character's sheet changed by an item (given, worn, attuned): checked whole, then the character is made
// again from it. Refused, nothing changes.
// A problem the sheet already had before the change (a choice a later version of the rules added: Fiendish
// Resilience on a warlock saved before #232) does not stop a change that has nothing to do with it.
export const newProblems = (before, sheet) => { const had = new Set(before ? validate(before) : []); return validate(sheet).filter((p) => !had.has(p)); };
export function resheet(s, e, sheet, ev) {
  const problems = newProblems(e.sheet, sheet);
  problems.length === 0 || fail(`That can't be done. ${problems[0]}`);
  remake(s, e, derive(sheet, hpOpts(s)).record, sheet, ev);
}
// A character made again from the sheet it already has (`refresh`): the sheet is checked whole, and a problem it has is named.
// Unlike `resheet`, a problem the sheet had all along is not let through: the point is a sheet that plays as it is now.
export function refreshOne(s, e, ev) {
  if (e.kind !== 'pc') return refreshMonster(s, e, ev);          // a monster is made again from its stat block, below
  e.sheet || fail(`${e.name} was typed in by hand and has no sheet to refresh from.`);
  !e.form || fail(`${e.name} is in the form of a ${e.form.name}. Leave the form first.`);
  // A stored sheet is old data and may be malformed in ways `validate` does not expect: any throw is a problem with the sheet.
  let sheet, problems, record;
  try { sheet = structuredClone(e.sheet); problems = validate(sheet); if (problems.length === 0) record = derive(sheet, hpOpts(s)).record; }
  catch (err) { fail(`Its sheet could not be read: ${err instanceof Error ? err.message : String(err)}`); }
  problems.length === 0 || fail(`${e.name}'s sheet can't be played as it is. ${problems[0]}`);
  remake(s, e, record, sheet, ev);
}
// A monster made again from its stat block (`refresh` with a monster for `actor`; docs/specs/grapple-shove.md): a placed monster from before the block
// gained something (the grapple defaults, a trait, a corrected number) has it now, and keeps what play and the DM did to it.
// Every field of a creature is either REMADE from the block or KEPT; none is lost by being forgotten here: a field that is neither named below nor
// made by the block is kept as it is, so a kind of play state added later stays.
//   Remade (`FROM_BLOCK`): what the block gives. Armor Class, Speeds (but see kept), senses, abilities, saves, skills, defences, attacks, actions, traits and their uses, spells and slots,
//     size, Hit Point maximum, the legendary block. Where the new block has none of one, the creature has none: a trait it lost is gone.
//   Kept, by the one list `carryPlay` keeps for every remake: Hit Points as damage taken (never below 1 for one that is up; 0 stays 0, a corpse stays one), conditions, death saves, Temporary Hit Points,
//     reaction, hidden and hiding, light, who it follows, rides or is ridden by, its pocket dimension; slots, feature uses, recharges (`spent`) and daily uses (`charges`) spent; the legendary counters;
//     what the DM set with `setSpeed`; what it was given (`gear`, `coins`). Also kept, as `carryPlay` has them: a Hit Point maximum lowered by a drain (`maxLost`).
//   Kept here: who it is (id, `tpl`, name, kind, side, owner, place and height, `enc`), and what the block adds to its Hit Point maximum: Hit Point maximum gained from a lasting effect (Aid, Heroes' Feast)
//     is read back from the effect's parts, so it is not lost and not given twice when the effect ends.
//   Not touched: the fight (its place in the order and what it has used this turn live in `s.encounter`, by id), lasting effects, zones and bonds, which name it by id.
// Refused, nothing changes: no stat block (typed in by hand, or the block's pack is not loaded), a creature a spell made (a summon, a familiar: its numbers came from its caster; a pet or mount the DM bonded is not one), a creature in another form,
// one with an ability score lowered (the lowered score, and the saves and skills worked from it, would be lost: restore it first), and no room for a changed size.
// A Hit Point maximum has no way to be set by hand for a monster, and none is rolled (`hp` is the block's number): the block's, plus what is gained, less what is drained.
const FROM_BLOCK = new Set(['level', 'size', 'ac', 'hp', 'maxHp', 'speed', 'speeds', 'hover', 'senses', 'abil', 'prof', 'initBonus', 'saveProf', 'saveBonus', 'skills', 'expertise', 'tools', 'skillBonus',
  'features', 'attacks', 'actions', 'spells', 'slots', 'slotsMax', 'feats', 'castAbil', 'uses', 'resist', 'vuln', 'immune', 'conditionImmune', 'legendary']);
const SETTLED = new Set(['spent', 'charges', 'legend']);         // laid again by `carryPlay` where the new block still has the action or the legendary block
export const MONSTER_FIELDS = { remade: [...FROM_BLOCK], settled: [...SETTLED] };
// What lasting effects add to a creature's Hit Point maximum now (Aid, Heroes' Feast: a part with `hpMax`), which a block does not have.
const hpGained = (s, e) => effectsOf(s).reduce((n, fx) => n + fx.parts.reduce((m, p) => m + (!p.ended && p.target === e.id && Number.isInteger(p.hpMax) ? p.hpMax : 0), 0), 0);
export function refreshMonster(s, e, ev) {
  typeof e.tpl === 'string' || fail(`${e.name} was typed in by hand and has no stat block to refresh from.`);
  // A bond the DM made (`bond`, companions.js: a pet, a hired mount) changes nothing about the creature's numbers, so it is made again like any monster and keeps its bond (bonds name it by id).
  // A bond a spell made carries `source` (the spell) or `fx` (its lasting effect): that creature's numbers came from its caster.
  const byDm = e.bond && e.bond.source == null && e.bond.fx == null && e.bond.dominated !== true;
  ((!e.bond || byDm) && !Object.hasOwn(CONTENT.summons, e.tpl)) || fail(`${e.name} was made by a spell, and its numbers came from its caster, so a stat block cannot make it again.`);
  !e.form || fail(`${e.name} is in the form of a ${e.form.name ?? 'another creature'}. Leave the form first.`);
  Object.hasOwn(MONSTERS, e.tpl) || fail(`${e.name}'s stat block "${e.tpl.slice(0, 60)}" is not in this table's rules${hbId(e.tpl) ? ' (its homebrew pack is not loaded)' : ''}, so there is nothing to refresh from.`);
  const lowered = Object.keys(e.abilLost ?? {});
  lowered.length === 0 || fail(`${e.name} has a lowered ${lowered.map((k) => k.toUpperCase()).join(', ')} score, which a new stat block would give back. Restore it first.`);
  const block = MONSTERS[e.tpl];
  const fresh = makeEntity(block, { id: e.id, tpl: e.tpl, kind: e.kind, side: e.side, name: e.name, pos: e.pos, owner: e.owner ?? null, ...(e.type !== undefined ? { type: e.type } : {}) });
  fresh.maxHp += hpGained(s, e);
  carryPlay(e, fresh, block);
  if (effectsOf(s).some((fx) => fx.parts.some((p) => p.size && !p.ended && p.target === e.id))) fresh.size = e.size;      // Enlarge/Reduce holds through a refresh
  for (const k of Object.keys(e)) if (!(k in fresh) && !FROM_BLOCK.has(k) && !SETTLED.has(k)) fresh[k] = e[k];
  if (!e.dead && fresh.size !== e.size) needRoom(s, e, fresh.size);
  s.entities[e.id] = fresh;
  ev.push({ type: 'edited', id: e.id, hush: true });        // the DM's alone (`hush`, view-events.js): what a foe is made of is not told to players, hidden or seen
}
// Magic items of the pack onto a built character's sheet, carried and not worn, each with the next free key ("i3").
// Returns the sheet entries. Refused (a variant missing, too many items), nothing changes.
export function landItem(s, e, specs, ev) {
  const sheet = structuredClone(e.sheet), list = sheet.items ?? [], used = new Set(list.map((x) => x.id)), out = [];
  let n = 1;
  for (const spec of specs) {
    while (used.has(`i${n}`)) n++;
    const x = { id: `i${n}`, ...spec };
    used.add(x.id); list.push(x); out.push(x);
  }
  sheet.items = list;
  resheet(s, e, sheet, ev);
  return out;
}
// For loot (rewards.js): the items land on the sheet, or, if the sheet cannot take them, nothing changes and null is returned.
export function tryLand(s, e, specs, ev) {
  if (!e.sheet) return null;
  // `landItem` is a sheet edit: `resheet` derives and `remake` ends the effects the new gear ends (`afterEnd` steps are conditions and modifiers); no die is rolled, so no dice refusal can be met here (#1418, T186 (1)).
  try { return landItem(s, e, specs, ev); } catch (err) { if (err instanceof RuleError) return null; throw err; }
}
// A Speed the DM sets (`setSpeed`), written onto a creature: the one rule, used when the DM sets it and again when a
// creature is remade from its sheet (docs/specs/rules-expansion.md; DEBT T65). A way of moving at 0 is taken away.
export const WAYS = ['walk', 'climb', 'swim', 'fly', 'burrow'];
export function putSpeed(e, mode, feet, hover) {
  if (mode === 'walk') e.speed = feet; else if (feet) e.speeds[mode] = feet; else delete e.speeds[mode];
  if (mode === 'fly') { if (hover && feet) e.hover = true; else delete e.hover; }
}
// Record what the DM set in `e.speedSet` ({ walk?, climb?, swim?, fly?, burrow?: feet (0: taken away), hover?: true }), one
// key per way of moving. Set back to exactly what its sheet gives, the key goes; an empty record is deleted. A creature with
// no sheet keeps the record as set. Called after `putSpeed`; nothing is inferred from anything but the sheet's own numbers.
// A stored record kept to what a record may hold: the five ways with feet a multiple of 5 from 0 to 300, and `hover: true`.
// Anything else (not a plain object, bad entries) is dropped.
const cleanSpeedSet = (rec) => {
  const out = {};
  if (rec && typeof rec === 'object' && !Array.isArray(rec)) {
    for (const m of WAYS) if (Number.isInteger(rec[m]) && rec[m] >= 0 && rec[m] <= 300 && rec[m] % 5 === 0) out[m] = rec[m];
    if (rec.hover === true) out.hover = true;
  }
  return out;
};
export function noteSpeed(e, mode, feet, hover) {
  let base = null;
  if (e.sheet) { try { base = derive(e.sheet, { lost: e.abilLost }).record; } catch { base = null; } }      // no baseline (a sheet that will not derive): the grant is kept
  const rec = cleanSpeedSet(e.speedSet);
  const sheetFeet = base ? (mode === 'walk' ? base.speed : base.speeds?.[mode] ?? 0) : null;
  if (feet === sheetFeet) delete rec[mode]; else rec[mode] = feet;
  if (mode === 'fly') { if (hover && feet) rec.hover = true; else delete rec.hover; }
  if (Object.keys(rec).length) e.speedSet = rec; else delete e.speedSet;
}
// The record laid again over a creature just made from its sheet. Only well-formed entries are applied and kept.
function regrant(fresh, rec) {
  const out = cleanSpeedSet(rec);
  for (const m of WAYS) if (out[m] !== undefined) putSpeed(fresh, m, out[m], out.hover === true);
  if (out.hover && fresh.speeds.fly) fresh.hover = true;
  if (Object.keys(out).length) fresh.speedSet = out;
}
// For `editCharacter`: the part of a creature's `speedSet` still wanted by the record typed in. A creature typed in by hand keeps no
// record of what it was made with, so what it has now (its record and the grant together) stands for it.
function untouchedGrants(e, record) {
  const rec = cleanSpeedSet(e.speedSet), out = {};
  const now = (x, m) => (m === 'walk' ? x.speed : x.speeds?.[m]) ?? 0;
  for (const m of WAYS) if (rec[m] !== undefined && now(record, m) === now(e, m)) out[m] = rec[m];
  if (rec.hover && out.fly !== undefined) out.hover = true;
  return out;
}
// The play state of a creature that its sheet or record does not hold, carried from the creature `e` onto `fresh`, the same
// creature made again (DEBT C17). ONE list, for every remake: `remake` below (a sheet changed, a level, a rest, `refresh`)
// and `editCharacter` (a record typed in). A new kind of play state is added here and nowhere else.
// `sheet` is the new sheet, or undefined for a hand-typed record (it has no sheet, and its own gear stands).
// The spent uses of the features of a homebrew subclass whose pack is not loaded (homebrew-subclasses.md, Decision 4). Such a feature is not on the
// record, so its count waits on the creature: `usesAway: { <subclass id>: { <feature id>: spent } }`, written only while that subclass is missing.
// When it is loaded again, the features of that same subclass come back with `max - spent` uses (not below 0) and the entry is deleted. A Long
// Rest clears `usesAway` (rests.js): the uses would have recharged. A feature is the missing subclass's when its id and the subclass id share the
// longest pack prefix ("hb-<pack>-"), so a feature of another subclass, even of a pack whose id begins with this one's, is not touched.
const sharedPrefix = (a, b) => { let n = 0; while (n < a.length && n < b.length && a[n] === b[n]) n++; const cut = a.slice(0, n).lastIndexOf('-'); return cut >= 0 ? a.slice(0, cut + 1) : ''; };
function keepAway(e, fresh, sheet) {
  if (!sheet) return;
  const gone = missingOf(sheet).map((m) => m.id), had = e.usesAway ?? {}, out = {};
  for (const id of gone) if (had[id]) out[id] = { ...had[id] };
  // What the old record had that the new one lacks (its pack just went away): the spent count of each, to the missing subclass whose id shares most of its prefix.
  const now = new Set((fresh.feats ?? []).map((f) => f.id));
  for (const f of e.feats ?? []) {
    if (!f.uses || !f.id.startsWith('hb-') || now.has(f.id)) continue;
    const best = gone.map((id) => [id, sharedPrefix(id, f.id).length]).filter(([, n]) => n >= 5);
    const top = Math.max(0, ...best.map(([, n]) => n));
    for (const [id, n] of best) if (n === top) (out[id] ??= {})[f.id] = Math.max(0, f.uses.max - Math.max(0, e.uses?.[f.id] ?? 0));
  }
  // A subclass that is loaded again, and still the sheet's: the features of that same subclass take back what was spent. An entry for a subclass the
  // sheet no longer names (or that is not loaded and not missing) is dropped, and a feature of another subclass is never touched, whatever its id.
  for (const [id, spent] of Object.entries(had)) {
    if (gone.includes(id) || !classesOf(sheet).some((k) => k.subclass === id) || !Object.hasOwn(CONTENT.subclasses, id)) continue;
    const own = new Set(CONTENT.subclasses[id].features.flatMap((f) => [f.id, ...(f.options ?? []).map((o) => `${f.id}-${o.id}`)]));
    for (const f of fresh.feats ?? []) if (f.uses && own.has(f.id) && Object.hasOwn(spent, f.id)) fresh.uses[f.id] = Math.max(0, f.uses.max - spent[f.id]);
  }
  // A homebrew species whose pack is not loaded (docs/specs/species.md, Decision 5) likewise: what its features had spent waits under the species' id, by the
  // feature's id in the record (`species-...`; a sheet has one species, so every such feature is its own), and comes back when the species is loaded again.
  const goneSp = missingSpeciesOf(sheet).map((m) => m.id), spId = typeof sheet.species?.id === 'string' ? sheet.species.id : null;
  for (const id of goneSp) {
    if (had[id]) out[id] = { ...had[id] };
    for (const f of e.feats ?? []) {
      const spent = f.uses && f.id.startsWith('species-') && !now.has(f.id) ? Math.max(0, f.uses.max - Math.max(0, e.uses?.[f.id] ?? 0)) : 0;
      if (spent > 0) (out[id] ??= {})[f.id] = spent;
    }
  }
  if (spId !== null && !goneSp.length && had[spId] && Object.hasOwn(CONTENT.species, spId)) {
    for (const f of fresh.feats ?? []) if (f.uses && f.id.startsWith('species-') && Object.hasOwn(had[spId], f.id)) fresh.uses[f.id] = Math.max(0, f.uses.max - had[spId][f.id]);
  }
  if (Object.keys(out).length) fresh.usesAway = out;
}
// The size a sheet gives, or undefined for one that can't be read (old data).
const sheetSize = (sheet) => { try { return derive(structuredClone(sheet)).record.size ?? 'medium'; } catch { return undefined; } };
export function carryPlay(e, fresh, record, sheet, taken) {
  // A creature at 0 Hit Points, or dead, stays at 0 (and `dead` is carried below): a new maximum does not stand it up. One above 0 keeps
  // its damage, and at least 1.
  const lost = e.maxHp - e.hp;
  // A Hit Point maximum lowered by a drain (`maxHp` step: `maxLost`) stays lowered: the new maximum less the reduction, at least 1; a Long Rest gives it back (rests.js).
  if (e.maxLost > 0) { fresh.maxLost = Math.min(e.maxLost, Math.max(0, fresh.maxHp - 1)); fresh.maxHp -= fresh.maxLost; if (!fresh.maxLost) delete fresh.maxLost; }
  if (fresh.maxLost && e.maxLostHits) fresh.maxLostHits = e.maxLostHits;
  // An ability score lowered by a drain (`abilityDrop` step: `abilLost`) stays lowered. `remake` makes a creature from its sheet with the reduction already taken off before `derive` (its `lost`), and passes `taken`, what it took.
  // Called without `taken` (a sheet given but not derived with the reduction) the sheet's score is lowered here, at least 1 (a score of 0 is a death, kept as `dead` is).
  // A hand-typed record (no sheet) is the DM's word: the form sends the shown, lowered scores back, so they stand and the record of the reduction is carried as it was.
  if (e.abilLost) {
    fresh.abilLost = {};
    for (const [k, n] of Object.entries(e.abilLost)) {
      const here = sheet !== undefined && Number.isInteger(fresh.abil?.[k]);
      const take = taken !== undefined ? taken[k] ?? 0 : here ? Math.min(n, Math.max(0, fresh.abil[k] - 1)) : n;
      if (here && taken === undefined) fresh.abil[k] -= take;
      if (take > 0) fresh.abilLost[k] = take;
    }
    if (!Object.keys(fresh.abilLost).length) delete fresh.abilLost;
  }
  fresh.hp = e.hp > 0 && !e.dead ? Math.max(1, fresh.maxHp - lost) : 0;
  // A size the sheet did not give (Enlarge/Reduce, a feature, the DM's `setSize`) is kept: the creature is not the size its old sheet says. (A stat block has no old one to read: `refreshMonster`.)
  if (sheet !== undefined && e.sheet && (e.size ?? 'medium') !== (sheetSize(e.sheet) ?? e.size ?? 'medium')) fresh.size = e.size;
  // `riding` and `rider` (companions.md, Decision 8): a creature remade on its mount (or under its rider) rides on (DEBT W13). `coins`, the purse
  // (docs/specs/shops.md, Decision 5), is kept as `xp` is; `dice`, which rolls its controller makes with their own dice (docs/specs/outside-dice.md, Decision 1), as `reactions` is.
  for (const k of ['cond', 'death', 'dead', 'reactionUsed', 'inspired', 'reactions', 'hitChoices', 'tempHp', 'tempFx', 'follow', 'march', 'light', 'hiding', 'hidden', 'look', 'riding', 'rider', 'stealthNoted', 'away', 'vanished', 'coins', 'unloaded', 'dice']) if (e[k] !== undefined && (k !== 'look' || !record.look)) fresh[k] = e[k];
  if (sheet && e.respell !== undefined) fresh.respell = e.respell;        // the window to change spells after a rest (engine/rests.js); a record typed in has no sheet to change
  for (const [l, n] of Object.entries(fresh.slots)) fresh.slots[l] = Math.min(n, Math.max(0, n - ((e.slotsMax?.[l] ?? 0) - (e.slots?.[l] ?? 0))));      // slots spent stay spent
  for (const f of fresh.feats ?? []) {                                    // so do uses of features
    const was = featOf(e, f.id);
    if (f.uses && was?.uses) fresh.uses[f.id] = Math.max(0, f.uses.max - Math.max(0, was.uses.max - (e.uses[f.id] ?? 0)));
    if (f.relentless && e.uses?.[f.id] !== undefined) fresh.uses[f.id] = e.uses[f.id];      // Relentless Rage's uses since the last rest
    if (f.overchannel && e.uses?.[f.id] !== undefined) fresh.uses[f.id] = e.uses[f.id];     // Overchannel's uses since the last Long Rest
  }
  keepAway(e, fresh, sheet);
  // What it holds (docs/specs/hands.md, Decision 1): kept as it was, less a weapon its new record no longer has (a copy the sheet no longer lists, a magic weapon taken off) and what the hands can no longer hold (a Shield now donned).
  // A character with a sheet that holds nothing keeps nothing. A record typed in (`editCharacter`: no sheet) is remade as a sheet's is, so the two end the same: it keeps what was held, and holds nothing (no field) when that is nothing;
  // a creature that had no hands (a monster, a hand-typed character) has the new record's own, as `makeEntity` gave them.
  // Weapons it dropped lie where they fell (docs/specs/hands.md, Decision 5; R10e): kept, less a weapon its new record no longer has (a copy for each entry). Before the hands, which are asked what the person still carries.
  if (Array.isArray(e.loose)) {
    const have = (k) => (fresh.attacks ?? []).filter((a) => a.id === k && typeof a.weapon === 'string').length, left = {}, loose = [];
    for (const l of e.loose) if (typeof l?.key === 'string' && (left[l.key] = (left[l.key] ?? 0) + 1) <= have(l.key)) loose.push(l);
    if (loose.length) fresh.loose = loose; else delete fresh.loose;
  }
  if (Array.isArray(e.hands)) {
    const kept = [];
    for (const k of e.hands) if (kept.filter((x) => x === k).length < copiesOf(fresh, k) && kept.length + (fresh.shield ? 1 : 0) < 2) kept.push(k);
    if (kept.length || sheet !== undefined) fresh.hands = kept; else delete fresh.hands;
  } else if (sheet !== undefined) fresh.hands ??= [];
  // A monster's actions that recharge or have uses a day (`spent`: a recharge not yet made; `charges`: uses left, absent when none were used): what was spent stays spent, by the action's id, the new
  // maximum less what was used. An action the new block no longer has takes its record with it. Its legendary counters (`legend`: actions used, Legendary Resistance used, the lair mark) stay as they are.
  for (const def of fresh.actions ?? []) {
    const was = (e.actions ?? []).find((x) => x.id === def.id);
    if (def.recharge && e.spent?.[def.id]) (fresh.spent ??= {})[def.id] = true;
    if (def.uses && was?.uses && Number.isInteger(e.charges?.[def.id])) (fresh.charges ??= {})[def.id] = Math.max(0, def.uses.n - Math.max(0, was.uses.n - e.charges[def.id]));
  }
  if (e.legend && fresh.legend) fresh.legend = structuredClone(e.legend);
  if (fresh.hitDie && e.hd !== undefined) fresh.hd = Math.max(0, fresh.level - Math.max(0, (e.level ?? 0) - e.hd));
  // Hit Dice of several sizes: what was spent of each size stays spent.
  if (fresh.hdBy && e.hd !== undefined) {
    const had = e.hitDice ?? (e.hitDie ? { [e.hitDie]: e.level } : {}), left = e.hdBy ?? (e.hitDie ? { [e.hitDie]: e.hd } : {});
    for (const d of Object.keys(fresh.hdBy)) fresh.hdBy[d] = Math.max(0, fresh.hitDice[d] - Math.max(0, (had[d] ?? 0) - (left[d] ?? 0)));
    fresh.hd = Object.values(fresh.hdBy).reduce((a, b) => a + b, 0);
  }
  // XP earned is kept; a level given by hand starts at least at its threshold. A record typed in with a LOWER level than the
  // creature had is the DM's word: its XP is the record's own.
  if (e.kind === 'pc' && (sheet !== undefined || (record.level ?? 0) >= (e.level ?? 0))) fresh.xp = Math.max(e.xp ?? 0, fresh.xp ?? 0);      // (a monster has no Experience Points)
  // Gear handed over in play (give, loot) is kept, unless the new sheet changes the gear list itself.
  // A hand-typed record (`sheet` undefined, `editCharacter`) is the DM's word on the gear: it stands.
  // A monster's stat block lists none, so what it was given stays.
  if (e.kind !== 'pc' ? Array.isArray(e.gear) : sheet && Array.isArray(e.gear) && JSON.stringify(sheet.gear ?? []) === JSON.stringify(e.sheet?.gear ?? [])) fresh.gear = [...e.gear];
  // What the DM set with `setSpeed` is laid over what the sheet gives (a creature with no record is made exactly as before).
  // A record typed in wins: a grant stays only for a way of moving where the record's Speed is what the creature has now (the form sends
  // back what it shows, so an untouched Speed keeps the grant; a Speed the DM typed differently drops it).
  // A monster, like a creature with a sheet, is made from content, not typed in: the DM's grant is laid over what its block gives.
  if (e.speedSet !== undefined) regrant(fresh, sheet !== undefined || e.kind !== 'pc' ? e.speedSet : untouchedGrants(e, record));
  // A familiar in its pocket dimension (companions.md, stage C5c) is still this creature's: it comes with it, and only that.
  delete fresh.pocket;
  if (e.pocket !== undefined) fresh.pocket = e.pocket;
}
// A character made from a sheet that names a homebrew subclass whose pack is not loaded here keeps the id and plays without its features and
// spells (homebrew-subclasses.md, Decision 4). Told to the DM alone (`partial`), at every making of it from the sheet, a new character's too.
// A homebrew species whose pack is not loaded likewise (docs/specs/species.md, Decision 5): its own event, after the subclasses', so a sheet with no
// species tells the DM exactly what it did before. (A creature made from a record gets the species' creature type from it: `makeEntity` spreads the
// record, `type` with it, and a remade creature gets only what its new record has.)
export function tellMissing(ev, e, sheet) {
  for (const m of sheet ? missingOf(sheet) : []) ev.push({ type: 'manual', actor: e.id, name: e.name, partial: true, text: `${e.name}: its subclass "${m.id}" is not loaded at this table, so its subclass features and spells are absent until its pack is added again.` });
  for (const m of sheet ? missingSpeciesOf(sheet) : []) ev.push({ type: 'manual', actor: e.id, name: e.name, partial: true, text: `${e.name}: its species "${m.id.slice(0, 60)}" is not loaded at this table, so it has none of its species traits until its pack is added again.` });
}
// The creature itself at its new size (`...e`: its id and its ride), so the other half of a ridden pair is never in
// its way (space.js, `paired`; DEBT W13). Refused, nothing changes, when there is no room for it where it stands.
function needRoom(s, e, size) {
  const body = { ...e, size };
  (!ground(s.map, e.pos) || fitsOn(s.map, body, e.pos, barriers(s.map))) || fail(`There isn't room for ${e.name} to be ${body.size} there.`);
  !living(s).some((o) => o.id !== e.id && overlapAt(o, o.pos, body, e.pos, gridOf(s.map))) || fail(`Someone is in the way of ${e.name} growing.`);
}
// ---------- items that are switched on and off (derive.js `switchUse`: Sun Blade) ----------
// A switched-on item goes off when it is no longer worn or held where its magic works (unequipped, its Attunement ended).
export function tidySwitches(sheet) {
  for (const x of Array.isArray(sheet?.items) ? sheet.items : []) {
    const def = x?.active !== undefined ? CONTENT.items[x.item] : null;
    if (def && (!switchUse(def) || !itemReady({ x, def }))) delete x.active;
  }
}
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
// Turn an item of a built character on or off, in the middle of anything: only what the change alters is laid over the creature (its attacks, its features and
// numbers, as `derive` gives them before and after), so what play has done to it (a size, a breath held, a resource spent) stands. In a form, what the form
// replaced is changed where the form keeps it (`form.kept`, `form.absent`), so it is right when the form ends.
export function setSwitch(s, e, key, on, ev) {
  const sheet = structuredClone(e.sheet), x = sheet.items.find((y) => y.id === key);
  if (on) x.active = true; else delete x.active;
  const problems = newProblems(e.sheet, sheet);
  problems.length === 0 || fail(`That can't be done. ${problems[0]}`);
  // Both sides with what the DM set with `setSpeed` laid over them, as every other making from the sheet has it, so a Speed the DM set is not the item's to change.
  const made = (from) => {
    const x = makeEntity(derive(from, { ...hpOpts(s), lost: e.abilLost }).record, { id: e.id, kind: 'pc', side: e.side, pos: e.pos });
    if (e.speedSet !== undefined) regrant(x, e.speedSet);
    return x;
  };
  const was = made(e.sheet), now = made(sheet), replaced = e.form ? [...FORM_FIELDS, ...(e.form.whole ? WHOLE_FIELDS : [])] : [];
  for (const k of new Set([...Object.keys(was), ...Object.keys(now)])) {
    if (same(was[k], now[k]) || k === 'hp' || k === 'hands' || k === 'uses') continue;
    if (k === 'maxHp') { e.maxHp = Math.max(1, e.maxHp + now.maxHp - was.maxHp); e.hp = Math.min(e.hp, e.maxHp); continue; }
    const at = replaced.includes(k) ? e.form.kept : e;
    if (now[k] === undefined) delete at[k]; else at[k] = now[k];
    if (at !== e) e.form.absent = [...e.form.absent.filter((x) => x !== k), ...(now[k] === undefined ? [k] : [])];
  }
  e.sheet = sheet;
  ev.push({ type: 'edited', id: e.id });
}
// A weapon item that has just left the hand (stowed, thrown) goes off. `key` is the weapon's ('item-i1').
export function putAway(s, e, key, ev) {
  if (typeof key !== 'string' || !key.startsWith('item-') || (e.hands ?? []).includes(key)) return;
  const x = e.sheet?.items?.find((y) => `item-${y.id}` === key);
  if (x?.active) switchedOff(s, e, x, ev);
}
function switchedOff(s, e, x, ev) {
  const def = CONTENT.items[x.item], u = switchUse(def), name = itemName(def, x);
  setSwitch(s, e, x.id, false, ev);
  ev.push({ type: 'item', id: e.id, key: x.id, item: name, pack: def.id, use: u.switch.off, on: false, auto: true });
}
// After every action (engine.js): `active` on an item whose magic does not work is dropped (a sheet that arrives saying so: setSheet, a character file, a new
// character), a switched-on weapon that lies where it was dropped goes off, and the light of a switch follows it: a creature with no other
// light sheds it while the item is on (`light.of`, the item's key), and it goes with the item.
export function settleSwitches(s, ev) {
  for (const e of Object.values(s.entities)) {
    let lit = null;
    for (const x of Array.isArray(e.sheet?.items) ? e.sheet.items : []) {
      if (x?.active !== true || !Object.hasOwn(CONTENT.items, x.item)) continue;
      const def = CONTENT.items[x.item], u = switchUse(def);
      if (!u) continue;
      if (!itemReady({ x, def })) delete x.active;      // the record was made without it already (derive.js `itemActive`): only the sheet said so
      else if (looseOf(e, `item-${x.id}`).length) switchedOff(s, e, x, ev);
      else if (u.switch.light) lit ??= { key: x.id, light: u.switch.light };
    }
    if (e.light?.of !== undefined && e.light.of !== lit?.key) { delete e.light; ev.push({ type: 'light', id: e.id, bright: 0, dim: 0 }); }
    if (lit && !e.light) { e.light = { bright: lit.light.bright, dim: lit.light.dim, of: lit.key }; ev.push({ type: 'light', id: e.id, bright: e.light.bright, dim: e.light.dim }); }
  }
}
export function remake(s, e, record, sheet, ev) {
  let taken;
  // A drained creature is made again with its reduction taken off the sheet's scores before `derive` works out what it can (attacks, Armor Class, ...): one source of truth (#1187).
  if (sheet && e.abilLost) { const d = derive(sheet, { ...hpOpts(s), lost: e.abilLost }); record = d.record; taken = d.taken; }
  !e.form || fail(`${e.name} is in the form of a ${e.form.name}. Leave the form first.`);
  e.kind === 'pc' || fail(`${e.name} is not a character.`);
  const problems = lintRecord(record, { spells: SPELLS });
  problems.length === 0 || fail(`That change can't be made. ${problems[0]}`);
  const fresh = makeEntity(record, { id: e.id, kind: 'pc', side: e.side, pos: e.pos, owner: e.owner, ownerName: e.ownerName });
  carryPlay(e, fresh, record, sheet, taken);
  needRoom(s, e, fresh.size ?? 'medium');
  tidySwitches(sheet);
  fresh.sheet = sheet;
  s.entities[e.id] = fresh;
  ev.push({ type: 'edited', id: e.id });
  // A lit weapon the new creature no longer holds (a hand taken by something else) has left the hand.
  for (const k of e.hands ?? []) if (Array.isArray(fresh.hands) && !fresh.hands.includes(k)) putAway(s, fresh, k, ev);
  donned(s, fresh, ev);
  tellMissing(ev, fresh, sheet);
}


// A character's score was lowered or given back (`abilityDrop`, Greater Restoration): what was worked out from the scores is worked out again, on the creature itself (the caller holds it, so it is
// changed in place and not replaced). A creature made from a sheet has its derivation made again and only the numbers worked out from scores laid over it (below). In a form the creature's own
// Armor Class and attacks, which it leaves the form with (`form.kept`), are the ones remade. A hand-typed record or a creature without a sheet has no derivation: its numbers are the DM's word. Dead: left (`remake` does it later).
export function redrain(s, t, ev) {
  if (t.kind !== 'pc' || !t.sheet || t.dead) return;
  let d;
  try { d = derive(structuredClone(t.sheet), { ...hpOpts(s), lost: t.abilLost }); } catch { return; }
  if (t.form) { for (const k of ['ac', 'attacks']) if (t.form.kept && k in t.form.kept && d.record[k] !== undefined) t.form.kept[k] = structuredClone(d.record[k]); return; }
  if (lintRecord(d.record, { spells: SPELLS }).length) return;
  // Only what is worked out from the scores is laid over the creature: never Hit Points, maximum, size, conditions or resources (Enlarge, Aid and the DM's own numbers stand). `uses` is
  // carried the way `carryPlay` does it (a feature's maximum may follow a score; what was spent stays spent).
  const fresh = makeEntity(d.record, { id: t.id, kind: 'pc', side: t.side, pos: t.pos });      // only its derived numbers are used (below), so who controls it is not passed
  carryPlay(t, fresh, d.record, t.sheet, d.taken);
  for (const k of ['ac', 'acBase', 'attacks', 'feats', 'features']) { if (fresh[k] !== undefined) t[k] = fresh[k]; else delete t[k]; }
  for (const [id, n] of Object.entries(fresh.uses ?? {})) if (t.uses && id in t.uses) t.uses[id] = n;
  if (fresh.abilLost) t.abilLost = fresh.abilLost; else delete t.abilLost;
}
