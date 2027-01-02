// Effect steps: how a spell (and later a monster action, feature or item) does what it does.
//
// Content describes an effect as a list of steps from a closed vocabulary (content/schema.js).
// This file runs such a list. It knows nothing about any particular spell.
//
// Resolution is a stack of frames kept in the game state (state.stack), not a chain of
// function calls. Every loop counter and every "which branch am I in" lives in a frame as
// plain data, and the stack is always empty again when apply() returns. An action that stops to
// ask a player about a reaction (engine.js, apply, which also holds the react handler) is put back whole and run again from its start
// with the answer, so nothing here ever waits half-way.
// Design: docs/specs/rules-expansion.md, decisions 2 and 4.
import { BRANCHES, COLOURS, SIZES, SPELL_KINDS, SPELL_ROLLS, STEPS } from './content/schema.js';
import { OUTSIDE, roll } from './rng.js';
// Outside dice (docs/specs/outside-dice.md): the engine's `rollFor` and `contingent` (engine/shared.js), reached through rng.js so that this file imports nothing of the engine.
const rollFor = (...args) => OUTSIDE.rollFor(...args), contingent = (fn) => OUTSIDE.contingent(fn), redraw = (sides, value) => OUTSIDE.redraw(sides, value);
import { srcOf } from './homebrew.js';
// A save names the creature whose DC it is (`by`), so that `view-events.js` can leave a creature the party does not know of out of what a player is sent (DEBT T332, T333).
// Not where a thing on the map sets it off (`src.object`: a glyph's rune or its Sphere): that DC is the glyph's, as it is for a creature of any kind that stepped on it, and `view-events.js` keeps it.
// What a `save` event of a step says of whose DC it is: the creature that acted (`f.actor`), unless a map object set the step off (`f.src.object`: a glyph, a trap), whose DC is its own and names no creature (DEBT T333, T335).
// A zone whose caster is gone from the game (zones.js `fire`) has no actor, but its saves keep naming its source (`src.goneBy`, an id nothing has): a DC that is that creature's own number is withheld from players as a hidden
// creature's is, and only a DC fixed in the spell's data (`dcBy: null`, below) is sent (#1642, the ruling of #1631).
const whoOf = (f) => (typeof f.actor === 'string' ? f.actor : typeof f.src?.goneBy === 'string' ? f.src.goneBy : null);
export const byOf = (f) => (whoOf(f) !== null && f.src?.object === undefined ? { by: whoOf(f) } : {});
// The spells whose save a target's cover does not help (#1749). SRD 5.2.1, Sacred Flame: "The target gains no benefit from Half Cover or Three-Quarters Cover for this save." It is the only spell in
// the SRD that says so, and the content vocabulary has no word for it (a save step's keys are a closed list, content/schema.js), so the spell is named here, as vision.js names the one zone that is
// camouflaged. A homebrew spell cannot say it. The save step below then judges no cover at all for the save (rolls.js `savingThrow` with no `from`); whether the caster can aim at the target is the
// cast's own check, before any step runs.
export const SAVES_PAST_COVER = new Set(['sacred-flame']);
// A save step whose DC its spell's own data fixes (`dc` on the step: Contact Other Plane's 15; DEBT T366 (3)) is no creature's number: its `save` event keeps `by` (who made the creature save) and is marked `dcBy: null`, as
// engine/rolls.js `ending` marks such a part (T344 (1)), so that `view-events.js` sends its DC to a party creature whoever the caster is, and drops `by` alone for one the party does not know of. The frame is a spell's:
// `src.spell`, or the lasting effect it runs for (a zone's frame, zones.js `fire`, carries only `fx`); not a creature's action (`src.action`: its `dc` is its block's) nor a feature's (a class's `dc` is baked into
// its steps as a number, derive.js), nor a map object's (`src.object`: no `by` at all). The mark is the DM's: `view-events.js` never sends it.
const spellOfFrame = (s, f) => (typeof f.src.spell === 'string' ? f.src.spell : f.src.fx !== undefined ? effectsOf(s).find((x) => x.id === f.src.fx)?.spell : undefined);
const saveBy = (s, f, step) => ({ ...byOf(f), ...(Number.isFinite(step.dc) && f.src.action === undefined && f.src.object === undefined && typeof spellOfFrame(s, f) === 'string' ? { dcBy: null } : {}) });
import { DC_UNKNOWN, effectsOf, endEffect, endNoCast, lowerMaxHp, release, startEffect, turnKey, useUp } from './durations.js';
import { controlWater } from './tides.js';
import { apart, FT } from './space.js';
import { inAllyAura } from './modifiers.js';
import { HOOK_WORDS } from './content/hookwords.js';

// A target above a step's `largest` (#495). The note about it names the creature that acted (`actor`), so the player's view keeps it only where it
// keeps that creature's own events (view.js drops an event whose actor the party cannot see, as it drops the attack): a hidden wolf's Bite says nothing.
const tooBig = (t, step) => step.largest !== undefined && SIZES.indexOf(t.size ?? 'medium') > SIZES.indexOf(step.largest);
const cap = (x) => x[0].toUpperCase() + x.slice(1);
export const stepKind = (step) => STEPS.find((k) => k in step);

// ---------- a zone whose caster is gone from the game (DEBT T368; docs/specs/rules-expansion.md, "Build notes: a zone whose caster is gone") ----------
// A lasting zone that is not Concentration outlives its caster's leaving where the caster is somewhere else (a place parked, the caster in another place of the world): its steps run with the numbers the zone kept
// (`zone.src`: the DC, an attack bonus) and no creature to act (`f.actor` null, `f.src.gone` the zone's origin), as a glyph's do with no creature to act (`objectActor`). The stand-in has no senses and no features, and the side its caster had when it was cast (`casterSide`) where the zone kept one (DEBT T369 (1)): 'object' otherwise.
const goneActor = (f, t) => ({ id: null, object: true, name: f.src.name, side: f.src.casterSide ?? 'object', pos: Number.isFinite(f.src.gone?.q) && Number.isFinite(f.src.gone?.r) ? { q: f.src.gone.q, r: f.src.gone.r, z: f.src.gone.z ?? 0 } : { q: t?.pos?.q ?? 0, r: t?.pos?.r ?? 0, z: t?.pos?.z ?? 0 }, hp: 1, maxHp: 1, dead: false,
  cond: {}, features: {}, attacks: [], gear: [], abil: { str: 10, dex: 10, con: 10, int: 10, wis: 10, cha: 10 }, prof: 0, resist: [], vuln: [], immune: [] });
// A tag judged from the target alone: a step with any other tag asks something of the caster (its side, its sight, who it holds, how far it is), which nothing kept answers, bar its side (`side`, below).
const OF_TARGET = /^target\.(notFiend|largeOrLarger|fiendOrUndead|unconscious|hpAtMost:\d+|hpAbove:\d+)$/;
// The side the zone kept for its caster (`zone.src.casterSide`, DEBT T369 (1)) lets the two tags of the caster's side be judged: `target.ally` and `target.enemy` compare it with the target's (modifiers.js `judge`).
const OF_SIDE = /^target\.(ally|enemy)$/;
// The steps with no caster to run them: what can run is the saves, damage, conditions, healing, temporary Hit Points and the DM's own lines (they need the zone's DC and numbers, which it kept); a step that needs the caster
// (an attack roll, a hold, a summon, a move or teleport it chose, anything judged by its side) is taken out, and said in words for the DM's `manual`. Returns { steps, left: [text] }, the branches cut the same way.
export function withoutCaster(steps, side) {
  const left = [];
  const needs = (st) => {
    const kind = stepKind(st), tags = (st.when ?? []).filter((x) => !OF_TARGET.test(x) && !(side !== undefined && OF_SIDE.test(x)));
    if (tags.length) return `a ${kind ?? 'step'} step that depends on ${tags.join(', ')}, which is judged from its caster`;
    if (kind === 'heal' && isDrain(st)) return 'a drain of Hit Points to its caster';
    if (kind === 'condition' && (st.escape !== undefined || st.whileHeld !== undefined)) return `a ${st.condition} hold by its caster`;
    if (!['save', 'damage', 'condition', 'heal', 'tempHp', 'manual'].includes(kind)) return `a ${kind ?? 'step'} step, which needs its caster`;
    return null;
  };
  const keep = (list) => list.flatMap((st) => {
    const why = needs(st);
    if (why) { if (!left.includes(why)) left.push(why); return []; }
    const out = { ...st };
    for (const b of BRANCHES) if (Array.isArray(st[b])) out[b] = keep(st[b]);
    return [out];
  });
  return { steps: keep(steps), left };
}
// SRD 5.2.1 "Teleportation Outcome" (srd52-flow.txt 31451): for each familiarity the highest d100 roll that is a Mishap, a Similar Area and an Off Target one; a higher roll is On Target.
// 100 stands for "00". A permanent circle and a linked object always arrive; a false destination never does (51-00 is Similar Area).
export const TELEPORT_TABLE = {
  'permanent-circle': [0, 0, 0], 'linked-object': [0, 0, 0], 'very-familiar': [5, 13, 24], 'seen-casually': [33, 43, 53], 'viewed-once-or-described': [43, 53, 73], 'false-destination': [50, 100, 100],
};
const COMPASS = ['east', 'southeast', 'south', 'southwest', 'west', 'northwest', 'north', 'northeast'];
// Area shapes the engine can lay out on hexes (engine/world.js, layout()).
// The largest cube the engine places (feet): the gate's own most. A cube is placed by trying blocks, so it cannot be cut to the map.
export const CUBE_AIM_MAX = 1000;
export const AREAS = ['cone', 'sphere', 'cylinder', 'emanation', 'line', 'cube'];
// Can the engine aim this area? A sphere or cylinder needs somewhere within range to go off
// (`range`: the spell's range in feet, or an action's `area.range`); a Line with a range is a
// wall placed at a distance, which the DM places, unless it is `placed` (the wall spells: engine/world.js, layout).
export function aimable(area, range) {
  if (area.shape === 'cube' && area.size > CUBE_AIM_MAX) return false;   // too large to place by the engine: the DM places it (a `manual` step says so)
  if (!AREAS.includes(area.shape)) return false;
  if (area.count > 1) return area.shape === 'cube' && range > 0;     // several cubes the caster joins (Fire Storm, #1109: the cast names them in `cubes`); any other shape arranged by the caster is the DM's
  if (area.shape === 'sphere' || area.shape === 'cylinder') return range > 0;
  if (area.shape === 'line') return area.placed ? range > 0 : !(range > 0);        // a placed Line is a wall put down within range (Wall of Fire)
  return true;
}

// Visit every step, including those inside branches. `path` names a step uniquely within its
// list ("0", "0.onFail.1"), and `inAttack` says whether it sits under an attack roll.
export function walk(steps, visit, path = '', inAttack = false) {
  steps.forEach((step, i) => {
    const at = `${path}${i}`;
    visit(step, at, inAttack);
    for (const b of BRANCHES) if (step[b]) walk(step[b], visit, `${at}.${b}.`, inAttack || 'attack' in step || 'weaponAttack' in step);
  });
}

// ---------- what a spell is, for the engine and the UI ----------

const DICE = /^(?:(\d+)d(\d+))?([+-]\d+)?$/;
// "3d6" plus n lots of "1d6" is "5d6". Null if the dice are of different sizes.
export function addDice(base, extra, n = 1) {
  const a = DICE.exec(base), b = DICE.exec(extra);
  if (!a || !b) return null;
  const sidesA = a[2] ? +a[2] : 0, sidesB = b[2] ? +b[2] : 0;
  if (sidesA && sidesB && sidesA !== sidesB) return null;
  const count = (a[1] ? +a[1] : 0) + (b[1] ? +b[1] : 0) * n, sides = sidesA || sidesB;
  const bonus = (a[3] ? +a[3] : 0) + (b[3] ? +b[3] : 0) * n;
  return `${count ? `${count}d${sides}` : ''}${bonus ? (bonus > 0 && count ? `+${bonus}` : `${bonus}`) : ''}` || '0';
}

// Put a damage type where a spell's steps say "chosen" (a modifier's `types`, a damage step's `type`, an imbue's `extraType`): for a Reaction the engine casts for a type of damage taken (`reaction.of`).
export function chooseDamageType(steps, value) {
  walk(steps, (st) => {
    if (st.modifier?.types) st.modifier.types = st.modifier.types.map((t) => (t === 'chosen' ? value : t));
    if ('damage' in st && st.type === 'chosen') st.type = value;
    if (st.imbue?.extraType === 'chosen') st.imbue.extraType = value;
  });
}

// The steps as they apply to this caster and this slot: cantrips grow with character level,
// levelled spells with the slot spent. Returns { steps, unscaled } where `unscaled` says in
// words what could not be worked out, so the DM is told instead of the engine guessing.
export function scaleSteps(def, casterLevel = 0, slot = def.level) {
  const steps = structuredClone(def.effects);
  let unscaled = null;
  // In a spell with a burst around its target (a save step with `around`: Ice Knife), the damage that grows with the slot is the burst's, not the attack's.
  const first = (key) => {
    if (key === 'damage') { let burst = null; walk(steps, (st) => { if (!burst && 'save' in st && st.around !== undefined) burst = st; }); if (burst) { let found = null; walk(burst.onFail ?? [], (st) => { if (!found && 'damage' in st) found = st; }); if (found) return found; } }
    let found = null; walk(steps, (st) => { if (!found && key in st) found = st; }); return found;
  };
  const byLevel = def.higher?.level;
  if (byLevel) {
    const reached = Object.keys(byLevel).map(Number).filter((l) => l <= casterLevel).sort((x, y) => y - x)[0];
    const dmg = first('damage') ?? first('arm')?.arm;          // a cantrip that gives an attack (`arm`: Produce Flame) grows it as its damage
    if (reached !== undefined && dmg) dmg.damage = byLevel[reached];
  }
  // A weapon attack's extra dice grow with the caster's character level (`weaponAttack.extra.dice.byLevel`, True Strike): the dice of the highest level reached; below the first, there are none.
  walk(steps, (st) => {
    const x = st.weaponAttack?.extra;
    if (!x?.dice?.byLevel) return;
    const reached = Object.keys(x.dice.byLevel).map(Number).filter((l) => l <= casterLevel).sort((a, b) => b - a)[0];
    if (reached === undefined) delete st.weaponAttack.extra; else x.dice = x.dice.byLevel[reached];
  });
  const up = slot - def.level, bySlot = def.higher?.slot;
  if (up > 0 && bySlot) {
    // `allDamage` (Flame Strike): the damage dice grow every damage step outside an `eachTurn` (those are grown below), not only the first.
    const grownAll = new Set();
    if (bySlot.allDamage === true && bySlot.damage) {
      walk(steps, (st, at) => {
        if (!('damage' in st) || String(at).includes('eachTurn')) return;
        const sum = addDice(st.damage, bySlot.damage, up);
        if (sum) { st.damage = sum; grownAll.add(st); } else unscaled = `the extra ${bySlot.damage} per slot level above ${def.level} on the ${st.type ?? ''} damage`.replace('  ', ' ');
      });
    }
    for (const key of ['damage', 'heal', 'tempHp']) {
      if (key === 'damage' && grownAll.size) continue;
      if (!bySlot[key]) continue;
      // An attack the spell gives its caster (`arm`: Flame Blade) grows like a damage step of its own.
      const st = first(key) ?? (key === 'damage' ? first('arm')?.arm : null), sum = st && addDice(st[key], bySlot[key], up);
      // A spell with no damage step whose extra damage is a `damage.dealt` modifier of plain dice (Conjure Minor Elementals, #916) grows those dice.
      // (The first modifier step that adds dice to the damage it deals, wherever it stands among the steps: Absorb Elements' comes after its Resistance.)
      let mod = null; if (!st && key === 'damage') walk(steps, (x) => { if (!mod && x.modifier?.on === 'damage.dealt' && /^\d+d\d+$/.test(x.modifier.value)) mod = x; });
      const mst = mod ? mod.modifier : null, msum = mst && addDice(mst.value, bySlot[key], up);
      if (msum) mst.value = msum;
      else if (sum) st[key] = sum; else unscaled = `the extra ${bySlot[key]} per slot level above ${def.level}`;
    }
    // A spell that does damage at the start of the creature's turns (Searing Smite: "All the damage increases by 1d6") grows that damage by the same dice.
    if (bySlot.damage) {
      const lead = first('damage');
      walk(steps, (st, at) => {
        if (!('eachTurn' in st)) return;
        // The damage at the start of a turn is a step of the list, or one in the failure of a save in it (Conjure Elemental's 4d8).
        let inner = st.eachTurn.find((x) => 'damage' in x);
        if (!inner) walk(st.eachTurn, (x) => { if (!inner && 'damage' in x) inner = x; });
        if (!inner || inner === lead || grownAll.has(inner)) return;
        const sum = addDice(inner.damage, bySlot.damage, up);
        if (sum) inner.damage = sum; else unscaled = `the extra ${bySlot.damage} per slot level above ${def.level} on the damage at the start of each turn`;
      });
    }
    if (bySlot.times) { const st = first('damage'); if (st) st.times = (st.times || 1) + bySlot.times * up; }
    if (bySlot.value) { const st = first('modifier'); if (st && typeof st.modifier.value === 'number') st.modifier.value += bySlot.value * up; }
  }
  return { steps, unscaled };
}

// A spell's range in feet for this caster, grown by character level (`higher.range`: Spare the Dying's 15 feet is 30 at level 5, 60 at 11 and 120 at 17).
// Self and Touch have none to grow; the answer is in feet as `feet` gives them (Touch is 5), the spell's own where no level has been reached.
export function rangeAt(def, casterLevel = 0) {
  const byLevel = def.higher?.range;
  if (!byLevel || typeof def.range !== 'number') return feet(def.range);
  const reached = Object.keys(byLevel).map(Number).filter((l) => l <= casterLevel).sort((x, y) => y - x)[0];
  return reached === undefined ? def.range : byLevel[reached];
}

// How many creatures (or rays, darts, beams) a spell aims at for this caster and slot:
// `target.creature.count` (1 if not given), or the most reached in `higher.targets` by character
// level (Eldritch Blast's beams), plus `higher.slot.targets` for each slot level above its own.
// For an area with `choose`, how many of those caught the caster may pick.
export function targetCount(def, casterLevel = 0, slot = def.level) {
  const t = def.target;
  let n = t.creature?.count ?? t.area?.choose ?? 1;
  const byLevel = def.higher?.targets;
  if (byLevel) { const reached = Object.keys(byLevel).map(Number).filter((l) => l <= casterLevel).sort((x, y) => y - x)[0]; if (reached !== undefined) n = byLevel[reached]; }
  const up = slot - def.level;
  if (up > 0 && def.higher?.slot?.targets) n += def.higher.slot.targets * up;
  return n;
}

// A spell's duration for this slot (`higher.duration`: a table by slot level, Hunter's Mark's 8 hours from a level 3 slot and 24 from level 5): the entry at the highest level that is no higher than the slot, else the spell's own.
// `higher.slot.hours` (Magic Circle) adds its hours for each level above the spell's own instead.
export function durationAt(def, slot = def.level) {
  const table = def.higher?.duration;
  if (table && slot > def.level) {
    const reached = Object.keys(table).map(Number).filter((l) => l <= slot).sort((x, y) => y - x)[0];
    if (reached !== undefined) return table[reached];
  }
  const hours = def.higher?.slot?.hours;
  return hours && slot > def.level ? `${parseInt(def.duration, 10) + hours * (slot - def.level)} hours` : def.duration;
}

// A spell's area as cast with this slot: `higher.slot.size` feet more of `size` for each slot level above the spell's own (Fog Cloud's 20-foot radius is 40 at level 2). The area is a copy; the spell's own is not changed.
export function areaAt(def, area, slot = def.level) {
  const up = slot - def.level, more = def.higher?.slot?.size;
  return area && more && up > 0 ? { ...area, size: area.size + more * up } : area;
}

const feet = (range) => (range === 'self' ? 0 : range === 'touch' ? 5 : range);

// A modifier in plain words, for a button: no hook's code name reaches the screen (#2447). "its" is the creature it is on.
function modifierWords(m) {
  if (m.on === 'ac') {
    if (m.op === 'add') return `${String(m.value).startsWith('-') ? '' : '+'}${m.value} AC`;
    if (m.op === 'baseAc') return `base AC ${m.value.base} + ${m.value.ability.toUpperCase()}`;
    if (m.op === 'min') return `AC at least ${m.value}`;
  }
  const noun = HOOK_WORDS[m.on] ?? m.on, Op = cap(m.op);
  if (m.op === 'add') return `${String(m.value).startsWith('-') ? '' : '+'}${m.value} to ${noun}`;
  if (m.op === 'mul') return `${cap(noun.replace(/^its /, ''))} doubled`;
  if (m.op === 'set') return typeof m.value === 'number' ? `${noun} set to ${m.value}` : `sets ${noun}`;
  if (m.op === 'advantage' || m.op === 'disadvantage') return `${Op} on ${noun}`;
  if (m.op === 'resist' || m.op === 'immune') {
    const head = m.op === 'resist' ? 'Resistance' : 'Immunity';
    if (m.on === 'damage.taken' && m.types) return `${head} to ${m.types.includes('chosen') ? 'a chosen damage type' : `${m.types.join(', ')} damage`}`;
    if (m.on === 'breath') return 'breathes water';
    if (m.on === 'surface') return 'walks on liquids';
    return `${head} to ${noun}`;
  }
  if (m.op === 'mirror') return 'the caster takes the same damage';
  if (m.op === 'duplicates') return `${m.value} duplicates that can be hit instead`;
  return `${m.op} on ${noun}`;
}
// A short description of the first thing a spell does, for buttons and the character sheet.
// Rays, darts and beams (`repeat`) show how many there are, as more damage rolls do.
function summarise(def) {
  const step = def.effects[0], kind = stepKind(step), c = def.target?.creature, many = c?.repeat ? c.count ?? 1 : 1;
  const dmg = (list) => { const d = list?.find((x) => 'damage' in x); const n = (d?.times || 1) * many; return d ? `${d.damage}${n > 1 ? ` ×${n}` : ''} ${d.type}` : null; };
  const cond = (list) => list?.find((x) => 'condition' in x)?.condition;
  if (kind === 'attack') return { short: dmg(step.onHit) ?? 'attack', long: `${dmg(step.onHit) ?? 'no damage'}, ${step.kind === 'spell' ? 'spell attack' : 'attack'}` };
  if (kind === 'save') {
    const what = dmg(step.onFail) ?? (cond(step.onFail) ? `or ${cond(step.onFail)}` : 'or suffer the effect');
    return { short: dmg(step.onFail) ?? `${step.save.toUpperCase()} save`, long: `${what}, ${step.save.toUpperCase()} save${step.half ? ' for half' : ''}` };
  }
  if (kind === 'damage') return { short: dmg([step]), long: `${dmg([step])}, always hits` };
  if (kind === 'abilityDrop') return { short: 'drain score', long: `Lowers the target's ${step.abilityDrop.ability.toUpperCase()} score by ${step.abilityDrop.dice}` };
  if (kind === 'maxHp') return { short: 'drain max', long: `Lowers the Hit Point maximum by the ${step.maxHp.of ? `${step.maxHp.of} ` : ''}damage taken` };
  if (kind === 'heal' && isDrain(step)) return { short: 'drain', long: `Regain ${step.heal.drain === 1 ? 'all' : 'half'} the damage dealt` };
  if (kind === 'heal') return { short: `heal ${step.heal}`, long: `Heal ${step.heal}` };
  if (kind === 'tempHp') return { short: `${step.tempHp} temp HP`, long: `${step.tempHp} Temporary Hit Points` };
  if (kind === 'condition') return { short: step.condition, long: `Target is ${step.condition}` };
  if (kind === 'summon' && step.on === 'corpse') return { short: 'summon', long: `Raises ${step.count && step.count !== 1 ? 'corpses' : 'a corpse'} as undead under the caster's control for 24 hours` };
  if (kind === 'summon') return { short: 'summon', long: `Summons ${step.count && step.count !== 1 ? 'creatures' : 'a creature'} for ${def.duration === 'instant' ? 'as long as it lasts' : `up to ${def.duration}`}${def.concentration ? ', Concentration' : ''}` };
  if (kind === 'upfall') return { short: 'fall upward', long: 'Creatures in the area that are not anchored fall upward to the top of the area or the first ceiling (a Dexterity save to grab something fixed within reach), take falling damage if they strike a ceiling, and hover there held by the spell until it ends; then they fall' };
  if (kind === 'levitate') return { short: 'levitate', long: 'The target rises up to 20 feet (to just under a ceiling) and is held there by the spell, an unwilling creature after a failed save; the caster can change its height by up to 20 feet on its turn; when the spell ends it floats gently down, unhurt' };
  if (kind === 'banish') return { short: 'banish', long: `The target is sent to a harmless demiplane for as long as the spell lasts (unseen, out of every space, taking no action) and returns to the space it left${Array.isArray(step.home) ? `; a ${step.home.join(', ')} stays away if the spell lasts its full time` : ''}` };
  if (kind === 'meld') return { short: 'meld into stone', long: 'The caster steps into the wall it aimed at and is held there: unseen, out of every space, sensing nothing, until it leaves (5 feet of movement), the spell ends, or a cut of the wall expels it' };
  if (kind === 'cut') return { short: `cut ${step.cut} ft`, long: `Takes ${step.cut} feet out of the wall it is aimed at (the DM is told, and undoes it if the wall is not stone)` };
  if (kind === 'sense') return { short: `sense ${step.sense}`, long: step.sense === 'traps' ? `Senses traps within ${step.feet} feet (the DM is told, and tells the player)` : `Senses magic within ${step.feet} feet for the duration (the caster's player is told what the party may know of; the DM is told the rest)` };
  if (kind === 'polymorph' && ['cr', 'types', 'not', 'size', 'keep', 'early'].some((k) => step[k] !== undefined)) return { short: Array.isArray(step.not) || Array.isArray(step.types) ? 'takes another form' : 'becomes a Beast', long: `The target takes the form of ${Array.isArray(step.types) ? `a creature of type ${step.types.join(' or ')}` : Array.isArray(step.not) ? `any creature but a ${step.not.join(' or ')}` : 'a Beast'} the caster chooses, of a Challenge Rating ${typeof step.cr === 'number' ? `no higher than ${step.cr}` : 'no higher than its own (or its level)'}${typeof step.size === 'string' ? `, ${step.size} or smaller` : ''}, for ${def.duration}${def.concentration ? ' (Concentration)' : ''}: the stat block replaces its statistics${Array.isArray(step.keep) && step.keep.length ? ` (it keeps its own ${step.keep.map((k) => (k === 'mental' ? 'Intelligence, Wisdom and Charisma' : k === 'spellcasting' ? 'Spellcasting' : 'proficiencies')).join(' and ')})` : ''}, it keeps its Hit Points, and the form's Hit Points are Temporary Hit Points${step.early === false ? ' that do not end the form when they are gone' : ''}` };
  if (kind === 'polymorph') return { short: 'becomes a Beast', long: `The target takes the form of a Beast the caster chooses, of a Challenge Rating no higher than its own, for ${def.duration}${def.concentration ? ' (Concentration)' : ''}: the Beast's stat block replaces its statistics (it keeps its Hit Points), the Beast's Hit Points are its Temporary Hit Points and the spell ends on it when they are gone; it cannot speak or cast spells` };
  if (kind === 'resize') return { short: step.resize === 'larger' ? 'one size larger' : 'one size smaller', long: `The target is one size category ${step.resize} for ${def.duration}${def.concentration ? ' (Concentration)' : ''}, as far as there is room; its size goes back when the spell ends` };
  if (kind === 'stabilize') return { short: 'stabilise', long: 'A creature at 0 Hit Points becomes Stable' };
  if (kind === 'revive') return { short: 'revive', long: `Brings a creature that died within the last ${step.within === 1 ? (step.unit ?? 'minute') : `${step.within} ${step.unit ?? 'minute'}s`} back to life with ${step.revive === 'max' ? 'all its Hit Points' : `${step.revive} Hit Point${step.revive === 1 ? '' : 's'}`}` };
  if (kind === 'dispel' && step.zones) return { short: 'end spells', long: `Ends ${step.zones.join(', ')} spells of level ${step.dispel} or lower whose area overlaps its own` };
  if (kind === 'dispel') return { short: 'end spells', long: `Ends spells of level ${step.dispel} or lower on it; a check against DC ${step.dc} plus the level for each higher one` };
  if (kind === 'eachTurn') return { short: 'each turn', long: `At the start of each of its turns for ${def.duration}${def.concentration ? ' (Concentration)' : ''}: ${step.eachTurn.map((x) => ('heal' in x ? `heal ${x.heal}${x.addMod ? ' + the spellcasting modifier' : ''}` : 'tempHp' in x ? `${x.tempHp}${x.addMod ? ' + the spellcasting modifier' : ''} Temporary Hit Points` : 'damage' in x ? `${x.damage} ${x.type} damage` : 'save' in x ? `a ${x.save.toUpperCase()} save` : 'the DM applies a part')).join(', ')}` };
  if (kind === 'extraAction') return { short: 'extra action', long: `An additional action on each of its turns, for ${def.duration}${def.concentration ? ' (Concentration)' : ''}: only ${step.extraAction.map((k) => (k === 'attack' ? 'the Attack action (one attack only)' : cap(k))).join(', ')}` };
  if (kind === 'noCast') return { short: 'cannot cast spells', long: `The target can't cast spells or take the Magic action, and repeats a ${step.noCast.save.toUpperCase()} save at the end of every ${step.noCast.every} days, ending it on a success` };
  if (kind === 'bonusAct') return { short: 'Bonus Action', long: `The ${step.bonusAct.map(cap).join(' or ')} action as a Bonus Action, for ${def.duration}${def.concentration ? ' (Concentration)' : ''}` };
  if (kind === 'afterEnd') return { short: 'when it ends', long: `When the spell ends, until the end of its next turn: ${step.afterEnd.map((x) => ('condition' in x ? `the target is ${cap(x.condition)}` : modifierWords(x.modifier))).join(' and ')}` };
  if (kind === 'ward') return { short: 'ward', long: `Attackers and damaging spells aimed at the target need a ${step.ward.toUpperCase()} save first; the ward ends when the target attacks, casts a spell or deals damage` };
  if (kind === 'command') return { short: 'command', long: 'The target follows a one-word command on its next turn' };
  if (kind === 'confuse') return { short: 'confused', long: `The target can take no Bonus Action or Reaction and acts at random on its turns for ${def.duration}${def.concentration ? ' (Concentration)' : ''}` };
  if (kind === 'arm') return { short: `${step.arm.damage} ${step.arm.type}`, long: `Gives the caster a ${step.arm.range ? `ranged spell attack within ${step.arm.range} feet` : 'melee spell attack'} for ${step.arm.damage}${step.arm.addMod ? ' plus the spellcasting modifier' : ''} ${step.arm.type} damage for as long as it lasts` };
  if (kind === 'water') return { short: step.water.mode === 'flood' ? 'flood the water' : 'part the water', long: step.water.mode === 'flood' ? `Raises the standing water in the area by up to ${step.water.by ?? 20} feet for ${def.duration}${def.concentration ? ' (Concentration)' : ''}; it comes down when the spell ends` : `Parts the water in the area to its bed for ${def.duration}${def.concentration ? ' (Concentration)' : ''}; the trench fills in when the spell ends` };
  if (kind === 'wall') return { short: 'raise a wall', long: `Puts up to ${step.wall.panels} panels of stone on the map as walls (10 feet long and 6 inches thick, or 20 feet long and 3 inches thick), pushing the creatures they cut to a side of the caster's choice; they go when the spell ends unless it was held to its full time` };
  if (kind === 'glyph' && step.glyph === 'symbol') return { short: 'inscribe a symbol', long: 'Inscribes a symbol (up to 10 feet across) on the ground or inside a closable container; when it goes off, a 60-foot-radius Sphere of its effect (death, discord, fear, pain, sleep or stunning, as the caster chose) lasts 10 minutes and works on each creature in it, and on each that enters or ends its turn there, once per turn' };
  if (kind === 'glyph') return { short: 'inscribe a glyph', long: 'Inscribes a glyph (up to 10 feet across) on the ground or inside a closable container; when it goes off, an Explosive Rune bursts in a 20-foot-radius Sphere (a Dexterity save, the damage type the caster chose, half on a success)' };
  if (kind === 'lights') return { short: 'hang lights', long: `Up to ${step.lights.count} lights hang where the caster chooses, each shedding Dim Light ${step.lights.dim} feet and within ${step.lights.apart} feet of another` };
  if (kind === 'portal') return { short: 'open a portal', long: 'Opens a portal on the ground within 10 feet (a circle of 5 feet radius) to a permanent teleportation circle whose sigil the caster knows; a creature that walks in appears within 5 feet of that circle. It closes at the caster\'s next action that is not a move into it, when time passes, or when a fight begins' };
  if (kind === 'overgrow') return { short: 'overgrow plants', long: 'Every plant in the area (grass and forest tiles) becomes thick and overgrown: a creature on foot spends 4 feet of movement for every 1 foot there, until the DM clears it from the map' };
  if (kind === 'objects' && step.objects?.outline !== undefined) return { short: 'outlines objects', long: `Each object in the area that is not worn or carried is outlined in light while the spell lasts, and sheds Dim Light in a ${step.objects.outline.dim}-foot radius` };
  if (kind === 'objects' && Number.isInteger(step.objects?.push)) return { short: 'pushes objects', long: `Unsecured (loose) objects entirely within the area are pushed ${step.objects.push} feet straight away from the caster, stopping short at a wall, a thing in the way or a creature` };
  if (kind === 'objects') return { short: 'sets objects alight', long: 'Flammable objects in the area that are not worn or carried start burning: each map object there that has a burning state is put in it, and it sheds the light that state gives' };
  if (kind === 'light') return { short: `${step.light.bright} ft light`, long: `${step.to === 'caster' ? 'The caster sheds' : 'Sheds'} ${step.light.bright > 0 ? `Bright Light for ${step.light.bright} feet and ` : ''}Dim Light for ${step.light.dim} feet${step.light.bright > 0 ? ' more' : ''}${step.ends ? `, until the ${step.ends.on === 'turnStart' ? 'start' : 'end'} of ${step.ends.of === 'source' || step.ends.of === 'caster' ? "the caster's" : 'its'} next turn` : ''}` };
  if (kind === 'cure') return { short: 'end a condition', long: `Ends ${step.cure.includes('chosen') ? 'a chosen condition' : step.cure.map((c) => (c === 'exhaustionLevel' ? 'one Exhaustion level' : c === 'abilityScore' ? 'an ability score reduction' : c === 'maxLost' ? 'a Hit Point maximum reduction' : c === 'curse' ? 'one curse' : c === 'curses' ? 'all curses' : c)).join(', ')}` };
  if (kind === 'modifier') {
    const m = step.modifier;
    if (m.on === 'condition') return { short: `immune to ${m.scope.condition}`, long: `Immune to the ${cap(m.scope.condition)} condition for ${def.duration}${def.concentration ? ', Concentration' : ''}` };
    if (m.on === 'hp.zero') return { short: '1 HP instead of 0, once', long: `The first time it would drop to 0 Hit Points it drops to 1 instead, within ${def.duration}` };
    const text = modifierWords(m);
    return { short: text, long: `${text} for ${def.duration}${def.concentration ? ', Concentration' : ''}` };
  }
  return { short: 'DM applies', long: 'The DM applies the effect' };
}

// Conditions the SRD treats as a benefit to whoever has them: putting one on a creature is not hostile.
export const BENEFICIAL_CONDITIONS = ['invisible'];

// What a spell is for, in four words a player sorts by (docs/specs/table-ui.md, E12): `damage`, `healing`,
// `control` and `utility` (SPELL_KINDS, kept in content/schema.js). A spell may be more than one. A spell's own
// `kinds`, tagged by hand from its SRD text (E12, amended 15 November 2026), wins; without one they are worked
// out from its effect steps:
//   damage   a damage, fall or kill step; a modifier on the damage it or its caster deals (Hex, Divine Favor)
//   healing  a heal, Temporary Hit Points or cure step
// A save that one being fought succeeds on (`succeedIf: ['target.fought']`, #2295: Enthrall, which only works on creatures not yet being fought) does not make a spell harmful: casting it starts no fight.
//   control  a harmful condition, forced movement, a counter, difficult terrain, a modifier that hinders
//   utility  a helpful modifier or condition (Invisible), a teleport, a reveal; and a spell with steps
//            that none of the others fit
// An untagged spell whose only steps are `manual` (the DM applies it, its words in the step's text), perhaps
// behind an attack roll or a save, gets no kind: the engine cannot tell what it is for and does not guess. Every
// SRD spell is tagged or derives a kind; a homebrew spell may still have none, and the client shows such a spell
// under every kind, marked as not known.
export { SPELL_KINDS, SPELL_ROLLS };
function hinders(m) {
  const neg = (typeof m.value === 'number' && m.value < 0) || (typeof m.value === 'string' && m.value.startsWith('-'));
  if (m.on.startsWith('attack.received')) return m.op === 'advantage' || m.op === 'crit';
  if (m.on.startsWith('damage.taken')) return m.op === 'vulnerable' || (m.op === 'add' && !neg);
  if (['disadvantage', 'autoFail'].includes(m.op)) return true;
  if (m.op === 'set' && m.on === 'speed') return true;
  return m.op === 'add' && neg;
}
export function spellKinds(def) {
  if (Array.isArray(def.kinds)) return SPELL_KINDS.filter((x) => def.kinds.includes(x));
  return derivedKinds(def);
}
// The roll a spell turns on: 'attack', 'save:<ability>' or 'none' (docs/specs/rules-expansion.md, "A spell's roll"). A spell's own `roll` wins; otherwise
// the steps say it (an attack step, else the first save step), and a spell whose steps have no roll and no manual step is 'none'. Null when the
// steps cannot say (a manual step may hide a roll): the screen shows nothing then.
export function spellRoll(def) {
  if (SPELL_ROLLS.includes(def?.roll)) return def.roll;
  if (!Array.isArray(def?.effects)) return null;
  let attack = false, save = null, manual = false;
  walk(def.effects, (st) => { if ('attack' in st || 'weaponAttack' in st) attack = true; else if ('save' in st) save ??= `save:${st.save}`; else if ('manual' in st) manual = true; });
  const found = attack ? 'attack' : save;
  return found && SPELL_ROLLS.includes(found) ? found : manual ? null : 'none';
}
// The kinds read from a spell's steps alone, as if it carried no tag.
export function derivedKinds(def) {
  const k = new Set();
  let steps = false;
  walk(def.effects, (st, at) => {
    if (at.includes('.blocked.')) return;                 // what befalls the caster when a teleport is blocked
    const kind = stepKind(st);
    if (!['manual', 'save', 'attack'].includes(kind)) steps = true;     // a roll whose result the DM applies says nothing of what the spell is for
    if (kind === 'damage' || kind === 'fall' || kind === 'kill' || kind === 'weaponAttack') k.add('damage');
    else if (kind === 'heal' || kind === 'tempHp' || kind === 'cure' || kind === 'revive') k.add('healing');
    else if (kind === 'condition') k.add(BENEFICIAL_CONDITIONS.includes(st.condition) ? 'utility' : 'control');
    else if (kind === 'move' || kind === 'counter' || kind === 'noCast') k.add('control');
    else if (kind === 'teleport' || kind === 'reveal' || kind === 'dispel') k.add('utility');
    else if (kind === 'modifier') {
      const m = st.modifier;
      k.add(m.on.startsWith('damage.dealt') ? 'damage' : hinders(m) ? 'control' : 'utility');
    }
  });
  if (def.terrain) k.add('control');
  if (!k.size && steps) k.add('utility');
  return SPELL_KINDS.filter((x) => k.has(x));
}

// Everything the engine and the UI need to know about a spell, worked out once from its data.
export function spellProfile(def) {
  let harmful = false, heals = false, healStep = null, noArmour = false;
  walk(def.effects, (st) => {
    const k = stepKind(st);
    // A base Armor Class that ends when the target dons armour (Mage Armor, "a willing creature who isn't wearing armor", #1564): a creature the engine knows to wear armour is not a valid target (engine/casting.js).
    if (k === 'modifier' && st.modifier.on === 'ac' && st.modifier.op === 'baseAc' && st.ends?.on === 'armour') noArmour = true;
    // A save asked only of a creature on another side than the caster's (`when: ['target.enemy']`: Enlarge/Reduce, "if the target is unwilling") is not an attack by itself: the spell is a buff first, and casting it outside a fight starts none.
    if (k === 'attack' || k === 'weaponAttack' || (k === 'save' && !(st.when ?? []).includes('target.enemy') && !st.succeedIf?.includes('target.fought')) || k === 'damage' || k === 'fall' || (k === 'condition' && !BENEFICIAL_CONDITIONS.includes(st.condition))) harmful = true;
    if (k === 'modifier' && st.modifier.against) harmful = true;     // a mark or curse that works only against its target (Hex, Hunter's Mark) is cast at a foe
    if (k === 'heal' && !isDrain(st)) { heals = true; healStep ??= st; }
  });
  let mv = null; walk(def.effects, (st) => { if (!mv && 'move' in st && st.dir === 'chosen') mv = st; });      // a move step to a space the cast names (Telekinesis)
  const t = def.target, tp = def.effects.find((st) => 'teleport' in st), sm = def.effects.find((st) => 'summon' in st);
  // A spell's sphere or cylinder goes off within its range (a Self one, on the caster's own hex).
  const within = t.area && ['sphere', 'cylinder'].includes(t.area.shape) ? Math.max(1, feet(def.range)) : feet(def.range);
  const aim = t.self ? 'self' : t.object && !t.creature ? 'object' : t.wall ? 'wall' : t.area ? (aimable(t.area, within) ? 'area' : 'none') : 'creature';
  return {
    id: def.id, name: def.name, level: def.level, time: def.time, range: feet(def.range),
    aim,                                           // 'creature' | 'area' | 'self' | 'object' (a map object the cast names) | 'wall' (a point on a wall the cast names) | 'none' (nothing the engine can aim)
    ...(aim === 'area' ? { area: { ...t.area } } : {}),
    ...(aim === 'creature' && t.object ? { orObject: def.effects.some((st) => st.objects?.disintegrate === true) ? 'disintegrate' : true } : {}),      // Dispel Magic: the cast names a creature, or a glyph the party has found (`object`); Disintegrate: or a nonmagical object (`'disintegrate'`)
    ...(aim === 'creature' ? { count: t.creature.count ?? 1, ...(t.creature.repeat ? { repeat: true } : {}), ...(t.creature.within ? { within: t.creature.within } : {}),
      // The creature types it works on (Hold Person: Humanoid); one of another type is an invalid target, and the cast does nothing to it.
      ...(t.creature.types ? { types: [...t.creature.types] } : {}),
      // A target that must wear no armour (Mage Armor): one the engine knows to wear armour is refused at the cast (engine/casting.js `armourRefusal`).
      ...(noArmour ? { noArmour: true } : {}),
      // Aimed at a dead creature, and at no other (Revivify).
      ...(t.creature.dead ? { dead: true } : {}) } : {}),
    harmful, heals: heals && !harmful,
    heal: healStep ? { dice: healStep.heal, addMod: !!healStep.addMod } : null,
    turn: def.time === 'action' || def.time === 'bonus',   // can be cast on a turn in a fight
    kinds: spellKinds(def),                        // what it is for: damage, healing, control, utility
    roll: spellRoll(def),                          // what it turns on: 'attack', 'save:dex' and so on, 'none', or null when not known
    // A teleport: the `cast` action names the destination in `hex` (docs/specs/rules-expansion.md).
    ...(tp?.teleport === 'sanctuary' ? { recall: { ...(tp.bring ? { bring: { ...tp.bring } } : {}) } } : tp ? { teleport: { feet: tp.teleport, see: !!tp.see, ...(tp.node ? { node: true } : {}), ...(tp.bring ? { bring: { ...tp.bring } } : {}) } } : {}),
    // A move to a chosen space: the `cast` action names it in `hex`, and the cast is refused unless the creature can be put there (engine/casting.js `chosenSpot`).
    ...(mv ? { chosen: mv.move } : {}),
    // A summon: the `cast` action names its choices and a space for each creature in `summon` (engine/casting.js).
    ...(sm ? { summon: { of: sm.summon, count: sm.count ?? 1, ...(sm.variants ? { variants: [...sm.variants] } : {}), ...(sm.types ? { types: [...sm.types] } : {}),
      ...(sm.forms ? { forms: structuredClone(sm.forms) } : {}), kind: sm.bond?.kind ?? null,
      // On corpses (stage C5b): the cast names corpses or the caster's own creatures of the spell, `summon: { ids }`.
      ...(sm.on === 'corpse' ? { on: 'corpse', reassert: structuredClone(sm.reassert ?? sm.count ?? 1) } : {}) } } : {}),
    ...summarise(def),
    def,
  };
}

// What a class feature's action is for, read from its steps the way `spellProfile` reads a spell's (DEBT T339; it is not `actionProfile`, which counts a `move` step as harm): the tap
// that aims a feature at one creature takes the first foe the ray meets for one that harms and the first friend for one that helps.
//   harmful  an attack, a save (not one asked only of a creature on another side), damage, a fall, a kill, a condition that is not a benefit, or a modifier that hinders or works
//            only against its target (a mark): it is aimed at a foe
//   helps    no harm, and a heal (not a drain), Temporary Hit Points, a cure, a revival, a condition that is a benefit, a modifier that helps, or a pool of healing (`pool`: Lay on Hands)
// With neither, or with a choice still to make (a feature with `modes` and no mode named, a mode the data does not have), the feature has no side and a tap keeps the creature the ray met first.
// A mode reads its own steps (`modes[].effects`) and its own target where it has them, else the action's. `single` is whether it is aimed at exactly one creature, `far` how far (reach or range, in feet).
export function featureProfile(action, modeId) {
  const none = { harmful: false, helps: false, single: false, far: null };
  if (!action || typeof action !== 'object') return none;
  const modes = Array.isArray(action.modes) ? action.modes : null, mode = modes && modeId !== undefined ? modes.find((m) => m.id === modeId) : null;
  if (modes && !mode) return none;
  const steps = Array.isArray(mode?.effects) ? mode.effects : Array.isArray(action.effects) ? action.effects : [], c = (mode?.target ?? action.target)?.creature;
  let harmful = false, helps = !!(mode?.pool ?? action.pool);
  walk(steps, (st) => {
    const k = stepKind(st);
    if (k === 'attack' || (k === 'save' && !(st.when ?? []).includes('target.enemy')) || k === 'damage' || k === 'fall' || k === 'kill') harmful = true;
    else if (k === 'condition') { if (BENEFICIAL_CONDITIONS.includes(st.condition)) helps = true; else harmful = true; }
    else if (k === 'modifier') { if (st.modifier.against || hinders(st.modifier)) harmful = true; else helps = true; }
    else if ((k === 'heal' && !isDrain(st)) || k === 'tempHp' || k === 'cure' || k === 'revive') helps = true;
  });
  const many = c && c.count !== undefined && c.count !== 1;
  return { harmful, helps: helps && !harmful, single: !!c && !many, far: c ? c.reach ?? c.range?.[1] ?? null : null };
}

// A spell's later action with steps and an aim of its own (`again: { time, target, range, effects, higher? }`; docs/specs/rules-expansion.md, "a later action with steps and an aim of its own", #1021),
// as a spell profile of its own: the spell's id, name and level, and the later action's aim, range, steps and growth. Nothing else of the spell is in it (no zone, no choice, no duration: what its steps
// make joins the effect the cast began). null for a spell whose later action runs the spell's own steps. The engine aims and scales the later action from it as it does a cast from the spell's profile.
const LATER = new WeakMap();
export function laterOf(def) {
  const g = def?.again;
  if (!g || typeof g !== 'object' || !Array.isArray(g.effects) || !g.target) return null;
  if (!LATER.has(g)) LATER.set(g, spellProfile({ id: def.id, name: def.name, level: def.level, time: g.time, range: g.range, target: g.target, effects: g.effects, ...(g.higher ? { higher: g.higher } : {}), duration: 'instant', concentration: false, tier: def.tier, text: def.text }));
  return LATER.get(g);
}

// Everything the engine, the AI and the UI need to know about a creature's action (a monster's
// Bite, a dragon's breath, its Multiattack), worked out from its data.
export function actionProfile(a) {
  if (a.multiattack) {
    const lists = Array.isArray(a.multiattack) ? [a.multiattack] : a.multiattack.or;
    const most = Math.max(...lists.map((l) => l.reduce((n, x) => n + x.times, 0)));
    return { id: a.id, name: a.name, aim: 'multi', harmful: true, short: `${most} attacks`, long: `${most} attacks this turn`, lists };
  }
  let harmful = false;
  walk(a.effects, (st) => { const k = stepKind(st); if (k === 'attack' || k === 'save' || k === 'damage' || k === 'condition' || k === 'fall' || k === 'move') harmful = true; });
  const t = a.target, first = a.effects[0], kind = stepKind(first);
  const aim = t.self ? 'self' : t.area ? (aimable(t.area, t.area.range ?? 0) && !(t.area.count > 1) ? 'area' : 'none') : 'creature';
  const reach = t.creature?.reach ?? null, range = t.creature?.range ?? null;
  return {
    id: a.id, name: a.name, aim, harmful,
    ...(aim === 'area' ? { area: { ...t.area }, range: t.area.range ?? 0 } : {}),
    ...(aim === 'creature' ? { reach, range: range ? [...range] : null, far: reach ?? range[1] } : {}),
    roll: kind === 'attack' ? first.attack : kind === 'save' ? 'save' : null,         // 'melee' | 'ranged' | 'save' | null
    ...(kind === 'attack' ? { bonus: first.bonus } : {}),
    ...(kind === 'save' ? { save: first.save, dc: first.dc } : {}),
    time: a.time ?? 'action',
    ...(a.recharge ? { recharge: [...a.recharge] } : {}), ...(a.uses ? { uses: { ...a.uses } } : {}),
    ...summarise({ effects: a.effects, duration: 'instant' }),
  };
}

// ---------- the work ceiling (DEBT T35) ----------
//
// The gate (content/schema.js) refuses heavy homebrew, but the engine does not trust whatever it is given:
// an entry that skipped the gate, or a saved state, must not stall the process or grow the state without end.
// One action may run at most WORK.steps effect steps (every step, and every `times` repeat of a damage step),
// roll WORK.dice dice for damage and healing, write WORK.events events, and a Multiattack makes at most
// WORK.attacks attacks. These count work, not time, so a replay gives the same answer on any machine. They sit far
// above the SRD pack's heaviest action (docs/specs/homebrew.md, build notes on the engine's own ceilings, has the
// measured numbers): no SRD action comes near them.
// Past a ceiling apply() refuses the action and puts the game back as it was (engine.js, apply), or, where it
// could not take a copy, stops it with a `manual` event that says what was not applied.
export const WORK = Object.freeze({ steps: 1000, events: 1500, dice: 1200, attacks: 20 });
export class WorkLimit extends Error {
  constructor(limit, what, who = null) { super(`${what ?? 'This action'} would ${limit} in one action, which is more than the engine allows.`); this.limit = limit; this.what = what; this.who = who; }
}
const meter = { on: false, steps: 0, dice: 0, what: null, who: null };
// apply() starts the count for one action and stops it however the action ends.
export function startWork() { meter.on = true; meter.steps = 0; meter.dice = 0; meter.what = null; meter.who = null; }
export function stopWork() { meter.on = false; }
const LIMITS = { steps: (n) => `run more than ${n.toLocaleString('en-US')} steps`, dice: (n) => `roll more than ${n.toLocaleString('en-US')} dice`, events: (n) => `write more than ${n.toLocaleString('en-US')} events` };
function spend(kind, n) {
  if (!meter.on) return;
  meter[kind] += n;
  if (meter[kind] > WORK[kind]) throw new WorkLimit(LIMITS[kind](WORK[kind]), meter.what, meter.who);
}
// A weapon attack's damage dice, counted as an effect step's are (#1380): `expr` is rolled next, doubled by a Critical Hit. Counting changes no roll; it only refuses an action
// that would throw more than WORK.dice, as the same dice would in a step. Does nothing outside apply().
export const chargeDice = (expr, crit = false) => spend('dice', diceIn(expr) * (crit ? 2 : 1));
// Called with the events an action has written so far.
export function checkEvents(ev) { if (meter.on && ev.length > WORK.events) throw new WorkLimit(LIMITS.events(WORK.events), meter.what, meter.who); }
// A heal that is no roll: `{ heal: { drain } }` regains that fraction of what the damage step before it dealt.
export const isDrain = (step) => !!step.heal && typeof step.heal === 'object' && !Array.isArray(step.heal) && 'drain' in step.heal;      // not a heal amount written as an object (a die by level)
const diceIn = (expr) => { const m = /^\s*(\d+)d/.exec(String(expr)); return m ? +m[1] : 0; };
const timesOf = (step) => { const n = typeof step.times === 'string' ? (/^([1-9]\d*)d([1-9]\d*)$/.exec(step.times)?.slice(1).reduce((a, b) => a * Number(b), 1) ?? 0) : Math.ceil(Number(step.times || 1)); return n >= 1 ? n : 0; };      // dice: the most they can show
// What a list of steps may do at most for one target, counting every branch and every repeat: { steps, dice }. Used
// by apply() to decide whether to keep a copy of the game before the action (engine/world.js, mayBeHeavy).
export function loadOf(steps) {
  let n = 0, dice = 0;
  for (const st of Array.isArray(steps) ? steps : []) {
    n++;
    if (st && typeof st === 'object') {
      if ('damage' in st) { const t = timesOf(st); n += t; dice += diceIn(st.damage) * t; }
      for (const k of ['heal', 'tempHp']) if (k in st) dice += diceIn(st[k]);
      for (const b of BRANCHES) if (Array.isArray(st[b])) { const r = loadOf(st[b]); n += r.steps; dice += r.dice; }
    }
  }
  return { steps: n, dice };
}

// ---------- running steps ----------

// { total, dice, bonus }: the faces go on the damage event (docs/specs/dice.md).
// `max`: every die shows its highest number and none is rolled (Overchannel: "deal maximum damage");
// the faces say so (`max: true`), so the log does not pass them off as rolled.
const maxRoll = (expr, crit) => {
  const m = /^(?:(\d+)d(\d+))?\s*([+-]?\s*\d+)?$/.exec(String(expr).trim());
  const n = (m?.[1] ? +m[1] : 0) * (crit ? 2 : 1), sides = +m?.[2] || 0, bonus = m?.[3] ? +m[3].replace(/\s/g, '') : 0;
  return { total: Math.max(0, n * sides + bonus), bonus, dice: Array.from({ length: n }, () => ({ sides, value: sides, max: true })) };
};
// `boom` (a step with `explode`, Sorcerous Burst): how many more dice may be added, one for each die that shows its highest number, an added die among them.
const rollDamage = (s, step, crit, max = false, boom = 0) => {
  let total = 0, bonus = 0;
  const dice = [];
  const each = diceIn(step.damage) * (crit ? 2 : 1);
  // `times` as dice (an object's step: Poisoned Darts' 1d3 darts, #1577): rolled here, when this creature's damage is rolled, so a creature whose save holds rolls none and each creature that is struck rolls its own.
  if (typeof step.times === 'string') spend('dice', diceIn(step.times));
  const count = typeof step.times === 'string' ? (max ? maxRoll(step.times, false).total : roll(s, step.times).total) : (step.times || 1);
  // `contingent` (engine/shared.js; outside dice): dice whose number hangs on what the dice before them showed (a count that was rolled, a die added for each highest number) are asked of an
  // outside roller only after those. Where nobody rolls outside it only calls.
  const after = typeof step.times === 'string' && !max ? contingent : (fn) => fn();
  after(() => { for (let i = 0; i < count; i++) { spend('steps', 1); spend('dice', each); const r = max ? maxRoll(step.damage, crit) : roll(s, step.damage, { crit }); total += r.total; bonus += r.bonus; dice.push(...r.dice); } });
  for (let i = 0, left = step.explode ? boom : 0; i < dice.length && left > 0; i++) {
    if (dice[i].value !== dice[i].sides) continue;
    left--; spend('dice', 1);
    const r = contingent(() => roll(s, `1d${dice[i].sides}`));
    total += r.total; dice.push(...r.dice);
  }
  return { total, dice, bonus, ...(typeof step.times === 'string' ? { times: count } : {}) };      // `times`: the count of a step whose `times` is dice, told on the trap's `triggered` event (`amount`, below)
};

// In an area, damage is rolled once and shared by everyone caught in it. Returns
// { path: total } for every damage step that is not under an attack roll. `max`: see rollDamage.
// The side the caster chose for a creature (`src.sides: { [id]: 'ally' | 'enemy' | 'none' }`; a zone with `lights`, Conjure Celestial: docs/specs/rules-expansion.md, "Build notes: Conjure Celestial's
// lights (#1395)"). Steps `when: ['target.ally']` and `when: ['target.enemy']` are two things the effect can do to a creature, and where the caster chose, for that creature the two side tags answer by the choice and not by the side it is on; `none` fails
// both, so neither part runs. undefined: no choice was made for it (or the tag is another), and the tag is judged as ever.
function sideTag(f, t, tag) {
  if ((tag !== 'target.ally' && tag !== 'target.enemy') || !t || !f.src?.sides || !Object.hasOwn(f.src.sides, t.id)) return undefined;
  return f.src.sides[t.id] === (tag === 'target.ally' ? 'ally' : 'enemy');
}

// Outside dice (docs/specs/outside-dice.md, Decision 5: "a spell's damage rolled once for an area: asked of the caster, once"; "Build notes: O1a", a shared roll). The game makes
// this roll, as ever. Where its roller rolls damage outside it is put to the roller before anything takes a number from it (`putShared`, when the run's first frame comes up), if
// the roll will land on a creature or a thing on the map that the party knows of: one roll is one result for everything it hits, the creatures the party does not know of too. Where
// it lands on nothing the party knows of it stays the game's, for all, and nothing is asked.
// `byCount`: the roll is shared only because several targets were named (a cast at more than one creature, a zone's bolts), where one target alone would have rolled its own after
// its save. With one target the party knows of among them it is put at that same moment (`LAZY`), so that when the question comes tells nothing of the others.
const CUT = new WeakSet();      // shared rolls a reaction to a damage roll has been asked about (docs/specs/prompts.md, stage P5): once, not once for each creature in the area
const PUT = new WeakSet(), LAZY = new WeakSet(), BY_COUNT = new WeakSet();      // by the `shared` object of one run: put (or looked at) already; to be put at its one known target; shared by count
export function sharedRolls(s, steps, max = false, byCount = false) {
  const shared = {};
  walk(steps, (step, at, inAttack) => { if ('damage' in step && !inAttack && typeof step.times !== 'string') shared[at] = rollDamage(s, step, false, max); });      // a count of dice is each creature's own (rollDamage)
  if (byCount) BY_COUNT.add(shared);
  return shared;
}
// One shared roll put to its roller: the dice the game threw are the dice asked for (`redraw`), and the answer takes their place for everything the roll lands on.
function putRoll(s, ev, f, roller, path) {
  const r0 = f.shared[path];
  if (!r0 || typeof r0 !== 'object' || r0.outside || !r0.dice?.some((d) => !d.max)) return;
  const [dice, outside] = rollFor(s, roller, 'damage', { label: `${f.src.name ?? 'Spell'} damage`, ev, bonus: r0.bonus }, () => r0.dice.map((d) => (d.max ? d : { ...d, value: redraw(d.sides, d.value) })));
  if (!outside.outside) return;
  const sum = (ds) => ds.reduce((n, d) => n + d.value, 0);
  f.shared[path] = { ...r0, dice, total: Math.max(0, r0.total + sum(dice) - sum(r0.dice)), outside: outside.outside };
}
// The first frame of a run with shared rolls is about to be run: nothing has taken a number from them yet (the frame that damages the things in the area runs first, then each
// creature in turn). Only for a roller who rolls damage outside in its own action (`OUTSIDE.asks`); otherwise nothing here runs and the game's rolls stand, as ever.
function putShared(s, ev, kit, f, stack) {
  const roller = typeof f.actor === 'string' ? s.entities[f.actor] : null;
  if (!roller || !kit.unknown || !OUTSIDE.asks(s, roller, 'damage')) return;
  // Every frame that will read these rolls: the creatures still to come (a feature's roll may be shared by two runs), and the frame that damages the things in the area.
  const runs = stack.filter((x) => x.kind === 'each' && x.shared === f.shared), once = stack.find((x) => x.once === true && x.shared === f.shared);
  const known = runs.flatMap((x) => x.targets.slice(x.t)).filter((id) => Object.hasOwn(s.entities, id) && !kit.unknown(s, s.entities[id]));
  const things = once && kit.objectsStruck ? kit.objectsStruck(s, ev, once) : [];
  if (!known.length && !things.length) return;
  if (BY_COUNT.has(f.shared) && runs.length === 1 && known.length === 1 && !things.length) {
    // The one target the party knows of goes first, so that no other takes the game's dice before the question, and the question comes where its own roll would have: at its damage.
    const each = runs[0], i = each.targets.indexOf(known[0], each.t);
    if (i > each.t) { each.targets.splice(i, 1); each.targets.splice(each.t, 0, known[0]); }
    LAZY.add(f.shared);
    return;
  }
  for (const path of Object.keys(f.shared)) putRoll(s, ev, f, roller, path);
}

// Begin resolving `steps` from `actor` against each of `targets` in turn. `src` is
// { name, dc, attack, healMod } for events and rolls; `shared` comes from sharedRolls().
export function begin(s, { steps, actor, targets, src, shared = null, whole = false }) {
  (s.stack ??= []).push(targets === null
    ? { kind: 'seq', steps, path: '', i: 0, actor, target: null, src, shared }       // nothing to aim at: the DM applies it
    : { kind: 'each', steps, t: 0, actor, targets, src, shared });
  // A `water` step (Control Water) acts once for the cast, on the cells of its area, whether or not a creature stands in the area: it has a frame of its own, run first (the stack runs the last
  // pushed), which also says the spell's `manual` steps (they are said once, the `told` marks being shared with the creatures' frames, and an area with nobody in it would say nothing).
  // A `light` step aimed at the caster (`to: "caster"`, Sunbeam's mote above the caster) is one more: it is laid once for the cast, whoever the line catches and also if it catches nobody.
  if (targets !== null && steps.some((st) => 'water' in st || 'overgrow' in st || 'objects' in st || 'wall' in st || st.once === true || ('light' in st && st.to === 'caster') || ('dispel' in st && (st.zones !== undefined || src.at !== undefined)))) {
    const told = {};
    s.stack.at(-1).told = told;
    s.stack.push({ kind: 'seq', steps, path: '', i: 0, actor, target: null, src, shared: steps.some((st) => st.objects?.damage === true) ? shared : null, told, once: true });
  } else if (whole && targets !== null && targets.length === 0 && steps.some((st) => 'manual' in st)) {
    // A whole-cast `manual` step (Faerie Fire's objects in the cube) is said once for the cast, also when nobody was caught: a note said only when someone was caught would tell the players that
    // something unseen is in the area (#1075). Run last (pushed under the creatures' frames), so a cast that caught someone says it where it always did, and `told` keeps it to once.
    const told = {};
    s.stack.at(-1).told = told;
    s.stack.splice(s.stack.length - 1, 0, { kind: 'seq', steps, path: '', i: 0, actor, target: null, src, shared: null, told, once: true });
  }
}

// The `afterEnd` step (Haste): the creature is marked on the lasting effect with the steps to run on it when the effect ends, however it ends (durations.js `endEffect` calls `ON.after`; engine/casting.js
// runs them). Kept on the effect itself, not on a part: players are sent an effect's parts, and never what it will do at its end. False when there is no lasting effect to hang it on, and the step is handed to the DM.
function afterEnd(s, t, step, f) {
  const fx = f?.src.fx ? effectsOf(s).find((x) => x.id === f.src.fx) : null;
  if (!fx || fx.bound || t.dead) return false;
  (fx.after ??= []).push({ target: t.id, steps: structuredClone(step.afterEnd) });
  return true;
}

// The `extraAction` step (Haste): a part on the lasting effect that lends the creature one extra action each of its turns, for the kinds the step names (engine/shared.js `extraLeft` works it out when it is asked,
// `payAction` spends it; nothing is added to the turn's action). It goes when the effect does. False when there is no lasting effect to hang it on, and the step is handed to the DM.
function extraAction(s, t, step, f) {
  const fx = f?.src.fx ? effectsOf(s).find((x) => x.id === f.src.fx) : null;
  if (!fx || fx.bound || t.dead) return false;
  fx.parts.push({ target: t.id, extra: [...step.extraAction] });
  return true;
}

// The `noCast` step (Befuddlement): a part on the lasting effect (an instant spell's bound effect, engine/casting.js) that bars the creature from casting spells (durations.js `castBar`), with the
// save it repeats and when it is next due by the world's clock (durations.js `tick`). A creature that is already barred by this casting is not barred twice. False when there is no lasting effect or no save DC.
function noCast(s, t, step, f, ev) {
  if (t.dead || !Number.isFinite(f?.src.dc) || !Number.isFinite(s.clock)) return false;
  const days = step.noCast.every;
  if (effectsOf(s).some((x) => x.parts.some((p) => p.noCast && !p.ended && p.target === t.id && x.spell === f.src.spell))) return true;      // already barred by this spell: not twice
  // An effect of its own for each creature, owned by the creature it bars (`source`) and marked `noSpells`, as Rage's is: the engine's four readers of that mark ask `fx.source === creature.id` (casting.js, rolls.js
  // `slotsFor`, resolve.js `hitWays`, ai.js `casterStep`), so a barred creature is not offered a spell it would be refused. Its caster is kept on the part (`noCast.by`, below), whose DC the bar's save is; the party is never told who it was.
  const fx = startEffect(s, { name: f.src.name, spell: f.src.spell, source: t.id, conc: false, duration: 'special' });
  fx.bound = true; fx.noSpells = true;
  // Whose DC the bar's repeated save is, on the part (`by`, DEBT T344 (2); `source` is the barred creature): the caster; null where a map object set it off (its DC is the object's); `DC_UNKNOWN` where the frame names
  // no creature (a source gone), which is read as a creature gone. Never sent (view-zones.js).
  const by = f.src.object !== undefined ? null : typeof f.actor === 'string' ? f.actor : DC_UNKNOWN;
  fx.parts.push({ target: t.id, noCast: { save: step.noCast.save, dc: f.src.dc, days, next: s.clock + days * 1440, by } });
  ev.push({ type: 'effectStart', fx: fx.id, name: fx.name, source: t.id, conc: false, lasts: 'until its parts end', targets: [t.id] });
  return true;
}
// A `cure` step with the word `noCast`: every bar on casting on the creature ends, whoever put it there.
function freeToCast(s, ev, t) {
  for (const fx of [...effectsOf(s)]) for (const p of fx.parts) if (p.noCast && !p.ended && p.target === t.id) endNoCast(s, ev, fx, p, `${t.name} can cast spells again`);
}

// The `bonusAct` step (Conjure Woodland Beings): a part on the lasting effect that lets the creature take the kinds the step names as a Bonus Action (engine/shared.js `bonusActsOf` works it out when it is asked).
// It goes when the effect does. False when there is no lasting effect to hang it on, and the step is handed to the DM.
function bonusAct(s, t, step, f) {
  const fx = f?.src.fx ? effectsOf(s).find((x) => x.id === f.src.fx) : null;
  if (!fx || fx.bound || t.dead) return false;
  fx.parts.push({ target: t.id, bonusActs: [...step.bonusAct] });
  return true;
}

// `allies: <feet>` on a modifier or `eachTurn` step (#1682, Aura of Life: "you and your allies ... in the aura"): the part is laid once, on the caster, and holds for the caster and every creature on its side within that many feet
// (the spell's own Emanation, which the linter checks); who is in is asked where everyone stands when the part is needed (modifiers.js `sources`, `inAllyAura` below in `turnSteps`), so a creature that walks in later is covered
// and nothing is stored about who is in. The cast runs the step for each creature it names, so a second laying of the same part is not made. False where there is no lasting effect, no caster to follow, or the cast is not the caster's own.
function layAllies(s, f, step, body) {
  const fx = f?.src.fx ? effectsOf(s).find((x) => x.id === f.src.fx) : null, caster = fx ? s.entities[fx.source] : null;
  if (!fx || fx.bound || !caster || caster.dead || f.actor !== fx.source) return false;
  const key = JSON.stringify(body.modifier ?? body.turn.steps);
  if (!fx.parts.some((q) => q.allies === true && !q.ended && JSON.stringify(q.modifier ?? q.turn?.steps) === key)) fx.parts.push({ target: caster.id, allies: true, inZone: step.allies, ...body });
  return true;
}

// A creature's turn starts: the steps its lasting effects run then (an `eachTurn` step put a part on it: Heroism, Regenerate; engine/rolls.js `eachTurn`),
// run on it by the effect's source, with the numbers the cast had. A creature that is dead has none. Run on top of whatever is on the stack, as a reaction is.
export function turnSteps(s, ev, kit, e) {
  if (e.dead) return;
  for (const fx of [...effectsOf(s)]) {
    for (const p of [...fx.parts]) {
      // `allies` (Aura of Life): the part sits on the caster and runs on every creature of the caster's side that is in its Emanation as its turn starts, the caster included; where it stands now decides, nothing of who is in is kept.
      if (p.ended || !p.turn || !(p.target === e.id || (p.allies === true && inAllyAura(s, fx, p, e))) || !effectsOf(s).includes(fx) || e.dead) continue;
      if (p.turn.atZero === true && !(e.hp <= 0)) continue;                        // `atZero` (Aura of Life): only a creature that is down
      // `whileCond` (#1571, Ensnaring Strike's 1d6 "While Restrained by this spell"): runs only while this effect is what holds the condition, `cond[c].effect`, as `endPart` reads it. A creature that another holder (Web, the DM) holds is not laid it,
      // and has it again if the effect becomes the holder when that ends (durations.js `passOn`); the part itself ends with this effect's own part for the condition (`endPart`).
      if (p.whileCond !== undefined && e.cond[p.whileCond]?.effect !== fx.id) continue;
      const floor = s.stack?.length ?? 0;
      begin(s, { steps: structuredClone(p.turn.steps), actor: s.entities[fx.source] ? fx.source : e.id, targets: [e.id], src: { ...structuredClone(p.turn.src), turn: true, fxEnd: fx.id } });
      run(s, ev, kit, floor);
    }
  }
}

// Run until the stack is empty. `kit` is the engine's own machinery: rollToHit, savingThrow,
// damage, heal, condition, judge. Passing it in keeps this file free of the engine's internals.
// `floor` is how many frames were already on the stack when this run began: a reaction resolved
// inside another effect (Shield, cast while an attack step is running) runs only its own frames,
// and the frames below carry on when control returns to them.
export function run(s, ev, kit, floor = 0) {
  const stack = s.stack ?? [];
  while (stack.length > floor) {
    const f = stack.at(-1);
    if (f.shared && !PUT.has(f.shared)) { PUT.add(f.shared); putShared(s, ev, kit, f, stack); }      // outside dice: a shared roll is put to its roller before anything takes a number from it
    if (f.kind === 'each') {
      if (f.t >= f.targets.length) { stack.pop(); continue; }
      // `told` is shared by the targets of one effect, so a manual step's text is shown once, not once per target.
      // `n`: which of the targets this is (the second ray of Scorching Ray is 1), for Empowered Evocation.
      stack.push({ kind: 'seq', steps: f.steps, path: '', i: 0, actor: f.actor, n: f.t, target: f.targets[f.t++], src: f.src, shared: f.shared, told: (f.told ??= {}) });
      continue;
    }
    if (f.i >= f.steps.length) { stack.pop(); continue; }
    const index = f.i++;
    meter.what = f.src?.name ?? meter.what;
    meter.who = f.target ?? null;
    spend('steps', 1);
    exec(s, ev, kit, f, f.steps[index], `${f.path}${index}`);
    checkEvents(ev);
  }
  if (!floor) delete s.stack;
}

// A `water` step (tides.js `controlWater`): the cells of the cube are those the cast event names; the change is a part of the lasting effect the cast made, which puts the water back when it ends.
function controlWaterStep(s, ev, f, step, handOver) {
  const cast = ev.findLast((x) => x.type === 'cast' && x.actor === f.actor && x.spell === f.src.spell), fx = f.src.fx ? effectsOf(s).find((x) => x.id === f.src.fx) : null, origin = f.src.origin;
  if (!cast?.hexes || !origin || !fx || !s.map || s.map.holding) return handOver(`${f.src.name} changes the water of its area, which the engine cannot find on this map (or the spell has no lasting effect to hang it on). The DM changes the water with the water action and puts it back.`);
  const w = step.water, r = controlWater(s, { mode: w.mode, by: w.by, hexes: cast.hexes, origin, size: w.size }, ev, { fx: fx.id });
  for (const part of r.parts) fx.parts.push({ target: f.actor, water: part });
  const cells = r.parts.reduce((n, p) => n + Object.keys(p.cells).length, 0);
  if (!cells) ev.push({ type: 'manual', actor: f.actor, name: f.src.name, text: `${f.src.name} found no standing water in its area for the ${w.mode === 'flood' ? 'flood to raise' : 'water to part'}.${r.skipped ? ` ${r.skipped} cell${r.skipped === 1 ? '' : 's'} of water could not be changed (too deep, or off the 5-foot steps); the DM changes ${r.skipped === 1 ? 'it' : 'them'}.` : ''}`, partial: true });
  else if (r.skipped) ev.push({ type: 'manual', actor: f.actor, name: f.src.name, text: `${r.skipped} cell${r.skipped === 1 ? '' : 's'} of water in the area of ${f.src.name} could not be changed (the water would be deeper than the deepest there is, or the bed is off the 5-foot steps). The DM changes ${r.skipped === 1 ? 'it' : 'them'} if it should.`, partial: true });
}

// What a damage step's damage comes from, for `damage.taken` modifiers that ask `attack.weapon` or `attack.nonmagical` (modifiers.js): a spell's damage is magical; a weapon attack of a creature's
// own action is not; a spell's weapon attack (Booming Blade) uses whatever weapon the caster holds, which the engine does not know here, so it says nothing of magic.
const sourceOf = (f) => ({ source: { weapon: !!f.weapon, ...(f.src.spell && !f.weapon ? { magical: true } : f.weapon && !f.src.spell ? { magical: false } : {}) } });
// `again.unsaved` (Eyebite): the spell's lasting effect keeps the ids of the creatures that succeeded on a save against this casting (`fx.saved`), and the later action refuses them. A field of the
// state's effect that view.js does not name, so a player is never sent it (it can hold the id of a creature the party does not know of).
function keepSaved(s, f, t) {
  if (f.src.unsaved !== true || f.src.fx === undefined) return;
  const fx = effectsOf(s).find((x) => x.id === f.src.fx);
  if (fx && !(fx.saved ??= []).includes(t.id)) fx.saved.push(t.id);
}
// The area a cast laid out, for `target.seesSource` (#1571): `{ area: { hexes, z } }`, the columns the cast event names and the height of its origin (the caster's own for an area that starts at the caster), or nothing when this
// frame is not a cast's own steps or the cast laid none out. Read for any area, not for a spell by name: a step that has a source only (an attack's hook, a spell with no area) is judged on the creature it comes from (modifiers.js `judge`).
function castArea(s, ev, f, e) {
  if (f.src.turn || !f.src.spell || typeof f.actor !== 'string') return {};
  const cast = ev.findLast((x) => x.type === 'cast' && x.actor === f.actor && x.spell === f.src.spell);
  if (!cast?.hexes?.length) return {};
  // The area's own height (#1651, DEBT T319 (1)): the spell's shape and size at the slot cast, which the frame carries (`f.src.area`, set by the cast, never sent to players: a frame is not in a view), and where it was laid out from
  // (`src.origin` for an area that was aimed, the caster's own space for one that starts at the caster). A frame with no area of its own (a repeat of the spell, an item) is judged on the columns alone, as #1571 did.
  const z = f.src.origin?.z ?? e?.pos?.z ?? 0, ar = f.src.area, from = f.src.origin ?? e?.pos;
  return { area: { hexes: cast.hexes, z, ...(ar?.shape && from ? { shape: ar.shape, size: ar.size, ...(ar.height !== undefined ? { height: ar.height } : {}), ...(ar.placed ? { placed: true } : {}), origin: { q: from.q, r: from.r, z } } : {}) } };
}

// How far a failed save missed (#1605): the DC less the total of the save as it stands once every reroll, rescue die and Legendary Resistance has had its word. A save that rolled no die (an automatic failure: a condition,
// a creature type that fails it) missed by as much as any guard asks (`AUTO_MARGIN`, a finite number: a frame is kept in the game state). Set only where a step under the `onFail` has a guard, so every other save's frames are as they were.
const NO_ROLL = { roll: 0, total: 0 }, AUTO_MARGIN = 1000;
const marginOf = (step, sv, dc) => ((step.onFail ?? []).some((x) => x && (x.failedBy !== undefined || x.failedByLess !== undefined)) ? { margin: sv.roll === 0 ? AUTO_MARGIN : dc - sv.total } : {});

// `whileCond` (#1557, #1566, #1571): a step held only while the creature has a condition "by this spell" is laid when this effect holds the condition on the creature: its own live part for it. A condition refused (immune, a ward) or never put on
// has no part, so nothing is laid; a condition the creature already had from another holder (Web, the DM) is given the effect as a second holder (rolls.js `alsoHeld`), so it has a part and the step is laid; `cond[c].effect` names the first holder only.
// Where the cast made no lasting effect to hold a part (`f.src.fx` is not one), the creature's having the condition is all there is to ask.
// The timed effect of this action that holds condition `c` on `t` with a part still live (engine/rolls.js `timedKid`), or null. A step held while that condition lasts (`whileCond`) is held by the same effect, so that it ends with
// the part it follows, whoever else holds the condition. The frame remembers its own (`f.kids`); a step in a list inside the one that put the condition on is in a frame that does not, and finds it by what the effect is: timed,
// of this action's name, with this actor as its source (the latest, as a second run of the action on the creature makes a new one).
export function whileKid(s, t, f, c) {
  const live = (x) => !!x?.kid && x.parts.some((p) => p.target === t.id && p.cond === c && !p.ended);
  for (const id of Object.values(f.kids ?? {})) { const x = effectsOf(s).find((y) => y.id === id); if (live(x)) return x; }
  return effectsOf(s).findLast((x) => x.timed && x.name === f.src.name && x.source === (f.actor ?? null) && live(x)) ?? null;
}
function laidWhile(s, t, step, f) {
  if (step.whileCond === undefined) return true;
  const fx = f.src.fx ? effectsOf(s).find((x) => x.id === f.src.fx) : null;
  if (!fx) return !!t.cond[step.whileCond];
  if (fx.parts.some((p) => p.target === t.id && p.cond === step.whileCond && !p.ended)) return true;
  // The condition it follows is put on with an ending of a length (`ends.after`, #1617: the Chuul's Poisoned for 1 minute): the clock holds that part in an effect of its own (`timedKid`), not in the action's.
  if (whileKid(s, t, f, step.whileCond)) return true;
  // A creature's action whose own condition step names no ending the engine keeps (a Poisoned "for 1 hour": the DM takes it off) has no part for it, and the step that ends on damage (the Pseudodragon's and the Homunculus's Unconscious, #1605)
  // is held to the condition the creature has: it goes when the DM takes that off (`letGo`). A condition refused or never put on is not had, so nothing is laid; a part of this effect for it that has ended means it went, so nothing is laid then either.
  return step.ends?.on === 'damaged' && !fx.parts.some((p) => p.target === t.id && p.cond === step.whileCond) && !!t.cond[step.whileCond];
}

function exec(s, ev, kit, f, step, at) {
  const t = f.target === null ? null : s.entities[f.target];
  const kind = stepKind(step);
  if (f.once && kind !== 'water' && kind !== 'overgrow' && kind !== 'objects' && kind !== 'manual' && !(kind === 'light' && step.to === 'caster') && !(kind === 'dispel' && (step.zones !== undefined || f.src.at !== undefined))) return;      // the once-only frame of `begin`: the rest is for the creatures
  const handOver = (text, partial) => ev.push({ type: 'manual', actor: f.actor, name: f.src.name, text, ...(partial ? { partial: true } : {}) });
  const branch = (name, extra = {}) => {
    if (step[name]) s.stack.push({ kind: 'seq', steps: step[name], path: `${at}.${name}.`, i: 0, actor: f.actor, target: f.target, src: f.src, shared: f.shared,
      crit: f.crit, mode: f.mode, half: f.half, evade: f.evade, told: f.told, hit: f.hit, weapon: f.weapon, n: f.n, ...(kind === 'save' && step.sleep !== undefined ? { sleep: step.sleep } : {}), ...extra });
  };

  // `failedBy: n` / `failedByLess: n` (#1605, docs/specs/rules-expansion.md, "Build notes: a save's margin"): a step directly under a save's `onFail` that runs only when the save was failed by at least `n` (its DC less its total), or by less than `n`.
  // `f.margin` is set by the save below, from the save's last word (a reroll, a rescue die and Legendary Resistance already settled); a frame that has none (a success run at half damage) runs neither.
  if (step.failedBy !== undefined || step.failedByLess !== undefined) {
    const m = f.margin;
    if (!(typeof m === 'number' && (step.failedBy === undefined || m >= step.failedBy) && (step.failedByLess === undefined || m < step.failedByLess))) { if (kind === 'damage') { f.dealt = 0; f.dealtBy = {}; } return; }
  }

  // A teleport that carries willing creatures (`bring`; the cast named and placed them, engine/casting.js): the ones still up. [{ c, at }]
  const group = kind === 'teleport' && step.bring && f.src.bring ? f.src.bring.map((x) => ({ c: s.entities[x.id], at: x.at })).filter((x) => x.c && !x.c.dead && x.c.id !== f.actor) : [];
  // The steps a teleport says for an arrival that fails (Dimension Door's 4d6 Force) run on the caster and on each traveller, rolled for each; the caster's first.
  const blockedAll = (who) => { for (const x of [...who].reverse()) branch('blocked', { target: x.c.id }); branch('blocked'); };

  // Wall of Stone: the panels were laid by the cast itself, before the steps ran (engine/casting.js, which also refuses it whole when a panel cannot stand): nothing is left for a step to do.
  if (kind === 'wall') return;
  // Glyph of Warding: the glyphs and their lasting effect were made by the cast itself (engine/glyphs.js, `inscribe`), before the steps ran.
  if (kind === 'glyph') return;
  // Dancing Lights: the lights were hung by the cast itself, on its lasting effect (engine/lamps.js, `hangLamps`).
  if (kind === 'lights') return;
  // Teleportation Circle: the portal and its lasting effect were made by the cast itself (engine/crossing.js, `layPortal`).
  if (kind === 'portal') return;
  // Control Water: once for the cast, on the cells of the area (a creature's frame leaves it to the frame of its own, `begin`).
  if (kind === 'water') {
    if (f.target !== null) return;
    return controlWaterStep(s, ev, f, step, handOver);
  }
  // Dispel Magic aimed at a place (`src.at`) and Daylight or Sunburst's `zones`: once for the cast, on the lasting effects whose area it names (rolls.js `dispelArea`); the creatures' frames leave it alone.
  if (kind === 'dispel' && (step.zones !== undefined || f.src.at !== undefined)) {
    if (f.target !== null) return;
    return kit.dispel(s, null, step, ev, f);
  }
  // Plant Growth: once for the cast, on the tiles of its area (map.js `overgrow`); the same once-only frame as Control Water.
  if (kind === 'overgrow') {
    if (f.target !== null) return;
    return kit.overgrow(s, ev, f, handOver);
  }
  // Burning Hands, Fireball (`ignite`) and Shatter (`damage`): once for the cast, on the map objects of its area (resolve.js `objectsStep`); the same once-only frame. Nothing is said when nothing is lit.
  if (kind === 'objects') {
    if (f.target !== null) return;
    const done = kit.objects(s, ev, f, handOver, step);
    // The colour the caster chose for an outline (#1358, Faerie Fire's blue, green or violet; engine/casting.js `chooseIn` wrote it in the step): carried to every outline this cast's lasting effect holds
    // (`fx.outlined.ids`, which the step above has just set), on the objects of the map in play. A step that names no colour (a cast that chose none) leaves the outlines as the step drew them.
    const colour = step.objects?.outline?.colour, fx = COLOURS.includes(colour) && f.src.fx !== undefined ? effectsOf(s).find((x) => x.id === f.src.fx) : null;
    if (fx?.outlined && s.map && fx.outlined.map === s.map.id) for (const o of s.map.objects) if (fx.outlined.ids.includes(o.id) && o.outlined?.fx?.includes(fx.id)) o.outlined.colour = colour;
    return done;
  }
  // Teleport (the Teleportation Outcome table): the engine rolls 1d100 for the familiarity the caster chose. A Mishap (3d10 Force damage to the caster, then a new roll) is applied;
  // Similar Area and Off Target are told to the DM alone (Off Target with its distance and direction rolled), who places the caster; On Target goes to the space the cast named.
  // What the roll was reaches no player: the note is partial. The other travellers are the DM's (the spell's own manual step says so).
  // One to a place of the world (`src.far`, engine/teleports.js `planFar`): the same rolls, and what came of them is left in `s.teleporting` for `takeFar`, which moves them or tells the DM once the action is done.
  const teleportRolled = (group) => {
    const row = TELEPORT_TABLE[step.familiarity], tell = (text) => ev.push({ type: 'manual', actor: f.actor, name: f.src.name, partial: true, text });
    if (!row) return handOver(`${f.src.name} names a familiarity the engine does not know. The DM rolls the Teleportation Outcome table.`);
    if (f.src.far) group = f.src.far.ids.filter((id) => id !== f.target && Object.hasOwn(s.entities, id) && !s.entities[id].dead).map((id) => ({ c: s.entities[id] }));
    let mishaps = 0, r = 0, outcome = 'mishap';
    while (outcome === 'mishap' && mishaps <= 20) {
      r = roll(s, '1d100').total || 100;
      outcome = r <= row[0] ? 'mishap' : r <= row[1] ? 'similar' : r <= row[2] ? 'off' : 'on';
      if (outcome === 'mishap') {
        mishaps++;
        // Each traveller takes the Mishap's damage, rolled for each (the frame runs on the creature it names).
        for (const x of [...group].reverse()) s.stack.push({ kind: 'seq', steps: [{ damage: '3d10', type: 'force' }], path: `${at}.mishap${mishaps}.${x.c.id}.`, i: 0, actor: f.actor, target: x.c.id, src: f.src, shared: f.shared, told: f.told });
        s.stack.push({ kind: 'seq', steps: [{ damage: '3d10', type: 'force' }], path: `${at}.mishap${mishaps}.`, i: 0, actor: f.actor, target: f.target, src: f.src, shared: f.shared, told: f.told });
      }
    }
    if (f.src.far) {
      s.teleporting = { ...f.src.far, outcome, mishaps, ...(outcome === 'off' ? { miles: roll(s, '2d12').total, dir: COMPASS[roll(s, '1d8').total - 1] } : {}) };
      return;
    }
    const row_ = step.familiarity.replace(/-/g, ' '), hurt = mishaps ? ` ${mishaps === 1 ? 'A Mishap' : `${mishaps} Mishaps`}: ${t.name} took 3d10 Force damage ${mishaps === 1 ? '' : 'each time '}(the engine rolled it), and ${group.length ? `so did ${group.map((x) => x.c.name).join(', ')} (rolled for each); every other traveller takes the same, rolled for each` : 'every other traveller takes the same, rolled for each'}.` : '';
    if (outcome === 'on') {
      if (!f.src.to) return tell(`Teleport (${row_}): on target.${hurt} The cast named no space, so the engine cannot move ${t.name}. The DM moves the caster and the travellers to the destination.`);
      if (group.length && step.blocked && kit.bringClash(s, t, group)) { tell(`Teleport (${row_}): on target.${hurt} A traveller would arrive in a space taken by a creature, so the spell's own steps for that ran instead.`); return blockedAll(group); }
      const here = JSON.stringify(t.pos);
      if (!kit.teleport(s, t, step, f.src.to, ev, f.actor === t.id)) { tell(`Teleport (${row_}): on target.${hurt} The space named was taken, so the spell's own steps for that ran instead.`); return blockedAll(group); }      // only a step with `blocked` (a homebrew teleport) comes here: an unknown creature there is shared (resolve.js `teleport`)
      const went = JSON.stringify(t.pos) !== here, brought = went && group.length ? (kit.bringAlong(s, t, { ...step, name: f.src.name }, group, ev), group) : [];
      return tell(`Teleport (${row_}): on target.${hurt} ${t.name} arrived at the space named${brought.length ? `, with ${brought.map((x) => x.c.name).join(', ')} beside it` : ''}. The DM moves ${brought.length ? 'any other traveller (and an object, if one was taken)' : 'the other travellers'} there.`);
    }
    if (outcome === 'similar') return tell(`Teleport (${row_}): Similar Area.${hurt} The caster and the travellers appear in the closest place that is visually or thematically similar to the destination. ${t.name}${group.length ? ` and ${group.map((x) => x.c.name).join(', ')} have` : ' has'} not been moved: the DM places the whole group.`);
    const miles = roll(s, '2d12').total, dir = COMPASS[roll(s, '1d8').total - 1];
    return tell(`Teleport (${row_}): Off Target.${hurt} The caster and the travellers appear ${miles} miles ${dir} of the destination. ${t.name}${group.length ? ` and ${group.map((x) => x.c.name).join(', ')} have` : ' has'} not been moved: the DM places the whole group.`);
  };

  // `ifChoice` still on a step: the cast's copy of the steps settles it (engine/casting.js `chooseIn` takes the steps of the other values out and the key off), so a step that reaches
  // here has a choice nothing settled. It is neither run nor skipped quietly: it is the DM's, said once.
  if (step.ifChoice !== undefined) {
    if (f.told) { if (f.told[`${at}?`]) return; f.told[`${at}?`] = true; }
    return handOver(`${f.src.name} has a part that depends on what its caster chose, and the engine cannot tell what was chosen here. The DM applies it.`, true);
  }
  if (kind === 'manual') {
    // `named`: a line about the one creature the step runs on, said for each of them with its name, to the DM alone (the creature may be one the party does not know of).
    if (step.named === true && t) return handOver(`${t.name}: ${step.manual}`, true);
    if (f.told) { if (f.told[at]) return; f.told[at] = true; }
    return handOver(step.manual);
  }
  // The source is a creature, or a thing on the map (a trap), for which the engine lends a stand-in.
  const e = f.actor === null ? (f.src.gone !== undefined ? goneActor(f, t) : kit.objectActor(s, f.src.object)) : s.entities[f.actor];
  if (!e || (f.target !== null && !t)) return;
  // A light the caster carries (`to: "caster"`): put on the caster once for the cast, in the once-only frame (or the one a cast with no creature to aim at runs); a creature's own frame leaves it alone. It hangs on the
  // spell's lasting effect (rolls.js `shine`), so it goes with the spell; a later action of the same spell finds it already there and adds nothing.
  if (kind === 'light' && step.to === 'caster') {
    if (f.target !== null) return;
    const caster = f.actor !== null ? s.entities[f.actor] : null;
    return (caster && kit.shine(s, caster, step, ev, f)) || handOver(`${f.src.name} makes a light above its caster, but there is no caster or lasting effect for the engine to hang it on. The DM hands it out with setLight and puts it out.`);
  }
  if (t?.melded?.gone === true) return;   // sent home for good this action (`banish` with `forever`, #1119): no later step works on a creature that has left the game
  if (f.unrevived) return;            // a revive that did not bring the creature back: the steps after it (a cure, a penalty) have nothing to work on (rolls.js `revive`)
  if (f.src.turn && t?.dead) return;  // a turn's steps (eachTurn) stop when an earlier one killed the creature
  if (t === null) return handOver(`The engine has nobody to apply this part of ${f.src.name} to. ${kit.whyNobody?.(f.src) ?? ''}The DM applies it.`);
  for (const tag of step.when ?? []) {
    const ok = sideTag(f, t, tag) ?? kit.judge(tag, { attacker: e, target: t, mode: f.mode, ...(tag === 'target.seesSource' ? castArea(s, ev, f, e) : {}) }, s);
    if (ok === null) { if (kind === 'damage') { f.dealt = 0; f.dealtBy = {}; } return handOver(`Part of ${f.src.name} depends on "${tag}", which the engine cannot judge yet. The DM applies it if it holds.`); }
    if (!ok) { if (kind === 'damage') { f.dealt = 0; f.dealtBy = {}; } return; }       // a damage step that did not run dealt nothing, whatever an earlier one did (a drain after it heals 0)
  }

  if (kind === 'attack') {
    const atk = step.kind === 'spell'
      ? { name: f.src.name, type: step.attack, spell: true, bonus: f.src.attack ?? step.bonus, ...(step.attack === 'melee' ? { reach: 5 } : { range: [f.src.range, f.src.range] }) }
      : { name: f.src.name, type: step.attack, bonus: step.bonus, ...(step.attack === 'melee' ? { reach: f.src.reach ?? 5 } : { range: f.src.rangeBand ?? [f.src.range, f.src.range] }) };
    // The damage types under the hit, for a reaction that cares (Deflect Attacks).
    atk.dtypes = (step.onHit ?? []).filter((x) => 'damage' in x).map((x) => x.type);
    // `advantageIf`: Advantage on this roll when every tag holds (a creature's "with Advantage if the target is Grappled by it"); rollToHit judges it.
    if (step.advantageIf) atk.advantageIf = step.advantageIf;
    // A touch spell the caster's familiar delivers (`src.via`, engine/casting.js; stage C5c): the roll is made from its space.
    if (step.kind === 'spell' && typeof f.src.via === 'string') atk.via = f.src.via;
    // Sanctuary: a warded target makes its attacker save first; a spell cast at it was dealt with when it was cast (`src.wardDone`, engine/casting.js), so its attack roll is not saved against again. The warded creature's own attack roll ends its ward.
    if (!f.src.wardDone && kit.wardCheck(s, e, t, ev, 'attack')) return;
    kit.endWards(s, ev, e.id, `${e.name} made an attack roll`);
    const r = kit.rollToHit(s, e, t, atk, ev, f.src.tag ?? {});
    kit.endActs(s, ev, e.id, `${e.name} made an attack roll`);      // after the roll: it had the Advantage Invisible gives (#1206)         // `tag` marks the attack event, as an Opportunity Attack for one
    // `cut`: a reaction cut this attack's damage (Uncanny Dodge). It holds for the damage steps
    // right under the hit, not for those under a save the hit calls for.
    return branch(r.hit ? 'onHit' : 'onMiss', { crit: r.crit, mode: r.mode, half: false, hit: r.hit, weapon: step.kind === 'weapon', ...(r.cut ? { cut: r.cut } : {}), ...(step.leap ? { leap: step, leapPath: f.path } : {}) });
  }
  // `weaponAttack` (docs/specs/on-hit.md, Decision 8; stage O5, True Strike): one attack with the weapon the cast named (`src.weapon`, one of the caster's weapon attack records), read through the spellcasting ability and made as
  // the `attack` action makes one, apart from what the Attack action alone gives. A Repelling Blast the cast carries sits in `onHit` (engine/casting.js), as it does on a spell attack.
  if (kind === 'weaponAttack') {
    const r = f.actor !== null && typeof f.src.weapon === 'string' ? kit.weaponAttack(s, e, t, step.weaponAttack, f, ev) : null;
    if (!r) return handOver(`${f.src.name} makes one attack with a weapon, but ${e.name} has no weapon attack of the one the cast named any more (or none was named). The DM makes the attack.`);
    return branch(r.hit ? 'onHit' : 'onMiss', { crit: r.crit, mode: r.mode, half: false, hit: r.hit, weapon: true });
  }
  if (kind === 'save' && step.around !== undefined) {
    // A burst around the target (`around`, Ice Knife; docs/specs/rules-expansion.md, "Build notes: #1131"): the target and every creature within `around` feet of it make the save, each in a frame of its own,
    // with the damage rolled once for all. The step is run as a save without the key, so nothing below knows of the burst; cover is judged from the target's space. A target the attack killed is not caught.
    if (!t.pos) return handOver(`The burst around ${t.name} (${f.src.name}): ${t.name} has no place on the map, so the engine cannot tell who is within ${step.around} feet of it. The DM applies it.`);
    const { around, ...plain } = step, reach = around / FT;
    const caught = Object.values(s.entities).filter((c) => !c.dead && !c.melded && !c.bond?.thing && c.pos && (c.id === t.id || apart(s, t, c) <= reach));
    caught.sort((a, b) => (a.id === t.id ? -1 : b.id === t.id ? 1 : 0));
    (s.stack ??= []).push({ kind: 'each', steps: [plain], t: 0, actor: f.actor, targets: caught.map((c) => c.id), src: { ...f.src, origin: { q: t.pos.q, r: t.pos.r, z: t.pos.z ?? 0 } }, shared: sharedRolls(s, [plain], !!f.src.max) });
    return;
  }
  if (kind === 'save') {
    const dc = step.dc ?? f.src.dc;
    if (dc === undefined) return handOver(`${f.src.name} calls for a ${step.save.toUpperCase()} save with no DC entered. The DM applies it.`);
    kit.renew?.(s, e, t);                                               // making an enemy save keeps a Rage going
    // Careful Spell: a creature its caster protects succeeds, and takes nothing where it would take half.
    // `sure`: creatures that succeed on this effect's saves without rolling (Contact Patron: its caster).
    if (f.src.sure?.includes(t.id)) {
      ev.push({ type: 'save', id: t.id, abil: step.save, dc, success: true, sure: true, ...saveBy(s, f, step), ...srcOf(s, whoOf(f), f.src?.fx) });
      keepSaved(s, f, t);
      return step.half ? branch('onFail', { half: true }) : branch('onSuccess', { half: false });
    }
    if (f.src.careful?.includes(t.id)) {
      ev.push({ type: 'save', id: t.id, abil: step.save, dc, success: true, careful: true, ...saveBy(s, f, step), ...srcOf(s, whoOf(f), f.src?.fx) });
      keepSaved(s, f, t);
      return step.half ? undefined : branch('onSuccess', { half: false });
    }
    // `succeedIf` (#2295, Enthrall: "Any creature you or your companions are fighting automatically succeeds"): every tag holds, so no die is rolled.
    if (step.succeedIf?.every((tag) => kit.judge(tag, { attacker: e, target: t }, s) === true)) {
      ev.push({ type: 'save', id: t.id, abil: step.save, dc, success: true, sure: true, ...saveBy(s, f, step), ...srcOf(s, whoOf(f), f.src?.fx) });
      keepSaved(s, f, t);
      return step.half ? branch('onFail', { half: true }) : branch('onSuccess', { half: false });
    }
    // The conditions a failure would bring, for a modifier on saves to avoid one (Protection from Poison).
    const about = (step.onFail ?? []).filter((x) => 'condition' in x).map((x) => x.condition);
    // Advantage the step itself gives in a situation (Charm Monster: "if you or your allies are fighting it").
    let adv = null;
    if (step.advantageIf) {
      const holds = step.advantageIf.map((tag) => kit.judge(tag, { attacker: e, target: t }, s));
      if (holds.includes(null)) handOver(`${t.name} may have Advantage on this save against ${f.src.name} ("${step.advantageIf.join('", "')}"), which the engine cannot judge. The DM decides.`, true);   // DM-only (DEBT T133): the note names the target, who may be unseen
      else if (holds.every(Boolean)) adv = 'fighting the caster\'s side';
    }
    // `types` (a save by creature type: Shatter's Construct, Blight's Plant): Advantage, Disadvantage, an automatic failure or success for a target of that type. A target whose type the engine cannot tell is the DM's call.
    let byType = null, typeDis = null;
    if (step.types) {
      const ty = kit.creatureType(t), how = ty ? step.types[ty] : undefined;
      if (ty === null) ev.push({ type: 'manual', actor: f.actor, name: f.src.name, partial: true, text: `${f.src.name} treats ${Object.keys(step.types).join(' or ')} creatures differently on this ${step.save.toUpperCase()} save, and ${t.name} has no creature type the engine knows. The DM decides whether it is one.` });
      else if (how === 'advantage') adv = adv ?? `${t.name} is a ${ty}`;
      else if (how === 'disadvantage') typeDis = `${t.name} is a ${ty}`;
      else if (how === 'fail' || how === 'succeed') byType = how;
    }
    if (byType) {
      const success = byType === 'succeed';
      const saved = { type: 'save', id: t.id, abil: step.save, dc, roll: 0, total: success ? dc : 0, success, auto: kit.creatureType(t), ...saveBy(s, f, step), ...srcOf(s, whoOf(f), f.src?.fx) };
      ev.push(saved);
      if (!success) kit.resistFailure?.(s, t, saved, { onFail: step.onFail, half: !!step.half }, ev, saved);
      if (saved.success) keepSaved(s, f, t);
      if (!saved.success) return branch('onFail', { half: false, ...marginOf(step, NO_ROLL, dc) });
      return step.half && step.onFail ? branch('onFail', { half: true }) : branch('onSuccess', { half: false });
    }
    // Is the save against magic (Magic Resistance)? A spell's steps say so (`src.spell`, `src.magic`, or the lasting effect or zone they belong to); a thing on the map that no spell made (a trap, a lever) says it is not;
    // a creature's own action or a feature does not say, so it stays unknown and the DM is told (rolls.js `savingThrow`).
    const magical = f.src.magic ?? (f.src.spell || (f.src.fx && effectsOf(s).find((x) => x.id === f.src.fx)?.spell) ? true : f.src.object !== undefined ? false : undefined);
    const pastCover = SAVES_PAST_COVER.has(spellOfFrame(s, f));        // Sacred Flame: cover does not help this save, so it is judged from nowhere
    let { used, ...sv } = kit.savingThrow(s, t, step.save, dc, null, pastCover ? null : f.src.origin ?? e, f.src.heightened === t.id ? 'Heightened Spell' : typeDis, adv, ev, about, magical, e, step.sleep ?? null);      // cover is judged from where the effect starts; `e` made it (for a point: rolls.js `knownCover`)
    let saved = { type: 'save', id: t.id, abil: step.save, dc, ...sv, ...saveBy(s, f, step), ...srcOf(s, whoOf(f), f.src?.fx) };
    ev.push(saved);
    useUp(s, ev, used ?? []);                                            // a single-use modifier the save took ends now, after it
    // A failed save against Charmed or Frightened may be rolled again (Countercharm).
    if (!sv.success && kit.rerollSave) {
      const again = kit.rerollSave(s, t, step.save, dc, step.onFail, f.src.origin ?? e, ev, magical, e);
      if (again) { const { used: u2, ...sv2 } = again; sv = sv2; saved = { type: 'save', id: t.id, abil: step.save, dc, ...sv, reroll: true, ...saveBy(s, f, step), ...srcOf(s, whoOf(f), f.src?.fx) }; ev.push(saved); useUp(s, ev, u2 ?? []); }
    }
    // Legendary Resistance (engine/rolls.js): the last word on the save, after every reroll; a resisted one goes on as a success.
    kit.resistFailure?.(s, t, sv, { onFail: step.onFail, half: !!step.half }, ev, saved);
    if (sv.success) keepSaved(s, f, t);                                  // `again.unsaved` (Eyebite): a creature that succeeded is remembered, after Legendary Resistance has had its word

    // Evasion: a Dexterity save for half damage does none on a success and half on a failure (the
    // failure's other effects still happen).
    const evade = step.save === 'dex' && step.half && step.onFail && kit.evades?.(t);
    if (evade) ev.push({ type: 'note', id: t.id, text: sv.success ? 'Evasion: no damage' : 'Evasion: half damage' });
    if (!sv.success) return branch('onFail', { half: false, ...(evade ? { evade: true } : {}), ...marginOf(step, sv, dc) });
    if (evade) return;
    if (step.half && step.onFail) return branch('onFail', { half: true });      // same effect, half the damage
    return branch('onSuccess', { half: false });
  }
  if (kind === 'damage') {
    // Damage steps that follow one another land together: a hit's slashing and its fire are one
    // instance of damage (one death-save failure, one Concentration save). A later step whose
    // `when` cannot be judged is left to run on its own, which hands it to the DM.
    // A shared roll from before faces were kept is a bare number.
    // `src.max`: dice at their highest (Overchannel). `src.empower`: a number added to one damage roll,
    // the step at `path` (and with `n`, only for that target: one ray of several), once (Empowered
    // Evocation); a shared roll had it added when it was rolled (engine/casting.js).
    // May this target's roll be put to an outside roller? Only where the party knows of the target (outside dice, review points 5 and 6).
    const asks = !!e && !!kit.unknown && !kit.unknown(s, t);
    const thrown = [];                                          // the dice these steps rolled, for a leap (Chromatic Orb)
    // A reaction to a damage roll (Cutting Words; the kit's `rolled`, engine/rolls.js). Only at a target the party knows of (`asks`), so that no question hangs on one it does not.
    // `owed`: what is still to come off this creature's own rolls; null until asked.
    let owed = null;
    // It names no target: whether a roll is shared hangs on how many were caught, creatures the party does not know of too.
    const answered = (total) => (kit.rolled ? kit.rolled(s, e, { roll: 'damage', total }, ev) : 0);
    const amount = (st, path) => { let r0 = f.shared?.[path];
      // A roll shared only because several targets were named, with one of them known to the party (`LAZY`, `putShared`): put to its roller here, at that target's damage, as its own roll would have been.
      if (r0 !== undefined && asks && LAZY.has(f.shared)) { putRoll(s, ev, f, e, path); r0 = f.shared[path]; }
      // A roll shared by an area is one roll: asked about once, and what is taken off is off it for every creature from here on.
      if (r0 !== undefined && asks && !CUT.has(f.shared)) {
        CUT.add(f.shared);
        const rolls = Object.keys(f.shared).filter((p) => f.shared[p]?.dice?.length);
        let less = answered(rolls.reduce((n, p) => n + f.shared[p].total, 0));
        for (const p of rolls) { const k = Math.min(less, f.shared[p].total); if (k) f.shared[p] = { ...f.shared[p], total: f.shared[p].total - k }; less -= k; }
        r0 = f.shared[path];
      }
      if (r0 === undefined) {
        // Outside dice (Decision 5; stage O1a): damage a step rolls for one target is its caster's to roll, where the caster rolls damage outside and this is its own action.
        // Never for a target the party does not know of (`asks`): a question for dice would tell the player something is there (a zone moved or walked onto a creature the DM hid).
        const [x, outside] = rollFor(s, asks ? e : null, 'damage', { label: `${f.src.name ?? 'Spell'} damage`, ev, crit: !!f.crit, bonus: (y) => y.bonus }, () => rollDamage(s, st, !!f.crit, !!f.src.max, Math.max(0, f.src.healMod ?? 0)));
        r0 = outside.outside ? { ...x, outside: outside.outside } : x;
        const emp = f.src.empower;
        if (emp && !emp.done && emp.path === path && (emp.n === undefined || emp.n === f.n)) { emp.done = true; r0 = { ...r0, total: r0.total + emp.add, bonus: r0.bonus + emp.add }; ev.push({ type: 'note', id: f.actor, text: `${emp.name}: +${emp.add} damage` }); }
        if (asks && r0.dice?.length) { owed ??= answered(r0.total); const k = Math.min(owed, r0.total); if (k) { r0 = { ...r0, total: r0.total - k }; owed -= k; } }
      }
      const r = typeof r0 === 'number' ? { total: r0 } : r0;
      // The count of darts a trap's step rolled for this creature (#1577), told on the `triggered` event of the object, as each creature rolls it: `rolled: [{ id, dice, total }]`.
      if (r.times !== undefined && f.src.object !== undefined) { const tr = ev.findLast((x) => x.type === 'triggered' && x.object === f.src.object); if (tr) (tr.rolled ??= []).push({ id: t.id, dice: st.times, total: r.times }); }
      f.rolled = r.total;                                        // `{ rolled: true }` (below): the number this roll made, before a save halves it or a Resistance cuts it
      thrown.push(...(r.dice ?? []));
      return { amount: f.half || f.evade ? Math.floor(r.total / 2) : r.total, ...(r.dice ? { dice: r.dice, bonus: r.bonus } : {}), by: f.actor ?? null, ...(r.outside ? { outside: r.outside } : {}) }; };
    const holds = (st) => { let r = true; for (const tag of st.when ?? []) { const ok = sideTag(f, t, tag) ?? kit.judge(tag, { attacker: e, target: t, mode: f.mode, ...(tag === 'target.seesSource' ? castArea(s, ev, f, e) : {}) }, s); if (ok === null) return null; if (!ok) r = false; } return r; };
    const parts = [{ ...amount(step, at), type: step.type }], landed = [[step, at]];
    while (f.i < f.steps.length && stepKind(f.steps[f.i]) === 'damage') {
      const next = f.steps[f.i], ok = holds(next);
      if (ok === null) break;
      if (ok) { parts.push({ ...amount(next, `${f.path}${f.i}`), type: next.type }); landed.push([next, `${f.path}${f.i}`]); }
      f.i++;
    }
    // A spell a reaction blocks does it no damage (Shield against Magic Missile).
    f.dealt = 0; f.dealtBy = {};
    if (f.src.blocked?.includes(t.id)) return;
    const cut = f.cut;
    if (cut?.less !== undefined) delete f.cut;                             // a reduction is taken off the attack's damage once
    const wasUp = !t.dead && t.hp > 0, wasAlive = !t.dead;
    // What this damage dealt, for a drain heal after it (`heal: { drain }`): the amount its `damage` events report, what the target took after Resistance, Immunity and
    // Vulnerability, Temporary Hit Points it soaked included (the log's "takes 10" and the heal agree). Not capped at the Hit Points it had: the SRD has no such cap.
    const at0 = ev.length;
    kit.damage(s, t, kit.dealt(s, e, t, parts, { hit: !!f.hit, weapon: !!f.weapon, cantrip: !!f.src.cantrip, ...(f.src.spell ? { spellId: f.src.spell } : {}) }, !!f.crit), null, ev, { crit: !!f.crit, ...(cut ? { cut } : {}), ...sourceOf(f) });
    f.dealt = (ev.slice(at0).reduce((n, x) => n + (x.type === 'damage' && x.target === t.id ? x.amount : 0), 0));
    // The same amount by damage type (`of` on a drain or a `maxHp` step): the Vampire's Bite takes its Necrotic part, not the Piercing that lands with it.
    f.dealtBy = {};
    for (const x of ev.slice(at0)) if (x.type === 'damage' && x.target === t.id) f.dealtBy[x.dtype] = (f.dealtBy[x.dtype] ?? 0) + x.amount;
    // `leap` (Chromatic Orb, #2295): the next attack is pushed under what this damage does to its target, so it runs after that.
    const next = f.leap ? kit.leap(s, ev, f, e, t, thrown) : null;
    if (next) s.stack.push(next);
    // What this damage does to a creature it brought to 0 Hit Points (`onZero`) or killed
    // (`onKill`), whatever the save did to the amount. The stack runs the last pushed first.
    for (const [name, now] of [['onKill', wasAlive && t.dead], ['onZero', wasUp && t.hp <= 0]]) {
      if (!now) continue;
      for (const [st, path] of landed) if (st[name]) s.stack.push({ kind: 'seq', steps: st[name], path: `${path}.${name}.`, i: 0, actor: f.actor, target: f.target, src: f.src, shared: f.shared, told: f.told, half: false });
    }
    return;
  }
  // The spell that set this reaction off fails (Counterspell). Only a reaction to a spell being
  // cast has one to stop (engine/resolve.js, castReaction marks its source `counters`).
  if (kind === 'counter') {
    if (!f.src.counters) return handOver(`${f.src.name} would stop a spell, but no spell is being cast for the engine to stop. The DM applies it.`);
    f.src.countered = true;
    return;
  }
  // `maxHp: { drain: 1, of? }`: the target's Hit Point maximum goes down by the damage (of that type, with `of`) the damage step before it dealt to it. A maximum of 0 kills it (durations.js `lowerMaxHp`).
  // It comes before the rule below: it runs on a half-damage success too, by the halved damage the creature took (the Succubus's Draining Kiss: "Failure or Success: The target's Hit Point maximum
  // decreases by an amount equal to the damage taken"); a save with no `half` never comes here on a success.
  if (kind === 'maxHp') {
    const n = step.maxHp.of ? f.dealtBy?.[step.maxHp.of] ?? 0 : f.dealt ?? 0;
    if (!(n > 0) || t.dead) return;
    return void lowerMaxHp(s, ev, t, n, true);
  }
  // `abilityDrop: { ability, dice }` (#1158): the ability score goes down by the dice rolled, and at 0 the creature dies (engine/rolls.js `abilityDrop`).
  if (kind === 'abilityDrop') { if (!t.dead) kit.abilityDrop(s, t, step.abilityDrop, ev); return; }
  if (f.half) return;                                                 // a successful save halves damage and skips the rest
  // Creatures made in the spaces the cast named, bound to the caster (docs/specs/companions.md, Decision 2).
  // The spell is aimed at its caster, so the target is the caster; the cast checked every choice and space.
  if (kind === 'summon') return kit.summon ? kit.summon(s, t, step, f.src, ev) : handOver(`${f.src.name} summons a creature, which the engine cannot make here. The DM adds it.`);
  // Teleport the target (the caster) to the place the cast named, checked when it was cast.
  if (kind === 'teleport') {
    // Word of Recall: the cast itself settles it (engine/teleports.js `recall`); with no world to keep a sanctuary in, the entry's `manual` step hands it to the DM.
    if (step.teleport === 'sanctuary') return;
    if (step.familiarity !== undefined) return teleportRolled(group);
    if (!f.src.to) return handOver(`${f.src.name} names no destination, so the engine cannot teleport ${t.name}. The DM moves it, up to ${step.teleport} ft${step.see ? ' to a space it can see' : ''}.`);
    // A traveller that would arrive in a space taken by a creature: nobody goes, and each takes the `blocked` steps (Dimension Door: "the teleportation fails").
    if (group.length && step.blocked && kit.bringClash(s, t, group)) { ev.push({ type: 'note', id: t.id, text: `${f.src.name} fails: a traveller would arrive in a space taken by a creature` }); return blockedAll(group); }
    const here = JSON.stringify(t.pos);
    if (!kit.teleport(s, t, step, f.src.to, ev, f.actor === t.id)) return blockedAll(group);
    if (group.length && JSON.stringify(t.pos) !== here) kit.bringAlong(s, t, { ...step, name: f.src.name }, group, ev);
    return;
  }
  // A drain heal (`heal: { drain }`): the acting creature regains that part of the damage the damage step before it dealt to this target, rounded down; 0 is nothing, and no event.
  // It is healing as any is (engine/rolls.js `heal`), for the one who dealt the damage, not for the target.
  if (kind === 'heal' && isDrain(step)) {
    const n = Math.floor((step.heal.of ? f.dealtBy?.[step.heal.of] ?? 0 : f.dealt ?? 0) * step.heal.drain), who = f.actor ? s.entities[f.actor] : null;
    if (!(n > 0) || !who || who.dead) return;
    return kit.heal(s, who, n, ev, { by: f.actor }, f);
  }
  // `rest: 'short'` (#2295, Prayer of Healing): the creature is not affected again until a Long Rest, neither by the Hit Points nor by the Short Rest.
  if (step.rest === 'short' && t.prayed) return ev.push({ type: 'note', id: t.id, text: `${t.name} has had ${f.src.name} since its last Long Rest, and is not affected` });
  if (kind === 'heal' || kind === 'tempHp') {
    // `src.maxTemp`: Temporary Hit Point dice at their highest, none rolled (Fiendish Vigor).
    spend('dice', diceIn(step[kind]));
    // Outside dice (Decision 5; stage O1a): healing and Temporary Hit Points a step rolls are its caster's to roll (kind `heal`), in its own action, for a target the party knows of.
    const add = step.addMod ? f.src.healMod : 0;
    const [r, outside] = kind === 'tempHp' && f.src.maxTemp ? [maxRoll(step[kind], false), {}] : rollFor(s, e && t && kit.unknown && !kit.unknown(s, t) ? e : null, 'heal', { label: `${f.src.name ?? 'Spell'} ${kind === 'heal' ? 'healing' : 'Temporary Hit Points'}`, ev, bonus: (y) => y.bonus + (add ?? 0) }, () => roll(s, step[kind]));
    const rolled = { dice: r.dice, bonus: r.bonus + add, by: f.actor ?? null, ...outside };
    const n = Math.max(step.atLeast ?? -Infinity, r.total + add);      // "minimum of 1 Hit Point regained"
    if (kind !== 'heal') return kit.tempHp(s, t, n, ev, f, rolled);
    kit.heal(s, t, n, ev, rolled, f);
    if (step.rest === 'short' && !t.dead) kit.restedBySpell(s, t, f.src.name, ev);
    return;
  }
  if (kind === 'condition') {
    // `whileCond` (#1557): held only while the creature has that condition, so not laid when it was refused (immune, a ward) or never put on; the refusal was already said by the step that tried it.
    if (!laidWhile(s, t, step, f)) return;
    // A creature's hold (docs/specs/grapple-shove.md, Decision 7): Grappled with an escape DC is a hold the engine keeps (`grip`);
    // another condition of the same action with `whileHeld` goes on only if the grappler holds the target, and ends with that hold.
    if (step.escape !== undefined && step.condition === 'grappled') return kit.hold(s, e, t, f.src, step, ev);
    if (step.whileHeld) return kit.heldCondition(s, e, t, step, f, ev);
    // `largest` ("if the target is a Medium or smaller creature, it has the Prone condition"): a bigger target is passed over and the
    // table is told (docs/specs/grapple-shove.md, the amendment of #495). A hold's own `largest` is read in `hold` above and says nothing.
    if (tooBig(t, step)) return ev.push({ type: 'note', id: t.id, actor: f.actor, text: `${t.name} is bigger than ${cap(step.largest)}, so ${f.src.name} does not give it the ${cap(step.condition)} condition` });
    // `escape` ({ skill, ends }, #1169): the part the condition made keeps it, and the effect keeps the spell save DC as cast (`escapeDc`: view.js sends a party creature's parts whole but not the effect's other fields, so a monster's DC is not sent), for the `escape` action (engine/features.js) to read. Nothing is kept when no part was made (immune, already held, no lasting effect) or no DC is known.
    if (step.escape !== undefined && typeof step.escape === 'object') {
      const fx = f.src.fx ? (s.effects ?? []).find((x) => x.id === f.src.fx) : null, n = fx ? fx.parts.length : 0;
      kit.condition(s, t, step.condition, ev, f, step);
      const p = fx && Number.isFinite(f.src.dc) ? fx.parts.slice(n).find((q) => q.target === t.id && q.cond === step.condition) : null;
      if (p) { p.escape = { skill: step.escape.skill, ends: step.escape.ends, ...(step.escape.helpers ? { helpers: step.escape.helpers } : {}) }; fx.escapeDc = f.src.dc; }
      return;
    }
    // A later action of the same lasting effect puts the condition on a creature it already holds (Telekinesis, #1376: "Restrained until the end of your next turn", again): the part it has is made new, so the condition
    // lasts to the end of the caster's next turn from now and the creature has the one part, not two. Only where the part ends at a turn's end, which skips the turn it was made in (durations.js `boundaryRun`).
    if (step.ends?.on === 'turnEnd' && f.src.fx && t.cond[step.condition]) {
      const live = effectsOf(s).find((x) => x.id === f.src.fx)?.parts.find((p) => p.target === t.id && p.cond === step.condition && !p.ended && p.ends?.on === 'turnEnd' && p.ends.of === step.ends.of);
      if (live) { live.born = turnKey(s); return; }
    }
    // `dominate` (#1697, Dominate Beast, Person and Monster): the part the Charmed condition made is marked, and the cast bonds its creature to the caster once the spell has run (engine/companionsteps.js `dominate`, called from casting.js). The mark is the engine's:
    // nothing is bonded here, where no caster's record or fight is at hand, and a charm that was refused (immune, a ward) made no part, so nothing is marked.
    if (step.dominate === true && f.src.fx) {
      const fx = effectsOf(s).find((x) => x.id === f.src.fx), n = fx ? fx.parts.length : 0;
      kit.condition(s, t, step.condition, ev, f, step);
      const p = fx ? fx.parts.slice(n).find((q) => q.target === t.id && q.cond === step.condition && !q.ended) : null;
      if (p) p.dominate = true;
      return;
    }
    return kit.condition(s, t, step.condition, ev, f, step);
  }
  if (kind === 'cure') {
    // `noCast` (Greater Restoration, Heal): ends the bar on casting that a `noCast` step put on the creature; the other words are the kit's.
    const rest = step.cure.filter((c) => c !== 'noCast');
    if (rest.length !== step.cure.length) freeToCast(s, ev, t);
    return rest.length ? kit.cure(s, t, rest, ev) : undefined;
  }
  if (kind === 'noCast') return noCast(s, t, step, f, ev) || handOver(`${f.src.name} bars ${t.name} from casting spells, which the engine has no lasting effect or save DC to hang on. The DM applies it: ${t.name} can't cast spells or take the Magic action, and repeats the ${step.noCast.save.toUpperCase()} save at the end of every ${step.noCast.every} days.`);
  if (kind === 'stabilize') return kit.stabilise(s, t, ev, f);
  if (kind === 'polymorph') return kit.polymorph(s, t, step, f, ev) || handOver(`${f.src.name} changes ${t.name} into a Beast, which the engine has no lasting effect or Beast to hang on. The DM applies it: the Beast's statistics over its own, its Hit Points as Temporary Hit Points, no speech or spells, and its gear melded in; the form ends when the temporary Hit Points do.`);
  if (kind === 'resize') return kit.resize(s, t, step, ev, f) || handOver(`${f.src.name} changes ${t.name}'s size, which the engine has no lasting effect to hang on. The DM applies it with setSize and puts it back.`);
  if (kind === 'cut') { const cut = kit.cutWall(s, f.src.wall, step.cut, f, ev); if (cut) kit.expelMelded(s, cut, f, ev); return; }      // a creature merged with stone near the cut is thrown out of it
  if (kind === 'upfall') return kit.upfall(s, t, f, ev);
  if (kind === 'levitate') return kit.levitate(s, t, f, ev);
  if (kind === 'banish') return kit.banishFrom(s, t, step, f, ev) || handOver(`${f.src.name} sends ${t.name} to another plane, which the engine has no lasting effect to hang on. The DM takes ${t.name} off the map, and brings it back when the spell ends.`);
  if (kind === 'meld') return kit.meldInto(s, t, f, ev) || handOver(`${f.src.name} merges the caster with the stone, which the engine has no lasting effect or wall to hang on. The DM applies it: the caster is out of sight and out of every space until it leaves.`);
  if (kind === 'sense') return kit.sense(s, t, step, f, ev);
  if (kind === 'dispel') return kit.dispel(s, t, step, ev, f);
  if (kind === 'revive') return kit.revive(s, t, step, ev, f);
  if (kind === 'endSpell') return kit.endSpell(s, f.src.fxEnd || !f.src.fx ? f : { ...f, src: { ...f.src, fxEnd: f.src.fx } }, ev);      // in an `eachTurn` the frame names the effect; in a cast's own save the cast's effect is the one
  if (kind === 'release') return release(s, ev, effectsOf(s).find((x) => x.id === f.src.fxEnd), t.id);      // inside an `eachTurn`, which names the effect (`fxEnd`); durations.js
  if (kind === 'arm') return kit.arm(s, t, step, f, ev) || handOver(`${f.src.name} gives ${t.name} an attack for as long as it lasts, which the engine has no lasting effect to hang on (or no spell attack bonus to give it). The DM resolves the attack: a melee spell attack for ${step.arm.damage}${step.arm.addMod ? ' plus the spellcasting modifier' : ''} ${step.arm.type} damage.`);
  if (kind === 'confuse') return kit.confuse(s, t, step, f, ev) || handOver(`${f.src.name} confuses ${t.name}, which the engine has no lasting effect to hang on. The DM runs it: no Bonus Actions or Reactions, and a d10 for its behaviour at the start of each of its turns.`);
  if (kind === 'command') return kit.command(s, t, step, f, ev) || handOver(`${f.src.name} gives ${t.name} a command for its next turn, which the engine has no lasting effect to hang on. The DM applies it: ${step.command}.`);
  if (kind === 'extraAction') return extraAction(s, t, step, f) || handOver(`${f.src.name} gives ${t.name} an extra action each turn (${step.extraAction.join(', ')}), but it has no lasting effect for the engine to hang that on. The DM allows it.`);
  if (kind === 'bonusAct') return bonusAct(s, t, step, f) || handOver(`${f.src.name} lets ${t.name} take ${step.bonusAct.join(' or ')} as a Bonus Action, but it has no lasting effect for the engine to hang that on. The DM allows it.`);
  if (kind === 'afterEnd') return afterEnd(s, t, step, f) || handOver(`${f.src.name} does something to ${t.name} when it ends, but it has no lasting effect for the engine to hang that on. The DM applies it when the spell ends.`);
  if (kind === 'ward') return kit.ward(s, t, step, f, ev) || handOver(`${f.src.name} wards ${t.name}, which the engine has no lasting effect or save DC to hang on. The DM runs it: a creature that targets the warded creature with an attack roll or a damaging spell makes a ${step.ward.toUpperCase()} save or loses it.`);
  if (kind === 'eachTurn' && step.allies !== undefined) return layAllies(s, f, step, { turn: { ...(step.atZero === true ? { atZero: true } : {}), steps: structuredClone(step.eachTurn), src: { name: f.src.name, ...(f.src.healMod !== undefined ? { healMod: f.src.healMod } : {}), ...(f.src.spell ? { spell: f.src.spell } : {}), ...(f.src.magic ? { magic: true } : {}), ...(f.src.dc !== undefined ? { dc: f.src.dc } : {}) } } }) || handOver(`${f.src.name} does something at the start of the turns of the caster's allies in its aura, but it has no lasting effect or caster for the engine to hang that on. The DM applies it on each turn.`);
  if (kind === 'modifier' && step.allies !== undefined) return layAllies(s, f, step, { modifier: structuredClone(step.modifier) }) || handOver(`${f.src.name} changes a number for the caster's allies in its aura, but it has no lasting effect or caster for the engine to hang that on. The DM applies it.`);
  if (kind === 'eachTurn') {
    if (!laidWhile(s, t, step, f)) return;       // as for a condition step: held only while the creature has the condition, so not laid when it was refused (#1566)
    return kit.eachTurn(s, t, step, f, ev) || handOver(`${f.src.name} does something at the start of each of the creature's turns, but it has no lasting effect for the engine to hang that on. The DM applies it on each turn.`);
  }
  // A light step whose cast named a map object (`object: true`, Light; #1536): the object sheds the light, not the caster (engine/objectsteps.js `lightObject`, through the kit's `objects`).
  if (kind === 'light' && step.object === true && f.src.object !== undefined) return kit.objects(s, ev, f, handOver, step);
  if (kind === 'light') return kit.shine(s, t, step, ev, f) || handOver(`${f.src.name} makes a light, but there is no lasting effect for the engine to hang it on. The DM hands it out with setLight and puts it out.`);
  if (kind === 'kill') return kit.kill(s, t, ev);
  if (kind === 'endConcentration') return kit.breakConcentration(s, ev, t.id, `${t.name} lost Concentration to ${f.src.name}`);
  if (kind === 'remains') {
    if (!t.dead) return handOver(`${t.name} is not dead, so ${f.src.name} leaves no remains of it. The DM applies the rest.`);
    t.remains = step.remains;
    return ev.push({ type: 'remains', id: t.id, remains: step.remains });
  }
  if (kind === 'modifier') {
    if (!laidWhile(s, t, step, f)) return;       // as for a condition step (above): held only while the creature has the condition, so not laid when it was refused (#1557)
    // `mirror` (Warding Bond, docs/specs/rules-expansion.md, "Build notes: #1148"): a bond is for another creature than the caster, and casting it again on either of the two it joins ends the earlier one.
    if (step.modifier?.op === 'mirror') {
      const fx = f.src.fx ? effectsOf(s).find((x) => x.id === f.src.fx) : null, caster = s.entities[f.actor];
      if (!fx || !caster) return handOver(`${f.src.name} shares damage with its caster, but the engine has no caster and no lasting effect to hold that to. The DM applies it.`);
      if (t.id === caster.id) { endEffect(s, ev, fx, `${f.src.name} binds the caster to another creature`); return handOver(`${f.src.name} binds its caster to another creature, not to itself: it does nothing.`); }
      for (const x of [...effectsOf(s)]) if (x !== fx && x.spell === fx.spell && x.parts.some((p) => !p.ended && p.modifier?.op === 'mirror' && (p.target === t.id || x.source === t.id))) endEffect(s, ev, x, `${f.src.name} was cast again on ${t.name}`);
    }
    // `value: { rolled: true }` (addition F of docs/specs/homebrew-subclasses.md): the number the damage step just before rolled, taken as it is, so the
    // modifier put on is a plain number from here on. The gate (schema.js `rolledIn`) and `feature` (before it pays) see that a damage step comes before it.
    if (step.modifier?.value && typeof step.modifier.value === 'object' && 'rolled' in step.modifier.value) {
      if (!Number.isFinite(f.rolled)) return handOver(`${f.src.name} adds the number its damage rolled, but no damage was rolled before this step, so the engine does not know the number. The DM applies it.`);
      if (kit.modifier(s, t, { ...step.modifier, value: f.rolled }, ev, f, step)) return;
    } else if (kit.modifier(s, t, step.modifier, ev, f, step)) return;
    const bound = f.src.fx && effectsOf(s).find((x) => x.id === f.src.fx)?.bound;
    return handOver(bound
      ? `${f.src.name} changes a number, but nothing in it says when that ends, and the engine keeps only what ends by itself. The DM applies it and ends it.`
      : `${f.src.name} changes a number for a while, but it has no duration for the engine to hang that on. The DM applies it.`);
  }
  // `nextHit` (docs/specs/on-hit.md, Decision 7): armed for the next hit with the item whose use this is; the part sits on that use's lasting effect (engine/resolve.js `nextHitArm`, `nextHits`).
  if (kind === 'nextHit') return kit.nextHit(s, t, step, f, ev) || handOver(`${f.src.name} is armed for the next hit with its item, but there is no lasting effect or item to hang that on. The DM applies it.`);
  if (kind === 'imbue') return kit.imbue(s, t, step, f, ev) || handOver(`${f.src.name} changes what a weapon does for a while, but no weapon of ${t.name}'s was named for it (or it has no lasting effect to hang that on). The DM applies it.`);
  if (kind === 'grant') return kit.grant(s, t, step, f, ev) || handOver(`${f.src.name} puts ${step.grant.count} ${step.grant.item} in ${t.name}'s hands for as long as it lasts, which the engine cannot do here (no lasting effect to hang it on, no such item at this table, or no character sheet to carry it). The DM hands them out and takes the rest back when it ends.`);
  if (kind === 'fall') {
    // A placed pit may say how deep it is (`fall` on the object); the definition's number is the default.
    const o = f.src.object ? s.map.objects.find((x) => x.id === f.src.object) : null;
    if (o && Number.isInteger(o.fall) && Number.isInteger(step.fall)) return kit.fall(s, t, o.fall, ev, o);
    return kit.fall(s, t, step.fall, ev);
  }
  // `largest`: only a creature of that size or smaller is moved (Repelling Blast: Large).
  if (kind === 'move') {
    if (tooBig(t, step)) return ev.push({ type: 'note', id: t.id, actor: f.actor, text: `${t.name} is bigger than ${cap(step.largest)}, so ${f.src.name} does not ${step.dir === 'toward' ? 'pull' : 'push'} it` });
    // `dir: "chosen"`: put where the cast named (`f.src.to`, checked at the cast by `chosenSpot`): straight there by force, no path and no Opportunity Attack.
    if (step.dir === 'chosen') {
      if (!f.src.to) return handOver(`${f.src.name} names no space, so the engine cannot move ${t.name}. The DM moves it, up to ${step.move} ft.`);
      return kit.teleport(s, t, { teleport: step.move, forced: true, by: e.id, name: f.src.name, said: 'was moved into' }, f.src.to, ev, false);
    }
    if (step.reaction) return kit.runFrom(s, t, step, f, ev, e);          // the target spends its Reaction to run (resolve.js `runFrom`)
    return kit.push(s, t, step.move, step.dir, e.pos, ev);
  }
  if (kind === 'set' || kind === 'reveal') {
    if (kind === 'reveal' && step.reveal === 'target') return kit.reveal(s, t, ev);
    const did = kit.objectStep(s, f.src.object, kind === 'set' ? step.of ?? 'self' : step.reveal, kind === 'set' ? step.set : null, ev, kind === 'set' ? step.from : undefined);
    if (did === 'idle') return ev.push({ type: 'note', id: f.actor, text: `${f.src.name}: nothing is held shut that it can open.` });     // `from`: the object is not in that state (a door that is not locked)
    if (did) return;
    return handOver(`Part of ${f.src.name} works something on the map, but the engine found nothing for it to work. The DM applies it.`);
  }
  handOver(`The engine cannot apply this part of ${f.src.name} yet (${kind}). The DM applies it.`);
}
