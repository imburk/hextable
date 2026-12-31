// The closed vocabulary of rules content, and the linter that holds content to it.
//
// Content packs are data. What that data is allowed to say is fixed here: the effect steps,
// the hooks a modifier can attach to, the operations, the situation tags. Adding to any of
// these lists is an engine change and needs the spec amended (docs/specs/rules-expansion.md);
// a content pull request cannot do it.
//
//   lintPack({ pack, spells, monsters, summons, pregens, conditions, objects }) -> [ "spells/fire-bolt: problem", ... ]
//   coverage({ spells, monsters })                -> { spells: { auto, assist, manual, unchecked, total }, ... }
//   lintPack(doc, { strict: true })               -> a homebrew pack: budget first, then the closed key lists and homebrew rules
//   lintEntry(kind, entry, { pack })              -> one entry, strict by default
//   budget(doc), budgetEntry, budgetTable, HOMEBREW_LIMITS (the end of this file; docs/specs/homebrew.md, Decision 2)

import { bake, castings, CASTER_AMOUNTS, isAmount, isByAmount, isCasterAmount } from '../summons.js';

export const ABILITIES = ['str', 'dex', 'con', 'int', 'wis', 'cha'];
export const DAMAGE_TYPES = ['acid', 'bludgeoning', 'cold', 'fire', 'force', 'lightning', 'necrotic', 'piercing', 'poison', 'psychic', 'radiant', 'slashing', 'thunder'];
export const SIZES = ['tiny', 'small', 'medium', 'large', 'huge', 'gargantuan'];
export const SCHOOLS = ['abjuration', 'conjuration', 'divination', 'enchantment', 'evocation', 'illusion', 'necromancy', 'transmutation'];
// What a spell's `hit.with` may be (docs/specs/on-hit.md, Decision 2; the other kinds of the spec come with their stages): the attack it follows.
export const SPELL_HIT_WITH = ['melee', 'weapon'];
// What a feature's action with `hit` goes with (docs/specs/on-hit.md, Decision 4; stage O3): a spell's two, a Monk weapon or an Unarmed Strike (`monk`: Stunning Strike), an attack
// Flurry of Blows gave (`flurry`: Open Hand Technique) and the pact weapon (`pact`: it fits nothing until the pact weapon is built).
export const ACTION_HIT_WITH = ['melee', 'weapon', 'monk', 'flurry', 'pact'];
export const CAST_TIMES = ['action', 'bonus', 'reaction', 'minute', '10 minutes', 'hour', '8 hours', '12 hours', '24 hours'];
export const MOVE_MODES = ['walk', 'climb', 'swim', 'fly', 'burrow'];
export const AREA_SHAPES = ['cone', 'sphere', 'line', 'cube', 'cylinder', 'emanation'];
export const TIERS = ['auto', 'assist', 'manual'];
// What a spell is for, in four words a player sorts by (docs/specs/table-ui.md, E12), in this fixed order.
// A spell may carry them by hand in `kinds`; `spellKinds` (effects.js) derives them from the steps otherwise.
export const SPELL_KINDS = ['damage', 'healing', 'control', 'utility'];
// `pry` (#1556, DEBT T306): what a spell does to a creature it reaches that a lasting effect can shield it from (the hook `pry`, below): `sense` its emotions or alignment, `read` its thoughts, `locate` it
// (magically find where it is), `learn` about it (gather information), `watch` it from afar (observe it remotely) or `control` its mind. A spell's own key, one of these; docs/specs/rules-expansion.md,
// "Build notes: spells a creature is shielded from (#1556)".
export const PRIES = ['sense', 'read', 'locate', 'learn', 'watch', 'control'];
// The roll a spell turns on, said as plainly as its level (docs/specs/rules-expansion.md, "A spell's roll", #605): `attack` (the caster
// makes a spell attack roll), `save:<ability>` (the target makes that saving throw) or `none`. A spell with two rolls takes the one that
// decides whether it works. Optional: `spellRoll` (effects.js) reads the steps when a spell does not say.
const ABILITY_NAMES = { str: 'Strength', dex: 'Dexterity', con: 'Constitution', int: 'Intelligence', wis: 'Wisdom', cha: 'Charisma' };
export const SPELL_ROLLS = ['attack', 'save:str', 'save:dex', 'save:con', 'save:int', 'save:wis', 'save:cha', 'none'];
// How long something lasts: "instant", a count of rounds, minutes, hours or days, or one of two
// forms the engine cannot time ("until dispelled", "special").
export const isDuration = (x) => typeof x === 'string' && (/^(instant|until dispelled|special)$/.test(x) || /^[1-9]\d* (round|minute|hour|day)s?$/.test(x));
export const CONDITIONS = ['blinded', 'charmed', 'deafened', 'exhaustion', 'frightened', 'grappled', 'incapacitated', 'invisible',
  'paralyzed', 'petrified', 'poisoned', 'prone', 'restrained', 'stunned', 'unconscious'];

// What an effect can do. One key from this list names the step; the rest are its details.
export const STEPS = ['attack', 'save', 'damage', 'heal', 'tempHp', 'condition', 'modifier', 'move', 'fall', 'set', 'reveal', 'resource', 'counter', 'teleport', 'cure', 'kill', 'remains', 'endConcentration', 'maxHp', 'abilityDrop', 'summon', 'imbue',
  // `nextHit: { effects }` (docs/specs/on-hit.md, Decision 7; stage O3): in an item's use with a `duration`, a rider armed for the next hit with that item (Dagger of Venom's poison): the next time an attack
  // with the item hits, `effects` run on the creature hit, and the part ends, which ends the effect. Not a choice: nothing is asked. A spell's `nextHit` is not built.
  'nextHit', 'manual',
  // `lights: { count, dim, apart }` (Dancing Lights): the cast names up to `count` places (`points`) and a light of Dim Light `dim` feet hangs over each, each within `apart` feet of another, while the Concentration spell lasts. `again: { time: 'bonus', lights: feet }` moves them. docs/specs/rules-expansion.md, "Build notes: Dancing Lights (#2295)".
  'lights',
  // `weaponAttack: { abil, types, extra }` (docs/specs/on-hit.md, Decision 8; stage O5, True Strike): one attack with a weapon the cast names, read through the spellcasting ability and a damage type the caster may choose, with
  // extra dice of a type added to a hit. A weapon attack, not a spell attack and not the Attack action. Only a cantrip of one creature, cast by a creature with the weapon (engine/casting.js `strikeFor`).
  'weaponAttack',
  // `grant: { item, count }` (Goodberry): `count` of a pack item (1 to 20) are put among the gear of the creature it works on, each marked as the lasting effect's own, and every one still marked vanishes
  // when the effect ends, wherever it has gone (engine/resolve.js `grantItems`, durations.js `endPart`). Only in a spell that lasts. docs/specs/rules-expansion.md, "Build notes: Goodberry".
  'grant',
  // `stabilize: true`: a creature at 0 Hit Points that is not dead becomes Stable (Spare the Dying). `light: { bright, dim }`: the creature it works on carries a light for as long
  // as the lasting effect it is part of runs (Light); `replaces: true`: casting it again ends the caster's earlier one. docs/specs/rules-expansion.md, "Build notes: Mage Armor, Spare the Dying and Light".
  // `to: "caster"` puts the light on the caster, once for the cast (Sunbeam); `ends: { on: "turnEnd", of: "source" }` gives it its own turn boundary (Starry Wisp). "Build notes: aimed lights (#1688)".
  'stabilize', 'light',
  // `resize: 'larger' | 'smaller'` (Enlarge/Reduce): the creature it works on is one size category larger or smaller for as long as the lasting effect it is part of runs (its size goes back
  // when the effect ends). Larger only as far as there is room (the engine judges what the caster's side knows), smaller down to Tiny. docs/specs/rules-expansion.md, "Build notes: wave 5 part 2".
  'resize',
  // `polymorph: 'chosen'` (Polymorph): the creature it works on takes the form of the Beast the caster chose (the spell's `choice: { of: 'beast' }`) for as long as the lasting effect it is part of runs,
  // with the Beast's whole stat block over its own (forms.js, `takeForm` with `whole`), the Beast's Hit Points as Temporary Hit Points that hold the effect (it ends on the creature when they are gone), no speech
  // and no spellcasting. A spell that lasts only. docs/specs/rules-expansion.md, "Build notes: wave 5 part 4".
  'polymorph',
  // `dispel: level, dc` (Dispel Magic): every ongoing spell on the creature it works on ends if its level is `dispel` or lower, or no higher than the slot the
  // dispelling spell was cast with; for each higher one its caster makes an ability check with its spellcasting ability against `dc` plus that spell's level, and
  // on a success the spell ends. docs/specs/rules-expansion.md, "Build notes: Dispel Magic".
  'dispel',
  // `revive: hitPoints` with `within` (Revivify): the dead creature it works on returns to life with that many Hit Points (`'max'`: all of them), if it died no more than `within` ago (`unit`: minute, day or year; minutes by default)
  // by the game clock. Only in a spell whose creature target says `dead: true`. docs/specs/rules-expansion.md, "Build notes: Revivify".
  'revive',
  // `eachTurn: [steps]` (Heroism, Regenerate): the creature it works on gets a part that runs those steps on it at the start of each of its turns, for as long as the lasting
  // effect it is part of holds. Only `heal`, `tempHp` and `manual` steps inside, and only in a spell with a duration. docs/specs/rules-expansion.md, "Build notes: Heroism and Regenerate".
  'eachTurn',
  // `endSpell: true` (Searing Smite), only inside an `eachTurn`: the lasting effect those steps belong to ends, with everything it put on any creature. Put in a save's `onSuccess`: "a success ends the spell".
  // docs/specs/rules-expansion.md, "Build notes: wave 1 fight spells (#786)".
  'endSpell',
  // `release: true` (Conjure Elemental), only inside an `eachTurn`: every part of the lasting effect on *that creature* ends (its condition, its `eachTurn`), and the spell goes on. Put in a save's `onSuccess`:
  // "on a success it isn't Restrained by the spirit". The spell's zone, which `hold`s one creature, may then hold another. docs/specs/rules-expansion.md, "Build notes: Conjure Elemental (#921)".
  'release',
  // `arm: { damage, type, addMod?, time?, range? }` (Flame Blade; Produce Flame with `range`): for as long as the lasting effect holds, the creature it works on has one more action to take with the Attack command: a melee spell
  // attack (reach 5 feet) with the caster's spell attack bonus, dealing `damage` (plus the spellcasting modifier with `addMod`) of `type`. It takes the Action, or the Bonus Action with `time: 'bonus'`.
  // With `range: <feet>` it is a ranged spell attack at a creature within that many feet instead (Produce Flame's hurl, 60).
  // It goes when the effect ends. docs/specs/rules-expansion.md, "Build notes: wave 1 fight spells (#786)".
  'arm',
  // `command: 'approach' | 'drop' | 'flee' | 'grovel' | 'halt' | 'chosen'` (Command): what the creature it works on does on its next turn. The engine puts a part on the lasting effect that is carried out at the start of the creature's next turn
  // (Halt, Grovel and Drop end the turn at once: no movement, action or Bonus Action; Grovel also makes it Prone) and ends with that turn; moving it toward or away from the caster, and the dropping, are the DM's.
  // With `chosen`, the spell has `choice: { of: 'command' }`. docs/specs/rules-expansion.md, "Build notes: wave 3a".
  'command',
  // `ward: <ability>` (Sanctuary): a creature that targets the one it works on with an attack roll or a damaging spell first makes a saving throw with that ability against the spell's save DC; on a failure
  // the attack or the spell is lost (against that creature). Area effects are not stopped. The lasting effect ends when the warded creature makes an attack roll, casts a spell or deals damage.
  // A spell with a duration only. docs/specs/rules-expansion.md, "Build notes: wave 3a part 2".
  'ward',
  // `confuse: true` (Confusion), with `ends` like a condition's: the creature it works on can take no Bonus Action and no Reaction for as long as the lasting effect holds, and at the start of each of its turns the engine rolls 1d10 for its
  // behaviour (it keeps from moving, or from acting, or must make one melee attack against a random creature in reach; the DM walks a creature that moves at random). A spell with a duration only. docs/specs/rules-expansion.md, "Build notes: wave 3b part 2".
  'confuse',
  // `sense: 'traps' | 'magic', feet: feet` (Find Traps, Detect Magic): the engine works out what the caster would sense within `within` feet and tells the DM alone, who tells the player.
  // Never sent to a player. docs/specs/rules-expansion.md, "Build notes: wave 4 part 2".
  'sense',
  // `cut: feet` (Stone Shape): 5 feet of the wall the cast aimed at (`target.wall`) is taken out, centred on the aimed point, through the DM's own map edit. A spell aimed at a wall only.
  'cut',
  // `meld: true` (Meld into Stone): the caster steps into the wall the cast aimed at (`target.wall`) and is held there for the spell's duration: it fills no space, cannot be seen, targeted or found, sees nothing, and leaves with `unmeld`. A spell aimed at a wall only.
  'meld',
  // `water: { mode: 'flood', by: 5..20, size }` or `{ mode: 'part', size }` (Control Water): the water in the spell's area (a cube, `size` feet a side, the spell's own) is raised by `by` feet (a multiple of 5, default 20), or parted down to its bed, for as long as the
  // lasting effect holds, and put back when it ends (tides.js `controlWater`, `endWater`). It acts once for the cast, on the cells, not on a creature. A spell with a duration and an area only.
  // docs/specs/fly-swim-control.md, "Build notes (E4, #853)".
  'water',
  // `overgrow: true` (Plant Growth): once for the cast, every tile of vegetation (`VEGETATION`, map.js) in the area, within 100 feet above or below where it was aimed, becomes `overgrown`: a creature on the
  // ground spends 4 feet of movement for every 1 foot it moves there (engine/world.js). It is a change of the map, as a tide is, not a lasting effect: nothing ends it but the DM's map edit. A spell aimed at a
  // sphere within range. docs/specs/rules-expansion.md, "Build notes: Plant Growth (#923)".
  'overgrow',
  // `objects: { ignite: true }` (Burning Hands, Fireball: "flammable objects in the area that aren't being worn or carried start burning"): once for the cast, every map object in the spell's area (a cone, a sphere, a cube or
  // a cylinder: the cast's own cells, and the heights the shape reaches, with no wall between) whose definition has a `lit` state is put in it, and what the definition says of that state (its light) follows. An object the
  // party has not found (its state is `hidden`) is left as it is, as a cell the party has not seen is: nothing the players are sent depends on it; the DM is told it was left. It acts on objects, not creatures, so a spell that
  // `objects: { push: <feet> }` (Thunderwave: "unsecured objects that are completely within the Cube are automatically pushed 10 feet away from you"): each map object marked `loose` and not `held` that the area holds entirely goes that far straight away from the caster, stopping short at the last good cell; the DM is told of the rest. docs/specs/rules-expansion.md, "Build notes: #1258".
  // has it does not otherwise change. An instant spell with no `zone`, aimed at an area. docs/specs/rules-expansion.md, "Build notes: area spells reach map objects (#1093)".
  // `objects: { outline: { dim: <feet> } }` (Faerie Fire: "objects in a 20-foot Cube ... are outlined"): each map object the party knows of in the area, not worn or carried, is marked outlined while the Concentration spell lasts and sheds Dim Light that far; the marks come off when the spell ends. docs/specs/rules-expansion.md, "Build notes: Faerie Fire outlines objects (#1265)".
  // `objects: { disintegrate: true }` (Disintegrate: "the target can be a nonmagical object"): the spell is aimed at a creature or at a map object (`target: { creature, object: {} }`, the cast naming one of the two); aimed at an object it works on that object alone. docs/specs/rules-expansion.md, "Build notes: Disintegrate removes a map object (#1263)".
  'objects',
  // `banish: true, home?: [creature types]` (Banishment): the creature it works on is sent to a harmless demiplane for as long as the lasting effect it is part of runs
  // (a spell that lasts): off the map, unseen, out of every space, untargetable, taking no action, in the fight's order. When the effect ends it returns to the space it left, or the nearest unoccupied one.
  // `home` lists creature types that do not return if the effect ran its whole time: they are removed from the game. docs/specs/rules-expansion.md, "Build notes: #1078".
  // `forever: true, home: [types]` (#1119: Dismissal, Divine Word): a send that never returns, in a spell of any duration. A creature of one of the `home` types is removed from the game as one that went home for good is
  // (the same path out as Banishment's `melded.gone`); any other is not affected. docs/specs/rules-expansion.md, "Build notes: #1119, sent home for good".
  'banish',
  // `upfall: true` (Reverse Gravity): for each creature of the area (and each that enters it): if a wall or a map object stands within reach it saves (the caster's DC, Dexterity) to grab it and stay; if not, or if it fails, it falls upward
  // to the top of the cylinder or the first ceiling, hurt as in a fall if it strikes one, and is held there by the lasting effect until the spell ends (a `held` part). A spell that lasts, a cylinder with a range and a zone that goes off on `enter`.
  // docs/specs/rules-expansion.md, "Build notes: manual spells C1, Reverse Gravity (#939)".
  'upfall',
  // `levitate: true` (Levitate): the creature it works on rises 20 feet (to just under a ceiling if that is lower) and is held there by the lasting effect (a `held` part with `gentle: true`: the same hold as `upfall`'s) with no
  // damage; when the effect ends it floats gently to the surface under it. A Concentration spell aimed at one creature. The caster moves it later with `again: { time: "action", shift: true }`.
  // docs/specs/rules-expansion.md, "Build notes: Levitate".
  'levitate',
  // `wall: { panels: 10 }` (Wall of Stone): once for the cast, the caster's chosen straight, upright panels (`panels` of them, at most) are laid as walls on the map (map.js, a wall record with `from`, `hp`, `maxHp`, `ac`),
  // the creatures they cut are pushed to a side, and the walls go when the lasting effect ends (they stay if it runs its whole time under Concentration). A spell that lasts under Concentration, with a range.
  // docs/specs/rules-expansion.md, "Build notes: manual spells C2, Wall of Stone".
  'wall',
  // `glyph: 'rune'` (Glyph of Warding): the cast inscribes up to seven cell-objects of the `glyph` map definition and starts a lasting effect that holds the Explosive Rune (a Dexterity save, 5d8 of the damage type
  // the caster chose, half on a success, 1d8 more for each slot level above 3, found like a Fireball's targets) until the glyph goes off. Nothing is run when the steps run: the cast did it. A spell aimed at its caster
  // with no Concentration that lasts until dispelled, and a `choice` of damage type. `glyph: 'symbol'` (Symbol): the same inscribing, and when it goes off a 60-foot Sphere that lasts 10 minutes (a zone) with the effect the caster chose (`choice` of `symbol`). docs/specs/rules-expansion.md, "Build notes: manual spells C3, spell-laid glyphs".
  'glyph',
  // `portal: true` (Teleportation Circle): the cast opens a portal of up to seven cell-objects of the `portal` map definition (a cell and the six touching it: a circle of 5 feet radius) that leads
  // to the circle whose sigil the caster names (`node`, `entry`), and starts a lasting effect that holds it (engine/crossing.js). A creature that steps in is set down within 5 feet of that circle.
  // Nothing is run when the steps run: the cast did it. A spell aimed at its caster, within 10 feet, with a casting time of a minute or more and a duration of 1 round, and one such step.
  // docs/specs/rules-expansion.md, "Build notes: manual spells C4, Teleportation Circle".
  'portal',
  // `afterEnd: [steps]` (Haste: "When the spell ends, the target is Incapacitated and has a Speed of 0 until the end of its next turn"): the creature it works on is marked, and when the lasting
  // effect it is part of ends, however it ends (its time runs out, Concentration is lost, it is dispelled, the DM ends it), the engine runs those steps on that creature, if it is still up.
  // Only `condition` and `modifier` steps inside, each with an ending `{ on: 'turnEnd' }`, and only in a spell that lasts. docs/specs/rules-expansion.md, "Build notes: Haste (#1062)".
  'afterEnd',
  // `extraAction: [kinds]` (Haste: "an additional action on each of its turns. That action can be used to take only the Attack (one attack only), Dash, Disengage, Hide, or Utilize action"): the creature
  // it works on gets a part that lends it one extra action each of its turns for as long as the lasting effect lasts, for those kinds only (EXTRA_ACTION_KINDS). It is not added to the turn's action:
  // the engine works it out when asked (engine/shared.js `extraLeft`). Only in a spell that lasts. docs/specs/rules-expansion.md, "Build notes: #1066, Haste's extra action".
  'extraAction',
  // `bonusAct: [kinds]` (Conjure Woodland Beings: "you can take the Disengage action as a Bonus Action"): the creature it works on may take those of Dash, Disengage and Hide (BONUS_ACTS) as a Bonus Action for as long
  // as the lasting effect lasts. A part `{ target, bonusActs }` on the effect; the engine works it out when asked (engine/shared.js `bonusActsOf`). A spell that lasts, or the zone's `caster` steps.
  // docs/specs/rules-expansion.md, "Build notes: #1099, a Bonus Action a spell lends".
  'bonusAct',
  // `noCast: { save, every }` (Befuddlement: "can't cast spells or take the Magic action ... At the end of every 30 days, the target repeats the save, ending the effect on a success"): the creature it works on
  // can't cast spells; `save` is the ability of the save it repeats and `every` the days between saves (1 to 365). Held by a part `{ target, noCast }` of a lasting effect, which an instant spell makes of its own
  // (engine/casting.js); ended by the repeated save (durations.js `tick`, `ON.noCast`) or by the `cure` word `noCast`. docs/specs/rules-expansion.md, "Build notes: #1152".
  'noCast'];
export const EXTRA_ACTION_KINDS = ['attack', 'dash', 'disengage', 'hide', 'utilize'];
// Lists of steps inside a step, run when something about it comes out a certain way.
// `blocked`: a teleport that cannot arrive (Dimension Door). On a damage step, `onZero`: the damage
// took its target from above 0 Hit Points to 0 (Disintegrate); `onKill`: it killed it (Cone of Cold).
// `eachTurn`: the steps a lasting effect runs on its creature at the start of each of its turns (it is a step of its own as well).
export const BRANCHES = ['onHit', 'onMiss', 'onFail', 'onSuccess', 'blocked', 'onZero', 'onKill', 'eachTurn'];
// What is left of a creature a spell killed: a `remains` step records it on the body.
export const REMAINS = ['frozen-statue', 'dust'];
// Where a modifier can attach.
// The units of a revive step's `within`, and the most of each the linter allows (docs/specs/rules-expansion.md, "Build notes: manual spells B1").
export const REVIVE_UNITS = { minute: 1440, day: 365, year: 500 };
export const HOOKS = ['check', 'save', 'attack.roll', 'attack.received', 'damage.dealt', 'damage.taken', 'ac', 'speed', 'initiative',
  'save.str', 'save.dex', 'save.con', 'save.int', 'save.wis', 'save.cha', 'save.death', 'concentration',
  'spell.dc', 'spell.attack', 'hp.max', 'carry', 'speed.fly', 'speed.climb', 'speed.swim', 'd20',
  // `opportunity`: whether the creature can make Opportunity Attacks (`autoFail`: it can't; Staggering Blow).
  'opportunity',
  // `hp.zero`: the creature would drop to 0 Hit Points, or be killed outright by a `kill` step. `{ op: 'min', value: 1, uses: 1 }`, as a modifier step:
  // it drops to 1 Hit Point instead (a kill does nothing to it), and that use ends the part (Death Ward). docs/specs/rules-expansion.md, "Build notes: Death Ward".
  'hp.zero',
  // `condition`: immunity to one condition, `{ on: 'condition', op: 'immune', scope: { condition } }`, as a modifier step (Heroism: Frightened). While the effect lasts the creature cannot
  // be given the condition and one it has has no effect. docs/specs/rules-expansion.md, "Build notes: Heroism and Regenerate".
  'condition',
  // `terrain`: `{ on: 'terrain', op: 'immune' }`, the creature's movement is unaffected by Difficult Terrain (Freedom of Movement): a step costs what it would on open ground (a wall, water it cannot enter and climbing are not Difficult Terrain).
  // docs/specs/rules-expansion.md, "Build notes: wave 3a part 2".
  'terrain',
  // `invisible`: `{ on: 'invisible', op: 'immune' }`, the creature sees creatures and objects that have the Invisible condition as if they were visible (See Invisibility), as Truesight does (sight.js `sees`).
  // docs/specs/rules-expansion.md, "Build notes: wave 3a part 3". `{ on: 'invisible', op: 'deny' }`, a modifier step: the creature it is put on keeps the condition but gets none of its benefits while the effect lasts (modifiers.js `denied`;
  // Faerie Fire, Starry Wisp, Shining Smite), "Build notes: #1074".
  'invisible',
  // `senses`: `{ on: 'senses', op: 'set', value: <feet>, scope: { sense } }`, a sense a lasting effect lends for a while (True Seeing: truesight 120); sight.js and vision.js read it through `sensesOf`.
  // docs/specs/rules-expansion.md, "Build notes: wave 4 part 3".
  'senses',
  // `surface`: `{ on: 'surface', op: 'immune', scope: { surface: 'water' } }`, a modifier step: the creature walks on water as on solid ground for as long as the effect lasts (Water Walk); engine/world.js `moveOptions` reads it through `walksOn`.
  // docs/specs/rules-expansion.md, "Build notes: wave 4 part 4".
  'surface',
  // `breath`: `{ on: 'breath', op: 'immune' }`, a modifier step: the creature breathes water for as long as the effect lasts, and keeps its own way of breathing (Water Breathing);
  // the breath rule (engine/rolls.js `breathe`) reads it through modifiers.js `breathOf`. docs/specs/fly-swim-control.md, "Build notes (E2)".
  'breath',
  // `leap`: `{ on: 'leap', op: 'set', value: <feet> }`, a modifier step: once on each of its turns the creature may leap up to `value` feet for 10 feet of movement (Jump);
  // engine/movement.js `leap` reads it through modifiers.js `leapOf`. docs/specs/rules-expansion.md, "Build notes: wave 4 part 8".
  'leap',
  // `healing` (#1367, Beacon of Hope: "regains the maximum number of Hit Points possible from any healing"): only a modifier step `{ on: 'healing', op: 'max' }`, with no value: while the effect lasts, healing
  // dice the creature regains Hit Points from count at their highest (the bonus is added as rolled); engine/rolls.js `heal` reads it through modifiers.js `healsMax`. docs/specs/rules-expansion.md, "Build notes: Beacon of Hope and Heat Metal (#1367)".
  'healing',
  // `pry` (#1556): only a modifier step `{ on: 'pry', op: 'immune' }`: while the effect lasts the creature is unaffected by a spell with a `pry` key (PRIES). Aimed at it, the spell treats it as an invalid
  // target (engine/casting.js: it appears to succeed on its save, or the spell does nothing to it, and no die is rolled); a spell aimed at its caster that the DM runs (Detect Thoughts) tells the DM alone
  // whom it leaves out. modifiers.js `pryBarred` reads it. docs/specs/rules-expansion.md, "Build notes: spells a creature is shielded from (#1556)".
  'pry'];
export const OPS = ['add', 'set', 'min', 'max', 'advantage', 'disadvantage', 'autoFail', 'autoSucceed', 'resist', 'vulnerable', 'immune', 'crit',
  // `floor`: a d20 rolled lower than `value` counts as `value` (Reliable Talent, on checks).
  'floor',
  // `baseAc`: the creature's base Armor Class becomes `{ base, ability }` (13 + its Dexterity modifier: Mage Armor), if that is better than the way it works its own out; only on the `ac` hook.
  'baseAc',
  // `proficient` (addition C of docs/specs/homebrew-subclasses.md): proficiency with the one skill or tool its `scope` names, for as long as the lasting effect it is part of
  // holds; the Proficiency Bonus, once, on a check that is not already proficient. Only a modifier step of a subclass feature's action may have it.
  'proficient',
  // `critDie` (#1042: the 2014 Half-Orc's Savage Attacks): on `damage.dealt`, `value` more of the weapon's own damage die, rolled once and not doubled, added to a Critical Hit's damage.
  // `when` must hold `attack.weapon`; `melee` makes it a melee weapon's. engine/resolve.js `resolveAttack` reads it through modifiers.js.
  'critDie',
  // `retort` (#1132, Fire Shield): on `attack.received`, the attacker of a hit takes `value` dice of damage of `types[0]` (turned round to Fire or Cold by `opposite`). engine/resolve.js `retort`.
  'retort',
  // `mirror` (#1148, Warding Bond): on `damage.taken`, the effect's caster takes the same damage the creature takes, while the two are within `within` feet; the effect ends when they are not. engine/resolve.js `damage`.
  'mirror',
  // `duplicates` (#1336, Mirror Image): on `attack.received`, `value` illusory duplicates that take a hit in the creature's place: a d6 for each one left, and on any 3 or higher one is hit instead and destroyed; the effect ends at 0. engine/resolve.js `rollToHit`.
  'duplicates',
  // `mul` (Haste: "the target's Speed is doubled"): only `{ on: 'speed', op: 'mul', value: 2 }`, a modifier step. A Speed is worked out as its own number, plus what is added (or what is set), and then multiplied; modifiers.js `speedOf`.
  'mul',
  // `deny` (#1074): `{ on: 'invisible', op: 'deny' }`, a modifier step: "can't benefit from the Invisible condition" (modifiers.js `denied`); and (#2195) `{ on: 'healing', op: 'deny' }`: "can't regain Hit Points" (Chill Touch; modifiers.js `healBarred`).
  'deny'];
// Situations the engine knows how to test. All tags in a `when` list must hold.
// A save against magic that puts a creature to sleep (a save step's `sleep`, #1617): any such magic (a Symbol of Sleep), or the Sleep spell, whose own words also name creatures immune to Exhaustion.
export const SLEEPS = ['magic', 'spell'];
export const TAGS = ['within5', 'beyond5', 'ranged', 'melee', 'attack.advantage', 'attack.disadvantage', 'target.prone', 'target.unconscious',
  'attacker.unseen', 'target.unseen', 'target.seen', 'ally.adjacentToTarget', 'enemy.adjacent', 'long.range', 'target.halfCover', 'target.threeQuartersCover',
  'target.seesSource', 'attack.hit', 'attack.weapon', 'attack.weaponOrUnarmed', 'attack.nonmagical', 'attack.str', 'attack.spell', 'self.notIncapacitated', 'spell.cantrip',
  // The source or its allies are fighting the target: a fight is on, the target is in it, and it is hostile to the source (Charm Monster).
  'target.fought',
  // An ability check that uses one of the creature's skill or tool proficiencies (Reliable Talent).
  'check.proficient',
  // An ability check that names a skill and uses none of the creature's proficiencies, its own or one lent for a time (Jack of All Trades).
  'check.unskilled',
  // The attack is an Opportunity Attack (Escape the Horde).
  'attack.opportunity',
  // The target is not a Fiend (Hurl Through Hell's damage).
  'target.notFiend',
  // The target is hostile to the source: on another side (Guardian of Faith's "any enemy"), fight or no fight.
  'target.enemy',
  // The target is on the source's own side (Enlarge/Reduce: a willing creature takes no save).
  'target.ally',
  // The target is a Fiend or an Undead (Divine Smite's extra die).
  'target.fiendOrUndead',
  // Grapples (docs/specs/grapple-shove.md, Decisions 2, 5 and 7): the target is not one of the creatures that hold the attacker
  // (the Grappled condition's Disadvantage); the target is held by the attacker (the Grappler feat's Advantage); the check is
  // one made to escape a grapple (Powerful Build).
  'target.notGrappler', 'target.grappledBySelf', 'check.escape',
  // The target is Large, Huge or Gargantuan (Ensnaring Strike's Advantage on the save): `content/sizes.js`.
  'target.largeOrLarger'];

// The SRD's creature types, for a target limited to some of them (Turn Undead: `area.types`).
// What a creature's type may do to a save step (`types`): Advantage, Disadvantage, an automatic failure or an automatic success.
export const SAVE_BY_TYPE = ['advantage', 'disadvantage', 'fail', 'succeed'];
export const CREATURE_TYPES = ['aberration', 'beast', 'celestial', 'construct', 'dragon', 'elemental', 'fey', 'fiend', 'giant', 'humanoid', 'monstrosity', 'ooze', 'plant', 'undead'];

// Things on a map (docs/specs/maps-and-objects.md).
// A door stands on a hex edge or a traced line; a thing stands in a hex; a pile is what lies on the ground in a
// cell: items dropped there (`contents` on the placed object, E17), picked up with `pickUp`, never used.
export const OBJECT_KINDS = ['door', 'thing', 'pile'];
export const OBJECT_BLOCKS = ['move', 'sight'];
export const OBJECT_SIZES = ['tiny', 'small', 'medium', 'large', 'huge', 'gargantuan'];
export const USE_TIMES = ['free', 'action'];
export const TRIGGERS = ['enter', 'leave', 'near', 'turn'];
// What sets off a reaction given in data (a spell's, a feature's or a monster trait's `reaction`;
// reactions.js). `hit`: its creature is hit by an attack roll. `cast`: it sees a hostile creature
// within the spell's range casting a spell (Counterspell). `damaged`: it takes damage from a hostile
// creature it can see within the spell's range (Hellish Rebuke). `fall`: a creature that is it or its ally, seen within the spell's range, falls
// far enough to be hurt (Feather Fall; engine/resolve.js, featherFall). (Leaving reach, for the
// Opportunity Attack, is the engine's own and needs no data.) Features and traits use `hit` only.
export const REACTION_TRIGGERS = ['hit', 'cast', 'damaged', 'fall', 'rolled'];
// The rolls a `rolled` reaction may answer (docs/specs/prompts.md, stage P5), and when: a roll that succeeded, or one that succeeded or failed.
export const ROLLED_KINDS = ['attack', 'check', 'save', 'damage'];
export const ROLLED_WHEN = ['success', 'either'];
export const SKILLS = { acrobatics: 'dex', 'animal-handling': 'wis', arcana: 'int', athletics: 'str', deception: 'cha', history: 'int',
  insight: 'wis', intimidation: 'cha', investigation: 'int', medicine: 'wis', nature: 'int', perception: 'wis', performance: 'cha',
  persuasion: 'cha', religion: 'int', 'sleight-of-hand': 'dex', stealth: 'dex', survival: 'wis' };

const ID = /^[a-z0-9]+(-[a-z0-9]+)*$/;
// Dice a record may write: 0 to 999 dice of 1 to 999 sides, and a flat part of at most 999 either way. No SRD entry, sample-pack entry or test fixture has more
// than 26 dice, sides past 100 or a flat part past 70; the bound is what three digits say, so a typed record (a DM's `addCharacter`) cannot ask `roll` for
// millions (#1380; the flat part #1407, T178 (4)). `rng.roll` holds the same three numbers a little wider (`ROLL_MOST`).
const DICE = /^((?:[1-9]\d{0,2}|0)d[1-9]\d{0,2})?([+-]\d{1,3})?$/;
// Exported for reader.js, which judges dice with this test and no other, so the reader never reads as dice what the checker refuses (#1407, T178 (5)).
export const isDice = (x) => typeof x === 'string' && x.length > 0 && DICE.test(x);
// Why a string that looks like dice is not, or '' when that is not the reason: too many dice, a die with no sides or too many, or too large a flat part. Exported for
// reader.js, which says the same reason the linter does (#1418, T186 (4)).
export const diceWhy = (x) => {
  const m = /^(?:(\d+)d(\d+))?([+-]\d+)?$/.exec(String(x ?? ''));
  if (!m || (m[1] === undefined && m[3] === undefined)) return '';
  if (m[1] !== undefined && +m[1] > 999) return ` (${(+m[1]).toLocaleString('en-US')} dice; the most is 999)`;
  if (m[1] !== undefined && +m[2] < 1) return ' (a die has at least 1 side)';
  if (m[1] !== undefined && +m[2] > 999) return ` (dice of ${(+m[2]).toLocaleString('en-US')} sides; the most is 999)`;
  if (m[3] !== undefined && Math.abs(+m[3]) > 999) return ` (${m[3][0] === '-' ? 'takes off' : 'adds'} ${Math.abs(+m[3]).toLocaleString('en-US')}; the most is 999)`;
  return '';
};
const isInt = Number.isInteger;
const isText = (x) => typeof x === 'string' && x.trim().length > 0;
const oneOf = (list) => (x) => list.includes(x);
const allOf = (list) => (xs) => Array.isArray(xs) && xs.every((x) => list.includes(x));

// Data means data: nothing callable anywhere inside an entry.
function findFunction(value, path = '') {
  if (typeof value === 'function') return path || '(top)';
  if (value && typeof value === 'object') for (const [k, v] of Object.entries(value)) { const hit = findFunction(v, `${path}.${k}`); if (hit) return hit; }
  return null;
}

// The two tags with a number (#907), judged on an effect step's `when` only: `target.hpAtMost:N` (the target's current Hit Points, not Temporary, are N or fewer) and
// `target.hpAbove:N` (more than N). N is a whole number from 1 to 999. They are not in `TAGS`: a pattern, so the list does not grow.
export const HP_TAG = /^target\.hp(AtMost|Above):([1-9]\d{0,2})$/;
// `target.within:N` (#916): the target is within N feet of the source (the attacker, for an attack's damage), N a multiple of 5 from 5 to 300, measured as attacks measure. Judged on an effect step's `when`
// and on a `damage.dealt` modifier's (Conjure Minor Elementals: the extra damage is for a creature in the Emanation).
export const WITHIN_TAG = /^target\.within:([1-9]\d{0,2})$/;
export const withinOk = (t) => typeof t === 'string' && WITHIN_TAG.test(t) && +WITHIN_TAG.exec(t)[1] % 5 === 0 && +WITHIN_TAG.exec(t)[1] <= 300;
function lintWhen(when, say, numeric = false, within = numeric) {
  if (when === undefined) return;
  if (!Array.isArray(when)) return say('`when` must be a list of tags');
  for (const t of when) if (typeof t === 'string' && WITHIN_TAG.test(t) && within) { if (!withinOk(t)) say(`\`${t}\`: the feet are a multiple of 5 from 5 to 300`); } else if (!TAGS.includes(t) && !(numeric && typeof t === 'string' && HP_TAG.test(t))) say(`unknown situation tag "${typeof t === 'string' ? t : JSON.stringify(t)}"`);
}
// A spell's choice made when it is cast (`choice: { of, from? }`); a modifier names it as "chosen".
// `condition`: one condition a `cure` step ends (Lesser Restoration), from `from`.
// `command`: the five words of Command.
export const COMMANDS = ['approach', 'drop', 'flee', 'grovel', 'halt'];
// `curse`: the four curses of Bestow Curse, the first as the ability it is for: `str` to `cha` (Disadvantage on checks and saves with that ability), `attacks` (Disadvantage on attack rolls against the caster), `dodge` (a Wisdom save
// each turn or the Dodge action) and `damage` (an extra 1d8 Necrotic damage from the caster). A step with `ifChoice` is part of the cast only for the values it lists.
export const CURSES = [...ABILITIES, 'attacks', 'dodge', 'damage'];
// How well the caster knows a teleport's destination (Teleport; SRD 5.2.1 "Teleportation Outcome"): the rows of the table. engine/effects.js `TELEPORT_TABLE` holds its numbers.
export const FAMILIARITY = ['permanent-circle', 'linked-object', 'very-familiar', 'seen-casually', 'viewed-once-or-described', 'false-destination'];
// `affliction`: what Greater Restoration ends, one of six: `exhaustion` (one level, the `cure` word `exhaustionLevel`), `charmed`, `petrified` (`cure`), `curse` (the `cure` word `curse`: the lasting curses the
// engine keeps; the rest is the DM's) and `ability-score` and `hit-point-maximum` (a `manual` step: the engine keeps no such reduction). Steps for the other five are not part of the cast (`ifChoice`).
// Stone Shape's choice: a 5-foot passage cut through a wall (the engine's), or any other shape (the DM's).
export const STONE_SHAPES = ['passage', 'other'];
export const AFFLICTIONS = ['exhaustion', 'charmed', 'petrified', 'curse', 'ability-score', 'hit-point-maximum'];
// The words a `cure` step may use besides a condition: `exhaustionLevel` lowers the target's Exhaustion by one level; `curse` ends the oldest lasting curse (Bestow Curse) on it, `curses` (Remove Curse) all of them.
// `outsiderEnchantments` (#1119, Dispel Evil and Good's Break Enchantment): it ends the Charmed and Frightened conditions on the creature whose giver is a Celestial, an Elemental, a Fey, a Fiend or an Undead (`OUTSIDERS`); a condition from any other creature, or from none the engine knows, stays.
// `abilityScore` and `maxLost` (#1158, Greater Restoration): the reduction to an ability score the engine keeps (`abilLost`) when the creature has it to one ability, and the Hit Point maximum a single drain took (`maxLost`).
export const CURE_WORDS = ['exhaustionLevel', 'curse', 'curses', 'outsiderEnchantments', 'noCast', 'abilityScore', 'maxLost'];
export const OUTSIDERS = ['celestial', 'elemental', 'fey', 'fiend', 'undead'];
// `resize` (Enlarge/Reduce): `enlarge` or `reduce`. A step with `ifChoice` is part of the cast only for the values it lists.
export const RESIZES = ['enlarge', 'reduce'];
// `water` (Control Water): the four effects of the spell. A step with `ifChoice` is part of the cast only for the values it lists (effects.js reads the choice from the cast).
export const WATERS = ['flood', 'part', 'redirect', 'whirlpool'];
// `ward` (Magic Circle, Hallow): the kinds of creature a circle may be set against, one or more of them (the cast's `choice` is a list of these; `reverse: true` turns the circle round). A spell may list the kinds it offers (`choice.from`): Magic Circle's five, Hallow's six.
export const WARDS = ['aberration', 'celestial', 'elemental', 'fey', 'fiend', 'undead'];
// `beast` (Polymorph): the id of an SRD Beast stat block the caster may turn the target into (every Beast of the SRD pack; a test holds the list to the pack). Whether its Challenge Rating suits the target is the engine's, at the cast.
export const BEASTS = ["allosaurus","ankylosaurus","ape","archelon","baboon","badger","bat","black-bear","blood-hawk","boar","brown-bear","camel","cat","constrictor-snake","crab","crocodile","deer","dire-wolf","draft-horse","eagle","elephant","elk","frog","giant-ape","giant-badger","giant-bat","giant-boar","giant-centipede","giant-constrictor-snake","giant-crab","giant-crocodile","giant-fire-beetle","giant-frog","giant-goat","giant-hyena","giant-lizard","giant-octopus","giant-rat","giant-scorpion","giant-seahorse","giant-shark","giant-spider","giant-toad","giant-venomous-snake","giant-wasp","giant-weasel","giant-wolf-spider","goat","hawk","hippopotamus","hunter-shark","hyena","jackal","killer-whale","lion","lizard","mammoth","mastiff","mule","owl","panther","piranha","plesiosaurus","polar-bear","pony","pteranodon","rat","raven","reef-shark","rhinoceros","riding-horse","saber-toothed-tiger","scorpion","seahorse","spider","tiger","triceratops","tyrannosaurus-rex","venomous-snake","vulture","warhorse","weasel","wolf"];
// `form` (Shapechange; a `polymorph` step with `not`; docs/specs/rules-expansion.md, "Build notes: manual spells B4"): every stat block of the SRD pack, which the spell's step narrows (its `types`, `not`, `size` and `cr`: Animal Shapes, Shapechange). A test holds the list to the pack.
export const FORMS = ["aboleth","adult-black-dragon","adult-blue-dragon","adult-brass-dragon","adult-bronze-dragon","adult-copper-dragon","adult-gold-dragon","adult-green-dragon","adult-red-dragon","adult-silver-dragon","adult-white-dragon","air-elemental","allosaurus","ancient-black-dragon","ancient-blue-dragon","ancient-brass-dragon","ancient-bronze-dragon","ancient-copper-dragon","ancient-gold-dragon","ancient-green-dragon","ancient-red-dragon","ancient-silver-dragon","ancient-white-dragon","animated-armor","animated-flying-sword","animated-rug-of-smothering","ankheg","ankylosaurus","ape","archelon","archmage","assassin","awakened-shrub","awakened-tree","axe-beak","azer-sentinel","baboon","badger","balor","bandit","bandit-captain","barbed-devil","basilisk","bat","bearded-devil","behir","berserker","black-bear","black-dragon-wyrmling","black-pudding","blink-dog","blood-hawk","blue-dragon-wyrmling","boar","bone-devil","brass-dragon-wyrmling","bronze-dragon-wyrmling","brown-bear","bugbear-stalker","bugbear-warrior","bulette","camel","cat","centaur-trooper","chain-devil","chimera","chuul","clay-golem","cloaker","cloud-giant","cockatrice","commoner","constrictor-snake","copper-dragon-wyrmling","couatl","crab","crocodile","cultist","cultist-fanatic","darkmantle","death-dog","deer","deva","dire-wolf","djinni","doppelganger","draft-horse","dragon-turtle","dretch","drider","druid","dryad","dust-mephit","eagle","earth-elemental","efreeti","elephant","elk","erinyes","ettercap","ettin","fire-elemental","fire-giant","flesh-golem","flying-snake","frog","frost-giant","gargoyle","gelatinous-cube","ghast","ghost","ghoul","giant-ape","giant-badger","giant-bat","giant-boar","giant-centipede","giant-constrictor-snake","giant-crab","giant-crocodile","giant-eagle","giant-elk","giant-fire-beetle","giant-frog","giant-goat","giant-hyena","giant-lizard","giant-octopus","giant-owl","giant-rat","giant-scorpion","giant-seahorse","giant-shark","giant-spider","giant-toad","giant-venomous-snake","giant-vulture","giant-wasp","giant-weasel","giant-wolf-spider","gibbering-mouther","glabrezu","gladiator","gnoll-warrior","goat","goblin-boss","goblin-minion","goblin-warrior","gold-dragon-wyrmling","gorgon","gray-ooze","green-dragon-wyrmling","green-hag","grick","griffon","grimlock","guard","guard-captain","guardian-naga","half-dragon","harpy","hawk","hell-hound","hezrou","hill-giant","hippogriff","hippopotamus","hobgoblin-captain","hobgoblin-warrior","homunculus","horned-devil","hunter-shark","hydra","hyena","ice-devil","ice-mephit","imp","incubus","invisible-stalker","iron-golem","jackal","killer-whale","knight","kobold-warrior","kraken","lamia","lemure","lich","lion","lizard","mage","magma-mephit","magmin","mammoth","manticore","marilith","mastiff","medusa","merfolk-skirmisher","merrow","mimic","minotaur-of-baphomet","minotaur-skeleton","mule","mummy","mummy-lord","nalfeshnee","night-hag","nightmare","noble","ochre-jelly","ogre","ogre-zombie","oni","otyugh","owl","owlbear","panther","pegasus","phase-spider","piranha","pirate","pirate-captain","pit-fiend","planetar","plesiosaurus","polar-bear","pony","priest","priest-acolyte","pseudodragon","pteranodon","purple-worm","quasit","rakshasa","rat","raven","red-dragon-wyrmling","reef-shark","remorhaz","rhinoceros","riding-horse","roc","roper","rust-monster","saber-toothed-tiger","sahuagin-warrior","salamander","satyr","scorpion","scout","sea-hag","seahorse","shadow","shambling-mound","shield-guardian","shrieker-fungus","silver-dragon-wyrmling","skeleton","solar","specter","sphinx-of-lore","sphinx-of-valor","sphinx-of-wonder","spider","spirit-naga","sprite","spy","steam-mephit","stirge","stone-giant","stone-golem","storm-giant","succubus","swarm-of-bats","swarm-of-crawling-claws","swarm-of-insects","swarm-of-piranhas","swarm-of-rats","swarm-of-ravens","swarm-of-venomous-snakes","tarrasque","tiger","tough","tough-boss","treant","triceratops","troll","troll-limb","tyrannosaurus-rex","unicorn","vampire","vampire-familiar","vampire-spawn","venomous-snake","violet-fungus","vrock","vulture","warhorse","warhorse-skeleton","warrior-infantry","warrior-veteran","water-elemental","weasel","werebear","wereboar","wererat","weretiger","werewolf","white-dragon-wyrmling","wight","will-o-wisp","winter-wolf","wolf","worg","wraith","wyvern","xorn","young-black-dragon","young-blue-dragon","young-brass-dragon","young-bronze-dragon","young-copper-dragon","young-gold-dragon","young-green-dragon","young-red-dragon","young-silver-dragon","young-white-dragon","zombie"];
export const SYMBOLS = ['death', 'discord', 'fear', 'pain', 'sleep', 'stunning'];
// `calm` (Calm Emotions; docs/specs/rules-expansion.md, "Build notes: Calm Emotions"): which of the spell's two effects the creatures that fail the save get, one choice for the whole cast: `immunity` (to Charmed and Frightened,
// which the engine keeps) or `indifference` (the DM's: the engine has no attitudes). A step with `ifChoice` is part of the cast only for the values it lists; the engine reads this choice when the step is reached (effects.js `exec`).
export const CALMS = ['immunity', 'indifference'];
// `side` (Wall of Fire; docs/specs/rules-expansion.md, "Build notes: Wall of Fire's hot side"): which side of a wall works on creatures near it (`zone.side`). A straight wall has a `left` and a `right`, looking along it from the space
// aimed at toward the space it runs toward (a wall cast with no `toward` runs to its caster's right, so `left` is the side away from the caster and `right` the caster's own); a ring has an `inside` and an `outside`.
export const SIDES = ['left', 'right', 'inside', 'outside'];
// `colour` (Faerie Fire: "outlined in blue, green, or violet light (your choice)"; docs/specs/rules-expansion.md, "Build notes: Hunter's Mark finds, Faerie Fire's colour (#1358)"): the colour of the light a spell
// outlines things in, where its step says `objects: { outline: { dim, colour: "chosen" } }`. The one choice a cast may leave out: with none the outline is drawn as it was before the choice existed (the caster's own colour, else blue).
export const COLOURS = ['blue', 'green', 'violet'];
export const CHOICES = { skill: Object.keys(SKILLS), ability: ABILITIES, damageType: DAMAGE_TYPES, condition: CONDITIONS.filter((c) => c !== 'exhaustion'), command: COMMANDS, curse: CURSES, familiarity: FAMILIARITY, affliction: AFFLICTIONS, shape: STONE_SHAPES, resize: RESIZES, water: WATERS, ward: WARDS, beast: BEASTS, form: FORMS, symbol: SYMBOLS, calm: CALMS, side: SIDES, colour: COLOURS, lightForm: ['lights', 'form'] };
function lintModifier(m, say, rolledOk = false, stepOk = false) {      // `rolledOk`: the modifier is a step of a subclass feature's action (`{ rolled: true }`, `proficient`)
  if (!HOOKS.includes(m.on)) say(`modifier on unknown hook "${m.on}"`);
  if (!OPS.includes(m.op)) say(`modifier with unknown op "${m.op}"`);
  // `unsensed: true` (Blur, #2295): not against an attacker that perceives the creature with Blindsight or Truesight.
  if (m.unsensed !== undefined && !(m.unsensed === true && m.on === 'attack.received' && m.op === 'disadvantage')) say('`unsensed` is true, on a Disadvantage on attack.received');
  // `hp.zero` (Death Ward): only `{ on, op: 'min', value: 1, uses: 1 }`, and only as a modifier step, so that the use that saves the creature ends it.
  if (m.on === 'hp.zero' && !(stepOk && m.op === 'min' && m.value === 1 && m.uses === 1 && Object.keys(m).length === 4)) say('a modifier on hp.zero is a modifier step `{ on: "hp.zero", op: "min", value: 1, uses: 1 }`: the creature drops to 1 Hit Point instead of 0, once');
  // `condition` (Heroism): only `{ on, op: 'immune', scope: { condition } }`, as a modifier step: nothing but a lasting effect's part can say "immune for a while".
  if (m.on === 'condition') {
    if (!(stepOk && m.op === 'immune' && m.scope && typeof m.scope === 'object' && Object.keys(m.scope).length === 1 && CONDITIONS.includes(m.scope.condition) && Object.keys(m).length === 3 + (m.from === undefined ? 0 : 1) + (m.magic === undefined ? 0 : 1))) say('a modifier on condition is a modifier step `{ on: "condition", op: "immune", scope: { condition: <a condition> }, from?: [creature types], magic?: true }`: the creature is immune to that condition for as long as the effect lasts (with `from`, only when a creature of one of those types gives it; with `magic`, only when a spell gives it)');
  }
  // `hp.max` with `immune` (#1682, Aura of Life: "your Hit Point maximums can't be reduced"): only `{ on: 'hp.max', op: 'immune' }`, as a modifier step; durations.js `lowerMaxHp` refuses a reduction an effect makes (a `maxHp` step) to a creature that has it.
  // `pry` (#1556): only a modifier step `{ on: 'pry', op: 'immune' }`.
  if (m.on === 'pry' && !(stepOk && m.op === 'immune' && Object.keys(m).length === 2)) say('a modifier on pry is a modifier step `{ on: "pry", op: "immune" }`: no spell with a `pry` key affects the creature while the effect lasts');
  if (m.on === 'hp.max' && m.op === 'immune' && !(stepOk && Object.keys(m).length === 2)) say('a modifier that holds up a Hit Point maximum is a modifier step `{ on: "hp.max", op: "immune" }`: no reduction of the creature\'s Hit Point maximum by an effect works while it lasts');
  // `terrain` (Freedom of Movement): only `{ on: 'terrain', op: 'immune' }`.
  if (m.on === 'terrain' && !(m.op === 'immune' && Object.keys(m).length === 2)) say('a modifier on terrain is `{ on: "terrain", op: "immune" }`: the creature\'s movement is unaffected by Difficult Terrain');
  // `surface` (Water Walk): only a modifier step `{ on: 'surface', op: 'immune', scope: { surface: 'water' } }`.
  if (m.on === 'surface' && !(stepOk && m.op === 'immune' && m.scope?.surface === 'water' && Object.keys(m.scope).length === 1 && Object.keys(m).length === 3)) say('a modifier on surface is a modifier step `{ on: "surface", op: "immune", scope: { surface: "water" } }`: the creature walks on water as on solid ground for as long as the effect lasts');
  // `breath` (Water Breathing): only a modifier step `{ on: 'breath', op: 'immune' }`.
  if (m.on === 'breath' && !(stepOk && m.op === 'immune' && Object.keys(m).length === 2)) say('a modifier on breath is a modifier step `{ on: "breath", op: "immune" }`: the creature breathes water for as long as the effect lasts, and keeps its own way of breathing');
  // `invisible` (See Invisibility): only `{ on: 'invisible', op: 'immune' }`, from a spell's lasting effect or a creature's trait (it sees the Invisible).
  // `senses` (True Seeing): only a modifier step `{ on: 'senses', op: 'set', value: <5 to 240 feet>, scope: { sense } }`.
  if (m.on === 'senses' && !(stepOk && m.op === 'set' && Number.isInteger(m.value) && m.value >= 5 && m.value <= 240 && m.value % 5 === 0 && m.scope?.sense !== undefined && Object.keys(m).length === 4)) say('a modifier on senses is a modifier step `{ on: "senses", op: "set", value: <5 to 240 feet, a multiple of 5>, scope: { sense } }`');
  // `deny` (Faerie Fire, Starry Wisp, Shining Smite: "can't benefit from the Invisible condition"): only `{ on: 'invisible', op: 'deny' }`, as a modifier step, on the creature that is denied.
  if (m.on === 'invisible' && !((m.op === 'immune' && Object.keys(m).length === 2) || (m.op === 'deny' && stepOk && Object.keys(m).length === 2))) say('a modifier on invisible is `{ on: "invisible", op: "immune" }` (the creature sees Invisible creatures and objects as if they were visible) or, as a modifier step, `{ on: "invisible", op: "deny" }` (the creature gets no benefit from the Invisible condition while the effect lasts)');
  if (m.op === 'deny' && m.on !== 'invisible' && m.on !== 'healing') say('`deny` is for the hooks invisible and healing: `{ on: "invisible", op: "deny" }` or `{ on: "healing", op: "deny" }`');
  // `healing` (#1367, Beacon of Hope; #2195, Chill Touch): only a modifier step `{ on: 'healing', op: 'max' | 'deny' }`: healing dice count at their highest, or the creature can't regain Hit Points, while the effect lasts.
  if (m.on === 'healing' && !(stepOk && (m.op === 'max' || m.op === 'deny') && Object.keys(m).length === 2)) say('a modifier on healing is a modifier step `{ on: "healing", op: "max" }` (healing the creature regains counts its dice at their highest while the effect lasts) or `{ on: "healing", op: "deny" }` (the creature cannot regain Hit Points while it lasts)');
  // `leap` (Jump): only a modifier step `{ on: 'leap', op: 'set', value: <5 to 40 feet, a multiple of 5> }`.
  if (m.on === 'leap' && !(stepOk && m.op === 'set' && Number.isInteger(m.value) && m.value >= 5 && m.value <= 40 && m.value % 5 === 0 && Object.keys(m).length === 3)) say('a modifier on leap is a modifier step `{ on: "leap", op: "set", value: <5 to 40 feet, a multiple of 5> }`: once on each of its turns the creature may leap that far for 10 feet of movement');
  // `mul` (Haste): only a modifier step `{ on: 'speed', op: 'mul', value: 2 }`: every Speed the creature has is doubled for as long as the effect lasts.
  if (m.op === 'mul' && !(stepOk && m.on === 'speed' && m.value === 2 && Object.keys(m).length === 3)) say('a `mul` modifier is a modifier step `{ on: "speed", op: "mul", value: 2 }`: the creature\'s Speed is doubled');
  // `magic: true` (Freedom of Movement): on the condition hook, the immunity holds only against a condition a spell gives; on `speed` with op `immune`, the creature's Speed is not reduced by the lasting effect of a spell.
  // On a saving throw (Magic Resistance): `{ on: 'save' | 'save.<ability>', op: 'advantage', magic: true }`, Advantage on a save whose source is magical (a spell, a magic item's effect); engine/rolls.js `savingThrow` says which.
  const magicSave = m.on === 'save' || (typeof m.on === 'string' && m.on.startsWith('save.'));
  if (m.magic !== undefined && !(m.magic === true && ((m.on === 'condition' && m.op === 'immune') || (m.on === 'speed' && m.op === 'immune') || (magicSave && m.op === 'advantage')))) say('`magic` is true, on the condition hook (op immune), on `speed` with op `immune`, or on a saving throw with op `advantage`');
  if (m.magic === true && magicSave && m.op === 'advantage' && Object.keys(m).length !== 3) say('an `advantage` modifier with `magic` on a saving throw is `{ on: "save", op: "advantage", magic: true }`: Advantage on saving throws against spells and other magical effects');
  if (m.on === 'speed' && m.op === 'immune' && !(stepOk && m.magic === true && Object.keys(m).length === 3)) say('an `immune` modifier on speed is a modifier step `{ on: "speed", op: "immune", magic: true }`: spells do not reduce the creature\'s Speed');
  // A value is a number, { perLevel: n } for conditions that stack in levels, or for `add`
  // dice ("1d4", "-1d4") rolled each time the modifier applies.
  // `{ rolled: true }` (addition F of docs/specs/homebrew-subclasses.md): the number the damage step just before this one rolled; only a modifier step
  // of a subclass feature's action may have it (`rolledIn` checks the step before it).
  const rolled = !!m.value && typeof m.value === 'object' && !Array.isArray(m.value) && 'rolled' in m.value;
  if (rolled && !rolledOk) say('a modifier value of `{ rolled: true }` is for a modifier step of a subclass feature\'s action, right after its damage step');
  else if (rolled && !(Object.keys(m.value).length === 1 && m.value.rolled === true)) say('a modifier value that is the number rolled is `{ rolled: true }`');
  else if (rolled && m.op !== 'add') say('a modifier value of `{ rolled: true }` goes with the op "add"');
  // `{ speed: 1 }` (#1214): a Fly, Climb or Swim Speed equal to the creature's own Speed (modifiers.js reads it as it asks).
  const ownSpeed = !!m.value && typeof m.value === 'object' && !Array.isArray(m.value) && m.value.speed === 1 && Object.keys(m.value).length === 1 && ['speed.fly', 'speed.climb', 'speed.swim'].includes(m.on) && m.op === 'set' && stepOk;      // a spell's modifier step only: a species' is baked to a number first, a monster's trait may not
  const numeric = rolled || ownSpeed || typeof m.value === 'number' || (m.value && typeof m.value.perLevel === 'number');
  const dice = m.op === 'add' && typeof m.value === 'string' && /^[+-]?\d+d\d+([+-]\d+)?$/.test(m.value);
  if (['add', 'set', 'min', 'max'].includes(m.op) && !numeric && !dice && m.on !== 'healing') say(`modifier op "${m.op}" needs a number in \`value\`${m.op === 'add' ? ' (or dice like 1d4)' : ''}`);
  if (m.types !== undefined && !(Array.isArray(m.types) && m.types.every((t) => DAMAGE_TYPES.includes(t) || t === 'chosen'))) say('`types` must be a list of damage types (or "chosen")');
  // `scope` limits a check or a save to one skill or ability; "chosen" is the caster's choice.
  if (m.scope !== undefined) {
    const sc = m.scope;
    // `scope.condition`: a save to avoid or end that condition (Protection from Poison). `scope.tool`: a check made with that tool (addition C: a tool is a kebab-case id such as thieves-tools).
    if (!sc || typeof sc !== 'object' || !Object.keys(sc).length || Object.keys(sc).some((k) => !['skill', 'ability', 'condition', 'tool', 'sense', 'surface', 'find', 'sleep'].includes(k))) say('`scope` gives a skill, an ability, a tool, a condition, a sense, a surface, `find` or `sleep`');
    else {
      if (sc.tool !== undefined && !((typeof sc.tool === 'string' && sc.tool.length <= 40 && ID.test(sc.tool)) || sc.tool === 'chosen')) say('`scope.tool` is a tool id in kebab-case, such as thieves-tools');
      if (sc.tool !== undefined && m.on !== 'check') say('`scope.tool` is for checks');
      // Nothing fills a chosen tool in but a feature's action that makes the choice (`choice: { of: 'tool', from }`, which `lintActionChoice` holds to it): not a spell, a monster, a feat's grant or an aura.
      if (sc.tool === 'chosen' && !rolledOk) say('`scope.tool: "chosen"` is for a modifier step of a subclass feature\'s action that has a `choice` of a tool: nothing else fills it in');
      if (sc.skill !== undefined && sc.tool !== undefined) say('`scope` names a skill or a tool, not both');
      // `scope.sleep: true` (#1617, docs/specs/rules-expansion.md, "Build notes: sleep"): a save against magic that puts a creature to sleep (a save step with `sleep`), alone, on a save hook (the Elf's Trance: automatic success).
      if (sc.sleep !== undefined && !(sc.sleep === true && Object.keys(sc).length === 1 && (m.on === 'save' || m.on.startsWith('save.')))) say('`scope.sleep` is true, alone, on a save: a save against magic that puts a creature to sleep');
      if (sc.condition !== undefined && !(CONDITIONS.includes(sc.condition) && (m.on === 'save' || m.on.startsWith('save.') || m.on === 'condition'))) say('`scope.condition` names a condition, on a save (or the condition hook)');
      if (sc.skill !== undefined && !(Object.hasOwn(SKILLS, sc.skill) || sc.skill === 'chosen')) say(`unknown skill "${sc.skill}" in scope`);
      // `scope.find: true` (#1358, Hunter's Mark: "Advantage on any Wisdom (Perception or Survival) check you make to find it"): the modifier holds only for a check made to find a creature, and with `against: "target"` only
      // to find the spell's target. The one check the engine makes to find a creature is the Search action's Wisdom (Perception) check (engine/features.js `search`), so the scope names that skill and nothing else; a Survival
      // check to track is the DM's. modifiers.js `finds` reads it; it is no part of what `modifiers()` adds up for any other check.
      if (sc.find !== undefined && !(sc.find === true && stepOk && m.on === 'check' && m.op === 'advantage' && sc.skill === 'perception' && Object.keys(sc).length === 2 && m.against === 'target' && Object.keys(m).length === 4)) say('`scope.find` is true, on a modifier step `{ on: "check", op: "advantage", scope: { skill: "perception", find: true }, against: "target" }` put on the caster: Advantage on the Search action\'s Wisdom (Perception) check to find the spell\'s target');
      if (sc.ability !== undefined && !(ABILITIES.includes(sc.ability) || sc.ability === 'chosen')) say(`unknown ability "${sc.ability}" in scope`);
      if (sc.sense !== undefined && !(m.on === 'senses' && Object.keys(sc).length === 1 && ['truesight', 'darkvision', 'blindsight', 'tremorsense'].includes(sc.sense))) say('`scope.sense` is truesight, darkvision, blindsight or tremorsense, alone, on the senses hook');
      else if (sc.surface !== undefined && !(m.on === 'surface' && Object.keys(sc).length === 1 && sc.surface === 'water')) say('`scope.surface` is "water", alone, on the surface hook');
      else if (!['check', 'save', 'condition', 'senses', 'surface'].includes(m.on) && !m.on.startsWith('save.')) say('`scope` is for checks and saves');
    }
  }
  // `against: 'target'`: on a modifier a spell puts on its caster (`to: 'caster'`), it holds only
  // against the spell's target (Hex, Hunter's Mark). `against: 'source'`: on a modifier a spell puts on its target, it holds only against the spell's caster (Bestow Curse: Disadvantage on attack rolls against the caster); on attack.roll only.
  if (m.against !== undefined && !(m.against === 'target' || (m.against === 'source' && m.on === 'attack.roll' && stepOk))) say('`against` is "target" (on a modifier step put on the caster), "source" (on an attack.roll modifier step, put on the target) or left out');
  // `uses: 1`: the first roll it applies to uses it up (Guiding Bolt, Vicious Mockery).
  if (m.uses !== undefined && m.uses !== 1) say('`uses` is 1 or left out');
  // `once: 'turn'`: it applies at most once a turn (the Resistance cantrip).
  // On damage.dealt (Divine Strike) it is once on each of the creature's own turns.
  if (m.once !== undefined && !(m.once === 'turn' && ['damage.taken', 'damage.dealt'].includes(m.on) && m.op === 'add')) say('`once: "turn"` is for an add on damage.taken or damage.dealt');
  // `onFail`: dice added only to a D20 Test that failed, where they could turn it (Bardic
  // Inspiration on `d20`, every D20 Test; Peerless Skill on `attack.roll`); `cost` names a feature
  // whose use it spends, only if it succeeds.
  if (m.onFail !== undefined && !(m.onFail === true && m.op === 'add' && ['d20', 'attack.roll', 'save', 'check'].includes(m.on))) say('`onFail` is true, on an add to d20, attack.roll, save or check');
  // `after`: dice the roller may add once the roll is seen, pass or fail (Dark One's Own Luck).
  if (m.after !== undefined && !(m.after === true && m.onFail === undefined && m.op === 'add' && ['save', 'check'].includes(m.on))) say('`after` is true, on an add to save or check, without onFail');
  if (m.cost !== undefined && !((m.onFail === true || m.after === true) && ID.test(m.cost))) say('`cost` names a feature, with onFail or after');
  if (m.on === 'd20' && !m.onFail && !(m.op === 'add' && isInt(m.value))) say('the d20 hook is for onFail dice, or an add of a whole number to every D20 Test');
  // `fades: 'longRest'`: a number that is added and moves 1 toward 0 at each Long Rest of the creature it is on (Raise Dead's -4), gone at 0.
  if (m.fades !== undefined && !(m.fades === 'longRest' && m.op === 'add' && isInt(m.value) && m.value !== 0 && !m.onFail)) say('`fades: "longRest"` goes with an add of a whole number other than 0');
  if (m.op === 'floor' && !(m.on === 'check' && isInt(m.value) && m.value >= 2 && m.value <= 20)) say('`floor` is on check, with a d20 value');
  if (m.on === 'opportunity' && m.op !== 'autoFail') say('the opportunity hook takes autoFail (no Opportunity Attacks)');
  // `from: [creature types]` (Protection from Evil and Good): the modifier holds only against a creature of one of those types: the attacker of an attack roll made against the creature (`attack.received`),
  // the creature that gave it a condition it is immune to (`condition`), or the creature that gave a condition it has already when it saves against that condition (a save with `scope.condition`).
  // docs/specs/rules-expansion.md, "Build notes: wave 3a".
  if (m.from !== undefined) {
    if (!(Array.isArray(m.from) && m.from.length >= 1 && m.from.every((t) => CREATURE_TYPES.includes(t)) && new Set(m.from).size === m.from.length)) say('`from` lists creature types');
    else if (!(m.on === 'attack.received' || m.on === 'condition' || ((m.on === 'save' || m.on.startsWith('save.')) && m.scope?.condition !== undefined))) say('`from` is for attack.received, for the condition hook, or for a save with `scope.condition`');
  }
  // `except: 'source'`: on a modifier a creature puts on another, it does not hold for rolls the
  // source itself makes (Sundering Blow: "another creature"). `stack: false`: of several modifiers
  // of one name, only one applies to a roll (and only that one is used up).
  if (m.except !== undefined && !(m.except === 'source' && m.on === 'attack.received')) say('`except` is "source", on attack.received');
  if (m.stack !== undefined && m.stack !== false) say('`stack` is false or left out');
  // `atLeast: 1` (Reduce): on a subtraction of damage dealt (`value: "-1d4"`), what the damage it is taken from is never brought below: 1.
  if (m.atLeast !== undefined && !(m.atLeast === 1 && m.on === 'damage.dealt' && m.op === 'add' && typeof m.value === 'string' && m.value.startsWith('-') && m.types === undefined)) say('`atLeast` is 1, on a damage.dealt add of dice to take away ("-1d4"), with no `types`');
  // `inZone: true` (#1086, Pass without Trace): the modifier holds only while its creature is inside the Emanation of the spell that gave it, which moves with the caster. A modifier step of a spell
  // whose area is an Emanation (`lintInZone` checks the spell); engine/rolls.js `modifier` keeps the size on the part, and modifiers.js `sources` judges it each time it is asked.
  if (m.inZone !== undefined && !(m.inZone === true && stepOk)) say('`inZone` is true, on a modifier step of a spell whose area is an Emanation: the modifier holds only while its creature is inside that aura');
  // `hover: true` (#1206, Fly, Wind Walk): on a `speed.fly` modifier with op `set`: the creature can hover while the modifier holds, so Prone or Incapacitated does not bring it down (engine/world.js `aloft`). It is not written to the creature: it goes with the effect.
  if (m.hover !== undefined && !(m.hover === true && m.on === 'speed.fly' && m.op === 'set' && stepOk)) say('`hover` is true, on a `speed.fly` modifier step with the op `set`: the creature can hover while the effect lasts');
  // `spell`: it holds only for that spell's damage (Agonizing Blast).
  if (m.spell !== undefined && !(ID.test(m.spell) && m.on === 'damage.dealt')) say('`spell` names a spell, on damage.dealt');
  // `proficient` (addition C): proficiency with one skill or tool for as long as the effect lasts. It is nothing but that: no value, no condition, no limit of its own.
  if (m.op === 'proficient') {
    if (!rolledOk) say('the op `proficient` is for a modifier step of a subclass feature\'s action (a feat, an item, a spell, a monster or an always-on grant cannot give proficiency for a time)');
    if (m.on !== 'check') say('`proficient` is on check');
    const sc = m.scope, named = sc && typeof sc === 'object' ? ['skill', 'tool'].filter((k) => sc[k] !== undefined) : [];
    if (!(named.length === 1 && Object.keys(sc).length === 1)) say('`proficient` needs a `scope` that names one skill or one tool (and nothing else)');
    for (const k of Object.keys(m)) if (!['on', 'op', 'scope'].includes(k)) say(`\`proficient\` has no \`${k}\`: it gives proficiency with one skill or tool for as long as its effect lasts`);
  }
  // `baseAc` (Mage Armor): `value` is { base, ability }, on the `ac` hook, and nothing else about it.
  if (m.op === 'baseAc') {
    const v = m.value;
    if (m.on !== 'ac') say('the op `baseAc` is on the ac hook');
    if (!stepOk) say('the op `baseAc` is for a modifier step (a spell\'s, a creature\'s action, an item\'s): a trait, a grant or an aura cannot work an Armor Class out of a number the engine holds only for a creature a spell touched');
    if (!(v && typeof v === 'object' && !Array.isArray(v) && Object.keys(v).length === 2 && isInt(v.base) && v.base >= 1 && v.base <= 26 && ABILITIES.includes(v.ability))) say('`baseAc` needs a `value` of { base: a whole number, ability: an ability }');
    for (const k of Object.keys(m)) if (!['on', 'op', 'value'].includes(k)) say(`\`baseAc\` has no \`${k}\`: it sets the base Armor Class and nothing else`);
  }
  // `critDie` (#1042): `{ on: 'damage.dealt', op: 'critDie', value: 1 to 3, when: ['attack.weapon', ...] }`, and nothing else: more of the weapon's die on a Critical Hit.
  if (m.op === 'critDie') {
    if (m.on !== 'damage.dealt') say('`critDie` is on damage.dealt');
    if (!(isInt(m.value) && m.value >= 1 && m.value <= 3)) say('`critDie` needs a `value` of 1 to 3: how many more of the weapon\'s damage dice are rolled on a Critical Hit');
    if (!(Array.isArray(m.when) && m.when.includes('attack.weapon'))) say('`critDie` needs `when` to hold `attack.weapon` (add `melee` for a melee weapon\'s): it is the weapon\'s own die');
    for (const k of Object.keys(m)) if (!['on', 'op', 'value', 'when'].includes(k)) say(`\`critDie\` has no \`${k}\`: it adds the weapon's die on a Critical Hit and nothing else`);
  }
  // `retort` (#1132, Fire Shield): `{ on: 'attack.received', op: 'retort', value: '2d8', types: ['chosen'], opposite: true, when: ['within5', 'melee'] }`, as a modifier step: the attacker of a melee hit takes the dice.
  if (m.op === 'retort') {
    if (m.on !== 'attack.received') say('`retort` is on attack.received');
    if (!stepOk) say('`retort` is for a modifier step of a spell (it is gone with the spell\'s lasting effect)');
    if (!(typeof m.value === 'string' && /^[1-9]\d?d\d{1,2}$/.test(m.value))) say('`retort` needs `value` of dice such as "2d8"');
    if (!(Array.isArray(m.types) && m.types.length === 1 && (DAMAGE_TYPES.includes(m.types[0]) || m.types[0] === 'chosen'))) say('`retort` needs `types` of one damage type, or "chosen"');
    if (m.opposite !== undefined && !(m.opposite === true && (m.types?.[0] === 'chosen' || ['cold', 'fire'].includes(m.types?.[0])))) say('`opposite` is true, on a retort of Cold, Fire or the chosen type (a spell whose choice is only Cold and Fire): it answers Cold with Fire and Fire with Cold');
    if (!(Array.isArray(m.when) && m.when.includes('melee'))) say('`retort` needs `when` to hold `melee`: it answers a melee attack roll (add `within5` for "within 5 feet")');
    for (const k of Object.keys(m)) if (!['on', 'op', 'value', 'types', 'opposite', 'when'].includes(k)) say(`\`retort\` has no \`${k}\`: it deals its dice to the attacker of a hit and nothing else`);
  }
  // `mirror` (#1148, Warding Bond): `{ on: 'damage.taken', op: 'mirror', within: 60 }`, as a modifier step of a spell: the caster takes the same damage the creature takes, and the spell ends when they are more than `within` feet apart or the caster is at 0 Hit Points.
  if (m.op === 'mirror') {
    if (m.on !== 'damage.taken') say('`mirror` is on damage.taken');
    if (!stepOk) say('`mirror` is for a modifier step of a spell (it is gone with the spell\'s lasting effect, and the caster is the one who shares the damage)');
    if (!(isInt(m.within) && m.within >= 5 && m.within <= 120 && m.within % 5 === 0)) say('`mirror` needs `within`: the feet (a multiple of 5, 5 to 120) the creature and the caster may be apart');
    for (const k of Object.keys(m)) if (!['on', 'op', 'within'].includes(k)) say(`\`mirror\` has no \`${k}\`: the caster takes the same damage while they are within \`within\` feet, and nothing else`);
  }
  // `duplicates` (#1336, Mirror Image): `{ on: 'attack.received', op: 'duplicates', value: 3 }`, a modifier step of a spell: the creature has that many duplicates, counted down as they are hit, and nothing else.
  if (m.op === 'duplicates') {
    if (m.on !== 'attack.received') say('`duplicates` is on attack.received');
    if (!stepOk) say('`duplicates` is for a modifier step of a spell (the count is kept on its lasting effect, and the spell ends when none is left)');
    if (!(isInt(m.value) && m.value >= 1 && m.value <= 9)) say('`duplicates` needs `value`: how many duplicates there are (1 to 9)');
    for (const k of Object.keys(m)) if (!['on', 'op', 'value'].includes(k)) say(`\`duplicates\` has no \`${k}\`: it holds a count of duplicates that take hits, and nothing else`);
  }
  if (m.within !== undefined && m.op !== 'mirror') say('`within` is for a `mirror`');
  if (m.opposite !== undefined && m.op !== 'retort') say('`opposite` is for a `retort`');
  lintWhen(m.when, say, false, m.on === 'damage.dealt');
}
// A zone: the spell's area stays for its duration and its steps go off on a creature that enters
// it (`enter`), or starts or ends its turn there; `once: 'turn'` at most once a turn for each
// creature; `atCast` also on everyone in it as it appears; `spare` lets the caster name creatures
// it leaves alone. An Emanation moves with its caster; other shapes stay where they were laid out.
// A feature's action may carry one too (addition D of docs/specs/homebrew-subclasses.md): `lintZone(action, say, true)`. Its area is
// an Emanation, which moves with the holder, and it needs a duration (a spell's is always given; an action's may be left out).
function lintZone(e, say, action = false) {
  const z = e.zone;
  if (z === undefined) return;
  if (!z || typeof z !== 'object' || Array.isArray(z)) return say('`zone` must be an object');
  for (const k of Object.keys(z)) if (!['on', 'once', 'atCast', 'spare', 'budget', 'effects', 'move', 'seen', 'foes', 'hold', 'with', 'beside', 'ward', 'caster', 'still', 'drift', 'wane', 'phases', 'anchor', 'touch', 'light', 'side', 'wind', 'lights', 'fissures'].includes(k)) say(`\`zone.${k}\` is not something a zone has`);
  // `anchor: "caster"` (Gust of Wind, #1189; docs/specs/rules-expansion.md, "Build notes: a Line that goes with its caster (#1189)"): a Line that "blasts from you": it is laid out again from where the caster stands, in the direction it was given, whenever the
  // caster's place changes, and the caster may turn it with a Bonus Action (`again: { time: "bonus", turn: true }`). A lasting spell aimed at its caster whose area is a Line that starts from the caster (not a wall), and nothing else about the zone moves it.
  if (z.anchor !== undefined && !(z.anchor === 'caster' && !action && e.duration !== 'instant' && e.range === 'self' && e.target?.area?.shape === 'line' && !e.target.area.placed && !e.target.area.count && z.move === undefined && z.drift === undefined && z.with === undefined && z.ward === undefined && z.phases === undefined && z.hold === undefined)) say('`zone.anchor` is "caster", on the zone of a lasting spell with range self whose area is a Line that starts from the caster (not a wall), and that does not roll, drift, move with its caster by `with`, guard or hold');
  // `ward: true` (Magic Circle): the zone is a barrier, not something that goes off: it has no `on`, and the cast's `choice` is the types it works against (docs/specs/rules-expansion.md, "Build notes: wave 5 part 3").
  // `ward: 'bar'` (Hallow): a barrier only: the chosen kinds cannot willingly enter (teleporting in is refused with no save) or give a target inside the Charmed or Frightened condition; no Disadvantage on attack rolls, and it has no reverse. A sphere or a cylinder.
  if (z.ward !== undefined && !((z.ward === true ? e.target?.area?.shape === 'cylinder' : z.ward === 'bar' && ['sphere', 'cylinder'].includes(e.target?.area?.shape)) && !action && e.choice?.of === 'ward' && z.on === undefined && Object.keys(z).length === 1)) say('`zone.ward` is true (a cylinder) or "bar" (a sphere or a cylinder), alone, on a spell whose `choice` is of `ward`');
  // `seen: true` ("a creature you can see") and `foes: true` (the caster forces only creatures that are not on its side): a spell's zone, which goes off only on such creatures. `with: "move"` (Conjure Animals): the zone may be moved when its caster moves, on its turn, and not with an action;
  // `beside: { feet, modifier }`: while the caster is within `feet` of the zone's own space it has that modifier (Advantage on Strength saves); only on a zone that is laid out from a space (`area.space`).
  for (const k of ['seen', 'foes']) if (z[k] !== undefined && !(z[k] === true && !action && z.ward === undefined)) say(`\`zone.${k}\` is true or left out, on a spell's zone`);
  if (z.with !== undefined && !(z.with === 'move' && z.move !== undefined)) say('`zone.with` is "move", on a zone that can move (`zone.move`): it moves when its caster does');
  // `lights: true` (Conjure Celestial, #1395: "For each creature you can see in the Cylinder, choose which of these lights shines on it"; docs/specs/rules-expansion.md, "Build notes: Conjure Celestial's lights"):
  // the zone's caster chooses, for each creature it goes off on, which of two things it does: the steps for a creature of the caster's side (`when: ["target.ally"]`, Healing Light), the steps for a
  // creature of another (`when: ["target.enemy"]`, Searing Light), or neither. A spell's zone that goes off only on creatures its caster sees (`seen: true`), whose steps (the spell's own, and
  // `zone.effects` where it has them) have at the top a step for each side. Without the key such steps are decided by the side the creature is on, as ever.
  if (z.lights !== undefined) {
    const split = (steps) => Array.isArray(steps) && ['target.ally', 'target.enemy'].every((tag) => steps.some((st) => st && typeof st === 'object' && Array.isArray(st.when) && st.when.includes(tag)));
    if (!(z.lights === true && !action && z.seen === true && z.ward === undefined && split(e.effects) && (z.effects === undefined || split(z.effects)))) say('`zone.lights` is true or left out, on a spell\'s zone that goes off only on creatures its caster sees (`seen: true`) and whose steps have, at the top, one `when: ["target.ally"]` and one `when: ["target.enemy"]`: the caster chooses which of the two works on each creature');
  }
  // `fissures: true` (Earthquake, #1403: "A total of 1d6 fissures open in the spell's area at the end of the turn you cast it. You choose the fissures' locations"; docs/specs/rules-expansion.md,
  // "Build notes: #1403, Earthquake's fissures"): the caster may name fissures across the circle as it casts (a cast's `fissures`), and the engine opens them at the end of that turn: the ground of
  // each drops, and a creature on it makes a Dexterity save or falls in (zones.js `FISSURES` holds the SRD's numbers). A lasting spell's zone on the ground (a cylinder, not an Emanation) that goes
  // off at the end of its caster's turns.
  if (z.fissures !== undefined && !(z.fissures === true && !action && e.duration !== 'instant' && e.target?.area?.shape === 'cylinder' && Array.isArray(z.on) && z.on.length === 1 && z.on[0] === 'casterTurnEnd')) say('`zone.fissures` is true or left out, on the zone of a lasting spell whose area is a cylinder and that goes off at the end of its caster\'s turns (`on: ["casterTurnEnd"]`): the caster names fissures across it as it casts');
  if (z.beside !== undefined) {
    const b = z.beside;
    if (!(b && typeof b === 'object' && !Array.isArray(b) && Object.keys(b).every((k) => ['feet', 'modifier'].includes(k)) && isInt(b.feet) && b.feet >= 5 && b.feet <= 30 && b.feet % 5 === 0 && b.modifier && typeof b.modifier === 'object' && !action && e.target?.area?.space !== undefined)) say('`zone.beside` is { feet: 5 to 30, a multiple of 5, modifier: a modifier }, on a spell whose area is laid out from a space (`area.space`)');
    else { lintModifier(b.modifier, (m) => say(`in \`zone.beside\`: ${m}`), false, true); if (!(b.modifier.on?.startsWith('save') || b.modifier.on === 'check' || b.modifier.on === 'attack.roll')) say('`zone.beside.modifier` is on a save, a check or an attack roll'); }
  }
  // `caster: [steps]` (#1040, Investiture of Flame): steps applied to the caster as part of the same lasting effect as the zone, so they end with it. Only what a spell aimed at its caster
  // hangs on its lasting effect without a creature to aim at: a `modifier` or a `light`. An Emanation (the caster's own aura), on a spell's zone.
  if (z.caster !== undefined) {
    if (!(Array.isArray(z.caster) && z.caster.length && !action && e.target?.area?.shape === 'emanation' && z.ward === undefined)) say('`zone.caster` is a list of steps, on the zone of a spell whose area is an Emanation');
    else {
      lintSteps(z.caster, (m) => say(`in \`zone.caster\`: ${m}`), { manual: false, eachOk: true });
      for (const st of z.caster) if (st && typeof st === 'object' && !('modifier' in st || 'light' in st || 'bonusAct' in st)) say('`zone.caster` has only `modifier`, `light` and `bonusAct` steps (what a spell aimed at its caster keeps on its lasting effect)');
    }
  }
  // `hold: true` (Conjure Elemental: "if the spirit has no creature Restrained"): the zone goes off only while no creature is Restrained by this lasting effect (a part of it with the `restrained` condition that has not ended). It is for a zone whose steps
  // Restrain a creature and let it go (a `release` step in an `eachTurn`), and those steps are for such a zone alone. A spell's zone only. The engine reads it from the `release` step (zones.js `holding`), as the zone record has no key for it.
  if (z.hold !== undefined && !(z.hold === true && !action)) say('`zone.hold` is true or left out, on a spell\'s zone');
  if (!action) {
    const steps = z.effects ?? e.effects ?? [], has = (kind, test = () => true) => { let found = false; if (Array.isArray(steps)) walkSteps(steps, (st) => { if (st && typeof st === 'object' && kind in st && test(st)) found = true; }); return found; };
    if (z.hold === true && !(has('condition', (st) => st.condition === 'restrained' && st.ends === undefined) && has('release'))) say('`zone.hold` is for a zone whose steps Restrain a creature with no ending of its own and release it (a `release` step in an `eachTurn`)');
    if (z.hold !== true && has('release')) say('a `release` step lets go of the one creature a zone holds: the zone needs `hold: true`');
  }
  if (e.target?.area?.space !== undefined && !(z.on !== undefined && (z.move !== undefined || z.hold === true))) say('an area laid out from a space (`area.space`) is the zone of a spell with `zone.move` (or one that `hold`s a creature, which does not move)');
  // `budget: n` (Guardian of Faith: "vanishes when it has dealt a total of 60 damage"): the zone's lasting effect ends once the damage its steps have dealt adds up to `n`. A spell's zone only.
  if (z.budget !== undefined && !(isInt(z.budget) && z.budget >= 1 && z.budget <= 120 && !action)) say('`zone.budget` is a whole number of damage, 1 to 120, on a spell\'s zone');
  // `on: ['casterTurnStart' | 'casterTurnEnd']` (Earthquake: "at the end of each of your turns"; Storm of Vengeance: "at the start of each of your turns"): the zone goes off on every creature in the area at once, at the start or the end of each of
  // its CASTER's turns in a fight, whoever else's turn it is. It is the whole of its `on` (not with enter, step, turnStart or turnEnd), on a spell's zone, and not on a zone that follows its caster. docs/specs/rules-expansion.md, "Build notes: #1115, caster-turn zones".
  const CASTER_ON = ['casterTurnStart', 'casterTurnEnd'], casterOn = Array.isArray(z.on) && z.on.some((x) => CASTER_ON.includes(x));
  if (z.ward === undefined && !(z.drift?.carry === true && Array.isArray(z.on) && z.on.length === 0) && !(z.wind === true && Array.isArray(z.on) && z.on.length === 0) && !(Array.isArray(z.on) && z.on.length && z.on.every((x) => ['enter', 'step', 'turnStart', 'turnEnd'].includes(x) || CASTER_ON.includes(x)) && new Set(z.on).size === z.on.length)) say('`zone.on` lists enter, turnStart and/or turnEnd, or step (each 5 feet walked within the area), or casterTurnStart and/or casterTurnEnd (the caster\'s own turns)');
  else if (casterOn && (!z.on.every((x) => CASTER_ON.includes(x)) || action || e.target?.area?.shape === 'emanation' || z.ward !== undefined || z.move !== undefined || z.hold !== undefined || z.once !== undefined || z.drift !== undefined)) say('`zone.on` with casterTurnStart or casterTurnEnd has nothing else in it, on a spell\'s zone that stays where it was laid out (not an Emanation), and without `once`, `move`, `hold`, `ward` or `drift`');
  // `phases: [{ from, to?, effects?, terrain?, manual? }]` (Storm of Vengeance): what the zone does at the start of the caster's turns changes by which turn it is. Turn 1 is the turn it was cast on, so the first turn start after it is turn 2; `from` and `to` (2 to 10) are
  // turns, `to` left out is `from` alone. The phases are in order and do not overlap. Each runs its own `effects` on every creature in the area (the zone's own steps do not run at all: `on` is `["casterTurnStart"]` alone and `zone.effects` is left out),
  // says its `manual` text to the DM once, and from the turn it starts lays its `terrain` (difficult: true, obscured: "heavy" or "light") over the whole area, until the spell ends. A turn no phase holds does nothing.
  if (z.phases !== undefined) {
    const ph = z.phases;
    if (!Array.isArray(ph) || !ph.length || ph.length > 9) say('`zone.phases` is a list of 1 to 9 phases');
    else {
      if (!(Array.isArray(z.on) && z.on.length === 1 && z.on[0] === 'casterTurnStart' && z.effects === undefined && !action)) say('`zone.phases` is for a spell\'s zone that goes off on `casterTurnStart` alone and has no `zone.effects` of its own (each phase has its steps)');
      let last = 1;
      ph.forEach((p, i) => {
        const at = `zone.phases[${i}]`;
        if (!p || typeof p !== 'object' || Array.isArray(p)) return say(`\`${at}\` is an object`);
        for (const k of Object.keys(p)) if (!['from', 'to', 'effects', 'bolts', 'terrain', 'manual'].includes(k)) say(`\`${at}.${k}\` is not something a phase has`);
        const to = p.to === undefined ? p.from : p.to;
        if (!(isInt(p.from) && p.from >= 2 && p.from <= 10 && isInt(to) && to >= p.from && to <= 10)) say(`\`${at}\` has \`from\` and \`to\` that are caster turns 2 to 10, \`to\` not before \`from\``);
        else if (p.from <= last) say(`\`${at}\` starts at turn ${p.from}, but the one before it holds turn ${last}: phases are in order and do not overlap`);
        else last = to;
        if (p.effects === undefined && p.terrain === undefined && p.manual === undefined && p.bolts === undefined) say(`\`${at}\` does nothing: it has \`effects\`, \`bolts\`, \`terrain\` and/or \`manual\``);
        // `bolts: { count, effects }` (Storm of Vengeance, #1198): from the start of that caster turn until its end the caster may call `count` bolts, once: it names up to `count` different creatures under the area (`again` with `bolts: true`, `targets`), and each runs `effects` (a save for each). Only one turn: `from` alone.
        if (p.bolts !== undefined) {
          const b = p.bolts;
          if (!b || typeof b !== 'object' || Array.isArray(b) || Object.keys(b).some((k) => !['count', 'effects'].includes(k))) say(`\`${at}.bolts\` is { count, effects }`);
          else {
            if (!(isInt(b.count) && b.count >= 1 && b.count <= 12)) say(`\`${at}.bolts.count\` is a whole number, 1 to 12`);
            if (!Array.isArray(b.effects) || !b.effects.length) say(`\`${at}.bolts.effects\` is a list of steps`);
            else { lintSteps(b.effects, (m) => say(`in \`${at}.bolts.effects\`: ${m}`), { manual: false }); walkSteps(b.effects, (st) => { if (st && typeof st === 'object' && 'manual' in st) say(`\`${at}.bolts.effects\` has no \`manual\` step: the phase's own \`manual\` text is the DM's`); }); }
          }
          if (p.to !== undefined && p.to !== p.from) say(`\`${at}.bolts\` is for one turn: \`to\` is left out`);
          if (p.effects !== undefined) say(`\`${at}\` has \`bolts\` and \`effects\`: the turn's bolts are the caster's choice, so the turn has no steps for each creature`);
          if (!(e.again && typeof e.again === 'object' && e.again.bolts === true)) say('a phase with `bolts` needs `again: { bolts: true }` on the spell: the action the caster calls them with');
        }
        if (p.effects !== undefined) { if (!Array.isArray(p.effects) || !p.effects.length) say(`\`${at}.effects\` is a list of steps`); else { lintSteps(p.effects, (m) => say(`in \`${at}.effects\`: ${m}`), { manual: false }); walkSteps(p.effects, (st) => { if (st && typeof st === 'object' && 'manual' in st) say(`\`${at}.effects\` has no \`manual\` step (it would be said once for each creature): the phase's own \`manual\` text is the DM's`); }); } }
        if (p.manual !== undefined && !(typeof p.manual === 'string' && p.manual.trim())) say(`\`${at}.manual\` is text for the DM`);
        if (p.terrain !== undefined) {
          const t = p.terrain;
          if (!(t && typeof t === 'object' && !Array.isArray(t) && Object.keys(t).length && Object.keys(t).every((k) => ['difficult', 'obscured', 'noRanged'].includes(k)) && (t.difficult === undefined || t.difficult === true) && (t.noRanged === undefined || t.noRanged === true) && (t.obscured === undefined || ['heavy', 'light'].includes(t.obscured)))) say(`\`${at}.terrain\` is { difficult?: true, obscured?: "heavy" | "light", noRanged?: true }, at least one`);
          else if (e.terrain !== undefined) say(`\`${at}.terrain\`: a spell with phases of terrain has no \`terrain\` of its own`);
        }
      });
    }
  }
  if (z.once !== undefined && !['turn', 'enter', 'round'].includes(z.once)) say('`zone.once` is "turn" or left out (or "enter": only entering is held to once a turn; or "round", for the wave of a zone that carries, once a round)');
  if (z.once === 'round' && z.drift?.carry !== true) say('`zone.once: "round"` is for the zone of a wall that drifts and carries (`zone.drift.carry`): each creature the wave hits is hit once a round');
  // `still: true` (#1042, Investiture of Flame: "not when you are the one who moves"): a creature entering the zone counts only if it moved itself (or was moved); one the area comes to hold, as an
  // Emanation follows its caster or a sphere is rolled, does not. A spell's zone that goes off on `enter`, whose area is an Emanation (it follows its caster onto creatures).
  if (z.still !== undefined && !(z.still === true && !action && z.on?.includes?.('enter') && e.target?.area?.shape === 'emanation')) say('`zone.still` is true, on the zone of a spell whose area is an Emanation (which follows its caster onto creatures) and that goes off on `enter`');
  if (z.once === 'enter' && !z.on?.includes?.('enter')) say('`zone.once: "enter"` limits the entering, so the zone goes off on `enter`');
  // `move: n` (Flaming Sphere: "As a Bonus Action, you can move the sphere up to 30 feet"): the caster may roll the zone up to `n` feet as a Bonus Action (the action `moveZone`). A spell's zone, laid out as a sphere.
  if (z.move !== undefined && !(isInt(z.move) && z.move >= 5 && z.move <= 60 && z.move % 5 === 0 && !action && (e.target?.area?.shape === 'sphere' || (e.target?.area?.shape === 'cylinder' && z.with === 'move' && e.target.area.space === undefined)))) say('`zone.move` is feet (a multiple of 5, up to 60), on the zone of a spell whose area is a sphere, or a cylinder that moves `with: "move"` (Conjure Celestial)');
  // `touch: { objects: { ignite: true } }` (Flaming Sphere: "A flammable object that isn't being worn or carried starts burning if it touches the sphere"): when the zone is laid out and after each roll (`moveZone`), the map objects in its cells and in the
  // cells it passed over are set alight as an `objects` step's `ignite` does (engine/resolve.js `igniteTouched`). A spell's zone that rolls (`move`) and is laid out as a sphere; no other op.
  if (z.touch !== undefined && !(z.touch && typeof z.touch === 'object' && !Array.isArray(z.touch) && Object.keys(z.touch).join() === 'objects' && z.touch.objects && typeof z.touch.objects === 'object' && Object.keys(z.touch.objects).join() === 'ignite' && z.touch.objects.ignite === true && z.move !== undefined && z.with === undefined && !action)) say('`zone.touch` is { objects: { ignite: true } }, on the zone of a spell that rolls (`zone.move`, not with its caster)');
  // `light: { bright, dim }` (Flaming Sphere: "The sphere sheds Bright Light in a 20-foot radius and Dim Light for an additional 20 feet"): a spell's zone sheds that light from where it is, and it goes with the zone when it rolls (sight.js `lightSources`). Feet, multiples of 5, one of them above 0;
  // not an Emanation (it would have to follow its holder).
  if (z.light !== undefined && !(z.light && typeof z.light === 'object' && !Array.isArray(z.light) && Object.keys(z.light).every((k) => ['bright', 'dim'].includes(k)) && isInt(z.light.bright ?? 0) && isInt(z.light.dim ?? 0) && (z.light.bright ?? 0) >= 0 && (z.light.dim ?? 0) >= 0 && (z.light.bright ?? 0) <= 120 && (z.light.dim ?? 0) <= 120 && (z.light.bright ?? 0) % 5 === 0 && (z.light.dim ?? 0) % 5 === 0 && (z.light.bright ?? 0) + (z.light.dim ?? 0) > 0 && !action && e.target?.area && e.target.area.shape !== 'emanation')) say('`zone.light` is { bright?, dim? } in feet (multiples of 5, up to 120, one above 0), on the zone of a spell laid out as an area that is not an Emanation');
  // `drift: { feet, choose? }` (Cloudkill: "The Sphere moves 10 feet away from you at the start of each of your turns"; Incendiary Cloud: "in a direction you choose"): the zone moves `feet` away from its caster at the start
  // of each of the caster's turns, in a fight (no turns out of one), and the spell's terrain with it. `choose`: the caster picks the way with `moveZone { drift: true }` during the turn, else it goes straight away at the turn's end.
  // A spell's zone, laid out as a sphere at a point, that goes off on `enter`; not one that rolls (`move`), moves with its caster (`with`), guards (`ward`) or holds (`hold`).
  // `drift.carry: true` (Tsunami: "the wall, along with any creatures in it, moves 50 feet away from you"): a placed Line, a wall; the whole wall moves the same steps (its shape is kept) and takes every creature in it along, to the space the same step
  // lands it on (or the nearest free one). It goes off, by the zone's own steps, on each creature inside it after the move or whose space it enters (once a round: `once: "round"`), and on nothing else: `on` is an empty list, since walking into a wall
  // that is not moving does nothing. `wane: { height, dice }` (docs/specs/rules-expansion.md, "Build notes: #1113"): at the end of the caster's turn on which the wall moved, its height drops by `height` feet and the damage of the zone's own steps by `dice`
  // dice of their die; at no height the effect ends.
  if (z.drift !== undefined) {
    const d = z.drift, carry = !!d && typeof d === 'object' && d.carry === true, area = e.target?.area;
    if (!(d && typeof d === 'object' && !Array.isArray(d) && Object.keys(d).every((k) => ['feet', 'choose', 'carry'].includes(k)) && isInt(d.feet) && d.feet >= 5 && d.feet <= 50 && d.feet % 5 === 0 && (d.choose === undefined || d.choose === true) && (d.carry === undefined || d.carry === true) && !(d.choose && d.carry))) say('`zone.drift` is { feet: 5 to 50, a multiple of 5, choose?: true, carry?: true }, not both `choose` and `carry`');
    else if (!carry && d.feet > 25) say('`zone.drift.feet` is 5 to 25 for a cloud: more is for a wall that carries (`carry`)');
    if (carry) {
      if (action || area?.shape !== 'line' || area.placed !== true || !Array.isArray(z.on) || z.on.length !== 0 || z.move !== undefined || z.with !== undefined || z.ward !== undefined || z.hold !== undefined || e.again?.move !== undefined || e.duration === 'instant' || e.terrain !== undefined) say('`zone.drift.carry` is for the zone of a lasting spell whose area is a placed Line (a wall), with `on: []` (it goes off on the wave alone), and that does not roll (`move`), move with its caster (`with`), guard (`ward`) or hold (`hold`), move by a later action (`again.move`) or change the ground (`terrain`)');
    } else if (action || area?.shape !== 'sphere' || area.space !== undefined || area.placed || !Array.isArray(z.on) || !z.on.includes('enter') || z.move !== undefined || z.with !== undefined || z.ward !== undefined || z.hold !== undefined || e.again?.move !== undefined || e.duration === 'instant') say('`zone.drift` is for the zone of a lasting spell whose area is a sphere at a point, that goes off on `enter`, and that does not roll (`move`), move with its caster (`with`), guard (`ward`) or hold (`hold`) or move by a later action (`again.move`)');
  }
  // `wind: true` (Wind Wall, #1355; docs/specs/rules-expansion.md, "Build notes: Wind Wall's barrier"): the wall is a barrier of moving air, not something that goes off: it keeps the wall's cells and height for the spell's duration, ordinary projectiles
  // (an Ammunition or thrown weapon's ranged attack) whose line crosses it below its top automatically miss, and a Small or smaller flyer or a creature in gaseous form cannot enter it. It has no `on` (it goes off on nobody afterwards) and
  // as it appears the cast's own steps run on the creatures in it (`atCast`), so it is the zone of a lasting wall the caster lays along a path, and nothing else of the zone goes with it.
  if (z.wind !== undefined && !(z.wind === true && !action && e.duration !== 'instant' && e.target?.area?.shape === 'line' && e.target.area.placed === true && e.target.area.path === true && Array.isArray(z.on) && z.on.length === 0 && z.atCast === true && Object.keys(z).every((k) => ['on', 'atCast', 'wind'].includes(k)) && e.terrain === undefined && e.again === undefined)) say('`zone.wind` is true, alone with `on: []` and `atCast: true`, on the zone of a lasting spell whose area is a wall the caster lays along a path (a placed Line with `path: true`), with no `terrain` and no later action');
  // `side: feet` (Wall of Fire, #1353): the side of the wall its caster chose (`choice: { of: "side" }`) works on a creature that ends its turn within `feet` of it, as the wall's own cells do: the zone's steps, with no entering.
  if (z.side !== undefined && !(isInt(z.side) && z.side >= 5 && z.side <= 30 && z.side % 5 === 0 && !action && e.target?.area?.shape === 'line' && e.target.area.placed === true && e.target.area.path === undefined && Array.isArray(z.on) && z.on.includes('turnEnd') && e.choice?.of === 'side' && e.choice.from === undefined)) say('`zone.side` is 5 to 30 feet, a multiple of 5, on a wall (a placed Line with no `path`) whose zone goes off at "turnEnd" and whose caster chooses the side (`choice: { of: "side" }`, with no `from`)');
  if (z.wane !== undefined) {
    const w = z.wane;
    if (!(w && typeof w === 'object' && !Array.isArray(w) && Object.keys(w).every((k) => ['height', 'dice'].includes(k)) && isInt(w.height) && w.height >= 5 && w.height <= 100 && w.height % 5 === 0 && isInt(w.dice) && w.dice >= 1 && w.dice <= 3)) say('`zone.wane` is { height: 5 to 100, a multiple of 5, dice: 1 to 3 }');
    if (z.drift?.carry !== true) say('`zone.wane` is for a zone that drifts and carries (`zone.drift.carry`): the wall shrinks on the turn it moves');
    else {
      let plain = false;
      if (Array.isArray(z.effects)) walkSteps(z.effects, (st) => { if (st && typeof st === 'object' && typeof st.damage === 'string' && /^\d+d\d+$/.test(st.damage)) plain = true; });
      if (!plain) say('`zone.wane` takes dice off the damage of the zone\'s own steps (`zone.effects`): one of them is a damage step of plain dice, like "5d10"');
    }
  }
  // `effects`: the steps the zone runs on a creature later, when they are not the steps the cast runs as it appears (Wall of Fire: a Dexterity save as it appears, flat damage after;
  // Wall of Thorns: Piercing as it appears, Slashing after). The spell's own `effects` are the cast's. A spell's zone only; a higher slot grows both alike.
  if (z.effects !== undefined) {
    if (action) say('`zone.effects` is for a spell\'s zone: an action\'s zone runs its own `effects`');
    else if (!Array.isArray(z.effects) || !z.effects.length) say('`zone.effects` is a list of steps');
    else lintSteps(z.effects, (m) => say(`in \`zone.effects\`: ${m}`), { manual: false });
    if (casterOn && Array.isArray(z.effects)) walkSteps(z.effects, (st) => { if (st && typeof st === 'object' && 'manual' in st) say('`zone.effects` of a zone that goes off at its caster\'s turns has no `manual` step (it would be said once for each creature each turn)'); });
  }
  for (const k of ['atCast', 'spare']) if (z[k] !== undefined && z[k] !== true) say(`\`zone.${k}\` is true or left out`);
  if (!e.target?.area || e.target.area.count || e.target.area.choose) say('a zone needs a single area to lay out');
  if (e.duration === 'instant' || (action && e.duration === undefined)) say('a zone needs a duration');
  if (action && e.target?.area && e.target.area.shape !== 'emanation') say('the zone of a feature\'s action is an Emanation, which moves with its holder (a spell can lay out any shape)');
}

// `terrain`: the spell's area is Difficult Terrain (`difficult: true`) and/or Heavily or Lightly
// Obscured (`obscured: 'heavy' | 'light'`) while it lasts; an instant spell says how long with
// `lasts: 'nextTurnEnd'` (until the end of the caster's next turn: Ice Storm). An Emanation that
// moves with its caster cannot carry those. `silence: true` (Silence): a Sphere of Silence: a creature in it cannot cast a spell with a Verbal component, and one entirely inside takes no
// Thunder damage (terrain.js `silentAt`, `silentAll`). `light: <feet>` (Daylight): the sphere is Bright Light and sheds Dim Light that many feet beyond it, as a light held at the point it was laid out round (sight.js `lightSources`). A lasting spell's area only. docs/specs/rules-expansion.md, "Build notes: wave 3a part 3".
// `dark: true` (Darkness, #1095): magical Darkness fills the sphere: it is Heavily Obscured, Darkvision does not see through it and nonmagical light does not light it (the engine puts out all light there; terrain.js `darkAt`); alone, on a lasting spell whose area is a sphere.
// `globe: true` (Globe of Invulnerability): an Emanation that stays where it went off; a spell of a lower level than the spell's own slot, cast from outside it, cannot affect anything within.
// `shell: true` (Antilife Shell): an Emanation that moves with its caster; creatures other than Constructs and Undead cannot move into it from outside or make a reach attack through it.
// Both are the whole of their terrain (nothing else with them) and need a lasting spell whose area is an Emanation. "Build notes: wave 3b part 1".
function lintTerrain(e, say) {
  const t = e.terrain;
  if (t === undefined) return;
  if (!t || typeof t !== 'object' || !Object.keys(t).length) return say('`terrain` must be an object');
  for (const k of Object.keys(t)) if (!['difficult', 'obscured', 'gas', 'lasts', 'silence', 'light', 'bright', 'dark', 'globe', 'shell', 'size', 'cost', 'toward', 'disperses', 'onObject'].includes(k)) say(`\`terrain.${k}\` is not something terrain has`);
  if (t.difficult !== undefined && t.difficult !== true && t.difficult !== 'foes' && t.difficult !== 'others') say('`terrain.difficult` is true, "foes", "others" or left out');
  // `difficult: "others"` (#1048, Investiture of Ice: "Difficult Terrain except for you"): the same Emanation that moves with its caster, Difficult Terrain for every creature but the caster.
  // `difficult: "foes"` (Conjure Minor Elementals, #916): an Emanation that moves with its caster and is Difficult Terrain only for creatures hostile to it. It is the whole of its terrain, on a lasting spell.
  // Its `size` is the Emanation's, in feet; the spell itself is aimed at its caster, so the steps it carries (the caster's own modifier) run once, whoever is or is not in the Emanation.
  if ((t.difficult === 'foes' || t.difficult === 'others') && !(Object.keys(t).length === 2 && Number.isInteger(t.size) && t.size >= 5 && t.size <= 30 && t.size % 5 === 0 && e.duration !== 'instant' && e.target?.self === true && e.target.area === undefined)) say('`terrain.difficult: "foes"` or "others"` comes with its `size` (feet, a multiple of 5 up to 30) and nothing else, on a lasting spell aimed at its caster: the Emanation moves with the caster');
  if (t.size !== undefined && t.difficult !== 'foes' && t.difficult !== 'others') say('`terrain.size` is for `difficult: "foes"` or "others"');
  if (t.obscured !== undefined && !['heavy', 'light'].includes(t.obscured)) say('`terrain.obscured` is "heavy" or "light"');
  // `gas: true` (#1364: Fog Cloud, Stinking Cloud, Cloudkill, Incendiary Cloud): the area is a cloud of gas, fog or smoke, which a Wind Wall keeps at bay ("The strong wind keeps fog, smoke, and other gases at bay"): in a space of a wall it obscures nothing
  // and has no effect on a creature there (terrain.js `gasTerrain`, zones.js `holds`). It comes with `obscured` (a cloud hides what is in it), on a lasting spell whose area is a sphere. docs/specs/rules-expansion.md, "Build notes: gases kept at bay (#1364)".
  if (t.gas !== undefined && !(t.gas === true && t.obscured !== undefined && t.dark === undefined && e.duration !== 'instant' && e.target?.area?.shape === 'sphere')) say('`terrain.gas` is true, with `obscured` (and not `dark`), on a lasting spell whose area is a sphere');
  if (t.silence !== undefined && !(t.silence === true && e.duration !== 'instant' && e.target?.area?.shape === 'sphere')) say('`terrain.silence` is true, on a lasting spell whose area is a sphere');
  const barrier = t.globe !== undefined || t.shell !== undefined || t.difficult === 'foes' || t.difficult === 'others';
  for (const k of ['globe', 'shell']) if (t[k] !== undefined && !(t[k] === true && e.duration !== 'instant' && e.target?.area?.shape === 'emanation' && Object.keys(t).length === 1)) say(`\`terrain.${k}\` is true, alone, on a lasting spell whose area is an Emanation`);
  if (t.globe !== undefined && t.shell !== undefined) say('`terrain` is a globe or a shell, not both');
  if (t.light !== undefined && !(Number.isInteger(t.light) && t.light >= 5 && t.light <= 120 && t.light % 5 === 0 && e.duration !== 'instant' && e.target?.area?.shape === 'sphere')) say('`terrain.light` is the feet of Dim Light beyond the area (5 to 120, a multiple of 5), on a lasting spell whose area is a sphere: the area itself is Bright Light');
  // `bright: true` (Conjure Celestial: "Bright Light fills the Cylinder"): the area is Bright Light and sheds none beyond it (Daylight's `light` also sheds Dim Light). Alone, on a lasting spell whose area is a cylinder or a sphere; it goes with the area when the zone moves.
  if (t.bright !== undefined && !(t.bright === true && Object.keys(t).length === 1 && e.duration !== 'instant' && ['cylinder', 'sphere'].includes(e.target?.area?.shape))) say('`terrain.bright` is true, alone, on a lasting spell whose area is a cylinder or a sphere: the area is Bright Light and sheds no Dim Light beyond it');
  // `onObject: true` (#2295, Darkness and Daylight): the cast may name a map object that isn't worn or carried, and the sphere is an Emanation from it that goes with it.
  if (t.onObject !== undefined && !(t.onObject === true && (t.dark === true || t.light !== undefined) && e.target?.area?.shape === 'sphere')) say('`terrain.onObject` is true, with `dark` or `light`');
  if (t.dark !== undefined && !(t.dark === true && Object.keys(t).filter((k) => k !== 'onObject').length === 1 && e.duration !== 'instant' && e.target?.area?.shape === 'sphere')) say('`terrain.dark` is true, alone, on a lasting spell whose area is a sphere');
  // `cost: 2 | 4` (Gust of Wind, Wall of Thorns): a foot moved in the area costs that many feet of movement, the dearest of the costs that apply holding (it does not add to Difficult Terrain); `toward: true`: only for a step that
  // ends nearer the caster than it began (Gust of Wind). A lasting spell with a single area that stays where it is laid out. docs/specs/rules-expansion.md, "Build notes: movement cost in a spell's area (#1179)".
  if (t.cost !== undefined && !([2, 4].includes(t.cost) && e.duration !== 'instant' && e.target?.area?.shape === 'line')) say('`terrain.cost` is 2 or 4 (feet of movement for every foot moved), on a lasting spell whose area is a Line');
  if (t.toward !== undefined && !(t.toward === true && t.cost !== undefined)) say('`terrain.toward` is true, with a `cost`');
  // `disperses: "gas"` (#1398: Gust of Wind, "The gust disperses gas or vapor"): the area is a strong wind, and a cloud of gas (`terrain.gas`) whose area it overlaps ends (terrain.js `dispersesGas`, zones.js `disperse`). On a lasting spell whose
  // area is a Line, and not on a cloud itself. docs/specs/rules-expansion.md, "Build notes: Gust of Wind disperses gas clouds (#1398)".
  if (t.disperses !== undefined && !(t.disperses === 'gas' && t.gas === undefined && e.duration !== 'instant' && e.target?.area?.shape === 'line')) say('`terrain.disperses` is "gas", on a lasting spell whose area is a Line (and not with `gas`)');
  if (!t.difficult && !t.obscured && !t.silence && t.cost === undefined && t.light === undefined && t.bright === undefined && t.dark === undefined && !barrier) say('`terrain` makes the area difficult, obscured, silent, lit, dark, a globe or a shell');
  if (t.difficult !== 'foes' && t.difficult !== 'others' && (!e.target?.area || e.target.area.count || e.target.area.choose || (e.target.area.shape === 'emanation' && !barrier))) say('`terrain` needs a single area that stays where it is laid out');
  if (e.duration === 'instant' ? t.lasts !== 'nextTurnEnd' : t.lasts !== undefined) say('`terrain.lasts` is "nextTurnEnd", for an instant spell only (otherwise it lasts as the spell does)');
}

// `inZone` modifier steps (#1086): the spell's area is a lasting Emanation of a fixed size, with no zone of its own to say the same thing twice.
// `allies: <feet>` steps (#1682) are the same Emanation, and the feet are its size.
function lintInZone(e, say) {
  let any = false, allies = false;
  walkSteps(e.effects, (st) => { if (st.modifier?.inZone !== undefined) any = true; if (st.allies !== undefined) allies = true; });
  // Only the spell's own steps (and their branches) lay the part: an `allies` step anywhere else (a zone's `effects`, `bolts`, `phases`, a `reaction`, a `hit` rider, `again`) is never run as one, so it is refused, not skipped.
  let all = 0, own = 0;
  walkSteps(e.effects, (st) => { if (st && typeof st === 'object' && st.allies !== undefined) own++; });
  const scan = (v) => { if (Array.isArray(v)) v.forEach(scan); else if (v && typeof v === 'object') { if (v.allies !== undefined && ('modifier' in v || 'eachTurn' in v)) all++; Object.values(v).forEach(scan); } };
  scan(e);
  if (all > own) say('`allies` is for the spell\'s own steps (`effects`), not for a step inside a zone, a phase, bolts, a reaction, a hit rider or `again`');
  if (allies) {
    const a = e.target?.area;
    if (!(a?.shape === 'emanation' && !a.count && !a.choose && e.duration !== 'instant' && e.zone === undefined && e.higher?.slot?.size === undefined && e.higher?.level?.size === undefined)) say('`allies` is for a spell that lasts, whose area is an Emanation of one size that the caster does not choose creatures in (no `choose`, no `zone`, no `higher` that grows the area)');
    walkSteps(e.effects, (st) => { if (st.allies !== undefined && st.allies !== a?.size) say('`allies` is the size of the spell\'s Emanation, in feet'); });
  }
  if (!any) return;
  const a = e.target?.area;
  if (!(a?.shape === 'emanation' && !a.count && e.duration !== 'instant' && e.zone === undefined && e.higher?.slot?.size === undefined && e.higher?.level?.size === undefined)) say('`inZone` is for a spell that lasts, whose area is an Emanation of one size (no `zone`, no `higher` that grows the area)');
  walkSteps(e.effects, (st) => { if (st.modifier?.inZone === true && st.to === 'caster') say('`inZone` is for the creatures the aura is put on: the caster is always in its own Emanation'); });
}
// Every "chosen" in a spell's steps needs a `choice` of the right kind.
function lintChoice(e, say) {
  const used = new Set(), c = e.choice;
  walkSteps(e.effects, (st) => {
    if (st.ifChoice !== undefined) used.add(c?.of === 'affliction' ? 'affliction' : c?.of === 'shape' ? 'shape' : c?.of === 'resize' ? 'resize' : c?.of === 'water' ? 'water' : c?.of === 'condition' ? 'condition' : c?.of === 'calm' ? 'calm' : 'curse');
    const m = st.modifier;
    if (!m) return;
    if (m.scope?.skill === 'chosen') used.add('skill');
    if (m.scope?.ability === 'chosen') used.add(c?.of === 'curse' ? 'curse' : 'ability');
    if (m.types?.includes('chosen')) used.add('damageType');
  });
  walkSteps(e.effects, (st) => { if (st.imbue?.extraType === 'chosen') used.add('damageType'); });
  // A `retort` that turns the chosen type round (`opposite`) knows an opposite only for Cold and Fire: the cast offers no other (#1132).
  walkSteps(e.effects, (st) => { if (st.modifier?.op === 'retort' && st.modifier.opposite === true && st.modifier.types?.[0] === 'chosen' && !(c?.of === 'damageType' && Array.isArray(c.from) && c.from.length && c.from.every((x) => x === 'cold' || x === 'fire'))) say('a `retort` with `opposite` and a chosen type needs `choice: { of: "damageType", from: [...] }` of Cold and Fire only'); });
  walkSteps(e.effects, (st) => { if ('damage' in st && st.type === 'chosen' || st.glyph === 'rune') used.add('damageType'); if (st.glyph === 'symbol') used.add('symbol'); if (Array.isArray(st.cure) && st.cure.includes('chosen')) used.add('condition'); if (st.command === 'chosen') used.add('command'); if (st.polymorph === 'chosen') used.add(Array.isArray(st.not) ? 'form' : 'beast'); if (st.familiarity === 'chosen') used.add('familiarity'); });
  if (e.zone?.ward === true || e.zone?.ward === 'bar') used.add('ward');
  if (e.zone?.side !== undefined) used.add('side');
  walkSteps(e.effects, (st) => { if (st.lights !== undefined) used.add('lightForm'); });
  walkSteps(e.effects, (st) => { if (st.objects?.outline?.colour === 'chosen') used.add('colour'); });      // #1358: the colour of an outline (Faerie Fire)
  if (c !== undefined) {
    if (!c || !Object.hasOwn(CHOICES, c.of)) return say(`\`choice.of\` is one of ${Object.keys(CHOICES).join(', ')}`);
    if (c.from !== undefined && !(Array.isArray(c.from) && c.from.length > 1 && c.from.every((x) => CHOICES[c.of].includes(x)))) say(`\`choice.from\` lists ${c.of} values`);
    if (!used.has(c.of)) say('a choice that no step uses');
  }
  for (const k of used) if (c?.of !== k) say(`a step uses the chosen ${k}, but the spell has no \`choice: { of: "${k}" }\``);
  // `ifChoice: [values]` (Bestow Curse): the step is part of the cast only when the caster chose one of them; the values are the spell's own.
  walkSteps(e.effects, (st) => {
    if (st.ifChoice === undefined) return;
    const list = c?.from ?? (c ? CHOICES[c.of] : []);
    if (!(Array.isArray(st.ifChoice) && st.ifChoice.length >= 1 && st.ifChoice.length <= 9 && new Set(st.ifChoice).size === st.ifChoice.length && st.ifChoice.every((x) => list.includes(x)))) say('`ifChoice` lists one or more different values of the spell\'s choice');
    if (c?.of !== 'curse' && c?.of !== 'affliction' && c?.of !== 'shape' && c?.of !== 'resize' && c?.of !== 'water' && c?.of !== 'condition' && c?.of !== 'calm') say('`ifChoice` is for a spell whose choice is of a curse, an affliction, a shape, a resize, a water effect, a condition or a calm');
  });
}
const seenCounter = (actions) => { let n = false; for (const a of actions ?? []) walkSteps(a.effects, (st) => { if (st && 'counter' in st) n = true; }); return n; };
function walkSteps(steps, visit) {
  for (const st of Array.isArray(steps) ? steps : []) { visit(st); for (const b of BRANCHES) if (st[b]) walkSteps(st[b], visit); }
}
// `whileCond` in a creature's action (#1589): the condition it names is put on by a condition step before it, in the same list or one that holds it (never a branch beside it), and that step has an ending the engine keeps
// (a turn boundary, a repeated save, damage: they make the action's lasting effect that holds both, rolls.js `boundEffect`). A step with no such ending has no part for the engine to end the held condition with.
// A condition with `ends.after` is one too (#1617, DEBT T348): the clock holds it in an effect of its own (`timedKid`), and the follower is held by that effect (`whileKid`, effects.js), so it goes with the part it follows. The Chuul's Paralyzed
// follows a Poisoned that ends on a repeated save and after a minute.
// Unless the step that holds it ends on damage itself (#1605: the Pseudodragon's Unconscious, held to a Poisoned the DM takes off): that ending makes the lasting effect, and the condition it follows may be any earlier condition step of the action.
const WHILE_ENDS = ['turnStart', 'turnEnd', 'save', 'damaged'];
function lintMonsterWhile(steps, say, puts = new Set(), any = new Set()) {
  const here = new Set(puts), put = new Set(any);
  for (const st of Array.isArray(steps) ? steps : []) {
    if (!st || typeof st !== 'object') continue;
    if (st.whileCond !== undefined && !here.has(st.whileCond) && !(st.ends?.on === 'damaged' && put.has(st.whileCond))) say('`whileCond` names a condition that an earlier condition step of the same action puts on (in this list or the one that holds it), with an ending of its own (`ends` on a turn boundary, a repeated save or damage), or any such step if this one has `ends: { on: "damaged" }`');
    if (typeof st.condition === 'string' && st.whileCond === undefined) { put.add(st.condition); if (WHILE_ENDS.includes(st.ends?.on) || typeof st.ends?.after === 'string') here.add(st.condition); }
    for (const b of BRANCHES) if (st[b]) lintMonsterWhile(st[b], say, here, put);
  }
}
// A creature's hold (docs/specs/grapple-shove.md, Decision 7), on a condition step of its action: `escape` (the escape DC, on a Grappled
// step), `largest` (the biggest size it holds), `holds` (how many creatures that action's part holds at once), `escapeDis` (Disadvantage
// on the checks to escape), and `whileHeld` (on another condition of the same action: it ends with the hold).
const HOLD_KEYS = ['escape', 'largest', 'holds', 'escapeDis', 'whileHeld'];
// `largest` also goes on any other condition step, in any kind of entry ("if the target is a Medium or smaller creature, it has the
// Prone condition", #495): a bigger target does not get the condition, and the table is told. It is not a hold's, so it is read here
// apart from the rest; a `whileHeld` step takes none, for the hold it follows has its own.
function lintHold(step, say, inMonster) {
  // `whileIn: true` (#1194, docs/specs/rules-expansion.md, "Build notes: Web frees a creature that leaves the webs"): a condition a lasting area puts on a creature that it keeps only while the creature is in the area. The spell must have a `zone` (checked with the spell, below).
  if (step.whileIn !== undefined) {
    if (step.whileIn !== true) say('`whileIn` is true or left out');
    if (inMonster) say('`whileIn` is for a spell\'s zone, not a creature\'s action');
    if (step.condition === 'grappled') say('`whileIn` is not for Grappled');
    if (step.whileHeld !== undefined) say('`whileIn` and `whileHeld` do not go on one step');
  }
  // `escape: { skill: 'athletics', ends: 'condition' | 'spell' }` (#1169, docs/specs/rules-expansion.md, "Build notes: escape from a spell's hold"): on a `restrained` condition step of a spell, the Restrained
  // creature may take an action to make that check against the caster's spell save DC as cast, and a success ends the condition on itself or the whole spell. A number is a grapple's escape DC (a Grappled step, below).
  if (step.escape !== undefined && typeof step.escape === 'object' && step.escape !== null) {
    const x = step.escape;
    if (inMonster) say('a spell\'s `escape` ({ skill, ends }) is for a spell, not a creature\'s action');
    if (step.condition !== 'restrained') say('a spell\'s `escape` is on a `restrained` condition step');
    if (Array.isArray(x) || Object.keys(x).some((k) => !['skill', 'ends', 'helpers'].includes(k)) || x.skill !== 'athletics' || !['condition', 'spell'].includes(x.ends)) say('`escape` on a spell\'s condition is { skill: "athletics", ends: "condition" | "spell", helpers?: "reach" }');
    // `helpers: "reach"` (#1205, Ensnaring Strike: "a creature within reach of the Restrained creature can take an action to make the check"): another creature within its reach of the held one may take the Escape action naming it (`of`).
    if (x.helpers !== undefined && x.helpers !== 'reach') say('`escape.helpers` is "reach" or left out');
    for (const k of ['holds', 'escapeDis', 'whileHeld']) if (step[k] !== undefined) say(`\`${k}\` is for a grapple, not a spell\'s \`escape\``);
    return;
  }
  if (step.condition !== 'grappled' && step.largest !== undefined) {
    if (!SIZES.includes(step.largest)) say(`\`largest\` is one of ${SIZES.join(', ')}`);
    if (step.whileHeld !== undefined) say('a `whileHeld` step has no `largest`: the hold it follows has its own');
  }
  const used = HOLD_KEYS.filter((k) => step[k] !== undefined && !(k === 'largest' && step.condition !== 'grappled'));
  if (!used.length && !(inMonster && step.condition === 'grappled')) return;
  if (!inMonster) return say(`\`${used[0]}\` is for a creature's action`);
  if (step.condition === 'grappled') {
    if (step.whileHeld !== undefined) say('`whileHeld` goes on a condition that ends with the grapple, not on Grappled');
    if (step.ends !== undefined) say('a hold has no `ends`: the grapple decides when it ends');
    if (step.escape === undefined) { say('a Grappled step needs `escape`, the escape DC'); return; }
    if (!(isInt(step.escape) && step.escape >= 1 && step.escape <= 40)) say('`escape` is a whole number from 1 to 40');
    if (step.largest !== undefined && !SIZES.includes(step.largest)) say(`\`largest\` is one of ${SIZES.join(', ')}`);
    if (step.holds !== undefined && !(isInt(step.holds) && step.holds >= 1 && step.holds <= 20)) say('`holds` is a whole number from 1 to 20');
    if (step.escapeDis !== undefined && step.escapeDis !== true) say('`escapeDis` is true or left out');
  } else {
    for (const k of ['escape', 'holds', 'escapeDis']) if (step[k] !== undefined) say(`\`${k}\` is for a Grappled step`);
    if (step.whileHeld !== undefined && step.whileHeld !== true) say('`whileHeld` is true or left out');
    if (step.whileHeld !== undefined && step.ends !== undefined) say('a `whileHeld` step has no `ends`: the grapple decides when it ends');
  }
}
// A modifier step whose value is `{ rolled: true }` (addition F): it takes the number the step just before it rolled, so the step before must be a damage
// step of plain dice (`1d8`, no flat part, no `times`, no `when`: one die, rolled once, which both steps then share). One list at a time; the branches are
// their own lists. Null when it is whole, or the sentence of what is wrong. The engine checks the same before it pays (engine/features.js).
export const isRolled = (v) => !!v && typeof v === 'object' && !Array.isArray(v) && 'rolled' in v;
export function rolledIn(steps) {
  if (!Array.isArray(steps)) return null;
  for (let i = 0; i < steps.length; i++) {
    const st = steps[i];
    if (!st || typeof st !== 'object' || !isRolled(st.modifier?.value)) continue;
    const b = steps[i - 1];
    if (!(b && typeof b === 'object' && 'damage' in b)) return 'a modifier whose value is `{ rolled: true }` takes the number the damage step just before it rolled, and the step before it is not a damage step';
    if (!(typeof b.damage === 'string' && /^[1-9]\d*d[1-9]\d*$/.test(b.damage)) || b.times !== undefined || b.when !== undefined) return 'a modifier whose value is `{ rolled: true }` takes the number the damage step just before it rolled, and that step must be plain dice (like 1d8, no flat part) with no `times` and no `when`';
  }
  return null;
}
// Under an `attack` step a Critical Hit doubles the dice of its damage, so the number rolled would be two dice: refused (`rolledProblem` below, `lintSteps`).
const ROLLED_IN_ATTACK = 'a modifier whose value is `{ rolled: true }` cannot be under an `attack` step: a Critical Hit doubles the dice it takes the number from, so it would be two dice, not the one';
// Every rule about where `{ rolled: true }` sits in a list of steps and its branches, for the engine to check data that skipped the gate (engine/features.js): null or a sentence.
export function rolledProblem(steps, inAttack = false) {
  const own = rolledIn(steps);
  if (own || !Array.isArray(steps)) return own;
  for (const st of steps) {
    if (!st || typeof st !== 'object') continue;
    if (inAttack && isRolled(st.modifier?.value)) return ROLLED_IN_ATTACK;
    for (const b of BRANCHES) if (Array.isArray(st[b])) { const p = rolledProblem(st[b], inAttack || 'attack' in st); if (p) return p; }
  }
  return null;
}
// Addition G (docs/specs/homebrew-subclasses.md): `target: { near: N }`, a second creature within N feet of the first target takes the damage steps the action
// BEGINS with: the leading run of damage steps, each plain (no `when`, no `onKill`, no `onZero`), rolled once and shared by the two. What comes after (a modifier on
// the holder, a push, a condition) is for the first target alone. `nearRun` is how many steps that run has; `nearProblem` is null when the list begins with one, or the
// sentence of what is wrong. The gate and the engine (engine/features.js, which checks before it pays) read the same two.
export function nearRun(steps) {
  let n = 0;
  if (Array.isArray(steps)) while (n < steps.length && steps[n] && typeof steps[n] === 'object' && 'damage' in steps[n]) n++;
  return n;
}
export function nearProblem(steps) {
  const n = nearRun(steps);
  if (!n) return 'a second target near the first takes the damage steps the action begins with, and its first step is not a damage step';
  for (let i = 0; i < n; i++) if (steps[i].when !== undefined || steps[i].onKill !== undefined || steps[i].onZero !== undefined) return 'a second target near the first takes the damage steps the action begins with, and those must have no `when`, `onKill` or `onZero`';
  return null;
}
const byKey = (x, ok) => x && typeof x === 'object' && !Array.isArray(x) && Object.keys(x).length > 0 && Object.entries(x).every(([l, v]) => isInt(+l) && +l >= 0 && +l <= 20 && ok(v));
function lintImbue(i, say) {
  if (!i || typeof i !== 'object' || Array.isArray(i)) return say('`imbue` is { weapons?, melee?, nonmagical?, abil?, die?, plus?, attackAdd?, types?, extra?, extraType?, uses?, per? }');
  for (const k of Object.keys(i)) if (!['weapons', 'melee', 'nonmagical', 'abil', 'die', 'plus', 'attackAdd', 'types', 'extra', 'extraType', 'uses', 'per'].includes(k)) say(`imbue: "${k}" is not something an imbue has`);
  if (i.weapons !== undefined && !(Array.isArray(i.weapons) && i.weapons.length && i.weapons.length <= 20 && i.weapons.every((w) => typeof w === 'string' && ID.test(w)))) say('imbue.weapons lists weapon ids');
  for (const k of ['melee', 'nonmagical']) if (i[k] !== undefined && i[k] !== true) say(`imbue.${k} is true or left out`);
  if (i.abil !== undefined && i.abil !== 'spell') say('imbue.abil is "spell" (the spellcasting ability) or left out');
  if (i.die !== undefined && !(isDice(i.die) && !/[+-]/.test(i.die)) && !(i.die && typeof i.die === 'object' && Object.keys(i.die).length === 1 && byKey(i.die.byLevel, (v) => isDice(v) && !/[+-]/.test(v)))) say(`imbue.die is dice like 1d8, or { byLevel: { level: dice } }${diceWhy(i.die)}`);
  if (i.plus !== undefined && !(i.plus === 1 || i.plus === 2 || i.plus === 3 || (i.plus && typeof i.plus === 'object' && Object.keys(i.plus).length === 1 && byKey(i.plus.bySlot, (v) => isInt(v) && v >= 1 && v <= 3)))) say('imbue.plus is 1 to 3, or { bySlot: { slot level: 1 to 3 } }');
  const a = i.attackAdd;
  if (a !== undefined && !(isInt(a) || (a && typeof a === 'object' && Object.keys(a).every((k) => ['mod', 'min'].includes(k)) && ABILITIES.includes(a.mod) && (a.min === undefined || isInt(a.min))))) say('imbue.attackAdd is a number, or { mod: ability, min? }');
  if (i.types !== undefined && !(Array.isArray(i.types) && i.types.length && i.types.every((x) => DAMAGE_TYPES.includes(x)))) say('imbue.types lists damage types');
  // `extra` (#1048: Elemental Weapon, Flame Arrows): a die of `extraType` added to each of the weapon's hits, with more dice for a higher slot; `uses` is how many hits (or, with `per: 'attack'`, how many
  // attacks, hit or miss) it lasts for: at 0 the imbue ends.
  if (i.extra !== undefined && !((isDice(i.extra) && !/[+-]/.test(i.extra) && /d/.test(i.extra)) || (i.extra && typeof i.extra === 'object' && Object.keys(i.extra).length === 1 && byKey(i.extra.bySlot, (v) => isDice(v) && !/[+-]/.test(v) && /d/.test(v))))) say(`imbue.extra is dice like 1d6, or { bySlot: { slot level: dice } }${diceWhy(i.extra)}`);
  if (i.extraType !== undefined && !(DAMAGE_TYPES.includes(i.extraType) || i.extraType === 'chosen')) say('imbue.extraType is a damage type, or "chosen" (the caster\'s choice)');
  if ((i.extra === undefined) !== (i.extraType === undefined)) say('imbue.extra and imbue.extraType go together: the dice and their damage type');
  if (i.uses !== undefined && !(isInt(i.uses) && i.uses >= 1 && i.uses <= 100 && i.extra !== undefined)) say('imbue.uses is a whole number from 1 to 100, with `extra`: the hits (or attacks) the extra dice last for');
  if (i.per !== undefined && !((i.per === 'hit' || i.per === 'attack') && i.uses !== undefined)) say('imbue.per is "hit" or "attack", with `uses`');
  if (!['die', 'plus', 'attackAdd', 'abil', 'types', 'extra'].some((k) => i[k] !== undefined)) say('an imbue changes something: die, plus, attackAdd, abil, types or extra');
}
// `weaponAttack: { abil: 'spell', types?, extra? }` (stage O5; True Strike): `abil` is the spellcasting ability, which takes the place of Strength or Dexterity in the attack and damage rolls; `types` the damage types the
// caster may choose instead of the weapon's own; `extra` the dice of another type a hit adds, by the caster's character level, `{ type, dice: { byLevel: { level: dice } } }`.
function lintWeaponAttack(w, say) {
  if (!w || typeof w !== 'object' || Array.isArray(w)) return say('`weaponAttack` is { abil, types?, extra? }');
  for (const k of Object.keys(w)) if (!['abil', 'types', 'extra'].includes(k)) say(`weaponAttack: "${k}" is not something a weaponAttack has`);
  if (w.abil !== 'spell') say('weaponAttack.abil is "spell" (the spellcasting ability)');
  if (w.types !== undefined && !(Array.isArray(w.types) && w.types.length >= 1 && w.types.length <= 14 && new Set(w.types).size === w.types.length && w.types.every((x) => DAMAGE_TYPES.includes(x)))) say('weaponAttack.types lists damage types, each once');
  const x = w.extra;
  if (x === undefined) return;
  if (!(x && typeof x === 'object' && !Array.isArray(x) && Object.keys(x).every((k) => ['type', 'dice'].includes(k)) && DAMAGE_TYPES.includes(x.type))) return say('weaponAttack.extra is { type: a damage type, dice: { byLevel: { level: dice } } }');
  const d = x.dice;
  if (!(d && typeof d === 'object' && !Array.isArray(d) && Object.keys(d).length === 1 && byKey(d.byLevel, (v) => isDice(v) && !/[+-]/.test(v) && /d/.test(v)))) say(`weaponAttack.extra.dice is { byLevel: { level: dice like 1d6 } }${diceWhy(d)}`);
}
// What an `eachTurn` may hold: what a spell does to the creature at the start of its turn (heal, Temporary Hit Points, damage, a save that may end the spell) and what it hands to the DM.
// What a drain heal may regain of the damage dealt: half (Vampiric Touch) or all of it.
export const DRAINS = [0.5, 1];
const EACH_TURN_KINDS = ['heal', 'tempHp', 'damage', 'save', 'endSpell', 'manual'];
// What a save inside an `eachTurn` may do in its branches: on a failure damage (Conjure Elemental's 4d8), a note or the end of the spell; on a success the end of the spell, a release or a note.
const EACH_TURN_BRANCH = { onFail: ['damage', 'endSpell', 'manual'], onSuccess: ['endSpell', 'release', 'manual'] };
// `arm`: a melee spell attack the spell gives its caster for as long as it lasts (Flame Blade).
function lintArm(a, say) {
  if (!a || typeof a !== 'object' || Array.isArray(a)) return say('`arm` is { damage, type, addMod?, time?, range? }');
  for (const k of Object.keys(a)) if (!['damage', 'type', 'addMod', 'time', 'range'].includes(k)) say(`arm: "${k}" is not something an arm has`);
  if (!(isDice(a.damage) && /^\d+d\d+$/.test(a.damage) && +a.damage.split('d')[0] <= 20)) say('arm.damage is dice like 3d6 (up to 20 of them)');
  if (!DAMAGE_TYPES.includes(a.type)) say(`arm.type is one of ${DAMAGE_TYPES.join(', ')}`);
  if (a.addMod !== undefined && a.addMod !== true) say('arm.addMod is true or left out');
  if (a.time !== undefined && !['action', 'bonus'].includes(a.time)) say('arm.time is "action" or "bonus"');
  if (a.range !== undefined && !(Number.isInteger(a.range) && a.range >= 5 && a.range <= 120 && a.range % 5 === 0)) say('arm.range is feet, 5 to 120, a multiple of 5');
}
// `of` on a drain heal or a `maxHp` step: a damage type of the closed list that some `damage` step before it in the same list has.
function lintOf(of, steps, stepAt, say, who) {
  if (of === undefined) return;
  if (!DAMAGE_TYPES.includes(of)) return say(`${who}'s \`of\` is a damage type: ${DAMAGE_TYPES.join(', ')}`);
  // The damage it counts is the last that landed before it: the run of `damage` steps nearest above it (they land together, effects.js), not any earlier one.
  const isDmg = (x) => x && typeof x === 'object' && 'damage' in x, last = steps.slice(0, stepAt).findLastIndex(isDmg), first = steps.slice(0, last + 1).findLastIndex((x) => !isDmg(x)) + 1;
  if (!steps.slice(first, last + 1).some((x) => x.type === of)) say(`${who}'s \`of: '${of}'\` needs a \`damage\` step of that type before it in the same list, among the damage steps nearest above it`);
}
function lintSteps(steps, say, seen = { manual: false }, under = false, inMonster = false, zoned = false) {
  if (!Array.isArray(steps) || !steps.length) { say(`effects must be a non-empty list${zoned ? `: with a \`zone\`, what the area does (its save, its damage) goes here, and \`zone.effects\` is left out` : ''}`); return seen; }
  { const p = rolledIn(steps); if (p) say(p); }
  for (const [stepAt, step] of steps.entries()) {
    const kinds = STEPS.filter((k) => k in step);
    if (kinds.length !== 1) { say(`each effect step needs exactly one of: ${STEPS.join(', ')} (found ${kinds.length ? kinds.join(' and ') : 'none'})`); continue; }
    const kind = kinds[0];
    lintWhen(step.when, say, true);
    // `failedBy: n` / `failedByLess: n` (#1605, docs/specs/rules-expansion.md, "Build notes: a save's margin"): a step directly in a save's `onFail` that runs only when the save was failed by at least `n` (the DC less the total), or by less than `n`.
    // Anywhere else there is no save whose margin it could ask about, so it is refused (a branch of a step in the `onFail` list belongs to that step, not to the save).
    for (const k of ['failedBy', 'failedByLess']) if (step[k] !== undefined && !(isInt(step[k]) && step[k] >= 1 && step[k] <= 10)) say(`\`${k}\` is a whole number of 1 to 10: how far, in points, the save missed its DC`);
    if ((step.failedBy !== undefined || step.failedByLess !== undefined) && !seen.failOk) say('`failedBy` and `failedByLess` go on a step directly in a save\'s `onFail` list: they ask how far that save missed its DC');
    if (isInt(step.failedBy) && isInt(step.failedByLess) && step.failedBy >= step.failedByLess) say('`failedBy` is less than `failedByLess` when both are given: no margin would pass otherwise');
    if (step.ifChoice !== undefined && !seen.choiceOk) say('`ifChoice` is for a step of a spell whose choice is of a curse, an affliction, a shape, a resize, a water effect, a condition or a calm');
    if (kind === 'attack') {
      if (!['melee', 'ranged'].includes(step.attack)) say('attack must be "melee" or "ranged"');
      if (!['weapon', 'spell'].includes(step.kind)) say('an attack step needs kind "weapon" or "spell"');
      if (step.kind === 'weapon' && !isInt(step.bonus)) say('a weapon attack needs a whole-number bonus');
      if (!step.onHit && !step.onMiss) say('an attack step needs onHit or onMiss');
      // `advantageIf: [tags]`: the attack roll has Advantage when every tag holds ("with Advantage if the target is Grappled by the
      // bugbear", docs/specs/grapple-shove.md, Decision 7). For a creature's action: a spell attack takes its Advantage from modifiers.
      if (step.advantageIf !== undefined) {
        if (!(Array.isArray(step.advantageIf) && step.advantageIf.length)) say('`advantageIf` lists situation tags'); else lintWhen(step.advantageIf, say);
        if (!inMonster) say('`advantageIf` on an attack is for a creature\'s action');
      }
      // `leap: feet` (#2295, Chromatic Orb): when two or more of the hit's damage dice match, the same attack is made at a different creature within that many feet of the target, at most as many times as the slot's level,
      // never twice at one creature (engine/hitspells.js `leap`; the caster's player is asked which). A spell attack of a spell, its `onHit` starting with damage.
      if (step.leap !== undefined && !(isInt(step.leap) && step.leap >= 5 && step.leap <= 60 && step.leap % 5 === 0 && step.kind === 'spell' && !inMonster && Array.isArray(step.onHit) && step.onHit[0] && 'damage' in step.onHit[0])) say('`leap` is feet from the target (a multiple of 5, from 5 to 60), on a spell attack of a spell whose `onHit` begins with damage');
    }
    if (kind === 'save') {
      if (!ABILITIES.includes(step.save)) say(`save uses unknown ability "${step.save}"`);
      if (!step.onFail && !step.onSuccess) say('a save step needs onFail or onSuccess');
      if (step.dc !== undefined && !(isInt(step.dc) && step.dc > 0)) say('a save step\'s dc is a whole number');
      // `around: feet` (docs/specs/rules-expansion.md, "Build notes: #1131", Ice Knife): the target and every creature within that many feet of it make the save. A spell's own top-level step, checked with the spell below.
      if (step.around !== undefined) {
        seen.around = (seen.around ?? 0) + 1;
        if (!seen.burstOk) say('`around` on a save step is for a spell aimed at one creature');
        else if (!(isInt(step.around) && step.around >= 5 && step.around <= 30 && step.around % 5 === 0)) say('`around` is feet from the target: a multiple of 5, from 5 to 30');
        if (!step.onFail) say('a save step with `around` needs `onFail`');
      }
      // `advantageIf: [tags]`: the target has Advantage on this save when every tag holds ("if you or your allies are fighting it").
      if (step.advantageIf !== undefined) { if (!(Array.isArray(step.advantageIf) && step.advantageIf.length)) say('`advantageIf` lists situation tags'); else lintWhen(step.advantageIf, say); }
      // `succeedIf: [tags]` (#2295, Enthrall): the target succeeds without rolling when every tag holds.
      if (step.succeedIf !== undefined) { if (!(Array.isArray(step.succeedIf) && step.succeedIf.length)) say('`succeedIf` lists situation tags'); else lintWhen(step.succeedIf, say); }
      // `types: { <creature type>: 'advantage' | 'disadvantage' | 'fail' | 'succeed' }` (docs/specs/rules-expansion.md, "Build notes: a save by creature type", #1072): how a target's creature type changes this save
      // (Shatter: a Construct has Disadvantage; Blight: a Plant automatically fails; Flesh to Stone: a Construct automatically succeeds).
      // `sleep: 'magic' | 'spell'` (#1617, docs/specs/rules-expansion.md, "Build notes: sleep"): the save is against magic that puts a creature to sleep. A modifier whose `scope` is `{ sleep: true }` (the Elf's Trance) holds on it; `'spell'` is
      // the Sleep spell's own, where a creature with Immunity to the Exhaustion condition (one that does not sleep) also succeeds automatically. Saves only; a step of a spell or a creature's action.
      if (step.sleep !== undefined && !SLEEPS.includes(step.sleep)) say(`\`sleep\` on a save is ${SLEEPS.map((x) => `"${x}"`).join(' or ')}`);
      if (step.types !== undefined) {
        const ty = step.types;
        if (!(ty && typeof ty === 'object' && !Array.isArray(ty) && Object.keys(ty).length >= 1)) say('`types` on a save is an object of creature types: `{ construct: "disadvantage" }`');
        else for (const [k, v] of Object.entries(ty)) {
          if (!CREATURE_TYPES.includes(k)) say(`\`types\` on a save names the unknown creature type "${k}"`);
          if (!SAVE_BY_TYPE.includes(v)) say(`\`types.${k}\` is ${SAVE_BY_TYPE.map((x) => `"${x}"`).join(', ')}`);
        }
      }
    }
    if (kind === 'damage') {
      if (!isDice(step.damage)) say(`damage "${step.damage}" is not dice like 2d6+3${diceWhy(step.damage)}`);
      if (!DAMAGE_TYPES.includes(step.type) && step.type !== 'chosen') say(`unknown damage type "${step.type}"`);
      // `times` of a step an object runs (a trap's trigger or use, #1523) may be dice instead: the darts of Poisoned Darts, "1d3 darts, each 1d6". It is rolled for each creature the steps reach, when that creature's damage is rolled (effects.js `rollDamage`: after its save, so a save that holds rolls none), #1577.
      if (step.times !== undefined && !((isInt(step.times) && step.times > 0) || (seen.objectOk && typeof step.times === 'string' && /^[1-9]\d*d[1-9]\d*$/.test(step.times) && step.times.split('d').reduce((n, d) => n * Number(d), 1) <= 10))) say(seen.objectOk ? '`times` must be a positive whole number, or plain dice (like 1d3) of at most 10 in all' : '`times` must be a positive whole number');
      // `explode: true` (#2195, Sorcerous Burst): each die that shows its highest number adds one more of the same size, which may do the same, up to as many as the caster's spellcasting ability modifier (effects.js `rollDamage`). Only a spell attack's `onHit`: its damage is rolled for one target, by a caster.
      if (step.explode !== undefined && !(step.explode === true && seen.spellHit && step.times === undefined && step.withHit === undefined)) say('`explode` is true, on a damage step in the `onHit` of a spell attack, with no `times` or `withHit`');
      // `withHit: true` (docs/specs/on-hit.md, Decision 2): rolled with the damage of the attack that was just hit, and doubled on a Critical Hit.
      if (step.withHit !== undefined) {
        if (step.withHit !== true) say('`withHit` is true or left out');
        else if (!seen.hitOk) say('`withHit` is for a damage step of a spell or a feature\'s action with `hit` (taken right after a hit)');
        if (step.times !== undefined || step.onZero !== undefined || step.onKill !== undefined || step.type === 'chosen') say('a `withHit` damage step has no `times`, `onZero`, `onKill` or chosen type: it is one more part of the attack\'s damage');
      }
    }
    // `heal: { drain: 0.5 | 1 }` (docs/specs/rules-expansion.md, "Healing from damage dealt"): not dice, but the actor regains that fraction of the damage the damage step before it dealt.
    if (kind === 'heal' && step.heal && typeof step.heal === 'object' && !Array.isArray(step.heal) && 'drain' in step.heal) {      // a heal amount written as an object (a die by level: Monk) is not a drain
      if (!(Object.keys(step.heal).every((k) => ['drain', 'of'].includes(k)) && DRAINS.includes(step.heal.drain))) say(`a drain heal is \`heal: { drain: ${DRAINS.join(' or ')}, of? }\`: the fraction of the damage dealt that the creature regains`);
      lintOf(step.heal.of, steps, stepAt, say, 'a drain heal');
      if (!steps.slice(0, stepAt).some((x) => x && typeof x === 'object' && 'damage' in x)) say('a drain heal comes after a `damage` step in the same list: it regains a part of the damage that step dealt');
      for (const k of ['addMod', 'atLeast']) if (step[k] !== undefined) say(`a drain heal has no \`${k}\`: it is no roll`);
    } else if (kind === 'heal' && !isDice(step.heal)) say(`heal "${step.heal}" is not dice like 2d8${diceWhy(step.heal)}`);
    // `maxHp: { drain: 1, of? }` (docs/specs/rules-expansion.md, "Healing from damage dealt", #1015): the target's Hit Point maximum goes down by the damage the damage step before it dealt.
    if (kind === 'maxHp') {
      const m = step.maxHp;
      if (!(m && typeof m === 'object' && !Array.isArray(m) && Object.keys(m).every((k) => ['drain', 'of'].includes(k)) && m.drain === 1)) say('`maxHp` is `{ drain: 1 }` or `{ drain: 1, of: <damage type> }`: the Hit Point maximum goes down by the damage taken');
      else {
        if (!steps.slice(0, stepAt).some((x) => x && typeof x === 'object' && 'damage' in x)) say('a `maxHp` step comes after a `damage` step in the same list: it lowers the maximum by the damage that step dealt');
        lintOf(m.of, steps, stepAt, say, 'a `maxHp` step');
      }
    }
    // `abilityDrop: { ability, dice }` (#1158, docs/specs/rules-expansion.md): the creature it works on loses `dice` from one ability score, and dies if that reaches 0 (the Shadow's Draining Swipe).
    if (kind === 'abilityDrop') {
      const a = step.abilityDrop;
      if (!(a && typeof a === 'object' && !Array.isArray(a) && Object.keys(a).every((k) => ['ability', 'dice'].includes(k)) && ABILITIES.includes(a.ability) && typeof a.dice === 'string' && /^[1-9]\d*d[1-9]\d*$/.test(a.dice) && +a.dice.split('d')[0] <= 10 && +a.dice.split('d')[1] <= 12)) say('`abilityDrop` is `{ ability: "str", dice: "1d4" }`: an ability and dice of one kind (up to 10 dice of up to 12 sides)');
    }
    if (kind === 'tempHp' && !isDice(step.tempHp)) say(`tempHp "${step.tempHp}" is not dice like 2d4+4${diceWhy(step.tempHp)}`);
    if ((kind === 'heal' || kind === 'tempHp') && step.addMod !== undefined && step.addMod !== true) say('`addMod` is true or left out');
    if ((kind === 'heal' || kind === 'tempHp') && step.atLeast !== undefined && !(isInt(step.atLeast) && step.atLeast > 0)) say('`atLeast` is the fewest Hit Points a heal (or Temporary Hit Points a tempHp step: Tireless) gives');
    if (kind === 'condition' && !CONDITIONS.includes(step.condition)) say(`unknown condition "${step.condition}"`);
    if (kind === 'condition') lintHold(step, say, inMonster);
    else for (const k of HOLD_KEYS) if (step[k] !== undefined && !(k === 'largest' && kind === 'move')) say(`\`${k}\` is for a condition step`);
    // `rest: 'short'` (#2295, Prayer of Healing): the heal also gives the benefits of a Short Rest, and works on a creature once between Long Rests.
    if (step.rest !== undefined && !(step.rest === 'short' && kind === 'heal' && !inMonster)) say('`rest` is "short", on a heal step of a spell');
    // `noStand: true` (#2295, Hideous Laughter: "it can't end the Prone condition on itself"): on a Prone step of a spell that lasts.
    if (step.noStand !== undefined && !(step.noStand === true && kind === 'condition' && !inMonster && seen.eachOk && step.condition === 'prone')) say('`noStand` is true, on a Prone condition step of a spell that lasts');
    // `noActions: true` (#2295, Stinking Cloud: "While Poisoned in this way, the creature can't take an action or a Bonus Action"): on a condition step of a spell that lasts which ends with the current turn.
    if (step.noActions !== undefined && !(step.noActions === true && kind === 'condition' && !inMonster && seen.eachOk && step.ends?.on === 'turnEnd' && step.ends?.of === 'current')) say('`noActions` is true, on a condition step of a spell that lasts with `ends: { on: "turnEnd", of: "current" }`');
    // `dominate: true` (#1697, docs/specs/companions.md, "Amendment: Dominate Beast, Dominate Person and Dominate Monster"): on the Charmed step of a spell that lasts (`ends` a repeated save when it is damaged, or any other ending), the creature that fails is bonded to the caster
    // for as long as that charm lasts, and obeys its commands (engine/companionsteps.js `dominate`, engine/companions.js `command`). Not for a creature's action: a monster's Dominate is the DM's.
    if (step.dominate !== undefined && !(step.dominate === true && kind === 'condition' && step.condition === 'charmed' && !inMonster && seen.eachOk && step.ends !== null && typeof step.ends === 'object' && !Array.isArray(step.ends) && step.whileCond === undefined && step.whileIn === undefined)) say('`dominate` is true, on the Charmed condition step of a spell that lasts, which has an `ends` (it is bonded to the caster while the charm lasts)');
    // `cureSave: 'con'` (#1197, Contagion, docs/specs/rules-expansion.md, "Build notes: #1197"): on a condition step of a spell that lasts, an effect that would end the condition (a `cure` step) first needs the creature to succeed on a saving throw
    // with that ability, against the spell's save DC as cast; on a failure it stays. The DM taking it off is not an effect. `whileCond: 'poisoned'`, on a modifier step of the same spell: the modifier is held only while the creature has that
    // condition (a condition step of the spell puts it on), and goes when it does.
    if (step.cureSave !== undefined && !(kind === 'condition' && ABILITIES.includes(step.cureSave) && !inMonster && step.condition !== 'exhaustion' && step.condition !== 'grappled' && step.whileIn === undefined)) say('`cureSave` is an ability, on a condition step of a spell (not Exhaustion, not Grappled, not with `whileIn`)');
    if (step.cureSave !== undefined && kind === 'condition' && !seen.eachOk) say('`cureSave` is for a condition step in a spell that lasts');
    // `whileCond` on a condition step too (#1557, docs/specs/rules-expansion.md, "Build notes: #1557"): Hypnotic Pattern's and Modify Memory's Incapacitated, held only while the creature is Charmed. It is no other condition than the step's own, and the step has no ending of its own
    // (the condition it follows decides), no `whileIn`, no hold and no `cureSave`. On an `eachTurn` step too (#1566: Ensnaring Strike's 1d6 "While Restrained", Eyebite's Panicked): the turn's steps are not laid when the creature does not have the condition, and stop when it ends.
    // In a creature's action (#1589, docs/specs/rules-expansion.md, "Build notes: a monster's condition held while another lasts"): a condition step only, after the step in the same action that puts the condition it names on, and that one has an ending the engine keeps (checked by `lintMonsterWhile`).
    // `ends: { on: "damaged" }` beside it, in a creature's action only (#1605: the Pseudodragon's and the Homunculus's Unconscious "which ends early if the target takes damage"): the step ends on its own with damage as well as with the condition it follows.
    const whileDamaged = inMonster && kind === 'condition' && step.ends !== null && typeof step.ends === 'object' && !Array.isArray(step.ends) && step.ends.on === 'damaged' && Object.keys(step.ends).every((k) => k === 'on' || k === 'shake');
    if (step.whileCond !== undefined && !((kind === 'modifier' || kind === 'eachTurn' || (kind === 'condition' && step.whileCond !== step.condition && step.whileIn === undefined && step.cureSave === undefined && HOLD_KEYS.every((k) => step[k] === undefined))) && CONDITIONS.includes(step.whileCond) && step.whileCond !== 'exhaustion' && step.whileCond !== 'grappled' && (!inMonster || kind === 'condition') && (step.ends === undefined || whileDamaged) && step.to === undefined)) say(`\`whileCond\` is a condition (not Exhaustion, not Grappled), on ${inMonster ? 'a condition step that is not that condition, of a creature\'s action' : 'a modifier step, an `eachTurn` step, or a condition step that is not that condition, of a spell'} with no \`ends\` (a creature's action may have \`ends: { on: "damaged" }\`, with \`shake: true\` if it has one, and nothing else), \`to\`, \`whileIn\`, \`cureSave\` or hold key`);
    if (kind === 'move' && step.largest !== undefined && !SIZES.includes(step.largest)) say(`\`largest\` is one of ${SIZES.join(', ')}`);
    // What ends a condition or a modifier on its own: a turn boundary of the target or the source
    // ("until the end of your next turn"), or a repeat save.
    if (kind === 'condition' || kind === 'modifier' || kind === 'confuse') {
      const ends = step.ends;
      if (ends !== undefined) {
        // `after: "1 minute"` (Divine Word, Sunburst): the condition of an instant spell times out. A condition step only, a duration of rounds, minutes, hours or days, alone or with a repeated save (`on: "save"`, whichever comes first);
        // in a spell that lasts, the spell's own length is the limit already, so `after` is for an instant spell, for a step a map object runs (the Poisoned Needle's hour, #1577), or for a step of a creature's action (the Pseudodragon's hour, #1610). docs/specs/rules-expansion.md, "Build notes: timed end of an instant spell's condition".
        if (ends?.after !== undefined) {
          if (kind !== 'condition') say('`ends.after` is for a condition step');
          else if (!(isDuration(ends.after) && /^\d/.test(ends.after))) say('`ends.after` is a timed duration such as "1 minute", "10 minutes" or "1 hour"');
          else if (!seen.instantOk && !seen.objectOk && !inMonster) say('`ends.after` is for a spell with duration "instant", a step of a map object or a creature\'s action: a spell that lasts times its conditions out already');
          else if (ends.on !== undefined && ends.on !== 'save' && ends.on !== 'damaged') say('`ends.after` stands alone or goes with `on: "save"` or `on: "damaged"` (the Incubus\'s Unconscious "for 1 hour, until it takes damage")');
        }
        if (!(ends?.on === undefined && ends?.after !== undefined) && !['turnStart', 'turnEnd', 'save', 'damaged', 'armour', 'acts'].includes(ends?.on)) say('`ends.on` must be turnStart, turnEnd, save, damaged, armour or acts');
        // `acts` (#1206, Invisibility): it ends when its creature makes an attack roll, deals damage or casts a spell (durations.js `endActs`, called where a Sanctuary ward ends). Only its own part ends, not the other targets' parts of the spell.
        if (ends?.on === 'acts' && !(kind === 'condition' && Object.keys(ends).length === 1 && seen.eachOk)) say('`ends: { on: "acts" }` is for a condition step in a spell that lasts, with nothing else in it: it ends when its creature makes an attack roll, deals damage or casts a spell');
        // `armour`: it ends when its creature dons armour (Mage Armor); only for a modifier.
        if (ends?.on === 'armour' && (kind !== 'modifier' || Object.keys(ends).length !== 1)) say('`ends: { on: "armour" }` is for a modifier step, with nothing else in it');
        // `at: 'damaged'`: the save is repeated whenever the creature takes damage (Dominate Monster).
        if (ends?.on === 'save' && !(ABILITIES.includes(ends.save) && ['turnStart', 'turnEnd', 'damaged', 'moved'].includes(ends.at))) say('a condition that ends on a save needs `save` (an ability) and `at` (turnStart, turnEnd, damaged or moved)');
        // `at: 'moved'` (Compulsion, #1685; docs/specs/rules-expansion.md, "Build notes: #1685"): the save is repeated after the creature has moved the way the caster directed (durations.js `movedSave`, engine/movement.js `compelled`). A condition step in a Concentration
        // spell whose later action is `again: { time: "bonus", direct: true }`, with nothing else in its ending.
        if (ends?.at === 'moved' && !(kind === 'condition' && ends.on === 'save' && Object.keys(ends).length === 3 && seen.orderOk === true)) say('`ends.at: "moved"` is `{ on: "save", save, at: "moved" }` on a condition step of a Concentration spell whose later action directs its targets (`again: { time: "bonus", direct: true }`)');
        // `tally: n` (Flesh to Stone, Contagion): the repeated save is counted. n successes end it; n failures stop the saves, and run `onFails` (condition steps) on the creature; `stays: true` leaves what `onFails` put on it
        // when the spell runs its whole time under Concentration. docs/specs/rules-expansion.md, "Build notes: #1081".
        if (ends?.tally !== undefined && !(kind === 'condition' && ends.on === 'save' && ['turnStart', 'turnEnd'].includes(ends.at) && Number.isInteger(ends.tally) && ends.tally >= 2 && ends.tally <= 5 && ends.orDamaged === undefined && seen.eachOk)) say('`ends.tally` is a whole number from 2 to 5, on a condition step in a spell that lasts that ends on a save at a turn boundary (`at`: turnStart or turnEnd), with no `orDamaged`');
        // `second: true` (#1615, docs/specs/rules-expansion.md, "Build notes: the second save of Sleep"): the ending at a turn's end (`on: "turnEnd"`) is a save repeated once, "at which point it repeats the save. Second Failure: ...".
        // The condition ends at that turn's end either way; `save` (an ability) is rolled against the spell's save DC or the entry's `ends.dc`, and on a failure `onFails` is laid on the creature as part of the same lasting effect
        // (durations.js `boundaryRun`, `ON.tallyFail`). The condition steps of `onFails` may carry an ending of their own (Sleep's Unconscious ends on damage and on a shake). `orDamaged` goes with it: damage in the meantime ends the
        // condition with no second save ("The spell ends on a target if it takes damage").
        if (ends?.second !== undefined && !(ends.second === true && kind === 'condition' && ends.on === 'turnEnd' && ABILITIES.includes(ends.save) && ends.at === undefined && ends.tally === undefined && ends.of === undefined && Array.isArray(ends.onFails))) say('`ends.second` is true, on a condition step that ends `on: "turnEnd"`, with `save` (an ability) and `onFails`, and no `at`, `of` or `tally`');
        if (ends?.onFails !== undefined) {
          const fails = Array.isArray(ends.onFails) ? ends.onFails : [], second = ends.second === true;
          const own = (x) => x && typeof x === 'object' && STEPS.find((k) => k in x) === 'condition' && x.when === undefined && x.whileCond === undefined;
          if (!((ends.tally !== undefined || second) && fails.length >= 1 && fails.length <= 2 && fails.every((x) => own(x) && (second ? Object.keys(x).every((k) => k === 'condition' || k === 'ends') && (x.ends === undefined || (typeof x.ends === 'object' && x.ends !== null && x.ends.second === undefined && x.ends.tally === undefined && x.ends.on !== 'turnStart' && x.ends.on !== 'save')) : x.ends === undefined && Object.keys(x).every((k) => k === 'condition'))))) say('`ends.onFails` goes with `tally` or `second`, and lists one or two condition steps (with `tally` nothing but the condition; with `second` an ending of its own is allowed, `on: "damaged"` or `after`): it is put on when the failures reach the tally, or when the second save fails');
          else lintSteps(fails, say, { manual: false, eachOk: true }, false, inMonster);
        }
        if (ends?.stays !== undefined && !(ends.stays === true && ends.onFails !== undefined && ends.tally !== undefined)) say('`ends.stays` is true, with `onFails` and `tally`');
        // `by: 'source'` on `damaged`: only damage from the source or its allies ends it (Charm Monster).
        if (ends?.by !== undefined && !(ends.by === 'source' && ends.on === 'damaged')) say('`ends.by` is "source", on an ending `on: "damaged"`');
        // `whole: true`: on damage, what ends this part ends the whole lasting effect (Animal Friendship); on a success on the repeated save at a turn boundary, it ends every part on that creature (Ray of Enfeeblement, Hideous Laughter, #2295: one save ends all of them).
        if (ends?.whole !== undefined && !(ends.whole === true && (ends.on === 'damaged' || (ends.on === 'save' && ['turnStart', 'turnEnd'].includes(ends.at) && ends.tally === undefined)))) say('`ends.whole` is true, on an ending `on: "damaged"`, or `on: "save"` at a turn boundary with no `tally`');
        // `damaged: 'advantage'` (#2295, Hideous Laughter): the save repeated at a turn boundary is made again, with Advantage, each time the creature takes damage.
        if (ends?.damaged !== undefined && !(ends.damaged === 'advantage' && ends.on === 'save' && ['turnStart', 'turnEnd'].includes(ends.at) && ends.tally === undefined)) say('`ends.damaged` is "advantage", on an ending `on: "save"` at a turn boundary with no `tally`');
        if (ends?.of !== undefined && !['target', 'source', 'caster', 'current'].includes(ends.of)) say('`ends.of` must be target, source, caster or current');
        // `of: 'current'` (#2295, Stinking Cloud: "until the end of the current turn"): the turn it was put on in, whosever that is; a condition step, `on: "turnEnd"`.
        if (ends?.of === 'current' && !(kind === 'condition' && ends.on === 'turnEnd' && Object.keys(ends).length === 2)) say('`ends: { on: "turnEnd", of: "current" }` is for a condition step, with nothing else in it');
        // `orDamaged: true`: it also ends when its creature takes any damage (Knock Out: a repeated save, or damage).
        if (ends?.orDamaged !== undefined && !(ends.orDamaged === true && (ends.on === 'save' || (ends.on === 'turnEnd' && ends.second === true)))) say('`ends.orDamaged` is true, on an ending on a save (or on a `second` save at the end of a turn)');
        // `shake: true` (#1612, docs/specs/rules-expansion.md, "Build notes: shaking a creature awake"): the part also ends when another creature within 5 feet takes an action to shake its creature awake (engine/features.js `use` with `shake`),
        // as it ends on damage. On a condition step that ends on damage (Hypnotic Pattern's Charmed, Eyebite's Unconscious, the Pseudodragon's) or at the end of its creature's turn (Sleep's Incapacitated: the spell ends on the target).
        if (ends?.shake !== undefined && !(ends.shake === true && kind === 'condition' && (ends.on === 'damaged' || ends.on === 'turnEnd'))) say('`ends.shake` is true, on a condition step whose ending is `on: "damaged"` or `on: "turnEnd"`');
        // `keeps: true` (Heat Metal, Eyebite): when this part ends, the spell it is part of goes on, though nothing is left on any creature. Only on a turn boundary or on damage.
        if (ends?.keeps !== undefined && !(ends.keeps === true && ['turnStart', 'turnEnd', 'damaged'].includes(ends.on))) say('`ends.keeps` is true, on an ending at a turn boundary (turnStart or turnEnd) or on damage (Eyebite\'s Asleep: the spell goes on after the creature wakes)');
      }
    }
    // `extraAction: [kinds]` (Haste): one to five of the kinds the extra action may take, each once, in a spell that lasts; no `when` (the spell's target is who gets it).
    if (kind === 'extraAction') {
      const ks = Array.isArray(step.extraAction) ? step.extraAction : [];
      if (!seen.eachOk) say('an `extraAction` step is for a spell that lasts: the extra action goes when the spell ends');
      if (!(ks.length >= 1 && ks.length <= EXTRA_ACTION_KINDS.length && new Set(ks).size === ks.length && ks.every((k) => EXTRA_ACTION_KINDS.includes(k)))) say(`\`extraAction\` lists each kind the extra action may take once, from: ${EXTRA_ACTION_KINDS.join(', ')}`);
      if (step.when !== undefined) say('an `extraAction` step has no `when`: the spell\'s target is the creature that gets it');
    }
    // `bonusAct: [kinds]` (Conjure Woodland Beings): one to three of the Bonus Actions a spell may lend, each once, in a spell that lasts; no `when` (the spell's target is who gets it).
    if (kind === 'bonusAct') {
      const ks = Array.isArray(step.bonusAct) ? step.bonusAct : [];
      if (!seen.eachOk) say('a `bonusAct` step is for a spell that lasts: the Bonus Action goes when the spell ends');
      if (!(ks.length >= 1 && new Set(ks).size === ks.length && ks.every((k) => BONUS_ACTS.includes(k)))) say(`\`bonusAct\` lists each Bonus Action once, from: ${BONUS_ACTS.join(', ')}`);
      if (step.when !== undefined) say('a `bonusAct` step has no `when`: the spell\'s target is the creature that gets it');
    }
    // `noCast: { save, every }` (Befuddlement): an ability for the repeated save and a whole number of days between saves; no `when` (the spell's target is the creature that is barred).
    if (kind === 'noCast') {
      const n = step.noCast;
      if (!(n && typeof n === 'object' && !Array.isArray(n) && Object.keys(n).every((k) => ['save', 'every'].includes(k)) && ABILITIES.includes(n.save) && Number.isInteger(n.every) && n.every >= 1 && n.every <= 365)) say('`noCast` is `{ save: <an ability>, every: <1 to 365 days> }`');
      if (step.when !== undefined) say('a `noCast` step has no `when`: the spell\'s target is the creature that is barred');
    }
    // `eachTurn: [steps]` (Heroism, Regenerate): heal, tempHp and manual steps only, a few of them, in a spell that lasts (checked with the spell); not inside one another.
    if (kind === 'eachTurn') {
      seen.eachTurn = true;
      const inner = Array.isArray(step.eachTurn) ? step.eachTurn : [];
      if (!seen.eachOk) say('an `eachTurn` step is for a spell that lasts: it needs a lasting effect to hang on');
      if (!(inner.length >= 1 && inner.length <= 4 && inner.every((x) => x && typeof x === 'object' && EACH_TURN_KINDS.includes(STEPS.find((k) => k in x))))) say(`\`eachTurn\` lists one to four steps, each one of: ${EACH_TURN_KINDS.join(', ')}`);
      // A save in the list decides one thing: whether the spell ends or the creature is released (or damage on a failure, or a note for the DM). Its branches hold those steps only.
      for (const x of inner) if (x && typeof x === 'object' && 'save' in x) for (const b of ['onFail', 'onSuccess']) if (x[b] !== undefined && !(Array.isArray(x[b]) && x[b].length >= 1 && x[b].length <= 2 && x[b].every((y) => y && typeof y === 'object' && EACH_TURN_BRANCH[b].includes(STEPS.find((k) => k in y))))) say(`a save inside \`eachTurn\` has \`${b}\` steps that are ${EACH_TURN_BRANCH[b].slice(0, -1).join(', ')} or manual only`);
      if (step.when !== undefined) say('an `eachTurn` step has no `when`: say it on the steps inside');
      // `atZero: true` (Aura of Life: "an ally with 0 Hit Points starts its turn in the aura"): the steps run only if the creature has 0 Hit Points (and is not dead) as its turn starts. The down are given their turn's steps first (engine/resolve.js).
      if (step.atZero !== undefined && step.atZero !== true) say('`atZero` is true or left out, on an `eachTurn` step: its steps run only on a creature with 0 Hit Points');
      // `allies: <feet>` (#1682, Aura of Life): the steps run on the caster and on every ally within that many feet of it as its turn starts, whoever the cast named; the spell's area is that Emanation (`lintInZone`).
      if (step.allies !== undefined && !(Number.isInteger(step.allies) && step.allies > 0 && step.whileCond === undefined)) say('`allies` is a number of feet, on an `eachTurn` step with no `whileCond`: the steps run on the caster and on every ally within that many feet of it as its turn starts');
    }
    // `afterEnd: [steps]` (Haste): condition and modifier steps with an ending at the end of the creature's turn, in a spell that lasts; not inside one another, and with no `when` of its own.
    if (kind === 'afterEnd') {
      const inner = Array.isArray(step.afterEnd) ? step.afterEnd : [];
      if (!seen.eachOk) say('an `afterEnd` step is for a spell that lasts: it runs when the lasting effect ends');
      if (!(inner.length >= 1 && inner.length <= 3 && inner.every((x) => x && typeof x === 'object' && ['condition', 'modifier'].includes(STEPS.find((k) => k in x)) && x.ends?.on === 'turnEnd' && Object.keys(x.ends).length === 1 && x.when === undefined))) say('`afterEnd` lists one to three `condition` or `modifier` steps, each with `ends: { on: "turnEnd" }` and no `when`: what lasts until the end of the creature\'s next turn');
      else lintSteps(inner, say, { manual: false, eachOk: true }, false, inMonster);
      if (step.when !== undefined) say('an `afterEnd` step has no `when`: the creature it works on is the spell\'s target');
    }
    if (kind === 'stabilize' && step.stabilize !== true) say('`stabilize` is true');
    if (kind === 'resize' && !(step.resize === 'larger' || step.resize === 'smaller')) say('`resize` is "larger" or "smaller"');
    if (kind === 'resize' && !seen.eachOk) say('a `resize` step is for a spell that lasts: the size goes back when it ends');
    if (kind === 'cut') { if (!seen.cutOk) say('a `cut` step is for a spell whose target is a wall (`target: { wall: {} }`)'); seen.cut = true; if (!(isInt(step.cut) && step.cut >= 5 && step.cut <= 10 && step.cut % 5 === 0)) say('`cut` is the feet of wall taken out: 5 or 10'); }
    if (kind === 'meld') { if (!seen.cutOk) say('a `meld` step is for a spell whose target is a wall (`target: { wall: {} }`)'); if (step.meld !== true) say('`meld` is true'); }
    if (kind === 'sense' && !(['traps', 'magic'].includes(step.sense) && isInt(step.feet) && step.feet > 0 && step.feet % 5 === 0)) say('`sense` is "traps" or "magic", with `feet`: a multiple of 5');
    // `command` (Command): one of the five words, or `chosen` (the spell's `choice: { of: 'command' }`).
    if (kind === 'command' && !seen.commandOk) say('a `command` step is for a spell: it is carried out on a creature\'s next turn');
    if (kind === 'command' && !(COMMANDS.includes(step.command) || step.command === 'chosen')) say(`\`command\` is one of ${COMMANDS.join(', ')} or "chosen"`);
    // `polymorph` (Polymorph): "chosen" (the spell's `choice: { of: 'beast' }`), in a spell that lasts: the form goes when the spell ends.
    if (kind === 'polymorph' && step.polymorph !== 'chosen') say('`polymorph` is "chosen" (the Beast the caster picks)');
    // Keys of a form wider than Polymorph's (Animal Shapes, Shapechange): `cr` a fixed Challenge Rating cap (a fraction of eighths); `types` the creature types it may be, `not` those it may not (a list of either, and with neither the form is a Beast);
    // `size` the largest size it may be; `keep` what the creature keeps of its own (`mental`: Intelligence, Wisdom and Charisma; `proficiencies`); `early: false` the form does not end when its Temporary Hit Points do.
    if (kind === 'polymorph') {
      if (step.cr !== undefined && !(typeof step.cr === 'number' && step.cr >= 0 && Number.isInteger(step.cr * 8))) say('`cr` is a Challenge Rating (a whole number, or a fraction of eighths)');
      for (const k of ['types', 'not']) if (step[k] !== undefined && !(Array.isArray(step[k]) && step[k].length >= 1 && new Set(step[k]).size === step[k].length && step[k].every((x) => CREATURE_TYPES.includes(x)))) say(`\`${k}\` lists creature types`);
      if (step.types !== undefined && step.not !== undefined) say('a `polymorph` step has `types` or `not`, not both');
      if (step.size !== undefined && !SIZES.includes(step.size)) say('`size` is a creature size');
      if (step.keep !== undefined && !(Array.isArray(step.keep) && step.keep.length >= 1 && new Set(step.keep).size === step.keep.length && step.keep.every((x) => ['mental', 'proficiencies', 'spellcasting'].includes(x)))) say('`keep` lists `mental`, `proficiencies` and `spellcasting`');
      if (step.early !== undefined && step.early !== false) say('`early` is false or left out');
    }
    if (kind === 'polymorph' && !seen.eachOk) say('a `polymorph` step is for a spell that lasts: the form goes when it ends');
    // `ward` (Sanctuary): an ability, in a spell that lasts: the lasting effect holds the ward, and it ends the effect.
    if (kind === 'ward') { if (!ABILITIES.includes(step.ward)) say('`ward` is an ability (the one the attacker saves with)'); if (!seen.eachOk) say('a `ward` step is for a spell that lasts: the ward goes when the spell ends'); }
    // `confuse` (Confusion): true, in a spell that lasts; its `ends` is a repeated save at the end of the creature's turn, as a condition's.
    if (kind === 'confuse') { if (step.confuse !== true) say('`confuse` is true'); if (!seen.eachOk) say('a `confuse` step is for a spell that lasts: the effect holds it'); if (step.ends !== undefined && !(step.ends?.on === 'save' && step.ends.at === 'turnEnd')) say('a `confuse` step ends on a save at the end of its creature\'s turn: `ends: { on: "save", save, at: "turnEnd" }`'); }
    if (kind === 'arm') { lintArm(step.arm, say); if (!seen.eachOk) say('an `arm` step is for a spell that lasts: the action it gives goes when the spell ends'); }
    if (kind === 'release') { if (step.release !== true) say('`release` is true'); if (!seen.inTurn) say('a `release` step goes inside an `eachTurn`: it lets go of the creature those steps belong to'); }
    if (kind === 'endSpell') { if (step.endSpell !== true) say('`endSpell` is true'); if (!seen.inTurn && !seen.saveWin) say('an `endSpell` step goes inside an `eachTurn` (it ends the lasting effect those steps belong to), or in the `onSuccess` of a save in a spell that lasts and is aimed at one creature or cast on a weapon hit ("a success ends the spell": in an area or many-target spell one success would end it for everyone)'); }
    // `revive: hitPoints` with `within`: the Hit Points it returns with, and how many minutes after its death it may be done (Revivify: 1 and 1).
    if (kind === 'revive') {
      if (!seen.reviveOk) say('a revive step is for a spell aimed at a dead creature');
      seen.revive = true;
      const cap = REVIVE_UNITS[step.unit ?? 'minute'];
      if (!((step.revive === 'max' || (isInt(step.revive) && step.revive >= 1 && step.revive <= 100)) && isInt(step.within) && cap !== undefined && step.within >= 1 && step.within <= cap)) say('a revive step is `revive` (the Hit Points it returns with, 1 to 100, or "max" for all of them) with `within` (how long after its death it may be done, 1 to 1440 minutes, 365 days or 500 years) and `unit` ("minute", the default, "day" or "year")');
    }
    // `dispel: level` with `dc`: a spell level from 0 to 9, and the DC to which a higher spell's level is added.
    if (kind === 'dispel' && step.zones === undefined && !(isInt(step.dispel) && step.dispel >= 0 && step.dispel <= 9 && isInt(step.dc) && step.dc >= 1 && step.dc <= 30)) say('a dispel step is `dispel` (the spell level up to which a spell ends outright, 0 to 9) with `dc` (what a higher spell\'s level is added to for the check, 1 to 30)');
    // `zones` (Daylight, Sunburst): the same step with no DC and no check: it ends the lasting spells of the ids it lists, of level `dispel` or lower (9 for any), whose area overlaps the spell's own area.
    if (kind === 'dispel' && step.zones !== undefined && !(isInt(step.dispel) && step.dispel >= 0 && step.dispel <= 9 && step.dc === undefined && Array.isArray(step.zones) && step.zones.length >= 1 && step.zones.length <= 10 && new Set(step.zones).size === step.zones.length && step.zones.every(isId))) say('a dispel step with `zones` is `dispel` (the spell level up to which the spells it lists end, 0 to 9), no `dc`, and `zones`: a list of one to ten different spell ids');
    // `light: { bright, dim }`: feet of Bright Light and then of Dim Light, multiples of 5 (as the DM's `setLight` takes them).
    if (kind === 'light') {
      const l = step.light, feet = (n) => isInt(n) && n >= 0 && n <= 600 && n % 5 === 0;
      if (!(l && typeof l === 'object' && !Array.isArray(l) && Object.keys(l).length === 2 && feet(l.bright) && feet(l.dim) && l.bright + l.dim > 0)) say('`light` is { bright, dim }: feet of Bright and Dim Light, multiples of 5');
      if (step.replaces !== undefined && step.replaces !== true) say('`replaces` is true or left out');
      // `object: true` (Light, #1536: "You touch one Large or smaller object"): the cast may name a map object the caster touches (`object`), and then that object sheds the light, not the caster.
      if (step.object !== undefined && step.object !== true) say('`object` on a light step is true or left out');
      // `anyObject: true` (#2295, Continual Flame: "an object that you touch"): the object may be of any size.
      if (step.anyObject !== undefined && !(step.anyObject === true && step.object === true)) say('`anyObject` is true, on a light step with `object: true`');
      // `to: "caster"` (Sunbeam: "a mote of brilliant radiance shines above you"; docs/specs/rules-expansion.md, "Build notes: aimed lights"): the caster carries the light, not each creature the spell works on. Laid once for the cast (effects.js
      // `begin`), so only a step of the spell's own list (not under a save, an attack or another step), in a spell that lasts, with no `ends`, `replaces` or `object` beside it.
      if (step.to !== undefined && !(step.to === 'caster' && seen.objectsOk === true && !seen.nested && seen.eachOk === true && step.ends === undefined && step.replaces === undefined && step.object === undefined && step.when === undefined)) say('a light step\'s `to` is "caster" or left out; "caster" is for a top-level step of a spell that lasts (not under a save or an attack), with no `ends`, `replaces`, `object` or `when`');
      // `ends: { on: "turnEnd" | "turnStart", of? }` (Starry Wisp: "until the end of your next turn"): the light keeps its own turn boundary, as a modifier's does (engine/rolls.js `shine`), so a cantrip that does not last can light a creature for a turn.
      if (step.ends !== undefined && !(step.ends && typeof step.ends === 'object' && !Array.isArray(step.ends) && Object.keys(step.ends).every((k) => k === 'on' || k === 'of') && (step.ends.on === 'turnEnd' || step.ends.on === 'turnStart') && (step.ends.of === undefined || ['target', 'source', 'caster'].includes(step.ends.of)) && step.object === undefined && step.replaces === undefined)) say('a light step\'s `ends` is `{ on: "turnEnd" | "turnStart", of? }` (target, source or caster), and goes with no `object` or `replaces`');
    } else if (step.replaces !== undefined) say('`replaces` is for a light step');
    // `water: { mode: 'flood', by? }` or `{ mode: 'part' }` (Control Water): in a spell that lasts and is aimed at an area; `by` is 5 to 20 feet, a multiple of 5 (default 20), and only a flood has one.
    if (kind === 'water') {
      const w = step.water;
      if (!(w && typeof w === 'object' && !Array.isArray(w) && Object.keys(w).every((k) => k === 'mode' || k === 'by' || k === 'size') && (w.mode === 'flood' || w.mode === 'part') && isInt(w.size) && w.size >= 5 && w.size <= 1000 && w.size % 5 === 0)) say('`water` is { mode: "flood", by?, size } or { mode: "part", size }, `size` the feet a side of the spell\'s cube (the engine does not know the spell\'s area when it runs the step)');
      else if (w.by !== undefined && !(w.mode === 'flood' && isInt(w.by) && w.by >= 5 && w.by <= 20 && w.by % 5 === 0)) say('`water.by` is the feet a flood raises the water, 5 to 20 in fives (a Part Water has none)');
      if (!seen.eachOk) say('a `water` step is for a spell that lasts: the water goes back when it ends');
      seen.water = true;
    }
    if (kind === 'overgrow') { if (step.overgrow !== true) say('`overgrow` is true'); seen.overgrow = true; }
    if (kind === 'objects') {
      if (!seen.objectsOk) say('an `objects` step is for a spell aimed at an area (not a zone\'s steps, an action\'s or a later action\'s)');
      if (!(step.objects && typeof step.objects === 'object' && !Array.isArray(step.objects) && Object.keys(step.objects).length === 1 && (step.objects.ignite === true || step.objects.damage === true || step.objects.disintegrate === true || (Number.isInteger(step.objects.push) && step.objects.push > 0 && step.objects.push % 5 === 0) || (step.objects.outline && typeof step.objects.outline === 'object' && !Array.isArray(step.objects.outline) && Object.keys(step.objects.outline).length === (step.objects.outline.colour === undefined ? 1 : 2) && (step.objects.outline.colour === undefined || step.objects.outline.colour === 'chosen') && Number.isInteger(step.objects.outline.dim) && step.objects.outline.dim > 0 && step.objects.outline.dim % 5 === 0)))) say('`objects` is { ignite: true }, { damage: true }, { disintegrate: true }, { push: <feet> } (a positive multiple of 5) or { outline: { dim: <feet>, colour?: "chosen" } } (a positive multiple of 5; `colour: "chosen"` takes the cast\'s choice of a colour), one op per step');
      if (step.objects?.damage === true) seen.objectsDamage = true;
      if (step.objects?.disintegrate === true) seen.objectsDisintegrate = true; else if (step.objects?.outline !== undefined) seen.objectsOutline = true; else seen.objects = true;
    }
    if (kind === 'banish') {
      if (step.banish !== true) say('`banish` is true');
      if (step.forever !== undefined && step.forever !== true) say('`forever` is true or left out');
      // The creature has left the game when a `forever` step has run, and the engine skips every step after it (effects.js). A list that goes on with a step that works on the creature (damage, a save, a heal) says something that never happens, so it is refused: only a condition, a kill or a manual step may follow (Divine Word puts the send first so the Hit Points rule for the other outsiders' conditions reads in order).
      if (step.forever === true) for (const later of steps.slice(stepAt + 1)) if (!later || typeof later !== 'object' || !['condition', 'kill', 'manual'].some((k) => k in later)) { say('a `banish` with `forever` is the last step of its list, or is followed only by `condition`, `kill` and `manual` steps: nothing else works on a creature that has left the game'); break; }
      if (step.forever === true && !(Array.isArray(step.home) && step.home.length >= 1)) say('a `banish` step with `forever` names the creature types it sends home (`home`): any other is not affected');
      if (!seen.eachOk && step.forever !== true) say('a `banish` step is for a spell that lasts: the creature comes back when the lasting effect ends (or it is `forever`, a send that never returns)');
      if (step.home !== undefined && !(Array.isArray(step.home) && step.home.length >= 1 && step.home.every((x) => CREATURE_TYPES.includes(x)) && new Set(step.home).size === step.home.length)) say('`home` lists the creature types that do not return when the spell lasts its full time, each once');
    }
    if (kind === 'levitate') { if (step.levitate !== true) say('`levitate` is true'); seen.levitate = true; }
    if (kind === 'upfall') { if (step.upfall !== true) say('`upfall` is true'); seen.upfall = true; }
    // `wall: { panels }` (Wall of Stone): in a spell that lasts, with a range; `panels` is how many panels the cast lays, 1 to 10.
    if (kind === 'wall') {
      const w = step.wall;
      if (!(w && typeof w === 'object' && !Array.isArray(w) && Object.keys(w).length === 1 && isInt(w.panels) && w.panels >= 1 && w.panels <= 10)) say('`wall` is { panels }, `panels` the most panels a cast lays, 1 to 10');
      if (!seen.eachOk) say('a `wall` step is for a spell that lasts: the wall goes when it ends');
      seen.wall = true;
    }
    // `glyph: 'rune'` (Glyph of Warding): see STEPS.
    if (kind === 'glyph') { if (step.glyph !== 'rune' && step.glyph !== 'symbol') say('`glyph` is "rune" or "symbol"'); if (!seen.eachOk) say('a `glyph` step is for a spell that lasts: the glyph goes when it ends'); seen.glyph = true; }
    // `portal: true` (Teleportation Circle): see STEPS.
    if (kind === 'lights') {
      const l = step.lights, five = (v) => isInt(v) && v > 0 && v <= 120 && v % 5 === 0;
      if (!(l && typeof l === 'object' && !Array.isArray(l) && Object.keys(l).length === 3 && isInt(l.count) && l.count >= 1 && l.count <= 8 && five(l.dim) && five(l.apart))) say('`lights` is { count: 1 to 8, dim: feet, apart: feet } (feet in multiples of 5)');
      if (!seen.lightsOk) say('a `lights` step is for a Concentration spell aimed at its caster, with a range in feet: the cast names the places');
    }
    if (kind === 'portal') { if (step.portal !== true) say('`portal` is true'); if (!seen.eachOk) say('a `portal` step is for a spell that lasts: the portal closes when it ends'); seen.portal = true; }
    if (kind === 'modifier') {
      lintModifier(step.modifier ?? {}, say, seen.rolledOk === true, true);
      if (seen.inAttack && isRolled(step.modifier?.value)) say(ROLLED_IN_ATTACK);
      if (step.to !== undefined && step.to !== 'caster') say('a modifier step\'s `to` is "caster" or left out');
      if (step.modifier?.against === 'target' && step.to !== 'caster') say('`against: "target"` is for a modifier put on the caster (`to: "caster"`)');
      if (step.modifier?.against === 'source' && step.to !== undefined) say('`against: "source"` is for a modifier put on the target: it holds against the caster');
      // `allies: <feet>` (#1682, Aura of Life): the modifier is put on the caster once and holds for the caster and every ally within that many feet of it; the spell's area is that Emanation (`lintInZone` checks the spell).
      if (step.allies !== undefined && !(Number.isInteger(step.allies) && step.allies > 0 && step.to === 'caster' && step.ends === undefined && step.whileCond === undefined && step.modifier?.inZone === undefined && step.modifier?.against === undefined && step.modifier?.uses === undefined)) say('`allies` is a number of feet, on a modifier step with `to: "caster"` and no `ends`, `whileCond`, `inZone`, `against` or `uses`: the caster and every ally within that many feet of it have the modifier');
    }
    if (kind === 'move') {
      // `move: "speed"` with `reaction: true` and `dir: "away"` (Dissonant Whispers): the target spends its Reaction to run up to its Speed away from the caster (engine/movement.js `forcedWalk`, docs/specs/rules-expansion.md, "Build notes: #1149").
      const run = step.move === 'speed' || step.reaction !== undefined;
      if (run) {
        if (!(step.move === 'speed' && step.reaction === true && step.dir === 'away' && step.largest === undefined)) say('`move: "speed"` goes with `reaction: true` and `dir: "away"`, and nothing else (no `largest`): the target spends its Reaction to run from the caster');
      } else if (!(isInt(step.move) && step.move > 0 && step.move % 5 === 0)) say('`move` must be a distance in feet, a multiple of 5');
      if (!['away', 'toward', 'chosen'].includes(step.dir)) say('a move step needs `dir`: away, toward or chosen (the space the cast names)');
    }
    // `imbue` (docs/specs/on-hit.md, Decision 8): one of its weapons changes for as long as the effect lasts.
    if (kind === 'imbue') lintImbue(step.imbue, say);
    // `weaponAttack` (stage O5): a spell's own step, run once for the creature the cast names; nothing branches from it but the Repelling Blast the engine adds.
    if (kind === 'weaponAttack') {
      lintWeaponAttack(step.weaponAttack, say);
      if (!seen.strikeOk) say('a `weaponAttack` step is for a cantrip with an instant duration, aimed at one creature (`target.creature`): it makes the attack with the weapon the cast names');
      if (step.when !== undefined || step.ends !== undefined || step.onHit !== undefined || step.onMiss !== undefined) say('a `weaponAttack` step has no `when`, `ends`, `onHit` or `onMiss`');
    }
    // `nextHit: { effects }` (Decision 7): in an item's use with a `duration`; its steps run on the creature the item's next hit lands on, as instant steps (a condition's `ends.after` is its timing), and are not another `nextHit`.
    if (kind === 'nextHit') {
      const n = step.nextHit;
      if (!(n && typeof n === 'object' && !Array.isArray(n) && Object.keys(n).length === 1 && Array.isArray(n.effects) && n.effects.length >= 1 && n.effects.length <= 4)) say('`nextHit` is { effects: [one to four steps] }');
      else {
        if (!seen.nextOk) say('a `nextHit` step is for an item\'s use with a `duration`: it is armed for the next hit with the item, and ends with the duration');
        if (n.effects.some((x) => x && typeof x === 'object' && ('nextHit' in x || 'imbue' in x))) say('a `nextHit` step\'s effects are not another `nextHit` or an `imbue`');
        lintSteps(n.effects, say, { manual: false, instantOk: true });
      }
      if (step.when !== undefined || step.ends !== undefined) say('a `nextHit` step has no `when` or `ends`: it is the item\'s use that has the duration');
    }
    // `grant: { item, count }`: an item id of the pack, and how many (1 to 20). The id is read against the pack where the engine runs it (it hands the step to the DM if the table has no such item).
    if (kind === 'grant') {
      const g = step.grant;
      if (!(g && typeof g === 'object' && !Array.isArray(g) && Object.keys(g).every((k) => ['item', 'count'].includes(k)) && typeof g.item === 'string' && ID.test(g.item) && isInt(g.count) && g.count >= 1 && g.count <= 20)) say('`grant` is { item, count }: an item id, and 1 to 20 of them');
      if (!seen.eachOk) say('a `grant` step is for a spell that lasts: what it gives goes when the spell ends');
    }
    if (kind === 'fall' && !(step.fall === 'surface' || (isInt(step.fall) && step.fall > 0))) say('`fall` must be a number of feet or "surface"');
    if (kind === 'set') {
      if (!ID.test(step.set ?? '')) say('`set` must name a state');
      if (step.of !== undefined && !['self', 'link'].includes(step.of)) say('`of` must be self or link');
      // `from`: the step works only on an object in that state (Knock sets a locked one to closed and leaves an open door alone).
      if (step.from !== undefined && !ID.test(step.from)) say('`from` must name a state');
    }
    if (kind === 'reveal' && !['self', 'link', 'target'].includes(step.reveal)) say('`reveal` must be self, link or target');
    // `counter: "spell"`: the spell that set this reaction off fails (Counterspell; only in a spell
    // whose reaction is `cast`).
    if (kind === 'counter') { seen.counter = true; if (step.counter !== 'spell') say('`counter` must be "spell"'); }
    // `named: true` (Calm Emotions): the line is about the one creature the step runs on. It is said for each such creature, with the creature's name before it, and to the DM alone (it may name a creature the
    // party does not know of); with no creature to run on it is said as any other line. docs/specs/rules-expansion.md, "Build notes: Calm Emotions".
    if (kind === 'manual') { seen.manual = true; if (!isText(step.manual)) say('a manual step needs text saying what the DM applies'); if (step.named !== undefined && step.named !== true) say('`named` on a manual step is true: the line is said to the DM for each creature the step runs on, with the creature\'s name before it'); }
    // `teleport: feet`: the creature it works on (the caster: only a spell aimed at its caster may
    // have one) goes to the place the caster names within that many feet; `see: true`, a place it
    // can see; `blocked`: steps run on it instead if that place turns out occupied.
    if (kind === 'teleport') {
      seen.teleport = true;
      // `"sanctuary"` (Word of Recall, #2207): to the place of the world the caster made its sanctuary by an earlier casting there, or the DM set (engine/teleports.js); it takes a `bring` and nothing else.
      const home = step.teleport === 'sanctuary';
      if (!home && !(isInt(step.teleport) && step.teleport > 0 && step.teleport % 5 === 0)) say('`teleport` must be a distance in feet, a multiple of 5, or "sanctuary"');
      if (home) for (const k of ['see', 'blocked', 'familiarity', 'node']) if (step[k] !== undefined) say(`a teleport to the "sanctuary" has no \`${k}\``);
      // `node: true` (Teleport, #2207): the cast may name a place of the world's atlas instead of a space on the map (`node`, with an `entry` or a `pin` of it), and the familiarity is then the table's to say.
      if (step.node !== undefined && !(step.node === true && step.familiarity === 'chosen')) say('`node` is true, and is for a teleport step with a `familiarity`');
      if (step.see !== undefined && step.see !== true) say('`see` is true or left out');
      // `familiarity: 'chosen'` (Teleport): the engine rolls the SRD's Teleportation Outcome table for the familiarity the caster chose (`choice: { of: 'familiarity' }`), which docs/specs/rules-expansion.md, "Build notes: wave 4 part 4", describes.
      if (step.familiarity !== undefined && step.familiarity !== 'chosen') say('`familiarity` is "chosen" or left out');
    }
    // `bring: { count, within, size? }` (Dimension Door, Teleport): up to `count` willing creatures within `within` feet of the caster, named in the cast's `targets`, go too and arrive in the nearest spaces around the
    // destination, no further from it than `within` feet; `size` (a size, or "caster" for its own) is the largest that may come. Each takes the step's `blocked` steps and shares its Teleportation Outcome. (docs/specs/rules-expansion.md, "Build notes: #1083".)
    if (kind === 'teleport' && step.bring !== undefined) {
      const w = step.bring;
      if (!(w && typeof w === 'object' && !Array.isArray(w) && Object.keys(w).every((k) => k === 'count' || k === 'within' || k === 'size') && isInt(w.count) && w.count >= 1 && isInt(w.within) && w.within >= 5 && w.within % 5 === 0)) say('`bring` is { count, within, size? }: how many creatures come, and within how many feet (a multiple of 5) of the caster and of the destination');
      else if (w.size !== undefined && !(w.size === 'caster' || SIZES.includes(w.size))) say('`bring.size` is a creature size, or "caster" for the caster\'s own');
    }
    if (step.familiarity !== undefined && kind !== 'teleport') say('`familiarity` is for a teleport step');
    if (step.blocked !== undefined && kind !== 'teleport') say('`blocked` is for a teleport step');
    // `summon`: the caster makes creatures in unoccupied spaces it names, bound to it (docs/specs/companions.md,
    // Decision 2). What it names is checked against the pack in lintPack; its place in a spell in lintSpell.
    if (kind === 'summon') { (seen.summons ??= []).push(step); lintSummonStep(step, say); }
    if (step.plus !== undefined) say('`plus` (an amount added to dice) is for a summon block');
    // `cure: [conditions]`: the conditions end on the creature it works on (Heal); "chosen" is one
    // the caster picks from the spell's `choice: { of: 'condition', from }` (Lesser Restoration).
    // Exhaustion is not ended whole this way: `exhaustionLevel` lowers it by one level (Greater Restoration), and `curse` ends the lasting curses on the creature (CURE_WORDS).
    if (kind === 'cure' && !(Array.isArray(step.cure) && step.cure.length && new Set(step.cure).size === step.cure.length && step.cure.every((c) => c === 'chosen' || CURE_WORDS.includes(c) || (CONDITIONS.includes(c) && c !== 'exhaustion')))) say('`cure` lists conditions (not exhaustion), "exhaustionLevel", "curse", "curses", "outsiderEnchantments", "abilityScore", "maxLost", "noCast" or "chosen"');
    for (const b of ['onZero', 'onKill']) if (step[b] !== undefined && kind !== 'damage') say(`\`${b}\` is for a damage step`);
    // `kill: true`: the creature dies, a character at 0 Hit Points too; `remains`: what is left of
    // the body. Both only under a damage step's onZero or onKill, where the damage brought it there.
    // A `kill` may also stand on a Hit Points tag of its own (#907: Power Word Kill, Divine Word): the target's Hit Points are what decide that it dies.
    const hpGated = kind === 'kill' && Array.isArray(step.when) && step.when.some((t) => typeof t === 'string' && HP_TAG.test(t));
    if ((kind === 'kill' || kind === 'remains') && !under && !hpGated) say(`a \`${kind}\` step goes under a damage step's onZero or onKill, or has a Hit Points tag in its \`when\``);
    if (kind === 'kill' && step.kill !== true) say('`kill` is true');
    // `endConcentration: true`: the creature loses Concentration on whatever it holds (Sleet Storm).
    if (kind === 'endConcentration' && step.endConcentration !== true) say('`endConcentration` is true');
    if (kind === 'remains' && !REMAINS.includes(step.remains)) say(`\`remains\` is one of ${REMAINS.join(', ')}`);
    const was = seen.inAttack;
    if (kind === 'attack') seen.inAttack = true;
    const wasTurn = seen.inTurn;
    const wasWin = seen.saveWin;
    for (const branch of BRANCHES) if (step[branch]) {
      if (branch === 'eachTurn') seen.inTurn = true;
      // A success of a save in a spell that lasts may end it (`endSpell`): the cast's own save, not a repeated one (that is in an `eachTurn`).
      seen.saveWin = branch === 'onSuccess' && kind === 'save' && seen.eachOk && seen.winOk ? true : (branch === 'eachTurn' ? false : wasWin);
      const wasFail = seen.failOk;
      seen.failOk = kind === 'save' && branch === 'onFail';
      const wasNested = seen.nested;
      const wasHit = seen.spellHit;
      seen.spellHit = kind === 'attack' && step.kind === 'spell' && branch === 'onHit';
      seen.nested = true;      // a step under another is not one of the spell's own list (a `light` step with `to: "caster"` is laid once for the cast, from that list alone)
      lintSteps(step[branch], say, seen, under || branch === 'onZero' || branch === 'onKill', inMonster); seen.inTurn = wasTurn; seen.saveWin = wasWin; seen.failOk = wasFail; seen.nested = wasNested; seen.spellHit = wasHit;
    }
    seen.inAttack = was;
  }
  return seen;
}
// ---------- the summon step and summon blocks (docs/specs/companions.md, Decisions 1, 2 and 5) ----------
// What a bond made by a spell may say. The lists are Decision 1's (engine/companions.js keeps the same; a test
// holds them equal). Not yet run by the engine, so refused here rather than kept and not played: a turn of
// riding (C6). A turn of none (C10, #933) runs since the Unseen Servant. One per master (`one`) runs since C5c: `reform`, a new casting gives the one
// the master has a new form (Find Familiar), or `replace`, the new one replaces it (Find Steed). Commands with their range and corpses run since C5b
// (#340): `on: 'corpse'` (Decision 7) with `reassert`, the most creatures a casting takes back under control
// (Animate Dead's "up to four", two more per slot level; the C5b amendment), and a bond's `orders: 'command'`
// with its command `range` in feet.
export const SUMMON_KINDS = ['familiar', 'steed', 'summon', 'undead', 'object', 'servant', 'pet'];
export const SUMMON_TURNS = ['own', 'after', 'none'];
export const SUMMON_ENDS = ['masterDies', 'longRest'];
const SUMMON_STEP_KEYS = ['summon', 'forms', 'types', 'variants', 'count', 'reassert', 'on', 'over', 'one', 'bond'];
// One per master (C5c): a new casting while the master has one of this spell's creatures of the step's kind.
export const SUMMON_ONE = ['reform', 'replace'];
const SUMMON_BOND_KEYS = ['kind', 'turn', 'orders', 'range', 'at0', 'ends', 'leash', 'noAttack', 'mount', 'first', 'cost', 'thing', 'teleport'];
const SUMMON_LATER = { mount: 'a controlled mount is said in its `bond` (`mount: "controlled"`)' };
// A summon amount of creatures: a whole number from 1 to SUMMON_MOST, or { slot, base?, above? } (checked at every level in lintSpell).
const okCount = (c) => (isInt(c) && c >= 1 && c <= SUMMON_MOST)
  || (!!c && typeof c === 'object' && !Array.isArray(c) && isInt(c.slot) && c.slot > 0 && Object.keys(c).every((k) => ['slot', 'base', 'above'].includes(k))
    && (c.base === undefined || isInt(c.base)) && (c.above === undefined || isInt(c.above)));
// The most creatures one casting makes (the cap of a master's companions, owner's question 7).
export const SUMMON_MOST = 30;
function lintSummonStep(st, say) {
  for (const k of Object.keys(st)) if (!SUMMON_STEP_KEYS.includes(k)) say(SUMMON_LATER[k] ? `a summon step: ${SUMMON_LATER[k]}` : `a summon step has no "${k}"`);
  if (st.forms !== undefined) {
    if (st.summon !== 'form') say('a summon step with `forms` says `summon: "form"`: the caster picks one');
    const f = st.forms;
    const list = Array.isArray(f) && f.length > 0 && f.length <= 40 && f.every((x) => ID.test(x ?? '')) && new Set(f).size === f.length;
    const filter = !!f && !Array.isArray(f) && typeof f === 'object' && Object.keys(f).length === 2 && CREATURE_TYPES.includes(f.type) && typeof f.cr === 'number' && f.cr >= 0;
    if (!list && !filter) say('`forms` lists pack monsters, or is { type, cr }');
  } else if (!ID.test(st.summon ?? '') || st.summon === 'form') say('`summon` names a summon block or a pack monster');
  if (st.types !== undefined && !(allOf(CREATURE_TYPES)(st.types) && st.types.length >= 1 && new Set(st.types).size === st.types.length)) say('`types` lists creature types the caster picks from');
  if (st.variants !== undefined && !(Array.isArray(st.variants) && st.variants.length >= 2 && st.variants.every((x) => ID.test(x ?? '')) && new Set(st.variants).size === st.variants.length)) say('`variants` lists the choices the caster picks from');
  if (st.on !== undefined && !['space', 'corpse'].includes(st.on)) say('`on` is "space" or "corpse"');
  if (st.count !== undefined) {
    if (st.on === undefined) say('`count` goes with `on`');
    if (!okCount(st.count)) say(`\`count\` is a whole number from 1 to ${SUMMON_MOST}, or { slot, base?, above? }`);
  }
  // On corpses (Decision 7): the caster names dead Medium or Small Humanoids, each made into the one creature the step
  // names, or its own creatures of this spell to take back under control (`reassert`, as many as `count` if left out).
  // Nothing to pick but the corpses: no forms, variants, types or `over`. The bond takes commands with a range.
  if (st.reassert !== undefined) {
    if (st.on !== 'corpse') say('`reassert` is for a summon step on corpses');
    if (!okCount(st.reassert)) say(`\`reassert\` is a whole number from 1 to ${SUMMON_MOST}, or { slot, base?, above? }`);
  }
  if (st.on === 'corpse') {
    for (const k of ['forms', 'types', 'variants', 'over']) if (st[k] !== undefined) say(`a summon step on corpses has no \`${k}\`: the caster names the corpses only`);
    if (st.bond && typeof st.bond === 'object' && st.bond.orders !== 'command') say('a summon step on corpses makes creatures that take commands (`orders: "command"`)');
  }
  // One per master (C5c): the step makes one creature in a space, and a new casting reforms (`reform`: the one the master
  // has takes the form picked, so the step picks forms) or replaces (`replace`) the one it has.
  if (st.one !== undefined) {
    if (!SUMMON_ONE.includes(st.one)) say(`\`one\` is ${SUMMON_ONE.join(' or ')}`);
    if (st.on === 'corpse') say('a summon step on corpses has no `one`: the caster names the corpses');
    else if (st.count !== undefined && st.count !== 1) say('a summon step with `one` makes one creature');
    if (st.one === 'reform' && st.forms === undefined) say('`one: "reform"` gives the creature a new form: the step lists `forms`');
  }
  // `over`: fields replaced on the made creature. Only its speeds so far (Phantom Steed's Speed 100).
  if (st.over !== undefined && !(st.over && typeof st.over === 'object' && Object.keys(st.over).length === 1 && st.over.speed
    && Object.keys(st.over.speed).length && Object.entries(st.over.speed).every(([m, v]) => MOVE_MODES.includes(m) && isInt(v) && v >= 0 && v % 5 === 0))) say('`over` replaces { speed: { walk, fly, ... } } on the made creature, in feet');
  const b = st.bond;
  if (!b || typeof b !== 'object' || Array.isArray(b)) return say('a summon step needs `bond`: { kind, turn, orders?, range?, at0, ends?, leash?, noAttack? }');
  for (const k of Object.keys(b)) if (!SUMMON_BOND_KEYS.includes(k)) say(SUMMON_LATER[k] ? `a summon bond: ${SUMMON_LATER[k]}` : `a summon bond has no "${k}"`);
  if (!SUMMON_KINDS.includes(b.kind)) say(`a summon bond's kind is one of ${SUMMON_KINDS.join(', ')}`);
  if (!SUMMON_TURNS.includes(b.turn)) say(`a summon bond's turn is one of ${SUMMON_TURNS.join(', ')}`);
  // A creature with no turn of its own (C10, #933) moves only when its master commands it.
  if (b.turn === 'none' && b.orders !== 'command') say('a summon bond with `turn: "none"` moves only by its master\'s command: `orders: "command"`');
  if (b.orders !== undefined && !['free', 'command'].includes(b.orders)) say('a summon bond\'s orders are "free" or "command"');
  // A command reaches so many feet from the master (60 for Animate Dead, 120 for Create Undead): given with commands, and only then.
  if (b.orders === 'command' && !(isInt(b.range) && b.range > 0 && b.range % 5 === 0 && b.range <= 5280)) say('a summon bond that takes commands says how far they reach: `range` in feet, a multiple of 5');
  if (b.orders !== 'command' && b.range !== undefined) say('a summon bond\'s `range` is for one that takes commands (`orders: "command"`)');
  if (!['vanish', 'dies'].includes(b.at0)) say('a summon bond says what 0 Hit Points does: `at0` vanish or dies');
  if (b.ends !== undefined && !(allOf(SUMMON_ENDS)(b.ends) && b.ends.length && new Set(b.ends).size === b.ends.length)) say(`a summon bond's \`ends\` lists ${SUMMON_ENDS.join(', ')}`);
  if (b.leash !== undefined && !(isInt(b.leash) && b.leash > 0 && b.leash % 5 === 0 && b.leash <= 5280)) say('a summon bond\'s `leash` is feet, a multiple of 5');
  if (b.noAttack !== undefined && b.noAttack !== true) say('`noAttack` is true or left out');
  // `cost: 'magic'` (the Mage Hand): each command costs a Magic action, not a Bonus Action. `thing: true`: it is not a creature (nothing aims at it, catches it in an area or is blocked
  // by it): a creature with no turn (C10).
  if (b.cost !== undefined && !(b.cost === 'magic' && b.orders === 'command')) say('a summon bond\'s `cost` is "magic", for one that takes commands (`orders: "command"`)');
  if (b.thing !== undefined && !(b.thing === true && b.turn === 'none')) say('a summon bond\'s `thing` is true, for one with no turn of its own (`turn: "none"`)');
  // `first: 'commanded'` (Spiritual Weapon: "you can immediately make one melee spell attack"): cast in a fight, the creature's first turn is already commanded, so its master's player plays it straight after the cast, without a Bonus Action more.
  if (b.first !== undefined && !(b.first === 'commanded' && b.orders === 'command')) say('a summon bond\'s `first` is "commanded", for one that takes commands (`orders: "command"`)');
  // `teleport: N` (Conjure Fey: "teleport the spirit to an unoccupied space you can see within 30 feet of the space it left"): a command may name a space (`command`'s `to`) up to N feet from the creature, which it is teleported to as part of the command. For a creature with a turn that takes commands.
  if (b.teleport !== undefined && !(isInt(b.teleport) && b.teleport >= 5 && b.teleport <= 60 && b.teleport % 5 === 0 && b.orders === 'command' && b.turn !== 'none')) say('a summon bond\'s `teleport` is feet, a multiple of 5 from 5 to 60, for a creature that takes commands (`orders: "command"`) and has a turn');
  // `mount: 'controlled'`: the creature serves its master as a controlled mount (Find Steed: "it functions as a controlled
  // mount while you ride it"; docs/specs/companions.md, Decision 8, stage C6b). Free orders only: one that takes commands
  // is never a controlled mount (C6a, fix round 1, M3).
  if (b.mount !== undefined && b.mount !== 'controlled') say('a summon bond\'s `mount` is "controlled", or left out');
  if (b.mount !== undefined && b.orders === 'command') say('a summon bond that takes commands is never a controlled mount');
}

// A summon block: the monster format with summon amounts (summons.js). Baked at every spell level it can be
// cast at, with each variant and type, every result must pass the monster linter (cr null, XP 0). Class
// amounts ({ column }, { mod }, ...) are refused here, as summon amounts are in monsters.
const CLASS_AMOUNT_KEYS = ['column', 'mod', 'perLevel', 'byLevel', 'prof', 'die'];
const DUMMY_CASTER = { attack: 7, dc: 15, pb: 3, mod: 4 };
function walkValues(v, visit, path = '') {
  visit(v, path);
  if (Array.isArray(v)) v.forEach((x, i) => walkValues(x, visit, `${path}[${i}]`));
  else if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) walkValues(x, visit, `${path}.${k}`);
}
function lintSummonBlock(e, say) {
  const fn = findFunction(e);
  if (fn) return say(`contains a function at ${fn}; content is data only`);
  if (!ID.test(e.id ?? '')) say(`id "${e.id}" must be kebab-case`);
  if (!(isInt(e.level) && e.level >= 0 && e.level <= 9)) say('`level` is the lowest spell level the block is cast at, 0 (a cantrip) to 9');
  for (const k of ['variants', 'types']) if (e[k] !== undefined && !(Array.isArray(e[k]) && e[k].length >= 2 && e[k].every((x) => ID.test(x ?? '')) && new Set(e[k]).size === e[k].length)) say(`\`${k}\` lists the choices the block reads`);
  if (e.types !== undefined && !allOf(CREATURE_TYPES)(e.types)) say('`types` lists creature types');
  if (e.cr !== undefined || e.xp !== undefined) say('a summon block has no cr or xp of its own: baked, it is CR none, XP 0');
  walkValues(e, (v, path) => {
    if (!v || typeof v !== 'object' || Array.isArray(v)) return;
    if (Object.keys(v).length && Object.keys(v).every((k) => CLASS_AMOUNT_KEYS.includes(k) || k === 'min')) say(`${path}: class amounts are for class features, not summon blocks`);
    if (isByAmount(v)) {
      const of = v.by === 'variant' ? e.variants : v.by === 'type' ? e.types : null;
      if (!of) say(`${path}: a summon amount by ${v.by} needs the block's ${v.by === 'type' ? 'types' : 'variants'}`);
      else for (const k of Object.keys(v)) if (k !== 'by' && !of.includes(k)) say(`${path}: "${k}" is not one of the block's ${v.by === 'type' ? 'types' : 'variants'}`);
    }
    if (isCasterAmount(v) && !CASTER_AMOUNTS.includes(v.caster)) say(`${path}: a caster amount is one of ${CASTER_AMOUNTS.join(', ')}`);
    if (v.only !== undefined) {
      const o = v.only;
      if (!o || typeof o !== 'object' || !Object.keys(o).length || !Object.keys(o).every((k) => ['variant', 'type', 'slot'].includes(k))) say(`${path}: \`only\` is { variant?, type?, slot? }`);
      else {
        if (o.variant !== undefined && !(Array.isArray(o.variant) && o.variant.length && o.variant.every((x) => (e.variants ?? []).includes(x)))) say(`${path}: \`only.variant\` lists the block's variants`);
        if (o.type !== undefined && !(Array.isArray(o.type) && o.type.length && o.type.every((x) => (e.types ?? []).includes(x)))) say(`${path}: \`only.type\` lists the block's types`);
        if (o.slot !== undefined && !(isInt(o.slot) && o.slot >= 1 && o.slot <= 9)) say(`${path}: \`only.slot\` is a spell level`);
      }
    }
  });
  if ((e.traits ?? []).some((t) => t.modifiers?.length || t.reaction)) say('a summon block\'s traits are text for now: the engine reads trait modifiers and reactions from pack monsters only');
  if (!(e.variants?.length || e.types?.length || e.level)) return;
  for (const c of castings(e)) {
    const label = `baked at level ${c.slot}${c.variant ? `, ${c.variant}` : ''}${c.type ? `, ${c.type}` : ''}`;
    let t;
    try { t = bake(e, { ...c, caster: DUMMY_CASTER }); } catch (err) { say(`${label}: ${err.message}`); continue; }
    lintMonster(t, (m) => say(`${label}: ${m}`), true);
  }
}
// The template a summon block bakes to, linted as a monster (its cr is null).
export function lintBaked(t) { const out = []; lintMonster(t, (m) => out.push(m), true); return out; }
// Summon amounts and `only` are for summon blocks: a monster (or a baked template) holds plain numbers.
function lintNoSummonAmounts(e, say) {
  walkValues(e, (v, path) => {
    if (!v || typeof v !== 'object' || Array.isArray(v)) return;
    if (isAmount(v)) say(`${path}: summon amounts are for summon blocks`);
    else if (v.only !== undefined) say(`${path}: \`only\` is for summon blocks`);
  });
}

function lintTarget(target, say, nearOk = false, typesOk = false, dispelOk = false) {
  if (!target || typeof target !== 'object') return say('needs a target');
  const kinds = ['self', 'creature', 'area', 'object', 'wall'].filter((k) => k in target);
  // Dispel Magic and Disintegrate alone may name a creature or a map object (a glyph the party has found; a nonmagical object): `{ creature, object: {} }`, the cast naming one of the two.
  if (kinds.length !== 1 && !(dispelOk && kinds.length === 2 && 'creature' in target && 'object' in target)) return say('target needs exactly one of self, creature, area, object, wall');
  // `object: {}` (Knock; docs/specs/rules-expansion.md, "Build notes: wave 4 part 6"): a map object the caster sees within the spell's range, named in the cast (`object`). A spell only, with a `set` step that says `from`.
  if (target.object !== undefined && !(typesOk && isObj(target.object) && !Object.keys(target.object).length)) say('`object` is `{}`, for a spell: it aims the spell at a map object, which the cast names');
  // `wall: {}` (Stone Shape; docs/specs/rules-expansion.md, "Build notes: wave 4 part 9"): a point on a wall of the map within the spell's range, named in the cast (`wall`: { level, x, y }). A spell only, with a `cut` step to work on it.
  if (target.wall !== undefined && !(typesOk && isObj(target.wall) && !Object.keys(target.wall).length)) say('`wall` is `{}`, for a spell: it aims the spell at a point on a wall of the map, which the cast names');
  // `near` (addition G): a second creature near the first target, for the action of a subclass's feature alone (`lintNear` holds the rest).
  if (target.near !== undefined && !nearOk) say('`near` (a second target near the first) is for the action of a subclass\'s feature, not a spell, a monster or an object');
  if (target.area) {
    if (!AREA_SHAPES.includes(target.area.shape)) say(`unknown area shape "${target.area.shape}"`);
    if (!(target.area.size > 0)) say('an area needs a size in feet');
    // How far away a monster's sphere or cylinder may be centred (a spell's range says it for a spell).
    if (target.area.range !== undefined && !(isInt(target.area.range) && target.area.range > 0 && target.area.range % 5 === 0)) say('an area\'s range is feet, a multiple of 5');
    // A Line's width in feet (5 when not given); `exceptCaster` for "each creature other than you".
    if (target.area.width !== undefined && !(target.area.shape === 'line' && isInt(target.area.width) && target.area.width > 0 && target.area.width % 5 === 0)) say('`width` is for a line: feet, a multiple of 5');
    if (target.area.exceptCaster !== undefined && target.area.exceptCaster !== true) say('`exceptCaster` is true or left out');
    // `placed`: a Line that is a wall put down within the spell's range, centred on the space chosen (the wall spells); `width` is its thickness, `height` how high it stands.
    if (target.area.placed !== undefined && !(target.area.placed === true && target.area.shape === 'line')) say('`placed` is true, on a line');
    // `path: true` (Wind Wall: "any way you choose so long as it makes one continuous path along the ground"): the cast may name the wall's cells in order (`path`). `ring: { size, height? }` (Wall of Thorns, Wall of Fire: "a circle that has a 20-foot diameter"): the cast may ask for the cells round the space aimed at (`ring: true`), `size` feet across (a multiple of 10).
    if (target.area.path !== undefined && !(target.area.path === true && target.area.shape === 'line' && target.area.placed === true)) say('`path` is true, on a placed line');
    if (target.area.ring !== undefined) {
      const r = target.area.ring;
      if (!(target.area.shape === 'line' && target.area.placed === true)) say('`ring` is for a placed line');
      else if (target.area.path !== undefined) say('a wall has a `path` or a `ring`, not both');
      if (!isObj(r)) say('`ring` is { size, height? }');
      else {
        for (const k of Object.keys(r)) if (!['size', 'height'].includes(k)) say(`\`ring.${k}\` is not something a ring has`);
        if (!(isInt(r.size) && r.size >= 10 && r.size % 10 === 0)) say('`ring.size` is the diameter in feet, a multiple of 10');
        if (r.height !== undefined && !(isInt(r.height) && r.height > 0 && r.height % 5 === 0)) say('`ring.height` is feet, a multiple of 5');
      }
    }
    // `space: 'large'` (Conjure Animals: "every space within 10 feet of the pack"): a sphere laid out from the footprint of a space of that size at the point aimed at, not from a point. A spell's zone only.
    if (target.area.space !== undefined && !(typesOk && target.area.shape === 'sphere' && ['large', 'huge', 'gargantuan'].includes(target.area.space))) say('`space` is large, huge or gargantuan, on a sphere in a spell: the sphere is every space within `size` feet of a space of that size');
    // `types`: only creatures of these types in the area are affected (Turn Undead's Undead).
    if (target.area.types !== undefined && !(allOf(CREATURE_TYPES)(target.area.types) && target.area.types.length)) say('`types` lists creature types');
    // `choose`: up to so many creatures of the caster's choice in the area. `count`: so many of
    // these shapes, which the caster arranges (Fire Storm's ten cubes: the cast names them in `cubes`, each touching another). Only a cube with a range takes it.
    // Only a cube with a range is laid out from `cubes` (#1109); `count` on another shape stays allowed and the DM arranges those shapes (a homebrew pack's pillars, lead after #1110).
    for (const k of ['choose', 'count']) if (target.area[k] !== undefined && !(isInt(target.area[k]) && target.area[k] > 1 && target.area[k] <= 20)) say(`\`${k}\` is a whole number from 2 to 20`);
  }
  if (target.creature) {
    const c = target.creature;
    // `count`: up to so many creatures (1 if not given). `repeat`: the count is of rays, darts or
    // beams, and one creature may take several. `within`: every target after the first is within
    // so many feet of the first (Chain Lightning).
    if (c.count !== undefined && !(isInt(c.count) && c.count >= 1 && c.count <= 20)) say('`count` is a whole number from 1 to 20');
    if (c.repeat !== undefined && c.repeat !== true) say('`repeat` is true or left out');
    if (c.within !== undefined && !(isInt(c.within) && c.within > 0 && c.within % 5 === 0)) say('`within` is feet, a multiple of 5');
    if (c.reach !== undefined && !(c.reach > 0)) say('reach must be a number of feet');
    if (c.range !== undefined && !(Array.isArray(c.range) && c.range.length === 2 && c.range.every((n) => n > 0) && c.range[0] <= c.range[1])) say('range must be [normal, long] in feet');
    // `types`: the spell works only on creatures of these types (Hold Person's Humanoid). One of another type is an invalid target
    // (SRD "Invalid Targets"): the cast is spent and nothing happens to it (engine/casting.js).
    // `dead: true`: the spell is aimed at a creature that is dead, and at no other (Revivify). Every other spell refuses a dead target. It needs a `revive` step (checked with the spell).
    if (c.dead !== undefined && !(c.dead === true && typesOk)) say('`dead` on a creature target is `true`, and for a spell only');
    // `held: true` (#1620, DEBT T359: the Chuul's Paralyzing Tentacles, "one creature Grappled by the chuul"): the action may be aimed only at a creature the actor holds Grappled. A creature's action only, never a spell's; docs/specs/rules-expansion.md, "Build notes: a target the actor holds".
    if (c.held !== undefined && !(c.held === true && !typesOk)) say('`held` on a creature target is `true`, and for a creature\'s action only: it may be aimed only at a creature the actor holds Grappled');
    // `see: true` (DEBT T396: Compulsion, Mass Suggestion, "a creature you can see"): every creature the cast names must be one the caster can see when it is cast (sight.js `canSee`), checked before anything is spent. A spell's only.
    if (c.see !== undefined && !(c.see === true && typesOk)) say('`see` on a creature target is `true`, and for a spell only: every target must be a creature the caster can see');
    if (c.types !== undefined && !typesOk) say('`types` on a creature target is for a spell (an area\'s `types` is for any action)');
    else if (c.types !== undefined && !(Array.isArray(c.types) && c.types.length && allOf(CREATURE_TYPES)(c.types) && new Set(c.types).size === c.types.length)) say('`types` lists creature types');
  }
}
function lintCommon(e, say) {
  if (!ID.test(e.id ?? '')) say(`id "${e.id}" must be kebab-case`);
  if (!isText(e.name)) say('needs a name');
  if (!isText(e.source)) say('needs a source');
  if (!isText(e.text)) say('needs text describing what it does');
  if (!TIERS.includes(e.tier)) say(`tier must be one of ${TIERS.join(', ')}`);
  if (typeof e.checked !== 'boolean') say('needs `checked: true` or `checked: false`');
  const fn = findFunction(e);
  if (fn) say(`contains a function at ${fn}; content is data only`);
}

// A saving throw is made by the creatures a spell affects. A spell aimed at its caster that has a
// save step is almost always wrong, so the linter flags it. Each exception here has a one-line
// reason; an exception that no longer applies is flagged too, so this list cannot go stale.
const SELF_SAVE_EXCEPTIONS = {
  'contact-other-plane': 'flagged, awaiting review: the SRD save is the caster\'s own, so this may be a valid self-save rather than an error',
};
function lintSelfSave(e, say) {
  let hasSave = false;
  // A save inside an `eachTurn` is made by the creature whose turn it is (Searing Smite's target), not by the caster the spell is aimed at.
  const look = (steps) => { for (const st of Array.isArray(steps) ? steps : []) { if ('save' in st) hasSave = true; for (const b of BRANCHES) if (b !== 'eachTurn' && st[b]) look(st[b]); } };
  look(e.effects);
  const selfSave = Boolean(e.target?.self) && e.hit === undefined && hasSave; // a hit spell's saves are the creature hit's (on-hit.md)
  const exempt = Object.hasOwn(SELF_SAVE_EXCEPTIONS, e.id);
  if (selfSave && !exempt) say('a spell aimed at its caster has a saving throw step; the save belongs to the creatures it affects, so aim it at them (or list it in SELF_SAVE_EXCEPTIONS with a reason)');
  if (exempt && !selfSave) say('is in SELF_SAVE_EXCEPTIONS but is no longer a self-targeted spell with a save; remove it from the list');
}

// A `withHit` damage step is one of the list's own steps (not inside a branch), so it is one more part of the attack's damage: said of a feature's action with `hit`
// (stage O3) as `lintHit` says it of a spell.
function lintWithHitOwn(steps, say, what) {
  if (!Array.isArray(steps)) return;
  const inside = [];
  walkSteps(steps, (st) => { if (st && 'damage' in st && st.withHit !== undefined && !steps.includes(st)) inside.push(st); });
  if (inside.length) say(`a \`withHit\` damage step is one of ${what}'s own steps, not inside a branch`);
}
// A spell cast right after its caster hits (docs/specs/on-hit.md, Decision 2): `hit: { with }`. A Bonus Action aimed at its caster, whose damage steps may
// be `withHit`. Those are the spell's own steps (not inside a branch), so they are one more part of the attack's damage.
function lintHit(e, say) {
  const withHits = [];
  walkSteps(e.effects ?? [], (st) => { if ('damage' in st && st.withHit !== undefined) withHits.push(st); });
  if (e.hit === undefined) return;
  const h = e.hit;
  if (!h || typeof h !== 'object' || Array.isArray(h) || Object.keys(h).length !== 1 || !SPELL_HIT_WITH.includes(h.with)) return say(`\`hit\` is { with: ${SPELL_HIT_WITH.map((x) => `"${x}"`).join(' | ')} }`);
  if (e.time !== 'bonus') say('a spell with `hit` is cast as a Bonus Action (`time: "bonus"`)');
  if (!e.target?.self) say('a spell with `hit` is aimed at its caster (`target: { self: true }`): its steps run on the creature hit');
  if (e.reaction !== undefined || e.zone !== undefined || e.terrain !== undefined) say('`hit` is not for a reaction, a zone or terrain');
  if (Array.isArray(e.effects) && withHits.some((st) => !e.effects.includes(st))) say('a `withHit` damage step is one of the spell\'s own steps, not inside a branch');
}

// `again: { time, aim? }` (docs/specs/rules-expansion.md, "A spell's later action"): on a later turn the caster may run the spell's own steps again while its lasting effect runs
// (Call Lightning, Sunbeam, Heat Metal). `time` is the action it takes ('action': a Magic action; 'bonus'); `aim` is 'new' (a new aim of the spell's own shape, the default) or 'same' (the creatures the cast first caught).
// `open: true` (#1017): the cast runs none of the steps and names nothing; it only starts the spell, and the steps are the later action's alone ("until the spell ends, you can take a Bonus Action to ...").
// `move: feet` (#1017), on a spell with a `zone` and only there: the later action moves the area up to so many feet, and the zone's own steps go off on a creature it moves onto, as on one that enters (Moonbeam).
// The steps an open cast would make before its steps run (engine/casting.js): none of them may be in an open spell.
const CAST_MADE = ['summon', 'wall', 'glyph', 'portal', 'imbue', 'teleport', 'polymorph', 'lights'];
export const AGAIN_TIMES = ['action', 'bonus'], AGAIN_AIMS = ['new', 'same'];
// `again: { time, target, range, effects, higher? }` (#1021; docs/specs/rules-expansion.md, "a later action with steps and an aim of its own"): the later action runs steps of its own at an aim of its own
// (a mantle of fire whose caster may throw a Cone of flame as an action). `target`, `range`, `effects` and `higher` are written as a spell's own are and get the checks a spell's own get; the spell's save DC,
// attack bonus and level are the cast's. The three come together; `aim`, `open` and `move` are not for this form.
const AGAIN_OWN = ['target', 'range', 'effects', 'higher'];
// Steps a later action of its own may not hold: what a cast makes itself before its steps run, or needs named in the cast (engine/casting.js reads those from the `cast` action, and `again` has none of them).
const LATER_NOT = [...CAST_MADE, 'counter', 'water', 'overgrow', 'objects', 'upfall', 'levitate', 'banish', 'cut', 'meld', 'revive', 'lights'];
// A `banish` with `forever` (#1119: Dismissal) is the one that needs no lasting effect, so a later action may have it.
const laterNot = (st, k) => k in st && !(k === 'banish' && st.forever === true);
// The later action as a spell record of its own: the spell's identity and level, the later action's aim, range, steps and growth, and nothing else of the spell (no zone, no choice, no hit).
// effects.js `laterOf` builds the same record for the engine.
const laterDef = (e, g) => ({ id: e.id, level: e.level, time: g.time, range: g.range, target: g.target, effects: g.effects, ...(g.higher !== undefined ? { higher: g.higher } : {}), duration: 'instant', concentration: false, tier: e.tier });
function lintLater(e, g, say, key = 'again') {
  const sub = (m) => say(`in \`${key}\`: ${m}`);
  const missing = ['target', 'range', 'effects'].filter((k) => g[k] === undefined);
  if (missing.length) say(`\`${key}\` with steps or an aim of its own has \`target\`, \`range\` and \`effects\`, all three (${missing.map((k) => `\`${k}\``).join(' and ')} ${missing.length === 1 ? 'is' : 'are'} missing): its own steps at the spell's aim, or the spell's steps at another aim, are not built`);
  for (const k of ['aim', 'open', 'move', 'moves', 'turn', 'unsaved', 'direct']) if (g[k] !== undefined) say(`\`${key}.${k}\` is not for a later action with steps and an aim of its own (\`target\`, \`range\`, \`effects\`): it is aimed anew each time, at its own target`);
  for (const k of ['hit', 'reaction']) if (e[k] !== undefined) say(`a later action with steps and an aim of its own is not for a spell with \`${k}\``);
  if (missing.length) return;
  const d = laterDef(e, g), t = g.target;
  if (!(g.range === 'self' || g.range === 'touch' || g.range > 0)) sub('range must be "self", "touch" or a number of feet');
  lintTarget(t, sub, false, true, false);
  if (t && typeof t === 'object') {
    if (t.object !== undefined || t.wall !== undefined) sub('a later action is aimed at its caster, at creatures or at an area: a map object or a wall is not built');
    if (t.creature && typeof t.creature === 'object') if (t.creature.dead !== undefined) sub('`target.creature.dead` is not built for a later action (a cast judges a body; the later action does not)');
    if (t.creature && typeof t.creature === 'object') if (t.creature.see !== undefined) sub('`target.creature.see` is not built for a later action (the cast judges what the caster sees; the later action does not)');
    if (t.area && typeof t.area === 'object') {
      for (const k of ['placed', 'space', 'count', 'path', 'ring']) if (t.area[k] !== undefined) sub(`\`target.area.${k}\` is not for a later action: its area is one shape the engine lays out, from the caster or at a point`);
      if (t.area.shape === 'line' && g.range !== 'self') sub('a Line starts from the caster: its `range` is "self"');
    }
  }
  lintHigher(d, sub);
  if (d.higher?.slot?.hours !== undefined) sub('`higher.slot.hours` is the spell\'s (a duration), not the later action\'s');
  lintChoice(d, sub);
  lintSelfSave(d, sub);
  const seen = lintSteps(g.effects, sub, { manual: false });
  if (!Array.isArray(g.effects)) return;
  if (!g.effects.some((st) => st && typeof st === 'object' && !('manual' in st))) sub('needs a working step (not only `manual`): it is what the later action does');
  const not = new Set();
  walkSteps(g.effects, (st) => {
    if (!st || typeof st !== 'object') return;
    for (const k of LATER_NOT) if (laterNot(st, k)) not.add(`a \`${k}\` step`);
    if ('move' in st && st.dir === 'chosen') not.add('a `move` to a chosen space');
    if (st.withHit !== undefined) not.add('a `withHit` step');
  });
  for (const k of not) sub(`${k} is not for a later action: a cast makes it, or names what it needs, and the later action is not a cast`);
  if (e.tier === 'auto' && seen.manual) sub('the spell is marked auto but its later action has a manual step');
}
function lintAgain(e, say) {
  const g = e.again;
  if (g === undefined) return;
  if (!g || typeof g !== 'object' || Array.isArray(g)) return say('`again` is { time: "action" | "bonus", aim?: "new" | "same", open?: true }, or { time, target, range, effects, higher? } for steps and an aim of its own, or, on a spell with a zone, { time, move: feet }');
  for (const k of Object.keys(g)) if (!['time', 'aim', 'open', 'move', 'moves', 'turn', 'unsaved', 'bolts', 'ends', 'other', 'shift', 'direct', 'lights', ...AGAIN_OWN].includes(k)) say(`\`again.${k}\` is not something a later action has`);
  // `bolts: true` (Storm of Vengeance, #1198): the later action a zone phase's `bolts` opens. It stands alone: it is no action (it spends nothing), so it has no `time`, and the spell has a zone with a `phases` entry that has `bolts`.
  if (g.bolts !== undefined) {
    if (g.bolts !== true || Object.keys(g).length !== 1) say('`again.bolts` is true and stands alone: it is `again: { bolts: true }`');
    else if (!(e.zone && Array.isArray(e.zone.phases) && e.zone.phases.some((p) => p && typeof p === 'object' && p.bolts !== undefined))) say('`again.bolts` is for a spell whose zone has a phase with `bolts`');
    if (!(isDuration(e.duration) && e.duration !== 'instant')) say('`again` is for a spell with a duration: the later action works while its lasting effect runs');
    return;
  }
  if (!AGAIN_TIMES.includes(g.time)) say(`\`again.time\` is one of ${AGAIN_TIMES.join(', ')}`);
  if (g.aim !== undefined && !AGAIN_AIMS.includes(g.aim)) say(`\`again.aim\` is one of ${AGAIN_AIMS.join(', ')}`);
  if (!(isDuration(e.duration) && e.duration !== 'instant')) say('`again` is for a spell with a duration: the later action works while its lasting effect runs');
  if (!Array.isArray(e.effects) || !e.effects.some((st) => st && !('manual' in st))) say('`again` runs the spell\'s own steps again, so it needs a working step (not only `manual`)');
  // `lights: feet` (Dancing Lights): the later action is a Bonus Action that moves the lights the cast hung, up to that far each. It stands alone, in a spell with a `lights` step.
  if (g.lights !== undefined) {
    if (!(isInt(g.lights) && g.lights >= 5 && g.lights <= 120 && g.lights % 5 === 0) || g.time !== 'bonus' || Object.keys(g).length !== 2) say('`again.lights` is feet, 5 to 120 in multiples of 5, and a Bonus Action: `again: { time: "bonus", lights: 60 }`');
    let hung = false; walkSteps(e.effects, (st) => { if (st && typeof st === 'object' && 'lights' in st) hung = true; });
    if (!hung) say('`again.lights` is for a spell with a `lights` step: it moves those lights');
    return;
  }
  // `shift: true` (Levitate): the later action changes the height of the creature the spell holds in the air: a Magic action, `{ type: 'again', actor, effect, feet }` (engine/casting.js `againShift`). It stands alone, in a Concentration spell with a `levitate` step.
  if (g.shift !== undefined) {
    if (g.shift !== true || g.time !== 'action') say('`again.shift` is true, a Magic action: `again: { time: "action", shift: true }`');
    if (Object.keys(g).some((k) => k !== 'time' && k !== 'shift')) say('`again.shift` stands alone: it has no `aim`, `open`, `move`, `moves`, `turn`, `unsaved`, `ends`, `other` or steps of its own');
    let lifts = false; walkSteps(e.effects, (st) => { if (st && typeof st === 'object' && 'levitate' in st) lifts = true; });
    if (!(lifts && e.concentration === true)) say('`again.shift` is for a Concentration spell with a `levitate` step: it moves the creature that step holds');
    return;
  }
  // `direct: true` (Compulsion, #1685; docs/specs/rules-expansion.md, "Build notes: #1685"): the later action is a Bonus Action that names a horizontal direction (`hex`, any space but the caster's own) for the creatures the spell holds:
  // on each one's next turn the engine walks it that way (engine/casting.js `againDirect`, engine/movement.js `compelled`), and the spell's repeated save `at: "moved"` is made after. It stands alone, in a Concentration spell aimed at creatures
  // with a condition step that ends `at: "moved"`.
  if (g.direct !== undefined) {
    if (g.direct !== true || g.time !== 'bonus') say('`again.direct` is true, a Bonus Action: `again: { time: "bonus", direct: true }`');
    if (Object.keys(g).some((k) => k !== 'time' && k !== 'direct')) say('`again.direct` stands alone: it has no `aim`, `open`, `move`, `moves`, `turn`, `unsaved`, `ends`, `other`, `shift` or steps of its own');
    let moved = false; walkSteps(e.effects, (st) => { if (st && typeof st === 'object' && 'condition' in st && st.ends?.at === 'moved') moved = true; });
    if (!(moved && e.concentration === true && e.target?.creature && !e.target.area)) say('`again.direct` is for a Concentration spell aimed at creatures with a `condition` step that ends `{ on: "save", save, at: "moved" }`: those are the creatures it directs');
    return;
  }
  // Steps and an aim of its own (#1021): everything else about the form is `lintLater`'s.
  const own = AGAIN_OWN.some((k) => g[k] !== undefined);
  // `ends: true` (#1119, Dispel Evil and Good): taking the later action ends the spell, after its steps. `other: { target, range, effects, higher? }`: a second function, the same kind of later action as the first, chosen when it is taken
  // (`other: true` on the action). Both are for a later action with steps and an aim of its own.
  if (g.ends !== undefined && g.ends !== true) say('`again.ends` is true or left out');
  if ((g.ends !== undefined || g.other !== undefined) && !own) say('`again.ends` and `again.other` are for a later action with steps and an aim of its own (`target`, `range`, `effects`)');
  if (g.other !== undefined) {
    if (!g.other || typeof g.other !== 'object' || Array.isArray(g.other)) say('`again.other` is { target, range, effects, higher? }: the spell\'s second function');
    else {
      for (const k of Object.keys(g.other)) if (!AGAIN_OWN.includes(k)) say(`\`again.other.${k}\` is not something a later action has`);
      if (own) lintLater(e, { time: g.time, ...g.other }, say, 'again.other');
    }
  }
  if (own) return lintLater(e, g, say);
  if (g.aim === 'same' && !(e.target?.self || (e.target?.creature && (e.target.creature.count ?? 1) === 1 && e.higher?.targets === undefined && e.higher?.slot?.targets === undefined))) say('`again.aim` "same" is for a spell aimed at its caster or at exactly one creature (`target.creature.count` 1, no `higher.targets`): it is the creature the cast first caught');
  if (g.aim !== 'same' && !((e.target?.area && !e.target.area.placed && !e.target.area.space) || e.target?.creature || e.target?.self)) say('`again` at a new aim is for a spell aimed at an area (not a wall or a space), at creatures or at its caster');
  // `moves: true` (Hex, Hunter's Mark; docs/specs/rules-expansion.md, "Moving a mark (#1173)"): the later action moves the spell to a new creature once the old target is at 0 Hit Points, dead or gone: the old target's parts
  // and the caster's parts held against it end, and the spell's own steps (modifiers only) are put on the new one. A Bonus Action, aimed at a new creature, for a spell with exactly one target.
  if (g.moves !== undefined) {
    if (g.moves !== true) say('`again.moves` is true or left out');
    if (g.time !== 'bonus') say('`again.moves` is a Bonus Action: `again.time` is "bonus"');
    if (g.aim === 'same' || g.open !== undefined || g.move !== undefined || g.unsaved !== undefined) say('`again.moves` is for a later action at a new aim (not `aim: "same"`, `open`, `move` or `unsaved`)');
    if (!(e.target?.creature && !e.target.area && (e.target.creature.count ?? 1) === 1 && e.higher?.targets === undefined && e.higher?.slot?.targets === undefined)) say('`again.moves` is for a spell aimed at exactly one creature (`target.creature.count` 1, no `higher.targets`)');
    if (Array.isArray(e.effects)) { let other = false; for (const st of e.effects) if (!(st && typeof st === 'object' && 'modifier' in st)) other = true; if (other) say('`again.moves` is for a spell whose steps are all `modifier` steps: they are what it puts on the new creature'); }
  }
  // `unsaved: true` (Eyebite): the later action may not be aimed at a creature that succeeded on a save against this casting, nor at one that still has a part of it on it ("target another creature").
  // The engine keeps the ids of the creatures that saved on the spell's lasting effect (`fx.saved`, never sent to a player).
  if (g.unsaved !== undefined) {
    if (g.unsaved !== true) say('`again.unsaved` is true or left out');
    if (g.aim === 'same' || g.open !== undefined || g.move !== undefined) say('`again.unsaved` is for a later action at a new aim (not `aim: "same"`, `open` or `move`)');
    let saves = false; walkSteps(e.effects, (st) => { if (st && typeof st === 'object' && 'save' in st) saves = true; });
    if (!(e.target?.creature && !e.target.area && saves)) say('`again.unsaved` is for a spell aimed at creatures that calls for a saving throw: it is those that succeeded on one it keeps from being aimed at again');
  }
  // `turn: true` (Gust of Wind, #1189): the later action turns the Line of a zone whose `anchor` is the caster: a Bonus Action that names a new direction (`hex`), on a later turn than the cast.
  if (g.turn !== undefined) {
    if (g.turn !== true) say('`again.turn` is true or left out');
    if (g.time !== 'bonus') say('`again.turn` is a Bonus Action: `again.time` is "bonus"');
    if (e.zone?.anchor !== 'caster') say('`again.turn` is for a spell whose zone is anchored to its caster (`zone.anchor: "caster"`): it turns the Line');
    if (g.aim !== undefined || g.open !== undefined || g.move !== undefined || g.moves !== undefined || g.unsaved !== undefined || g.ends !== undefined || g.other !== undefined || own) say('`again.turn` stands alone: it has no `aim`, `open`, `move`, `moves`, `unsaved`, `ends`, `other` or steps of its own');
  }
  // A spell with a zone whose later action has no steps of its own (those return above, #1044): it moves the area (`move`), and nothing else. Which steps would run again beside a zone, the cast's or the zone's, has one answer in the SRD (the zone's, where the area moves to).
  if (e.zone !== undefined && g.turn === true) { /* a Line turned where it stands: checked above */ }
  else if (e.zone !== undefined) {
    const a = e.target?.area;
    if (g.move === undefined) say('`again` on a spell with a zone is { time, move: feet }: the later action moves the area, and the zone\'s own steps go off where it moves to. Running the cast\'s steps again beside a zone is not built; a later action with steps and an aim of its own (`target`, `range`, `effects`) stands beside a zone as it does without one');
    else if (!(isInt(g.move) && g.move >= 5 && g.move <= 120 && g.move % 5 === 0)) say('`again.move` is feet, 5 to 120, a multiple of 5');
    if (g.aim !== undefined || g.open !== undefined) say('`again` with `move` has no `aim` and no `open`: it moves the zone\'s area');
    if (!(a && ['sphere', 'cylinder', 'cube'].includes(a.shape) && !a.placed && !a.space)) say('`again.move` is for a zone laid out at a point (a sphere, a cylinder or a cube; not an Emanation, a wall or an area laid out from a space)');
    if (e.zone?.move !== undefined) say('a zone has `zone.move` (the moveZone action rolls it) or `again.move` (the later action puts it somewhere else), not both');
    if (e.zone?.ward !== undefined) say('`again.move` is not for a ward: a circle stays where it was drawn');
  } else if (g.move !== undefined) say('`again.move` is for a spell with a `zone`: it moves the zone\'s area');
  // `open`: the cast does nothing but start the spell.
  if (g.open !== undefined) {
    if (g.open !== true) say('`again.open` is true or left out');
    if (g.aim === 'same') say('`again.open` is not for `aim: "same"`: an open cast catches no creature to do it to again');
    for (const k of ['terrain', 'choice', 'reaction']) if (e[k] !== undefined) say(`\`again.open\` is not for a spell with \`${k}\`: the cast does nothing but start the spell`);
    if (Array.isArray(e.effects)) { const made = new Set(); walkSteps(e.effects, (st) => { for (const k of CAST_MADE) if (st && typeof st === 'object' && k in st) made.add(k); }); for (const k of made) say(`\`again.open\` is not for a spell with a \`${k}\` step: the cast makes that itself, and an open cast does nothing`); }
  }
}

// `material` (docs/specs/rules-expansion.md, R12): what a costly or consumed Material component is, so that it can be looked for in the caster's gear:
// { item, gp?, consumed?, note? }, or a list of them where the spell names several. `gp` is the least it must be worth. Every SRD spell with `costly: true`
// says it; a homebrew spell may leave it out. What the engine reads beyond that (materials.js): `item` may be a list, any one of which serves; `also`, other
// names of the same thing; `says`, any name with that word serves too; `count`, so many things each worth `gp`; `together`, several that add up to `gp`;
// `stuff`, a thing divided by its value (dust, ink, oil); `coin`, coins of the purse; `weapon`, any weapon the caster has ready.
const MATERIAL_KEYS = ['item', 'gp', 'consumed', 'note', 'also', 'says', 'count', 'together', 'stuff', 'coin', 'weapon'];
const materialName = (x) => typeof x === 'string' && !!x.trim() && x.length <= 60;
const materialNames = (x) => Array.isArray(x) && x.length >= 1 && x.every(materialName);
function lintMaterial(e, say) {
  if (e.material === undefined) {
    if (e.costly === true && typeof e.source === 'string' && e.source.startsWith('SRD')) say('an SRD spell with `costly: true` says what its `material` is');
    return;
  }
  if (e.costly !== true) say('`material` is for a spell with `costly: true`');
  const list = Array.isArray(e.material) ? e.material : [e.material];
  if (!list.length) say('`material` is one material or a list of them');
  for (const m of list) {
    if (!m || typeof m !== 'object' || Array.isArray(m)) { say('a `material` is { item, gp?, consumed?, note? }'); continue; }
    for (const k of Object.keys(m)) if (!MATERIAL_KEYS.includes(k)) say(`\`material.${k}\` is not something a material has`);
    if (!(materialName(m.item) || materialNames(m.item))) say('`material.item` is what it is, in a few words, or a list of such names');
    if (m.gp !== undefined && !(typeof m.gp === 'number' && Number.isFinite(m.gp) && m.gp > 0)) say('`material.gp` is the least it must be worth in gold pieces, above 0');
    if (m.consumed !== undefined && m.consumed !== true) say('`material.consumed` is true or left out');
    if (m.note !== undefined && !(typeof m.note === 'string' && m.note.trim() && m.note.length <= 200)) say('`material.note` is one short sentence');
    if (m.also !== undefined && !materialNames(m.also)) say('`material.also` is a list of other names for it');
    if (m.says !== undefined && !/^[a-z]{3,20}$/.test(m.says)) say('`material.says` is one word in small letters');
    if (m.count !== undefined && !(isInt(m.count) && m.count >= 2)) say('`material.count` is how many, 2 or more');
    for (const k of ['together', 'stuff', 'coin', 'weapon']) if (m[k] !== undefined && m[k] !== true) say(`\`material.${k}\` is true or left out`);
  }
}

function lintSpell(e, say) {
  lintCommon(e, say);
  if (!(isInt(e.level) && e.level >= 0 && e.level <= 9)) say('level must be 0 to 9');
  if (!SCHOOLS.includes(e.school)) say(`unknown school "${e.school}"`);
  if (!CAST_TIMES.includes(e.time)) say(`unknown casting time "${e.time}"`);
  if (!(e.range === 'self' || e.range === 'touch' || e.range > 0)) say('range must be "self", "touch" or a number of feet');
  if (!allOf(['v', 's', 'm'])(e.components)) say('components must be a list drawn from v, s, m');
  // `costly`: its Material component has a cost given in the spell or is consumed by it (Subtle Spell keeps such a component).
  if (e.costly !== undefined && !(e.costly === true && e.components?.includes('m'))) say('`costly: true` is for a spell whose Material component has a cost or is consumed');
  lintMaterial(e, say);
  if (!isDuration(e.duration)) say('duration must be \"instant\", a number of rounds, minutes, hours or days (\"10 minutes\"), \"until dispelled\" or \"special\"');
  if (typeof e.concentration !== 'boolean' || typeof e.ritual !== 'boolean') say('concentration and ritual must be true or false');
  if (!Array.isArray(e.classes)) say('classes must be a list');
  lintTarget(e.target, say, false, true, Array.isArray(e.effects) && e.effects.some((st) => st && ('dispel' in st || st.objects?.disintegrate === true)));
  lintHigher(e, say);
  lintAgain(e, say);
  lintChoice(e, say);
  lintInZone(e, say);
  lintZone(e, say);
  lintTerrain(e, say);
  if (e.reaction !== undefined) {
    // A spell cast as a Reaction by standing instruction: { on, blocks? }. `blocks` names spells
    // whose being aimed at the caster also sets it off, and which then do the caster no damage
    // while it lasts (Shield and Magic Missile). One set off by being hit is aimed at its caster;
    // one set off by another creature (`cast`, `damaged`) is aimed at that one creature.
    const r = e.reaction;
    if (e.time !== 'reaction') say('`reaction` is for a spell cast as a Reaction');
    if (!r || typeof r !== 'object' || !Object.keys(r).every((k) => ['on', 'blocks', 'of'].includes(k)) || !REACTION_TRIGGERS.includes(r.on)) say(`\`reaction\` is { on: ${REACTION_TRIGGERS.join(' | ')}, blocks?, of? }`);
    // `of` (#1048, Absorb Elements): on `damaged`, the damage types that set it off when the caster takes them from any source; it is aimed at its caster, and the type taken is the cast's
    // `choice` (a `choice: { of: 'damageType' }` the engine fills in, so "chosen" in its steps is that type).
    if (r?.of !== undefined) {
      if (!(Array.isArray(r.of) && r.of.length >= 1 && new Set(r.of).size === r.of.length && r.of.every((x) => DAMAGE_TYPES.includes(x)))) say('`reaction.of` lists damage types');
      if (r.on !== 'damaged') say('`reaction.of` is for a spell set off by `damaged`');
      if (!e.target?.self) say('a reaction spell set off by taking damage of chosen types is aimed at its caster (`target: { self: true }`)');
      if (!(e.choice?.of === 'damageType' && e.choice.from === undefined)) say('a reaction spell with `reaction.of` has `choice: { of: "damageType" }`, which the engine fills in with the type taken');
    }
    if (r?.blocks !== undefined && !(Array.isArray(r.blocks) && r.blocks.length && r.blocks.every((x) => ID.test(x)))) say('`reaction.blocks` lists spell ids');
    if (r?.on === 'hit' && !e.target?.self) say('a reaction spell set off by a hit is aimed at its caster');
    if (r?.on === 'rolled') say('a spell is not set off by another creature\'s roll: `rolled` is a feature\'s reaction');
    if (r && r.on !== 'hit' && !(r.of !== undefined && e.target?.self)) {
      const most = r.on === 'fall' ? 5 : 1;
      if (!(e.target?.creature && (e.target.creature.count ?? 1) >= 1 && (e.target.creature.count ?? 1) <= most)) say(most === 1 ? `a reaction spell set off by \`${r.on}\` is aimed at the one creature that set it off` : `a reaction spell set off by \`${r.on}\` is aimed at up to ${most} creatures`);
      if (r.blocks !== undefined) say('`reaction.blocks` is for a spell set off by a hit');
      if (typeof e.range !== 'number') say(`a reaction spell set off by \`${r.on}\` needs a range in feet`);
    }
  }
  lintSelfSave(e, say);
  // `kinds`: what the spell is for, tagged by hand (E12, amended 15 November 2026): one to four of SPELL_KINDS,
  // no repeats, in the fixed order of SPELL_KINDS.
  if (e.kinds !== undefined) {
    const k = e.kinds;
    if (!(Array.isArray(k) && k.length >= 1 && k.length <= SPELL_KINDS.length && k.every((x) => SPELL_KINDS.includes(x))
      && new Set(k).size === k.length && k.every((x, i) => i === 0 || SPELL_KINDS.indexOf(k[i - 1]) < SPELL_KINDS.indexOf(x)))) {
      say(`\`kinds\` is a list of one to four of ${SPELL_KINDS.join(', ')}, no repeats, in that order`);
    }
  }
  // `pry` (#1556): one of PRIES, on a spell aimed at creatures (a creature shielded from it is an invalid target) or at its caster (the DM is told whom it leaves out); not on an area, a zone or a reaction.
  if (e.pry !== undefined && !(PRIES.includes(e.pry) && (e.target?.self === true || (e.target?.creature && typeof e.target.creature === 'object')) && e.zone === undefined && e.reaction === undefined && e.target?.area === undefined)) {
    say(`\`pry\` is one of ${PRIES.join(', ')}, on a spell aimed at creatures or at its caster (not an area, a zone or a reaction)`);
  }
  // `roll`: one of SPELL_ROLLS, and it may not contradict the steps: an attack step makes it `attack`; otherwise a save step that runs when the spell is cast
  // (a top-level one, in a spell that is not a zone or whose zone goes off at the cast) makes it one of those saves. A save inside another step's branch or
  // made only on later turns is a side case the text names, so `none` may stand beside it. A spell with no such step may say any roll (the DM handles it).
  if (e.roll !== undefined) {
    if (!SPELL_ROLLS.includes(e.roll)) say(`\`roll\` is one of ${SPELL_ROLLS.join(', ')}`);
    else if (Array.isArray(e.effects)) {
      let attack = false; const saves = new Set();
      walkSteps(e.effects, (st) => { if (st && ('attack' in st || 'weaponAttack' in st)) attack = true; });      // a `weaponAttack` step (True Strike) is an attack roll too
      if (!e.zone || e.zone.atCast) for (const st of e.effects) if (st && 'save' in st && ABILITIES.includes(st.save)) saves.add(`save:${st.save}`);
      const words = [...saves].map((x) => `a ${ABILITY_NAMES[x.slice(5)]} saving throw`);
      if (attack && e.roll !== 'attack') say('has an attack step, so `roll` is "attack"');
      else if (!attack && saves.size && !saves.has(e.roll)) say(`its steps make ${words.join(' and ')} when it is cast, so \`roll\` is ${[...saves].map((x) => `"${x}"`).join(' or ')}`);
    }
  }
  const seen = lintSteps(e.effects, say, { manual: false, choiceOk: e.choice?.of === 'curse' || e.choice?.of === 'affliction' || e.choice?.of === 'shape' || e.choice?.of === 'resize' || e.choice?.of === 'water' || e.choice?.of === 'condition' || e.choice?.of === 'calm', hitOk: e.hit !== undefined, reviveOk: true, burstOk: true, cutOk: e.target?.wall !== undefined, commandOk: true, objectsOk: true, lightsOk: e.concentration === true && isDuration(e.duration) && e.duration !== 'instant' && e.target?.self === true && Number.isInteger(e.range), eachOk: isDuration(e.duration) && e.duration !== 'instant', winOk: e.hit !== undefined || (e.target?.creature !== undefined && (e.target.creature.count ?? 1) === 1 && e.target.area === undefined), instantOk: e.duration === 'instant', orderOk: e.again?.direct === true && e.concentration === true, strikeOk: e.level === 0 && e.duration === 'instant' && e.target?.creature !== undefined && (e.target.creature.count ?? 1) === 1 && e.target.area === undefined }, false, false, e.zone !== undefined);
  lintHit(e, say);
  // A spell's `escape` (#1169) ends a condition or the spell, so it needs a lasting effect to hang the part on.
  if (!(isDuration(e.duration) && e.duration !== 'instant')) walkSteps(e.effects, (st) => { if (st?.escape !== undefined && typeof st.escape === 'object') say('a spell\'s `escape` is for a spell that lasts'); });
  // `whileCond` (#1197): a condition step of the spell puts on the condition it names.
  walkSteps(e.effects, (st) => { if (st?.whileCond !== undefined && !(isDuration(e.duration) && e.duration !== 'instant')) say('`whileCond` is for a spell that lasts'); });
  // The step that puts the condition on comes before the one held to it: the held one is laid only if the creature has the condition when its step runs (#1557).
  { const puts = new Set(); walkSteps(e.effects, (st) => { if (st?.whileCond !== undefined && !puts.has(st.whileCond)) say('`whileCond` names a condition that an earlier condition step of the spell puts on'); if (typeof st?.condition === 'string') puts.add(st.condition); }); }
  // `whileIn` (#1194): the area it is held to is the spell's zone, and it must last.
  if (!(e.zone && isDuration(e.duration) && e.duration !== 'instant')) walkSteps(e.effects, (st) => { if (st?.whileIn !== undefined) say('`whileIn` is for a spell that lasts and has a `zone`'); });
  // A burst around the target (`around` on a save step): the spell's own top-level step, one of it, in a spell aimed at one creature that does not grow its targets with the slot.
  if (seen.around) {
    const top = Array.isArray(e.effects) ? e.effects.filter((st) => st && typeof st === 'object' && 'save' in st && st.around !== undefined).length : 0;
    if (top !== seen.around || top !== 1) say('a save step with `around` is a top-level step of the spell\'s `effects` (not inside a branch), and there is only one');
    if (!(e.target?.creature && (e.target.creature.count ?? 1) === 1 && e.higher?.slot?.targets === undefined)) say('a save step with `around` is for a spell aimed at one creature (`target.creature` with a count of 1, none added by `higher.slot.targets`)');
  }
  if (seen.counter && e.reaction?.on !== 'cast') say('a `counter` step is for a spell cast as a Reaction to a spell being cast');
  // A `water` step works on the cells of a cube laid out from a point within range: the spell is aimed at a cube, with a range.
  if (seen.water && !(e.target?.area?.shape === 'cube' && Number.isInteger(e.range) && e.range > 0)) say('a `water` step is for a spell whose target is a cube aimed at a point within its range');
  else if (seen.water) walkSteps(e.effects, (st) => { if (st.water && st.water.size !== e.target.area.size) say('`water.size` is the spell\'s own cube: the same feet a side as `target.area.size`'); });
  // An `overgrow` step works on the cells of a sphere laid out from a point within range, once, for a spell that does not last (the change is the map's, not an effect's).
  if (seen.wall && !(Number.isInteger(e.range) && e.range > 0 && e.concentration === true)) say('a `wall` step is for a spell of Concentration with a range: the wall is laid within it and stays only while it is held');
  if (seen.glyph && !(e.target?.self === true && e.range === 'touch' && e.duration === 'until dispelled' && e.concentration === false && (e.effects.find((st) => 'glyph' in st)?.glyph === 'symbol' ? e.choice?.of === 'symbol' && e.choice.from === undefined : e.choice?.of === 'damageType' && Array.isArray(e.choice.from)) && e.effects.filter((st) => 'glyph' in st).length === 1)) say('a `glyph` step is for a spell aimed at its caster, within Touch, that lasts until dispelled with no Concentration, with a `choice` of a damage type from a list ("rune") or of a symbol ("symbol"), and has one such step');
  if (seen.portal && !(e.target?.self === true && e.range === 10 && e.duration === '1 round' && e.concentration === false && (e.time === 'minute' || e.time === 'hour') && e.effects.filter((st) => 'portal' in st).length === 1)) say('a `portal` step is for a spell aimed at its caster, within 10 feet, with a casting time longer than a turn, a duration of 1 round and no Concentration, and has one such step');
  // An `objects` step works on the cells of an area the cast lays out: one shape the engine lays out (not ten cubes: `count`), for a spell that does not last and has no zone (a zone's steps would run it again).
  if (seen.objectsDamage) { let dmg = false; const find = (xs) => { for (const st of Array.isArray(xs) ? xs : []) if (st && typeof st === 'object') { if (typeof st.damage === 'string') dmg = true; for (const v of Object.values(st)) if (Array.isArray(v)) find(v); } }; find(e.effects); if (!dmg) say('`objects: { damage: true }` takes the spell\'s damage total, so the spell needs a `damage` step'); }
  if (seen.objects && !(['cone', 'sphere', 'cube', 'cylinder'].includes(e.target?.area?.shape) && (e.target.area.count === undefined || (e.target.area.shape === 'cube' && Number.isInteger(e.range) && e.range > 0)) && e.target.area.placed === undefined && e.duration === 'instant' && e.zone === undefined)) say('an `objects` step is for an instant spell with no zone whose target is a cone, a sphere, a cube or a cylinder (one area, or cubes the caster joins within a range)');
  // `objects: { outline: { dim } }` (Faerie Fire): the one `objects` op for a spell that lasts: Concentration, one area, no zone. The objects are marked on the cast's own lasting effect, which takes the marks off when it ends.
  if (seen.objectsOutline && !(['cone', 'sphere', 'cube', 'cylinder'].includes(e.target?.area?.shape) && e.target.area.count === undefined && e.target.area.placed === undefined && e.duration !== 'instant' && e.concentration === true && e.zone === undefined)) say('an `objects: { outline }` step is for a spell with Concentration and no zone whose target is one cone, sphere, cube or cylinder');
  if (seen.overgrow && !(e.target?.area?.shape === 'sphere' && Number.isInteger(e.range) && e.range > 0 && e.duration === 'instant')) say('an `overgrow` step is for an instant spell whose target is a sphere aimed at a point within its range');
  // An `upfall` step is for a lasting spell laid out as a cylinder within range, whose zone goes off on `enter` (it takes in the creatures that come in later) and whose steps are that one step (the zone's own `effects` may say it alone, so a `manual` line is not repeated at each entry).
  // A `levitate` step is for a Concentration spell aimed at one creature, with no zone: the creature is held for as long as the effect lasts.
  if (seen.levitate && !(e.concentration === true && isDuration(e.duration) && e.duration !== 'instant' && e.target?.creature && !e.target.area && (e.target.creature.count ?? 1) === 1 && e.zone === undefined && e.higher?.targets === undefined && e.higher?.slot?.targets === undefined)) say('a `levitate` step is for a Concentration spell aimed at one creature (`target.creature.count` 1, no `higher.targets`), with no zone');
  if (seen.upfall && !(e.target?.area?.shape === 'cylinder' && Number.isInteger(e.range) && e.range > 0 && isDuration(e.duration) && e.duration !== 'instant' && e.concentration === true && e.zone?.on?.includes?.('enter') && (e.zone.effects === undefined || (e.zone.effects.length === 1 && e.zone.effects[0]?.upfall === true)) && e.effects.filter((st) => !(st && 'manual' in st)).length === 1)) say('an `upfall` step is the only working step (a `manual` one may stand beside it) of a Concentration spell whose target is a cylinder aimed at a point within its range, with a zone that goes off on `enter`');
  // A spell aimed at the dead has a revive step, and a revive step is for a spell aimed at the dead (a creature that is up has nothing to revive).
  if (e.target?.creature?.dead === true && !seen.revive) say('a spell aimed at a dead creature (`target.creature.dead`) needs a `revive` step');
  if (seen.revive && e.target?.creature?.dead !== true) say('a `revive` step is for a spell whose creature target says `dead: true`');
  // A `dispel` step with `zones` works on the area of the spell that has it: the spell is aimed at an area, and does not name a creature or an object.
  if (e.effects.some((st) => st && 'dispel' in st && st.zones !== undefined) && e.target?.area === undefined) say('a `dispel` step with `zones` is for a spell aimed at an area');
  // `objects: { disintegrate: true }` (Disintegrate: "the target can be a nonmagical object"): a spell aimed at a creature or a map object, one that does not last, with no zone; the cast names the object (`object`).
  if (seen.objectsDisintegrate && !(e.target?.creature !== undefined && e.target.object !== undefined && e.duration === 'instant' && e.zone === undefined)) say('an `objects: { disintegrate: true }` step is for an instant spell with no zone whose target is `{ creature, object: {} }`');
  // A light step with `object: true` (Light, #1536): the spell is the caster's own (`target: { self: true }`), reaches by touch and lasts, so the object the cast may name is one the caster touches.
  if (e.effects.some((st) => st && st.light !== undefined && st.object === true) && !(e.target?.self === true && e.range === 'touch' && isDuration(e.duration) && e.duration !== 'instant' && e.zone === undefined && e.terrain === undefined)) say('a light step with `object: true` is for a lasting spell aimed at its caster (`target: { self: true }`) with a range of touch, no zone and no terrain');
  // A spell aimed at a map object names it in the cast and sees it within its range: a range in feet, and nothing that lasts (a zone, terrain or a reaction), which would have no creature or place to hang on.
  if (e.target?.object !== undefined) {
    if (!(isInt(e.range) && e.range > 0)) say('a spell aimed at a map object needs a range in feet');
    if (e.reaction !== undefined || e.zone !== undefined || e.terrain !== undefined || e.choice !== undefined || e.hit !== undefined) say('a spell aimed at a map object is not a reaction, a zone, terrain, a choice or a hit');
    if (e.target.creature !== undefined) { if (!e.effects.some((st) => 'dispel' in st || st.objects?.disintegrate === true)) say('a spell aimed at a creature or a map object has a `dispel` step (or an `objects: { disintegrate: true }` step) to work on it'); }
    else if (!e.effects.some((st) => 'set' in st || 'reveal' in st)) say('a spell aimed at a map object has a `set` or `reveal` step to work on it');
  }
  // A spell aimed at a wall names a point on it in the cast and reaches it within its range (touch, or feet): nothing that lasts, and a `cut` step to work on it.
  if (e.target?.wall !== undefined) {
    if (!(e.range === 'touch' || (isInt(e.range) && e.range > 0))) say('a spell aimed at a wall needs a range: touch, or feet');
    if (e.reaction !== undefined || e.zone !== undefined || e.terrain !== undefined || e.hit !== undefined) say('a spell aimed at a wall is not a reaction, a zone, terrain or a hit');
    if (!e.effects.some((st) => 'cut' in st || 'meld' in st)) say('a spell aimed at a wall has a `cut` step (or a `meld` step) to work on it');
  }
  if (seen.teleport && !(e.target?.self && e.effects.some((st) => 'teleport' in st))) say('a `teleport` step is for a spell aimed at its caster, in its own list of steps');
  if (e.tier === 'auto' && seen.manual) say('marked auto but contains a manual step');
  if (e.tier === 'manual' && !seen.manual) say('marked manual but has no manual step');
  // A summon step works from the caster, on spaces it names within the spell's range: one, in the spell's own
  // list of steps (not under a roll), in a spell aimed at its caster with a range in feet.
  if (seen.summons) {
    if (seen.summons.length > 1 || !e.effects.some((st) => 'summon' in st)) say('a spell has one summon step, in its own list of steps');
    if (!e.target?.self) say('a spell with a summon step is aimed at its caster (`target: { self: true }`); the spaces are named when it is cast');
    if (!(isInt(e.range) && e.range > 0)) say('a spell with a summon step needs a range in feet');
    if (e.reaction !== undefined || e.zone !== undefined) say('a summon step is not for a reaction or a zone');
    // A `count` that grows with the slot makes 1 to SUMMON_MOST creatures at every level the spell can be cast at.
    for (const field of ['count', 'reassert']) {
      const c = seen.summons[0][field];
      if (c && typeof c === 'object' && isInt(e.level)) for (let l = Math.max(1, e.level); l <= 9; l++) {
        const n = (c.base ?? 0) + c.slot * (l - (c.above ?? 0));
        if (!(isInt(n) && n >= 1 && n <= SUMMON_MOST)) { say(`a summon step's \`${field}\` makes ${n} creatures at level ${l}: it must be 1 to ${SUMMON_MOST} at every level the spell is cast at`); break; }
      }
    }
  }
}
// What grows when a spell is cast higher: `level` (a cantrip's damage dice by character level),
// `targets` (how many it aims at by character level), and `slot`, per slot level above its own:
// `damage` or `heal` dice added, `times` more damage rolls, `targets` more creatures.
function lintHigher(e, say) {
  const h = e.higher;
  if (h === undefined) return;
  if (!h || typeof h !== 'object') return say('`higher` must be an object');
  for (const k of Object.keys(h)) if (!['level', 'targets', 'slot', 'range', 'duration'].includes(k)) say(`\`higher.${k}\` is not something a spell can grow by`);
  const byLevel = (x, ok) => x && typeof x === 'object' && Object.entries(x).every(([l, v]) => isInt(+l) && +l >= 1 && +l <= 20 && ok(v));
  if (h.level !== undefined && !byLevel(h.level, isDice)) say('`higher.level` gives dice by character level');
  if (h.targets !== undefined && !byLevel(h.targets, (v) => isInt(v) && v >= 1 && v <= 20)) say('`higher.targets` gives a number of targets by character level');
  if (h.targets !== undefined && !e.target?.creature) say('`higher.targets` is for a spell aimed at creatures');
  // `range`: the spell's range in feet by character level (Spare the Dying: 30 at 5, 60 at 11, 120 at 17), each a multiple of 5 and longer than the spell's own.
  if (h.range !== undefined && !byLevel(h.range, (v) => isInt(v) && v % 5 === 0 && v > (typeof e.range === 'number' ? e.range : 0) && v <= 1000)) say('`higher.range` gives a range in feet (a multiple of 5, longer than the spell\'s own) by character level');
  if (h.range !== undefined && typeof e.range !== 'number') say('`higher.range` is for a spell with a range in feet');
  if (h.slot !== undefined) {
    for (const k of Object.keys(h.slot ?? {})) if (!['damage', 'heal', 'tempHp', 'times', 'targets', 'value', 'hours', 'size', 'allDamage'].includes(k)) say(`\`higher.slot.${k}\` is not something a spell can grow by`);
    for (const k of ['damage', 'heal', 'tempHp']) if (h.slot[k] !== undefined && !isDice(h.slot[k])) say(`\`higher.slot.${k}\` must be dice${diceWhy(h.slot[k])}`);
    for (const k of ['times', 'targets', 'value', 'hours', 'size']) if (h.slot[k] !== undefined && !(isInt(h.slot[k]) && h.slot[k] > 0)) say(`\`higher.slot.${k}\` must be a positive whole number`);
    // `hours` (Magic Circle: "The duration increases by 1 hour for each spell slot level above 3"): hours of duration added for each slot level above the spell's own, on a spell that lasts a whole number of hours.
    if (h.slot.hours !== undefined && !(/^\d+ hours?$/.test(e.duration) && e.zone?.ward === true)) say('`higher.slot.hours` is for a spell whose duration is a number of hours, and a circle (`zone.ward`)');
    if (h.slot.targets !== undefined && !e.target?.creature && !e.target?.area?.choose) say('`higher.slot.targets` is for a spell aimed at creatures');
    // `size` (Fog Cloud, Confusion: "the radius increases by 20 feet for each slot level above 1"): feet added to the area's `size` (and to the zone, the terrain and the cells laid out from it) for each slot level above the spell's own.
    // A multiple of 5, on a spell with a sized area that the engine lays out (not a space of its own, not several shapes), whose size at a 9th-level slot is still one an area may have.
    if (h.slot.size !== undefined) {
      const a = e.target?.area;
      if (!a || !isInt(a.size) || a.space !== undefined || a.count !== undefined || a.placed === true) say('`higher.slot.size` is for a spell with one area of a size (a sphere, cylinder, cube, cone, line or Emanation), not a space of its own or several shapes');
      else if (e.terrain?.difficult === 'foes' || e.terrain?.difficult === 'others') say('`higher.slot.size` does not grow the Emanation of `terrain.difficult` (it has its own `terrain.size`): leave it out');
      else if (isInt(h.slot.size) && h.slot.size > 0) {
        if (h.slot.size % 5 !== 0) say('`higher.slot.size` is a whole number of feet, a multiple of 5');
        if (isInt(e.level) && e.level >= 1 && e.level < 9 && a.size + h.slot.size * (9 - e.level) > 1000) say('`higher.slot.size` makes the area over 1,000 feet at a 9th-level slot');
      }
    }
    // `allDamage` (Flame Strike: "The Fire damage and the Radiant damage increase by 1d6"): `damage` is added to every damage step of the spell, not only the first. It needs `damage`, a spell with two or more damage steps, and plain dice of the same size in each.
    if (h.slot.allDamage !== undefined) {
      if (h.slot.allDamage !== true) say('`higher.slot.allDamage` is true, or left out');
      else if (h.slot.damage === undefined) say('`higher.slot.allDamage` says that `higher.slot.damage` grows every damage step: it needs `damage`');
      else if (isDice(h.slot.damage)) {
        const steps = [], collect = (list) => { for (const st of Array.isArray(list) ? list : []) { if (!st || typeof st !== 'object') continue; if ('damage' in st) steps.push(st); for (const b of BRANCHES) if (b !== 'eachTurn') collect(st[b]); } };
        collect(e.effects); collect(e.zone?.effects);      // a zone's own steps grow too (casting.js runs scaleSteps on them)
        const side = /^\d+d(\d+)$/.exec(h.slot.damage)?.[1];
        if (steps.length < 2) say('`higher.slot.allDamage` is for a spell with two or more damage steps (one grows by `damage` alone)');
        else if (!side || steps.some((st) => !(typeof st.damage === 'string' && new RegExp(`^\\d+d${side}$`).test(st.damage)))) say('`higher.slot.allDamage` adds `damage` to each damage step, so each must be plain dice (like 5d6) of the same size as the dice added');
      }
    }
  }
  // `duration` (Hunter's Mark, Dominate Beast, Dominate Monster): a table by slot level of the duration that level and every one above it gives, until the next entry. Each key is a slot level above the spell's own (to 9), each duration is a
  // plain one longer than the one before it (the spell's own first), and the spell is one that lasts. Not with `slot.hours`, which also lengthens the duration.
  if (h.duration !== undefined) {
    const d = h.duration, DUR = /^[1-9]\d* (round|minute|hour|day)s?$/;
    if (!d || typeof d !== 'object' || Array.isArray(d) || !Object.keys(d).length) say('`higher.duration` is a table by slot level: { "5": "10 minutes" }');
    else if (!DUR.test(e.duration)) say('`higher.duration` is for a spell that lasts a number of rounds, minutes, hours or days');
    else {
      if (h.slot?.hours !== undefined) say('`higher.duration` and `higher.slot.hours` both lengthen the duration: use one');
      const minutes = (x) => { const m = /^(\d+) (round|minute|hour|day)s?$/.exec(x); return m ? +m[1] * { round: 0.1, minute: 1, hour: 60, day: 1440 }[m[2]] : null; };
      let before = minutes(e.duration);
      for (const l of Object.keys(d).sort((x, y) => x - y)) {
        const m = DUR.test(d[l]) ? minutes(d[l]) : null;
        if (!(/^[1-9]$/.test(l) && +l > e.level)) say(`\`higher.duration.${l}\` is not a slot level above the spell's own (${e.level}) up to 9`);
        else if (m === null) say(`\`higher.duration.${l}\` is a duration like "10 minutes"`);
        else if (before !== null && m <= before) say(`\`higher.duration.${l}\` (${d[l]}) is not longer than the duration before it`);
        if (m !== null) before = m;
      }
    }
  }
}
const SENSES = ['darkvision', 'blindsight', 'tremorsense', 'truesight'];
// A senses map gives a range in feet, a multiple of 5, for some of the four special senses.
const validSenses = (v) => !!v && typeof v === 'object' && !Array.isArray(v) && Object.entries(v).every(([k, f]) => SENSES.includes(k) && isInt(f) && f >= 0 && f <= 1000 && f % 5 === 0);
// The animals the SRD sells as mounts ("Mounts and Other Animals", SRD 5.2.1 22627-22680): Camel, Elephant, Draft
// Horse, Riding Horse, Mastiff, Mule, Pony, Warhorse. "Domesticated horses, mules, and similar creatures" are trained
// to accept a rider; "appropriate anatomy" for any other creature is the DM's (who may send `mount` for it).
export const MOUNTS = ['camel', 'elephant', 'draft-horse', 'riding-horse', 'mastiff', 'mule', 'pony', 'warhorse'];
// `baked`: a template made from a summon block (summons.js), whose CR is none (`cr: null`) and XP 0.
function lintMonster(e, say, baked = false) {
  lintCommon(e, say);
  lintNoSummonAmounts(e, say);
  if (!SIZES.includes(e.size)) say(`unknown size "${e.size}"`);
  if (!isText(e.type)) say('needs a creature type');
  if (baked ? !(e.cr === null && e.xp === 0) : !(typeof e.cr === 'number' && e.cr >= 0)) say(baked ? 'a baked summon block has cr null and xp 0' : 'cr must be a number');
  if (!(isInt(e.xp) && e.xp >= 0)) say('xp must be a whole number of Experience Points');
  for (const k of ['ac', 'hp', 'pb']) if (!(isInt(e[k]) && e[k] > 0)) say(`${k} must be a positive whole number`);
  if (!e.speed || !Object.keys(e.speed).length || !Object.entries(e.speed).every(([m, v]) => MOVE_MODES.includes(m) && v >= 0)) say(`speed must give feet for one or more of: ${MOVE_MODES.join(', ')}`);
  if (!e.abilities || !ABILITIES.every((a) => isInt(e.abilities[a]))) say('abilities must give all six scores');
  for (const k of ['resist', 'vulnerable', 'immune']) if (!allOf(DAMAGE_TYPES)(e[k])) say(`${k} must be a list of damage types`);
  if (e.senses !== undefined && !validSenses(e.senses)) say(`senses must give whole feet, in multiples of 5, for only: ${SENSES.join(', ')}`);
  // `saves` is the SAVE column of the stat block: a whole-number bonus for the abilities whose saving throw differs from the plain modifier.
  if (e.saves !== undefined && !(e.saves && typeof e.saves === 'object' && !Array.isArray(e.saves) && Object.keys(e.saves).length > 0 && Object.entries(e.saves).every(([k, v]) => ABILITIES.includes(k) && isInt(v) && v >= -10 && v <= 30))) say(`saves must give a whole-number bonus for one or more of: ${ABILITIES.join(', ')}`);
  // `initiative` is the stat block's Initiative modifier, which can differ from Dexterity (it adds Proficiency for some monsters).
  if (e.initiative !== undefined && !(isInt(e.initiative) && e.initiative >= -10 && e.initiative <= 40)) say('initiative must be a whole number, the stat block\'s Initiative modifier');
  // `languages` is the stat block's Languages line, one piece of text per language or ability to speak (an empty list: none). Data only: the engine does not use it.
  if (e.languages !== undefined && !(Array.isArray(e.languages) && e.languages.length <= 12 && e.languages.every((x) => isText(x) && x.length <= 120))) say('languages must be a list of short texts (empty for none)');
  if (e.skills !== undefined && !(e.skills && Object.entries(e.skills).every(([k, v]) => Object.hasOwn(SKILLS, k) && isInt(v)))) say('skills must give a whole-number bonus for each skill named');
  // `mount: 'trained'`: an animal trained to accept a rider, so a rider on its side controls it (SRD "Controlling a
  // Mount"; docs/specs/companions.md, Decision 8). Only the eight the SRD sells as mounts carry it (MOUNTS).
  if (e.mount !== undefined && e.mount !== 'trained') say('mount is "trained" (an animal trained to accept a rider), or left out');
  if (e.mount !== undefined && !baked && !MOUNTS.includes(e.id)) say(`mount: "trained" is only for the animals the SRD sells as mounts (${MOUNTS.join(', ')})`);
  const ids = new Set();
  for (const t of e.traits ?? []) {
    const sub = (m) => say(`trait ${t.id}: ${m}`);
    if (!ID.test(t.id ?? '')) sub('id must be kebab-case');
    if (!isText(t.name) || !isText(t.text)) sub('needs a name and text');
    if (!Array.isArray(t.modifiers)) sub('needs a modifiers list (it may be empty)');
    else for (const m of t.modifiers) { lintModifier(m, sub); if (m.op === 'critDie') sub('`critDie` is for a character\'s weapon attack (a creature\'s own attack is its action\'s steps, which roll no weapon die of their own to add to)'); }
    // A Reaction the engine takes by standing instruction: { on: 'hit', ac, attack?, manual? }.
    // `ac` is added to its Armor Class against the attack that hit (Parry); `attack` limits it to
    // melee or ranged attack rolls; `manual` is the rest of it, told to the DM when it is taken.
    if (t.reaction !== undefined) {
      const r = t.reaction;
      if (!r || typeof r !== 'object' || !Object.keys(r).every((k) => ['on', 'ac', 'attack', 'manual'].includes(k))) sub('reaction is { on: "hit", ac, attack?, manual? }');
      else {
        if (r.on !== 'hit') sub('reaction.on is "hit"');
        if (!(isInt(r.ac) && r.ac > 0 && r.ac <= 10)) sub('reaction.ac is a whole number from 1 to 10');
        if (r.attack !== undefined && !['melee', 'ranged'].includes(r.attack)) sub('reaction.attack is "melee" or "ranged"');
        if (r.manual !== undefined && !isText(r.manual)) sub('reaction.manual is text for the DM');
      }
    }
    // `dragFree: true` (docs/specs/grapple-shove.md, Decision 7): it needn't spend extra movement to move a creature it is grappling (Abduct).
    if (t.dragFree !== undefined && t.dragFree !== true) sub('dragFree is true or left out');
    // `flyby: true` (docs/specs/rules-expansion.md, "Build notes: Flyby", #726 job 9): it provokes no Opportunity Attack when it flies out of an enemy's reach (SRD Flyby); a move along the ground provokes as anyone's does (#1521, #1633).
    if (t.flyby !== undefined && t.flyby !== true) sub('flyby is true or left out');
    // `masterHeal: { within }` (#464, C9c; the Otherworldly Steed's Life Bond): when its master regains Hit Points from a spell
    // of level 1 or higher while within `within` feet of it, it regains the same number (engine/rolls.js, heal).
    if (t.masterHeal !== undefined && !(t.masterHeal && Object.keys(t.masterHeal).length === 1 && isInt(t.masterHeal.within) && t.masterHeal.within > 0 && t.masterHeal.within <= 120 && t.masterHeal.within % 5 === 0)) sub('masterHeal is { within: feet }');
    // `cast` (DEBT M6, stage 1; docs/specs/ai-casting.md, "Monster spellcasting (M6), stage 1"): the trait casts spells from the stat block.
    if (t.cast !== undefined) for (const m of monsterCastProblems(t.cast, e)) sub(m);
  }
  // A creature has one spellcasting ability (`castAbil`): every trait that casts names the same one, as the SRD's "using the same spellcasting ability as Spellcasting" does.
  const castAbils = new Set((e.traits ?? []).filter((t) => isObj(t?.cast) && ABILITIES.includes(t.cast.ability)).map((t) => t.cast.ability));
  if (castAbils.size > 1) say('every trait that casts spells uses the same spellcasting ability');
  // The features the engine makes of them (engine/sheets.js, `blockCasts`) take the trait's id, or the trait's id and a number: no two may meet, nor meet a trait's own id.
  const castIds = (e.traits ?? []).flatMap((t) => (isObj(t?.cast) && Array.isArray(t.cast.groups) ? monsterCastIds(t) : []));
  if (new Set(castIds).size !== castIds.length || castIds.some((id) => (e.traits ?? []).some((t) => t?.id === id && !(isObj(t.cast) && Array.isArray(t.cast.groups) && t.cast.groups.length === 1)))) say('the casting traits\' groups take the ids <trait id> or <trait id>-<n>: they may not meet one another or another trait\'s id');
  if (seenCounter(e.actions)) say('a `counter` step is for a spell cast as a Reaction to a spell being cast');
  if (e.conditionImmune !== undefined && !(allOf(CONDITIONS)(e.conditionImmune) && e.conditionImmune.length > 0)) say('conditionImmune must be a list of conditions');
  if (!Array.isArray(e.actions) || !e.actions.length) say('needs one or more actions');
  for (const a of e.actions ?? []) {
    const sub = (m) => say(`action ${a.id}: ${m}`);
    if (!ID.test(a.id ?? '')) sub('id must be kebab-case');
    if (ids.has(a.id)) sub('duplicate action id');
    ids.add(a.id);
    if (!isText(a.name) || !isText(a.text)) sub('needs a name and text');
    lintUses(a, sub);
    if (a.multiattack !== undefined) {
      // Multiattack: an action whose effect is to make other actions of the same creature.
      if (a.effects !== undefined || a.target !== undefined) sub('a multiattack action has no target and no effects of its own');
      if (a.recharge !== undefined || a.uses !== undefined) sub('a multiattack action has no recharge or uses');
      lintMultiattack(a.multiattack, e.actions, a.id, sub);
      continue;
    }
    lintTarget(a.target, sub);
    // A creature's action says how far it reaches (`reach`, melee) or shoots (`range`): with neither the engine cannot tell who it can
    // aim at (a spell has its range on the spell, so this is for a creature's action only; #421).
    if (a.target?.creature && typeof a.target.creature === 'object' && a.target.creature.reach === undefined && a.target.creature.range === undefined) sub('a creature target needs `reach` (feet, for a melee attack) or `range` ([normal, long] feet)');
    const seen = lintSteps(a.effects, sub, undefined, false, true);
    lintMonsterWhile(a.effects, sub);
    // A creature's action has no spell attack bonus and no spellcasting modifier of its own (a spell takes them from its caster; the engine
    // gives an action neither), so a spell attack roll and a heal or Temporary Hit Points that add a modifier would have no number (#421).
    if (Array.isArray(a.effects)) walkSteps(a.effects, (st) => {
      if (st && 'attack' in st && st.kind === 'spell') sub('a creature\'s action has no spell attack bonus: make it a weapon attack with the bonus the stat block gives (`kind: "weapon"`, `bonus`)');
      if (st && ('heal' in st || 'tempHp' in st) && st.addMod !== undefined) sub('a creature\'s action has no spellcasting modifier to add: give the whole amount in the dice (`addMod` is for a spell)');
    });
    // A condition that ends with the grapple needs a hold in the same action to end with.
    if (Array.isArray(a.effects)) {
      let held = false, tied = false;
      walkSteps(a.effects, (st) => { if (st?.condition === 'grappled' && st.escape !== undefined) held = true; if (st?.whileHeld) tied = true; });
      if (tied && !held) sub('`whileHeld` needs a Grappled step with `escape` in the same action');
    }
    if (e.tier === 'auto' && seen.manual) sub('the monster is marked auto but this action has a manual step');
    if (seen.summons) sub('a summon step is for a spell (a creature\'s action that summons is the DM\'s for now)');
  }
  lintLegendary(e, say);
}
// ----- legendary actions and Legendary Resistance (docs/specs/legendary.md, Decision 1) -----
// One optional key on a monster: `legendary: { actions?: { uses, options }, resistance?: { day }, lair?: { uses?, resistance?, xp? } }`.
// `again: 'nextTurn'` is "can't take this action again until the start of its next turn"; `move.speed` is how much of its Speed a
// move takes. `cost` is for a homebrew pack's older blocks ("Costs 2 Actions"); SRD 5.2.1 never needs it.
export const LEGENDARY_AGAIN = ['nextTurn'];
export const LEGENDARY_SPEEDS = ['half', 'full'];
export const LEGENDARY_LIMITS = Object.freeze({ uses: 5, options: 8, cost: 3, use: 3, resistance: 10, text: 400 });
export const LEGENDARY_KEYS = ['actions', 'resistance', 'lair'];
export const LEGENDARY_OPTION_KEYS = ['id', 'name', 'text', 'cost', 'move', 'use', 'target', 'effects', 'again', 'manual'];
export const LEGENDARY_MOVE_KEYS = ['speed', 'mode', 'provokes', 'after'];
// Until L1b (the window) lands, the seven monsters that carry a block still carry their "Legendary Actions" and "Legendary Resistance"
// traits too, so the DM's "You run" card keeps telling the DM about them: nothing here objects to a monster holding both. L1b takes the traits out.
function lintLegendary(e, say) {
  const L = e.legendary;
  if (L === undefined) return;
  const sub = (m) => say(`legendary: ${m}`);
  if (!isObj(L) || !Object.keys(L).length || !Object.keys(L).every((k) => LEGENDARY_KEYS.includes(k))) return sub(`is { ${LEGENDARY_KEYS.map((k) => `${k}?`).join(', ')} }, with at least one`);
  const lim = LEGENDARY_LIMITS, A = L.actions;
  if (A !== undefined) {
    const act = (m) => say(`legendary actions: ${m}`);
    if (!isObj(A) || !Object.keys(A).every((k) => ['uses', 'options'].includes(k))) act('is { uses, options }');
    else {
      if (!(isInt(A.uses) && A.uses >= 1 && A.uses <= lim.uses)) act(`uses is a whole number from 1 to ${lim.uses}`);
      if (!(Array.isArray(A.options) && A.options.length >= 1 && A.options.length <= lim.options)) act(`options is a list of 1 to ${lim.options}`);
      else {
        const seen = new Set(), own = new Map((e.actions ?? []).filter((a) => a && typeof a.id === 'string').map((a) => [a.id, a]));
        for (const o of A.options) {
          const so = (m) => say(`legendary option ${isObj(o) && typeof o.id === 'string' ? o.id : '?'}: ${m}`);
          if (!isObj(o)) { so('is not an object'); continue; }
          const bad = Object.keys(o).filter((k) => !LEGENDARY_OPTION_KEYS.includes(k));
          if (bad.length) so(`"${bad[0]}" is not something an option has`);
          if (!ID.test(o.id ?? '')) so('id must be kebab-case');
          else if (seen.has(o.id)) so('duplicate option id');
          seen.add(o.id);
          if (!isText(o.name)) so('needs a name');
          if (!isText(o.text) || o.text.length > lim.text) so(`needs text, in our own words, of at most ${lim.text} letters`);
          if (o.cost !== undefined && !(isInt(o.cost) && o.cost >= 1 && o.cost <= lim.cost && (!isInt(A.uses) || o.cost <= A.uses))) so(`cost is a whole number from 1 to ${lim.cost}, and no more than the uses`);
          if (o.again !== undefined && !LEGENDARY_AGAIN.includes(o.again)) so(`again is ${LEGENDARY_AGAIN.map((x) => `"${x}"`).join(', ')}`);
          if (o.manual !== undefined && !isText(o.manual)) so('manual is text for the DM');
          if (o.move !== undefined) {
            const m = o.move;
            if (!isObj(m) || !Object.keys(m).every((k) => LEGENDARY_MOVE_KEYS.includes(k))) so('move is { speed, mode?, provokes?, after? }');
            else {
              if (!LEGENDARY_SPEEDS.includes(m.speed)) so(`move.speed is ${LEGENDARY_SPEEDS.map((x) => `"${x}"`).join(' or ')}`);
              if (m.mode !== undefined && !(MOVE_MODES.includes(m.mode) && e.speed && e.speed[m.mode] > 0)) so('move.mode is a way of moving the monster has');
              if (m.provokes !== undefined && m.provokes !== false) so('move.provokes is false (without provoking Opportunity Attacks) or left out');
              if (m.after !== undefined && m.after !== true) so('move.after is true (it moves after the rest) or left out');
            }
          }
          if (o.use !== undefined) {
            if (!Array.isArray(o.use) || !o.use.length || o.use.length > lim.use || new Set(o.use).size !== o.use.length) so(`use is a list of 1 to ${lim.use} different ids of the monster's own actions`);
            else for (const id of o.use) {
              if (!own.has(id)) so(`use names "${id}", which is not an action of this monster`);
              else if (own.get(id).multiattack !== undefined) so(`use names "${id}", a Multiattack: an option makes one attack, never a Multiattack`);
            }
            if (o.target !== undefined || o.effects !== undefined) so('an option that uses an action of its own has no target or effects (use or effects, not both)');
          }
          if (o.target !== undefined || o.effects !== undefined) {
            if (o.use === undefined) {
              lintTarget(o.target, so);
              if (o.target?.creature && typeof o.target.creature === 'object' && o.target.creature.reach === undefined && o.target.creature.range === undefined) so('a creature target needs `reach` (feet, for a melee attack) or `range` ([normal, long] feet)');
              const sn = lintSteps(o.effects, so, undefined, false, true);
              lintMonsterWhile(o.effects, so);
              if (Array.isArray(o.effects)) walkSteps(o.effects, (st) => { if (st && 'attack' in st && st.kind === 'spell') so('an option has no spell attack bonus: make it a weapon attack with the bonus the stat block gives'); });
              if (e.tier === 'auto' && sn.manual) so('the monster is marked auto but this option has a manual step');
              if (sn.summons) so('a summon step is for a spell');
            }
          }
          if (o.manual !== undefined && e.tier === 'auto') so('the monster is marked auto but this option is the DM\'s (manual)');
          if (o.use === undefined && o.effects === undefined && o.manual === undefined) so('does nothing: it needs `use`, `effects` or `manual`' + (o.move !== undefined ? ' beside its move' : ''));
        }
      }
    }
  }
  const R = L.resistance;
  if (R !== undefined && !(isObj(R) && Object.keys(R).length === 1 && isInt(R.day) && R.day >= 1 && R.day <= lim.resistance)) sub(`resistance is { day }, a whole number from 1 to ${lim.resistance}`);
  const Lair = L.lair;
  if (Lair !== undefined) {
    if (!isObj(Lair) || !Object.keys(Lair).length || !Object.keys(Lair).every((k) => ['uses', 'resistance', 'xp'].includes(k))) sub('lair is { uses?, resistance?, xp? }, with at least one');
    else {
      const lair = (m) => sub(`lair ${m}`);
      if (Lair.uses !== undefined && !(isInt(Lair.uses) && isObj(A) && isInt(A.uses) && Lair.uses >= A.uses && Lair.uses <= lim.uses)) lair(`uses is a whole number, at least its legendary action uses and at most ${lim.uses}`);
      if (Lair.resistance !== undefined && !(isInt(Lair.resistance) && isObj(R) && isInt(R.day) && Lair.resistance >= R.day && Lair.resistance <= lim.resistance)) lair(`resistance is a whole number, at least its Legendary Resistance a day and at most ${lim.resistance}`);
      if (Lair.xp !== undefined && !(isInt(Lair.xp) && isInt(e.xp) && Lair.xp >= e.xp)) lair('xp is a whole number, at least its plain xp');
    }
  }
}
// How often an action can be used: `recharge: [min, 6]` (rolled at the start of each of its turns
// once spent) or `uses: { per: 'day', n }`. `time: 'bonus'` makes it a Bonus Action.
// ----- a monster's spellcasting (DEBT M6, stage 1; docs/specs/ai-casting.md, "Monster spellcasting (M6), stage 1") -----
// A trait's `cast`: { ability, dc?, attack?, groups: [group, ...] }. `ability` is the stat block's spellcasting ability; `dc` and `attack` are
// its printed spell save DC and spell attack bonus, which must be what the engine works out from the ability (8 + Proficiency Bonus + the
// modifier, and Proficiency Bonus + the modifier), for the engine reads them that way everywhere a spell of the creature asks (engine/shared.js,
// `spellStats`). A group is one line of the stat block's list, cast as a hero's feature with `freeCast` casts: { spells, atWill } (no uses), or
// { spells, day } (a pool of `day` uses shared by its spells, back on a Long Rest: "2/Day Each" is one group for each spell), with `level`
// (the "level 7 version": cast as from a slot of that level) and `self` (on the caster only).
export const MONSTER_CAST_KEYS = ['ability', 'dc', 'attack', 'groups', 'inAc'];
export const MONSTER_CAST_GROUP_KEYS = ['spells', 'atWill', 'day', 'level', 'self'];
export const MONSTER_CAST_LIMITS = Object.freeze({ groups: 12, spells: 12, day: 6 });
// The ids the engine gives the features made of a casting trait's groups: the trait's own for one group, else `<trait id>-<n>`.
export const monsterCastIds = (t) => (t.cast.groups.length === 1 ? [t.id] : t.cast.groups.map((_, i) => `${t.id}-${i + 1}`));
function monsterCastProblems(c, e) {
  if (!isObj(c)) return ['cast is { ability, dc?, attack?, groups }'];
  const out = [], lim = MONSTER_CAST_LIMITS;
  for (const k of Object.keys(c)) if (!MONSTER_CAST_KEYS.includes(k)) out.push(`cast has no "${String(k).slice(0, 30)}"`);
  if (!ABILITIES.includes(c.ability)) out.push(`cast.ability is the spellcasting ability (${ABILITIES.join(', ')})`);
  else if (isInt(e?.pb) && isInt(e?.abilities?.[c.ability])) {
    const m = e.pb + Math.floor((e.abilities[c.ability] - 10) / 2);
    if (c.dc !== undefined && c.dc !== 8 + m) out.push(`cast.dc ${c.dc} is not 8 + Proficiency Bonus + the ${c.ability} modifier (${8 + m}), which is the DC the engine uses: a stat block whose printed DC differs is not entered this way (DEBT M6)`);
    if (c.attack !== undefined && c.attack !== m) out.push(`cast.attack ${c.attack} is not Proficiency Bonus + the ${c.ability} modifier (${m}), which is the bonus the engine uses: a stat block whose printed bonus differs is not entered this way (DEBT M6)`);
  }
  if (c.dc !== undefined && !(isInt(c.dc) && c.dc >= 1 && c.dc <= 40)) out.push('cast.dc is the stat block\'s spell save DC, a whole number');
  if (c.attack !== undefined && !(isInt(c.attack) && c.attack >= -10 && c.attack <= 30)) out.push('cast.attack is the stat block\'s spell attack bonus, a whole number');
  if (!(Array.isArray(c.groups) && c.groups.length >= 1 && c.groups.length <= lim.groups)) { out.push(`cast.groups is a list of 1 to ${lim.groups} groups`); return out; }
  const seen = new Set();
  c.groups.forEach((g, i) => {
    const at = `cast.groups[${i}]`;
    if (!isObj(g)) return out.push(`${at} is { spells, atWill or day, level?, self? }`);
    for (const k of Object.keys(g)) if (!MONSTER_CAST_GROUP_KEYS.includes(k)) out.push(`${at} has no "${String(k).slice(0, 30)}"`);
    if (!(Array.isArray(g.spells) && g.spells.length >= 1 && g.spells.length <= lim.spells && g.spells.every((id) => typeof id === 'string' && ID.test(id)) && new Set(g.spells).size === g.spells.length)) out.push(`${at}.spells lists 1 to ${lim.spells} spell ids, each once`);
    else for (const id of g.spells) { if (seen.has(id)) out.push(`${at}: "${id}" is in two groups of the trait`); seen.add(id); }
    if ((g.atWill !== undefined) === (g.day !== undefined)) out.push(`${at} is at will (atWill: true) or so many a day (day), one of the two`);
    if (g.atWill !== undefined && g.atWill !== true) out.push(`${at}.atWill is true or left out`);
    if (g.day !== undefined && !(isInt(g.day) && g.day >= 1 && g.day <= lim.day)) out.push(`${at}.day is how many a day, 1 to ${lim.day}`);
    if (g.level !== undefined && !(isInt(g.level) && g.level >= 1 && g.level <= 9)) out.push(`${at}.level is the level it is cast at, 1 to 9`);
    if (g.self !== undefined && g.self !== true) out.push(`${at}.self is true or left out`);
  });
  // `inAc: [spell ids]` (#1536; docs/specs/rules-expansion.md, "Build notes: Light on an object and Mage Armor on a monster"): the spells of these groups that the block's Armor Class already counts
  // (the SRD's Mage and Archmage: "Mage Armor (included in AC)"). Such a spell cast on the creature changes nothing about its Armor Class (engine/rolls.js `modifier`); the number without the
  // spell is not printed, so the engine holds none.
  if (c.inAc !== undefined) {
    if (!(Array.isArray(c.inAc) && c.inAc.length >= 1 && c.inAc.length <= 4 && new Set(c.inAc).size === c.inAc.length && c.inAc.every((id) => typeof id === 'string' && ID.test(id)))) out.push('cast.inAc is a list of one to four different spell ids: the spells the block\'s Armor Class already counts');
    else if (!c.inAc.every((id) => seen.has(id))) out.push('cast.inAc names spells the trait\'s own groups list');
  }
  return out;
}
function lintUses(a, say) {
  if (a.time !== undefined && !['action', 'bonus'].includes(a.time)) say('time must be "action" or "bonus"');
  if (a.recharge !== undefined && !(Array.isArray(a.recharge) && a.recharge.length === 2 && isInt(a.recharge[0]) && a.recharge[0] >= 2 && a.recharge[0] <= 6 && a.recharge[1] === 6)) say('recharge must be [min, 6] with min 2 to 6');
  if (a.uses !== undefined && !(a.uses && a.uses.per === 'day' && isInt(a.uses.n) && a.uses.n > 0 && a.uses.n <= 10 && Object.keys(a.uses).length === 2)) say('uses must be { per: "day", n } with n 1 to 10');
  if (a.recharge !== undefined && a.uses !== undefined) say('an action has recharge or uses, not both');
}
// `multiattack` is a list of { action, times }, where `action` is the id of another action of
// the same creature or a list of ids ("any of these"); or { or: [list, list, ...] }, alternatives
// of which the creature makes one.
export function lintMultiattack(ma, actions, self, say) {
  const lists = Array.isArray(ma) ? [ma] : ma && Array.isArray(ma.or) && Object.keys(ma).length === 1 ? ma.or : null;
  if (!lists || !lists.length || (!Array.isArray(ma) && lists.length < 2)) return say('multiattack must be a list of { action, times } or { or: [list, list, ...] }');
  for (const list of lists) {
    if (!Array.isArray(list) || !list.length) { say('each multiattack list needs one or more entries'); continue; }
    for (const entry of list) {
      if (!entry || typeof entry !== 'object' || Object.keys(entry).some((k) => k !== 'action' && k !== 'times')) { say('a multiattack entry is { action, times }'); continue; }
      if (!(isInt(entry.times) && entry.times > 0 && entry.times <= 10)) say('`times` must be a whole number from 1 to 10');
      const ids = Array.isArray(entry.action) ? entry.action : [entry.action];
      if (!ids.length) say('a multiattack entry names an action');
      for (const id of ids) {
        const other = actions.find((x) => x.id === id);
        if (!other) say(`multiattack names "${id}", which is not one of this creature's actions`);
        else if (id === self || other.multiattack) say(`multiattack cannot name another multiattack ("${id}")`);
        else if (other.time === 'bonus') say(`multiattack cannot name "${id}", which is a Bonus Action`);
        else if (other.recharge || other.uses) say(`multiattack cannot name "${id}", which has a recharge or uses: the SRD says "if available" there, which stays text`);
      }
    }
  }
}

function lintCondition(e, say) {
  if (!CONDITIONS.includes(e.id)) say(`"${e.id}" is not one of the conditions`);
  if (!isText(e.name) || !isText(e.source) || !isText(e.text)) say('needs a name, a source and text');
  if (typeof e.visible !== 'boolean') say('needs `visible: true` or `visible: false`');
  if (typeof e.checked !== 'boolean') say('needs `checked: true` or `checked: false`');
  if (e.also !== undefined && !isText(e.also)) say('`also` must be text saying what the engine does not apply');
  if (e.levels !== undefined && !(isInt(e.levels) && e.levels > 1)) say('`levels` must be a whole number above 1');
  if (e.includes !== undefined && !allOf(CONDITIONS)(e.includes)) say('`includes` must be a list of conditions');
  if (!Array.isArray(e.modifiers)) say('needs a modifiers list (it may be empty)');
  else for (const m of e.modifiers) {
    lintModifier(m, say);
    if (m.value?.perLevel !== undefined && !e.levels) say('a perLevel value needs the condition to have `levels`');
  }
  const fn = findFunction(e);
  if (fn) say(`contains a function at ${fn}; content is data only`);
}

const hasDiceTimes = (steps) => { let yes = false; walkSteps(steps, (st) => { if (st && typeof st.times === 'string') yes = true; }); return yes; };
// A check an object asks for: an ability, optionally a skill or a tool, and a default DC.
function lintCheck(c, say) {
  if (!c || !ABILITIES.includes(c.ability)) return say('a check needs an ability');
  if (c.skill !== undefined && !Object.hasOwn(SKILLS, c.skill)) say(`unknown skill "${c.skill}"`);
  if (c.tool !== undefined && !ID.test(c.tool)) say('a tool must be a kebab-case id');
  if (!(isInt(c.dc) && c.dc > 0)) say('a check needs a whole-number DC');
}
// #1540 (docs/specs/maps-and-objects.md, "Build notes: Study and item costs"): what a hidden thing is found with. `action` is the action that looks for it (Search, a Wisdom check; Study, an Intelligence check), and the
// engine rolls one check for the action, so `skill` can only be the skill it rolls (Perception for a Search, Investigation for a Study: the SRD's finds of a trap); it may be left out and is read from the action. `feet` is how
// close the finder must be (a Search reaches 15, a Study 5, unless it says); `note` is what the DM is told when it is found, for what the SRD asks of the DM there and the engine does not do.
export const FIND_ACTIONS = Object.freeze({ search: 'perception', study: 'investigation' });
// `then` (#1665, docs/specs/maps-and-objects.md, "Build notes: a second find (#1665)"): a further find from the state `to`, with its own action, DC, distance and note, to a state of its own (the Fire-Casting Statue's glyph, Poisoned Darts' holes).
// It has no `then` of its own: one more stage is all the SRD's traps have, and a chain is not built.
function lintFind(f, say, at = 'find') {
  const own = (m) => say(m.replaceAll('`find.', `\`${at}.`));
  if (f.action !== undefined && !Object.hasOwn(FIND_ACTIONS, f.action)) own(`\`find.action\` is one of ${Object.keys(FIND_ACTIONS).join(', ')}`);
  const action = Object.hasOwn(FIND_ACTIONS, f.action ?? 'search') ? f.action ?? 'search' : null;
  if (f.skill !== undefined && action && f.skill !== FIND_ACTIONS[action]) own(`\`find.skill\` for a ${action} is ${FIND_ACTIONS[action]}: it is the one check the action rolls (${SKILLS[FIND_ACTIONS[action]]})`);
  if (f.feet !== undefined && !(isInt(f.feet) && f.feet >= 5 && f.feet <= 30 && f.feet % 5 === 0)) own('`find.feet` is how close the finder must be: a multiple of 5, from 5 to 30');
  if (f.note !== undefined && !(isText(f.note) && f.note.length <= 200)) own('`find.note` is text of at most 200 letters: what the DM is told when it is found');
}
// An item a use needs and spends (#1540): `item` is a name the user's gear is searched for (a count in the gear name is read, "Iron Spikes (10)"), `bundle` the number a bare plural name stands for ("Iron Spikes" with `bundle: 10`).
function lintUseCost(c, sub) {
  if (!(c && typeof c === 'object' && !Array.isArray(c))) return sub('`cost` is { item, bundle? }');
  if (!(isText(c.item) && c.item.length <= 40 && !/[()\d,]/.test(c.item))) sub('`cost.item` is the name of an item (letters and spaces, at most 40: no count, no brackets)');
  if (c.bundle !== undefined && !(isInt(c.bundle) && c.bundle >= 2 && c.bundle <= 100)) sub('`cost.bundle` is a whole number from 2 to 100: how many a bare plural name stands for');
}
function lintObject(e, say) {
  lintCommon(e, say);
  if (!OBJECT_KINDS.includes(e.kind)) say(`kind must be one of ${OBJECT_KINDS.join(', ')}`);
  const states = e.states && typeof e.states === 'object' && !Array.isArray(e.states) ? Object.keys(e.states) : [];
  if (!states.length) say('needs states');
  for (const st of states) {
    const v = e.states[st];
    if (!ID.test(st)) say(`state "${st}" must be kebab-case`);
    if (!v || !isText(v.name)) say(`state "${st}" needs a name`);
    if (!allOf(OBJECT_BLOCKS)(v?.blocks)) say(`state "${st}" needs \`blocks\`, a list drawn from ${OBJECT_BLOCKS.join(', ')}`);
    if (v?.hidden !== undefined && typeof v.hidden !== 'boolean') say(`state "${st}": hidden must be true or false`);
    // Light it gives in that state: Bright Light to `bright` feet, Dim Light `dim` feet beyond (docs/specs/sight.md).
    if (v?.light !== undefined && !(v.light && typeof v.light === 'object' && Object.keys(v.light).every((k) => ['bright', 'dim'].includes(k)) && [v.light.bright, v.light.dim].every((n) => isInt(n) && n >= 0 && n % 5 === 0 && n <= 600) && v.light.bright + v.light.dim > 0)) say(`state "${st}": light must be { bright, dim }, feet in multiples of 5`);
    if (v?.light !== undefined && e.kind !== 'thing') say(`state "${st}": only a thing in a hex can give light`);
  }
  if (!states.includes(e.initial)) say('`initial` must be one of its states');
  if (e.connects !== undefined && (typeof e.connects !== 'boolean' || e.kind !== 'thing')) say('`connects` is true or false, and only a thing in a hex can join two places');
  if (e.magic !== undefined && typeof e.magic !== 'boolean') say('`magic` is true or false: true when the thing is a magical effect, so a creature with Magic Resistance has Advantage on the saves it forces');
  if (e.hp !== undefined && !(isInt(e.hp) && e.hp >= 1)) say('`hp` is a whole number of 1 or more: the Hit Points the engine can take off the object (none: the DM judges the damage)');
  if (e.breaks !== undefined && !(typeof e.breaks === 'string' && states.includes(e.breaks))) say('`breaks` is one of its states: the one it goes to at 0 Hit Points');
  if (e.size !== undefined && !OBJECT_SIZES.includes(e.size)) say(`size is one of ${OBJECT_SIZES.join(', ')}`);
  if (e.loose !== undefined && typeof e.loose !== 'boolean') say('`loose` is true or false');
  // A vehicle (travel.md, Decision 8): creatures on its deck move with it; `deck` is the size whose footprint the deck covers.
  if (e.carries !== undefined && (e.carries !== true || e.kind !== 'thing')) say('`carries` is true or left out, and only a thing in a hex can carry creatures');
  if (e.carries ? !OBJECT_SIZES.includes(e.deck) : e.deck !== undefined) say(`a thing that carries has a \`deck\`, one of ${OBJECT_SIZES.join(', ')}, and nothing else has one`);
  if (e.carries && states.some((st) => e.states[st]?.blocks?.includes('move'))) say('a thing that carries blocks no movement: creatures stand on it');
  if (e.floats !== undefined && (e.floats !== true || e.carries !== true)) say('`floats` is true or left out, and only for a thing that carries: its deck stays on water');
  if (e.dc !== undefined && !(e.dc && typeof e.dc === 'object' && Object.entries(e.dc).every(([k, n]) => ['save', 'find'].includes(k) && isInt(n) && n > 0))) say('`dc` may give whole numbers for save and find');
  const anyHidden = states.some((st) => e.states[st]?.hidden);
  if (anyHidden && !(e.find && states.includes(e.find.to) && !e.states[e.find.to]?.hidden && isInt(e.dc?.find))) say('something with a hidden state needs `find: { to }` naming the state it is found in, and `dc.find`');
  if (!anyHidden && e.find !== undefined) say('`find` is only for something with a hidden state');
  if (e.find && typeof e.find === 'object' && !Array.isArray(e.find)) {
    lintFind(e.find, say);
    // #1665: a second find from the state the first one leads to.
    const t = e.find.then;
    if (t !== undefined) {
      if (!(t && typeof t === 'object' && !Array.isArray(t) && Object.keys(t).every((k) => ['to', 'action', 'skill', 'feet', 'dc', 'note'].includes(k)))) say('`find.then` is { to, dc, action?, skill?, feet?, note? }: a second find, from the state `find.to` leads to');
      else {
        if (!(states.includes(t.to) && !e.states[t.to]?.hidden && t.to !== e.find.to)) say('`find.then.to` is a state of its own, not hidden, and not the state `find.to` names');
        if (!(isInt(t.dc) && t.dc > 0)) say('`find.then.dc` is the DC of the second find, a whole number');
        lintFind(t, say, 'find.then');
      }
    }
  }
  // #1523: `reset: { from, to, times? }`: at the start of the next turn of a fight (any creature's), an object in `from` goes back to `to` (the Fire-Casting Statue and Poisoned Darts: "the trap resets at the start of the next turn"). `times`:
  // only if it has gone off fewer than so many times (Poisoned Darts: "fewer than three times"), counted by the engine on the placed object; a trap that has gone off that many times stays as it is.
  if (e.reset !== undefined) {
    const r = e.reset;
    if (!(r && typeof r === 'object' && !Array.isArray(r) && Object.keys(r).every((k) => ['from', 'to', 'times'].includes(k)))) say('`reset` is { from, to, times? }');
    else {
      if (!states.includes(r.from) || !states.includes(r.to) || r.from === r.to) say('`reset.from` and `reset.to` are two of its states');
      if (r.times !== undefined && !(isInt(r.times) && r.times >= 1 && r.times <= 6)) say('`reset.times` is a whole number from 1 to 6');
      if (e.kind !== 'thing') say('only a thing in a hex can reset');
    }
  }
  let manual = false;
  for (const [i, t] of (e.triggers ?? []).entries()) {
    const sub = (m) => say(`trigger ${i}: ${m}`);
    if (e.kind !== 'thing') sub('only a thing in a hex can have triggers');
    if (!TRIGGERS.includes(t?.on)) { sub(`\`on\` must be one of ${TRIGGERS.join(', ')}`); continue; }
    if (!(Array.isArray(t.from) && t.from.length && t.from.every((x) => states.includes(x)))) sub('`from` must list the states it fires in');
    if (t.to !== undefined && !states.includes(t.to)) sub('`to` must be one of its states');
    if (t.on === 'near' && !(isInt(t.feet) && t.feet > 0 && t.feet % 5 === 0)) sub('a near trigger needs `feet`, a multiple of 5');
    if (t.who !== undefined && !['any', 'party'].includes(t.who)) sub('`who` must be any or party');
    if (t.area !== undefined && !(isInt(t.area) && t.area > 0 && t.area % 5 === 0)) sub('`area` must be a radius in feet, a multiple of 5');
    // #1523: `cone` is the length in feet of a Cone that starts at the object (a statue that breathes fire), aimed where the placed object's `aim` says; it takes the place of `area`. `calm` is for a trigger that only
    // matters while no fight is on (it puts a plate back when a creature leaves it: in a fight the plate is put back at the start of the next turn, `reset`).
    if (t.cone !== undefined && !(isInt(t.cone) && t.cone > 0 && t.cone % 5 === 0)) sub('`cone` must be the length of a Cone in feet, a multiple of 5');
    if (t.cone !== undefined && t.area !== undefined) sub('a trigger has an `area` or a `cone`, not both');
    if (t.cone !== undefined && t.effects === undefined) sub('a `cone` needs effects to run in it');
    if (t.calm !== undefined && t.calm !== true) sub('`calm` is true or left out');
    if (t.calm && t.effects !== undefined) sub('a `calm` trigger only puts the object back: it has no effects');
    if (t.on === 'turn' && t.to === undefined && t.effects === undefined) sub('needs effects or a state to go to');
    // Dice for `times` are each creature's own roll (#1577), so the creatures a trigger reaches must be the ones the party knows of: an `area` reaches every creature, one the party does not know of too, and its count would be drawn on the one stream of dice.
    if (t.effects !== undefined && t.area !== undefined && hasDiceTimes(t.effects)) sub('dice for `times` are not for a trigger with an `area`: a creature the party does not know of in it would roll a count of its own (a `cone` leaves such a creature out)');
    if (t.effects !== undefined) { const seen = lintSteps(t.effects, sub, { manual: false, objectOk: true }); manual ||= seen.manual; if (seen.counter) sub('a `counter` step is for a spell cast as a Reaction to a spell being cast'); }
    if (t.effects === undefined && t.to === undefined) sub('needs effects or a state to go to');
  }
  if (!Array.isArray(e.use)) return say('needs a `use` list (it may be empty)');
  const ids = new Set();
  for (const u of e.use) {
    const sub = (m) => say(`use ${u?.id}: ${m}`);
    if (!u || !ID.test(u.id ?? '') || ids.has(u.id)) { sub('id must be kebab-case and used once'); continue; }
    ids.add(u.id);
    if (!isText(u.name)) sub('needs a name');
    if (false) say('');
    if (!(Array.isArray(u.from) && u.from.length && u.from.every((x) => states.includes(x)))) sub('`from` must list one or more of its states');
    if (u.to !== undefined && !states.includes(u.to)) sub('`to` must be one of its states');
    if (!USE_TIMES.includes(u.time)) sub(`time must be one of ${USE_TIMES.join(', ')}`);
    if (u.key !== undefined && typeof u.key !== 'boolean') sub('key must be true or false');
    if (u.check !== undefined) lintCheck(u.check, sub);
    // #1577: `onFail: { to?, effects? }`, what a use with a `check` does when the check fails (the Poisoned Needle: "On a failed check, the creature triggers the trap"). The same two things a use does when it works: a state to go to and steps run on the user.
    if (u.onFail !== undefined) {
      const f = u.onFail;
      if (u.check === undefined) sub('`onFail` is what happens when the use\'s `check` fails: the use has no `check`');
      if (!(f && typeof f === 'object' && !Array.isArray(f) && Object.keys(f).every((k) => ['to', 'effects'].includes(k)))) sub('`onFail` is { to?, effects? }');
      else {
        if (f.to !== undefined && !states.includes(f.to)) sub('`onFail.to` must be one of its states');
        if (f.effects !== undefined) { const seen = lintSteps(f.effects, (m) => sub(`onFail: ${m}`), { manual: false, objectOk: true }); manual ||= seen.manual; if (seen.counter) sub('a `counter` step is for a spell cast as a Reaction to a spell being cast'); }
        if (f.to === undefined && f.effects === undefined) sub('`onFail` needs effects or a state to go to');
      }
    }
    if (u.cost !== undefined) lintUseCost(u.cost, sub);
    // #1665: what the user is told when the use works (reading the Fire-Casting Statue's glyph): a line for the user's own player and the DM, never the other players.
    if (u.tells !== undefined && !(isText(u.tells) && u.tells.length <= 200)) sub('`tells` is text of at most 200 letters: what the user\'s player is told when the use works');
    if (u.effects !== undefined) { const seen = lintSteps(u.effects, sub, { manual: false, objectOk: true }); manual ||= seen.manual; if (seen.counter) sub('a `counter` step is for a spell cast as a Reaction to a spell being cast'); }
    if (u.to === undefined && u.effects === undefined && u.tells === undefined) sub('needs effects, a state to go to or something to tell');
  }
  if (e.tier === 'auto' && manual) say('marked auto but contains a manual step');
  // A pile is only what lies there: nothing hidden, nothing in the way, no light, no triggers, no uses (taking
  // from it is the `pickUp` action), and one state.
  if (e.kind === 'pile') {
    if (states.length !== 1) say('a pile has one state');
    if (states.some((st) => e.states[st]?.hidden || e.states[st]?.blocks?.length || e.states[st]?.light)) say('a pile hides nothing, blocks nothing and gives no light');
    if (e.use.length || e.triggers !== undefined || e.find !== undefined || e.dc !== undefined) say('a pile has no uses, triggers, find or DCs: it is picked up with `pickUp`');
  }
}

// ---------- equipment: weapons and armour (content/srd52/equipment.js) ----------
export const WEAPON_PROPERTIES = ['ammunition', 'finesse', 'heavy', 'light', 'loading', 'reach', 'thrown', 'two-handed', 'versatile'];
export const MASTERIES = ['cleave', 'graze', 'nick', 'push', 'sap', 'slow', 'topple', 'vex'];
export const ARMOUR_CATEGORIES = ['light', 'medium', 'heavy', 'shield'];
function lintWeapon(e, say) {
  if (!ID.test(e.id ?? '') || !isText(e.name) || !isText(e.source)) say('needs a kebab-case id, a name and a source');
  if (typeof e.checked !== 'boolean') say('needs `checked: true` or `checked: false`');
  if (!['simple', 'martial'].includes(e.category)) say('category is simple or martial');
  if (!['melee', 'ranged'].includes(e.kind)) say('kind is melee or ranged');
  if (!(isDice(e.damage) || /^\d+$/.test(e.damage ?? ''))) say(`damage "${e.damage}" is not dice${diceWhy(e.damage)}`);
  if (!DAMAGE_TYPES.includes(e.type)) say(`unknown damage type "${e.type}"`);
  if (!allOf(WEAPON_PROPERTIES)(e.properties)) say(`properties are drawn from ${WEAPON_PROPERTIES.join(', ')}`);
  const has = (p) => e.properties?.includes(p);
  if ((has('thrown') || has('ammunition') || e.kind === 'ranged') !== (Array.isArray(e.range) && e.range.length === 2 && e.range.every((n) => isInt(n) && n > 0) && e.range[0] <= e.range[1])) say('a ranged, thrown or ammunition weapon has a range [normal, long], and no other has');
  if (has('versatile') !== isDice(e.versatile ?? '')) say('a versatile weapon gives its two-handed damage in `versatile`, and no other does');
  if (!MASTERIES.includes(e.mastery)) say(`mastery is one of ${MASTERIES.join(', ')}`);
  if (findFunction(e)) say('content is data only');
}
function lintArmour(e, say) {
  if (!ID.test(e.id ?? '') || !isText(e.name) || !isText(e.source)) say('needs a kebab-case id, a name and a source');
  if (typeof e.checked !== 'boolean') say('needs `checked: true` or `checked: false`');
  if (!ARMOUR_CATEGORIES.includes(e.category)) say(`category is one of ${ARMOUR_CATEGORIES.join(', ')}`);
  if (!(isInt(e.ac) && e.ac > 0 && e.ac <= 20)) say('ac is a whole number');
  if (e.dex !== undefined && !(e.dex === 'full' || (isInt(e.dex) && e.dex >= 0))) say('dex is "full" or the most Dexterity adds');
  if (e.category === 'shield' && e.dex !== undefined) say('a shield adds no Dexterity');
  if (e.strength !== undefined && !(isInt(e.strength) && e.strength > 0)) say('strength is the score needed');
  if (e.stealth !== undefined && e.stealth !== 'disadvantage') say('stealth is "disadvantage" or left out');
  if (findFunction(e)) say('content is data only');
}

// ---------- ordinary gear (content/srd52/gear.js) ----------
// A thing a hero carries that is no weapon, armour or magic item: its weight in pounds and its cost. `bundle`: how many the weight and cost are for.
// `contents` (a pack): what is in it, `[{ item, count }]`; an `item` is gear, a weapon or armour, and never another pack. Not a homebrew kind.
export const GEAR_KEYS = ['id', 'name', 'weight', 'cost', 'bundle', 'contents', 'focus', 'pouch', 'source', 'checked'];
export const FOCUS_KINDS = ['arcane', 'druidic', 'holy', 'instrument'];
// What a class may use as a Spellcasting Focus (`casting.focus`; R12, materials.js): a kind of gear above, or the Wizard's spellbook.
export const CLASS_FOCUS = [...FOCUS_KINDS, 'spellbook'];
function lintGear(e, say, { gear, things }) {
  for (const k of Object.keys(e)) if (!GEAR_KEYS.includes(k)) say(`"${k}" is not something gear has (it has ${GEAR_KEYS.join(', ')})`);
  if (!ID.test(e.id ?? '') || !isText(e.name) || !isText(e.source)) say('needs a kebab-case id, a name and a source');
  if (typeof e.checked !== 'boolean') say('needs `checked: true` or `checked: false`');
  if (!(Number.isFinite(e.weight) && e.weight >= 0 && e.weight <= 1000)) say('weight is a number of pounds, 0 or more');
  if (!/^(\d{1,3}(,\d{3})*) (CP|SP|GP)$/.test(e.cost ?? '')) say('cost is like "5 SP", "25 GP" or "1,500 GP"');
  if (e.bundle !== undefined && !(isInt(e.bundle) && e.bundle > 1)) say('bundle is a whole number from 2');
  if (e.focus !== undefined && !FOCUS_KINDS.includes(e.focus)) say(`focus is ${FOCUS_KINDS.join(', ')}`);
  if (e.pouch !== undefined && e.pouch !== true) say('pouch is true or left out');
  if (e.contents !== undefined) {
    if (!(Array.isArray(e.contents) && e.contents.length && e.contents.every((c) => c && typeof c === 'object' && Object.keys(c).join() === 'item,count' && isInt(c.count) && c.count > 0))) say('contents is a list of { item, count }');
    else for (const c of e.contents) {
      if (!things.has(c.item)) say(`contents: "${c.item}" is not gear, a weapon or armour`);
      else if (gear.get(c.item)?.contents !== undefined) say(`contents: "${c.item}" is a pack, and a pack holds no pack`);
    }
  }
  if (findFunction(e)) say('content is data only');
}

// ---------- classes (content/srd52/classes/*.js) ----------
// A class is its table and its features, level 1 to 20, with one subclass. A feature says what it
// does in `text` and, where the vocabulary can say it exactly, in `grants`. Those `derive()` turns
// into the record the engine plays (content/derive.js). Design: docs/specs/rules-expansion.md, R7.
export const RESTS = ['short', 'long'];
export const ACTION_TIMES = ['action', 'bonus', 'reaction', 'free'];
export const BONUS_ACTS = ['dash', 'disengage', 'hide'];
export const GRANTS = ['modifiers', 'aura', 'cure', 'freeCast', 'innate', 'conditionImmune', 'metamagic', 'metamagicMax', 'exchange', 'swap', 'restore', 'action', 'reaction', 'ac', 'armouredAc', 'speed', 'speeds', 'senses', 'saves', 'extraAttack', 'sneak', 'rangedAttack', 'spells',
  'martialArts', 'hp', 'bonusActs', 'expertise', 'skills', 'abilityBonus', 'cantrips', 'proficiency', 'recover', 'resist', 'critOn', 'spellLists',
  // Since the magic items (#189): a score that becomes a number unless already as high (Amulet of Health), a bonus to
  // Armor Class while wearing no armour and holding no Shield (Bracers of Defense), a sense gained or its range increased
  // (Goggles of Night).
  'setAbility', 'bareAc', 'senseRange',
  // Since the martial classes' levels 7 to 15 (#224): movement with another feature's action (Instinctive Pounce), a
  // choice on a hit (Brutal Strike), staying up at 0 Hit Points (Relentless Rage), something done on rolling Initiative
  // (Persistent Rage, Uncanny Metabolism, Perfect Focus), and another feature's lasting effect that needs no renewing
  // (Persistent Rage).
  'moveWith', 'brutal', 'relentless', 'initiative', 'persist',
  // A failed saving throw rolled again for a use of a feature (Indomitable, Disciplined Survivor), and
  // what a missed attack roll gives against that target (Studied Attacks).
  'reroll', 'missed',
  // Evasion; moving along walls and across water (Acrobatic Movement); conditions ended at the end of
  // its turns (Self-Restoration); another feature's reaction against any damage type (Deflect Energy);
  // another feature used without a Bonus Action after a different one (Fleet Step).
  'evasion', 'surfaces', 'selfCure', 'allTypes', 'fleet',
  // Since docs/specs/species.md, S11 and S12: a 1 on the d20 of a D20 Test rolled again (Luck), and moving through a larger creature's space (Halfling Nimbleness).
  'lucky', 'nimble',
  // Sneak Attack dice traded for effects (Cunning Strike and the features that add to it), and how many
  // magic items it may be attuned to (Use Magic Device).
  'cunning', 'attune',
  // Since the casters' levels 7 to 15 (#232): an ability modifier added to one damage roll of a school's spells
  // (Empowered Evocation), and maximum damage at a growing cost (Overchannel).
  'empowered', 'overchannel',
  // A modifier an attacker gets against the creature it hit, to the end of the turn (Multiattack Defense); another
  // creature hurt by a mark's extra damage (Superior Hunter's Prey); Concentration on a spell that damage does not
  // break (Relentless Hunter); Exhaustion lowered by a Short Rest (Tireless).
  'afterHit', 'markSpread', 'steadfast', 'restExhaustion',
  // A spell's range made longer (Eldritch Spear) and a push on its hits (Repelling Blast).
  'spellRange', 'repel',
  // Since #464 (docs/specs/companions.md, amendment C9c): one of its attacks given up for its familiar's Reaction attack
  // (Pact of the Chain), and what it gives the familiar that spell makes (Investment of the Chain Master).
  'forgoAttack', 'invest',
  // Since #516 (docs/specs/homebrew-subclasses.md, addition J): what a subclass's feature changes about another feature's form (Wild Shape):
  // the highest Challenge Rating, more creature types, more Temporary Hit Points, and a price in another pool.
  'formOf',
  // What the holder does sets something off (addition H of docs/specs/homebrew-subclasses.md): taking the Attack action, and an Opportunity Attack that hits.
  'triggers'];
// Investment of the Chain Master's `invest` (C9c): the keys it may hold, and the damage types it may turn into others.
export const INVEST_KEYS = ['spell', 'speed', 'damage', 'saveDc', 'bonusAttack', 'ward'];
const LEVELS = 20;
// A number that grows with the class: a plain number, a column of the class table, an ability
// modifier with a least value, or so many times the class level.
// `{ mod, min, die }` is so many of that die as the modifier (Sear Undead), for dice only;
// `{ byLevel: { level: value } }` is the value for the highest class level reached (Divine Strike).
// `{ prof: n }` is n times the character's Proficiency Bonus (Alert's Initiative); 0.5 is half of it, rounded down (Jack of All Trades).
function lintAmount(x, cls, say, what, diceOk = false) {
  if (isInt(x)) return;
  if (x && typeof x === 'object' && Object.keys(x).length && Object.keys(x).every((k) => ['column', 'mod', 'min', 'perLevel', 'die', 'byLevel', 'prof'].includes(k))) {
    if (x.prof !== undefined && !((isInt(x.prof) && x.prof >= 1 && x.prof <= 2) || x.prof === 0.5)) say(`${what}: prof is how many times the Proficiency Bonus: 1, 2, or 0.5 for half of it, rounded down`);
    if (x.column !== undefined && !Object.hasOwn(cls.table ?? {}, x.column)) say(`${what}: no column "${x.column}" in the class table`);
    if (x.mod !== undefined && !ABILITIES.includes(x.mod)) say(`${what}: mod is an ability`);
    if (x.perLevel !== undefined && !isInt(x.perLevel)) say(`${what}: perLevel is a whole number`);
    if (x.min !== undefined && !isInt(x.min)) say(`${what}: min is a whole number`);
    if (x.die !== undefined && !(diceOk && x.mod !== undefined && [4, 6, 8, 10, 12].includes(x.die))) say(`${what}: die (4 to 12) goes with mod, for dice`);
    if (x.byLevel !== undefined && !(x.byLevel && typeof x.byLevel === 'object' && Object.keys(x.byLevel).length
      && Object.entries(x.byLevel).every(([l, v]) => isInt(+l) && +l >= 1 && +l <= LEVELS && (isInt(v) || (diceOk && isDice(v)))))) say(`${what}: byLevel gives a ${diceOk ? 'number or dice' : 'number'} for class levels`);
    if ([x.column, x.mod, x.perLevel, x.byLevel, x.prof].filter((v) => v !== undefined).length !== 1) say(`${what}: give one of column, mod, perLevel, byLevel, prof`);
    return;
  }
  say(`${what} is a number, { column }, { mod, min } , { perLevel }, { byLevel } or { prof }`);
}
const amountish = (v) => !!v && typeof v === 'object' && ['column', 'mod', 'perLevel', 'byLevel', 'prof'].some((k) => v[k] !== undefined);
// A modifier's value in a class feature may grow with the class ({ column }) or be an ability
// modifier ({ mod, min }); derive() puts in the number. For the linter it stands for a number.
// A heal or tempHp step may add the class level (`addLevel`), which derive() also bakes in.
function bakeValues(list, cls, say) {
  if (!Array.isArray(list)) return list;                  // not a list of steps: the step linter says so (a species' features reach here from untrusted data)
  const out = structuredClone(list);
  const fix = (m) => {
    // `{ speed: 1 }` (docs/specs/species.md, S8): the creature's own Speed, which derive() puts in when the record is made: a Fly Speed equal to Speed.
    if (m && m.value && typeof m.value === 'object' && !Array.isArray(m.value) && 'speed' in m.value) {
      if (!(m.value.speed === 1 && Object.keys(m.value).length === 1 && ['speed.fly', 'speed.climb', 'speed.swim'].includes(m.on) && m.op === 'set')) say('a modifier value of `{ speed: 1 }` is the creature\'s own Speed: on `speed.fly`, `speed.climb` or `speed.swim` with op `set` (that Speed equal to its Speed)');
      m.value = 30; return;
    }
    if (!m || !amountish(m.value)) return;
    lintAmount(m.value, cls, say, 'modifier value', m.op === 'add');
    m.value = m.value.byLevel && Object.values(m.value.byLevel).some((v) => typeof v === 'string') ? '1d6' : 1;
  };
  for (const x of out) {
    if (!x || typeof x !== 'object') continue;
    fix(x); fix(x.modifier);
    if (x.addLevel !== undefined && x.addLevel !== true) say('addLevel is true or left out');
    // A heal or tempHp step may roll a die from the class table ({ column }) and add an ability's
    // modifier (`addMod: "wis"`); a save step's DC may be the class's own, 8 + Proficiency Bonus +
    // an ability modifier (`dc: "wis"`). derive() bakes all three into plain dice and numbers.
    for (const k of ['heal', 'tempHp', 'damage']) if (x[k] && typeof x[k] === 'object') { lintAmount(x[k], cls, say, k, true); x[k] = '1d6'; }
    if (typeof x.addMod === 'string') { if (!ABILITIES.includes(x.addMod)) say('addMod is true or an ability'); x.addMod = true; }
    if ('save' in x && typeof x.dc === 'string') { if (!ABILITIES.includes(x.dc)) say('a save step\'s dc in a class feature is a number or an ability'); x.dc = 10; }
    for (const b of ['onHit', 'onMiss', 'onFail', 'onSuccess']) if (Array.isArray(x[b])) x[b] = bakeValues(x[b], cls, say);
  }
  return out;
}
// `invest` (C9c, Investment of the Chain Master): what the familiar `spell` makes for this caster is given.
//   speed: { feet, of }        a Speed of `feet` in one way of moving of `of`, chosen at each casting (Fly or Swim 40)
//   damage: { from, to }       damage of a type in `from` it deals may be of one type of `to` instead, chosen at the casting
//   saveDc: true               a save it forces uses its master's spell save DC
//   bonusAttack: true          a Bonus Action of its master's has it take the Attack action (`attack` with `familiar` and `via`)
//   ward: true                 when it takes damage, its master's Reaction gives it Resistance to that damage (reactions.js)
// Every key but `spell` is optional; at least one is there. Null if it is whole, or what is wrong.
export function investProblem(x) {
  if (!x || typeof x !== 'object' || Array.isArray(x) || !Object.keys(x).every((k) => INVEST_KEYS.includes(k))) return `invest is { ${INVEST_KEYS.join(', ')} }, each but spell optional`;
  if (!ID.test(x.spell ?? '')) return 'invest names its spell';
  if (Object.keys(x).length < 2) return 'invest gives the familiar something besides naming its spell';
  const s = x.speed;
  if (s !== undefined && !(s && Object.keys(s).length === 2 && isInt(s.feet) && s.feet > 0 && s.feet <= 120 && s.feet % 5 === 0
    && Array.isArray(s.of) && s.of.length >= 1 && s.of.length <= 4 && s.of.every((m) => ['fly', 'swim', 'climb', 'burrow'].includes(m)) && new Set(s.of).size === s.of.length)) return 'invest.speed is { feet, of: [fly | swim | climb | burrow] }';
  const d = x.damage;
  if (d !== undefined && !(d && Object.keys(d).length === 2 && allOf(DAMAGE_TYPES)(d.from) && d.from.length && allOf(DAMAGE_TYPES)(d.to) && d.to.length
    && new Set([...d.from, ...d.to]).size === d.from.length + d.to.length)) return 'invest.damage is { from: [types], to: [other types] }';
  for (const k of ['saveDc', 'bonusAttack', 'ward']) if (x[k] !== undefined && x[k] !== true) return `invest.${k} is true or left out`;
  return null;
}
// A feature's action may cost a pool (`resource`, `n` uses of it), a spell slot (`slot`: its lowest level; the holder picks the level when using it, and any
// higher slot will do), or both (addition E of docs/specs/homebrew-subclasses.md). `higher`: what one level of slot above `slot` adds to the action's first
// step of that kind, as a spell's `higher.slot` does (`damage`, `heal` or `tempHp` dice, `times` more damage rolls, `value` more to a modifier's number).
const SLOT_COST_KEYS = ['resource', 'n', 'slot', 'higher'], SLOT_GROWS = ['damage', 'heal', 'tempHp', 'times', 'value'];
const SLOT_NOT_WITH = ['modes', 'form', 'gain', 'pool', 'cure', 'renew', 'orSlot'];
function lintActionCost(a, say) {
  const c = a.cost;
  if (!c || typeof c !== 'object' || Array.isArray(c)) return say('cost is { resource, n?, slot?, higher? }');
  for (const k of Object.keys(c)) if (!SLOT_COST_KEYS.includes(k)) say(`cost: "${k}" is not something a cost has`);
  if (c.resource === undefined && c.slot === undefined) return say('cost is { resource, n? } or { slot, higher? }, or both');
  if (c.resource !== undefined && !ID.test(c.resource ?? '')) say('cost.resource names a feature, in kebab-case');
  if (c.n !== undefined && !(c.resource !== undefined && isInt(c.n) && c.n > 0)) say('cost.n is a number of uses, with a resource');
  if (c.slot === undefined) { if (c.higher !== undefined) say('cost.higher is for a cost with a `slot`'); return; }
  if (!(isInt(c.slot) && c.slot >= 1 && c.slot <= 9)) return say('cost.slot is the lowest spell slot level that pays for it, from 1 to 9');
  // What a slot pays for is one plain action: its own steps, grown by the level of the slot. Not a form, a pool, a mode, a Reaction or a restored use (the slot of `orSlot` is the same argument).
  for (const k of SLOT_NOT_WITH) if (a[k] !== undefined) say(`an action with a slot cost cannot also have \`${k}\`${k === 'orSlot' ? ': a slot is spent for its cost or to restore a use, not both' : ''}`);
  if (a.time === 'reaction') say('an action with a slot cost is used by an action, a Bonus Action or a free use, not by a Reaction');
  if (!(Array.isArray(a.effects) && a.effects.length)) say('an action with a slot cost has `effects`: the steps the slot pays for');
  if (c.higher === undefined) return;
  const h = c.higher;
  if (!h || typeof h !== 'object' || Array.isArray(h) || !Object.keys(h).length) return say('cost.higher is { damage?, heal?, tempHp?, times?, value? }, what each slot level above the lowest adds');
  for (const k of Object.keys(h)) if (!SLOT_GROWS.includes(k)) say(`cost.higher.${k} is not something a slot level can add (${SLOT_GROWS.join(', ')})`);
  for (const k of ['damage', 'heal', 'tempHp']) if (h[k] !== undefined && !isDice(h[k])) say(`cost.higher.${k} must be dice${diceWhy(h[k])}`);
  for (const k of ['times', 'value']) if (h[k] !== undefined && !(isInt(h[k]) && h[k] > 0 && h[k] <= (k === 'times' ? 10 : 40))) say(`cost.higher.${k} must be a positive whole number${k === 'times' ? ' up to 10' : ' up to 40'}`);
  // It grows the step `scaleSteps` grows: the FIRST step of that kind, in the same order (a step, then its branches), and says in a sentence what it cannot grow, instead of a
  // note to the DM on every use. Dice grow by dice of the same size (`addDice`); a modifier's number must be a plain number.
  if (Array.isArray(a.effects)) {
    const first = (key) => { let found = null; walkSteps(a.effects, (st) => { if (!found && st && typeof st === 'object' && key in st) found = st; }); return found; };
    const grows = (base, extra) => {
      const x = typeof base === 'string' && base ? DICE_GROWS.exec(base) : null, y = DICE_GROWS.exec(extra);
      return !!x && !!y && !(x[2] && y[2] && x[2] !== y[2]);
    };
    for (const k of ['damage', 'heal', 'tempHp']) {
      if (h[k] === undefined || !isDice(h[k])) continue;
      const st = first(k);
      if (!st) say(`cost.higher.${k} grows a ${k} step, and the action has none`);
      else if (!grows(st[k], h[k])) say(`cost.higher.${k} adds ${h[k]} to the first ${k} step, whose amount is ${typeof st[k] === 'string' ? `"${st[k]}"` : 'not plain dice'}: it can only add dice of the same size to plain dice`);
    }
    if (h.times !== undefined && !first('damage')) say('cost.higher.times repeats a damage step, and the action has none');
    if (h.value !== undefined) {
      const st = first('modifier');
      if (!st) say('cost.higher.value adds to a modifier step\'s number, and the action has none');
      else if (typeof st.modifier?.value !== 'number') say('cost.higher.value adds to the number of the first modifier step, and that one has no plain number');
    }
  }
}
const DICE_GROWS = /^(?:(\d+)d(\d+))?([+-]\d+)?$/;
// A mode of a feature's action may have a price of its own (`cost: { resource, n? }`, in place of the action's) or none (`free: true`), and may aim a second
// target (`target: { near }`, in place of the action's own `near`): addition G of docs/specs/homebrew-subclasses.md. `lintModeOwn` checks one mode's three keys.
const MODE_KEYS = ['id', 'name', 'effects', 'target', 'cost', 'free'];
const isNearFeet = (n) => isInt(n) && n >= 5 && n <= 60 && n % 5 === 0;
function lintModeOwn(m, a, say) {
  if (!m || typeof m !== 'object' || Array.isArray(m)) return;
  const at = typeof m.id === 'string' ? `mode ${m.id}: ` : 'a mode: ';
  if (m.free !== undefined && m.free !== true) say(`${at}\`free\` is true or left out`);
  if (m.cost !== undefined) {
    const c = m.cost;
    if (!(c && typeof c === 'object' && !Array.isArray(c) && Object.keys(c).every((k) => ['resource', 'n'].includes(k)) && ID.test(c.resource ?? '') && (c.n === undefined || (isInt(c.n) && c.n > 0)))) say(`${at}cost is { resource, n? }: the pool this mode spends instead of the action's own price`);
  }
  if (m.free === true && m.cost !== undefined) say(`${at}a mode costs nothing (\`free\`) or has a price of its own (\`cost\`), not both`);
  if ((m.free !== undefined || m.cost !== undefined) && (a.orCost !== undefined || a.orSlot !== undefined)) say(`${at}a mode with a price of its own (or none) cannot be on an action with \`orCost\` or \`orSlot\`: those are about the action's own price`);
  // A mode's `target` is `{ near }` (addition G: a second creature near the first), or (docs/specs/species.md, S5) a target of its own, which that mode is aimed at
  // in place of the action's (a Breath Weapon's Cone or Line). Without one, the mode uses the action's.
  if (m.target !== undefined && !(m.target && typeof m.target === 'object' && !Array.isArray(m.target))) say(`${at}a mode's target is { near }, or a target of its own`);
  else if (m.target !== undefined && 'near' in m.target && Object.keys(m.target).length > 1) say(`${at}a mode's target is { near } alone, or a target of its own without \`near\``);
  else if (m.target !== undefined && 'near' in m.target) { if (!isNearFeet(m.target.near)) say(`${at}near is feet, a multiple of 5, 5 to 60`); }
  else if (m.target !== undefined) {
    lintTarget(m.target, (x) => say(`${at}${x}`), false);
    if (a.zone !== undefined || a.pool !== undefined || a.gain !== undefined || a.form !== undefined) say(`${at}a mode with a target of its own is for an action of plain steps, not one with a zone, a pool, a form or a gain`);
  }
}
// `near` (addition G), on the action's `target` or on a mode's: the second creature takes the damage the action begins with. One place for every refusal of it.
function lintNear(a, cls, say) {
  const modes = Array.isArray(a.modes) ? a.modes.filter((m) => m && typeof m === 'object' && !Array.isArray(m)) : [];
  const own = a.target && typeof a.target === 'object' ? a.target.near : undefined, aimed = modes.filter((m) => m.target !== undefined && typeof m.target === 'object' && m.target && 'near' in m.target);
  if (own === undefined && !aimed.length) return;
  if (cls === FEAT_CLASS) return say('a feat or an item cannot have a second target near the first (`near`): only a feature of a subclass can');
  if (a.pool !== undefined || a.gain !== undefined || a.form !== undefined) return say('a second target near the first (`near`) is for an action that does steps, not a pool of healing, an extra action or a form');
  const c = a.target?.creature;
  if (!c || typeof c !== 'object') return say('a second target near the first (`near`) needs a creature to be the first: the action is aimed at one creature, not at the holder or at an area');
  if (c.count !== undefined && c.count !== 1) say('a second target near the first (`near`) is for an action with one target: `count` and `within` are how an action names several');
  if (c.repeat !== undefined || c.within !== undefined) say('a second target near the first (`near`) is for an action with one target: `repeat` and `within` are how an action names several');
  if (own !== undefined && !isNearFeet(own)) say('near is feet, a multiple of 5, 5 to 60');
  if (own !== undefined && aimed.length) say('`near` is said on the action or on its modes, not both');
  const lists = own !== undefined ? (modes.length ? modes.map((m) => m.effects) : [a.effects]) : aimed.map((m) => m.effects);
  for (const l of lists) { const p = Array.isArray(l) ? nearProblem(l) : null; if (p) { say(p); break; } }
}
// `choice: { of: 'skill' | 'tool', from? }` on a feature's action: the holder names a skill or a tool when it uses the feature (`choice: 'arcana'` on the `feature` action), and the
// modifier steps that say `scope: { skill: 'chosen' }` or `{ tool: 'chosen' }` take it. A `proficient` step lasts: its action needs a duration.
function lintActionChoice(a, cls, say) {
  const lists = Array.isArray(a?.modes) ? a.modes.map((m) => m?.effects) : [a?.effects];
  let chosenSkill = false, chosenTool = false, lends = false;
  for (const l of lists) walkSteps(l, (st) => {
    const sc = st?.modifier?.scope;
    if (sc?.skill === 'chosen') chosenSkill = true;
    if (sc?.tool === 'chosen') chosenTool = true;
    if (st?.modifier?.op === 'proficient') lends = true;
  });
  if (lends && (!a.duration || a.duration === 'instant')) say('an action with a `proficient` step lends proficiency for a time, so it needs a duration that is not `instant`');
  if (lends && !(a.target && a.target.self === true)) say('an action with a `proficient` step is aimed at its holder (`target: { self: true }`): the skill or tool picked is the holder\'s, and lending proficiency to another creature is not said');
  const c = a?.choice;
  if (c === undefined) {
    if (chosenSkill || chosenTool) say(`a step uses the chosen ${chosenSkill ? 'skill' : 'tool'}, but the action has no \`choice: { of: "${chosenSkill ? 'skill' : 'tool'}" }\``);
    return;
  }
  if (cls === FEAT_CLASS) say('a feat or an item cannot ask its holder to choose a skill or tool when it is used: only a feature of a subclass can');
  if (!c || typeof c !== 'object' || Array.isArray(c) || Object.keys(c).some((k) => !['of', 'from'].includes(k)) || !['skill', 'tool'].includes(c.of)) return say('an action\'s `choice` is { of: "skill" or "tool", from? }');
  if (c.of === 'tool' && c.from === undefined) say('an action\'s `choice` of a tool needs `from`, the tool ids it offers: the engine has no list of tools to take any from');
  if (a.renew !== undefined || a.zone !== undefined) say(`an action with a \`choice\` cannot also have \`${a.renew !== undefined ? 'renew' : 'zone'}\`: ${a.renew !== undefined ? 'a use that extends the effect it made has no new choice to take' : 'the zone runs the action\'s steps later, on each creature that enters, and not on the holder\'s pick'}`);
  const fine = c.of === 'skill' ? (x) => Object.hasOwn(SKILLS, x) : (x) => typeof x === 'string' && x.length <= 40 && ID.test(x);
  if (c.from !== undefined && !(Array.isArray(c.from) && c.from.length > 1 && new Set(c.from).size === c.from.length && c.from.every(fine))) say(`an action's \`choice.from\` lists two or more different ${c.of === 'skill' ? 'skills' : 'tool ids in kebab-case, such as thieves-tools'}`);
  if (c.of === 'skill' ? !chosenSkill : !chosenTool) say(`an action's \`choice\` of a ${c.of} that no step uses (a modifier with \`scope: { ${c.of}: "chosen" }\` takes it)`);
  if (c.of === 'skill' ? chosenTool : chosenSkill) say(`a step uses the chosen ${c.of === 'skill' ? 'tool' : 'skill'}, but the action's choice is of a ${c.of}`);
  if (a.form !== undefined || a.gain !== undefined || a.pool !== undefined || a.time === 'reaction' || (!Array.isArray(a.effects) && !Array.isArray(a.modes))) say('an action with a `choice` needs plain `effects` or `modes`: it cannot also take a form, gain an action or be a pool or a Reaction');
}
function lintGrants(g, cls, say, owner = null) {
  if (!g || typeof g !== 'object' || Array.isArray(g)) return say('grants must be an object');
  for (const k of Object.keys(g)) if (!GRANTS.includes(k)) say(`"${k}" is not something a feature can grant`);
  if (g.modifiers !== undefined) { if (!Array.isArray(g.modifiers) || !g.modifiers.length) say('modifiers is a list'); else for (const m of bakeValues(g.modifiers, cls, say)) lintModifier(m, say); }
  // An aura: an Emanation of `range` feet from its holder, giving it and its allies there
  // `modifiers` and Immunity to the conditions in `immune`, while the holder is not Incapacitated.
  if (g.aura !== undefined) {
    const au = g.aura;
    if (!au || typeof au !== 'object' || !Object.keys(au).every((k) => ['range', 'modifiers', 'immune'].includes(k))) say('aura is { range, modifiers?, immune? }');
    else {
      // A range may grow with the class (`{ byLevel }`: Aura Expansion makes the Paladin's auras 30 feet at 18).
      const feet = (n) => isInt(n) && n > 0 && n % 5 === 0;
      if (amountish(au.range)) { lintAmount(au.range, cls, say, 'aura.range'); if (au.range.byLevel === undefined || !Object.values(au.range.byLevel).every(feet)) say('aura.range grows by { byLevel } in feet, multiples of 5'); }
      else if (!feet(au.range)) say('aura.range is feet, a multiple of 5');
      if (au.modifiers !== undefined) { if (!Array.isArray(au.modifiers) || !au.modifiers.length) say('aura.modifiers is a list'); else for (const m of bakeValues(au.modifiers, cls, say)) lintModifier(m, say); }
      if (au.immune !== undefined && !(allOf(CONDITIONS)(au.immune) && au.immune.length)) say('aura.immune lists conditions');
      if (!au.modifiers && !au.immune) say('an aura gives modifiers or immunities');
    }
  }
  if (g.action !== undefined && !(g.action && typeof g.action === 'object' && !Array.isArray(g.action))) say('action is { time, target, effects, ... }');
  else if (g.action !== undefined) {
    const a = g.action;
    for (const k of Object.keys(a ?? {})) if (!['time', 'target', 'effects', 'duration', 'cost', 'renew', 'noSpells', 'gain', 'pool', 'firstAttack', 'unless', 'endsWhenIncapacitated', 'cure', 'modes', 'form', 'orCost', 'acts', 'after', 'orSlot', 'zone', 'inForm', 'choice', 'withAttack', 'inAttack', 'largest', 'hit'].includes(k)) say(`action: "${k}" is not something a feature's action has`);
    // `hit: { with, once? }` (docs/specs/on-hit.md, Decision 4): the action is a choice made right after its creature hits with the attack `with` names (Stunning Strike), offered and
    // paid for at the hit and never used by hand; `once: "turn"` holds it to one hit a turn. It is free, aimed at the creature hit (`{ creature: {} }`, with nothing to aim by), has
    // `effects` or `modes` (a mode with no price or aim of its own), and its price is the action's own `cost` or its feature's uses. A `withHit` damage step is one of its own steps.
    if (a?.hit !== undefined) {
      const h = a.hit;
      if (!(h && typeof h === 'object' && !Array.isArray(h) && Object.keys(h).every((k) => ['with', 'once'].includes(k)) && ACTION_HIT_WITH.includes(h.with) && (h.once === undefined || h.once === 'turn'))) say(`action hit is { with: ${ACTION_HIT_WITH.map((x) => `"${x}"`).join(' | ')}, once?: "turn" }`);
      if (!(a.time === 'free' && (Array.isArray(a.effects) || Array.isArray(a.modes)) && ['gain', 'pool', 'form', 'renew', 'orSlot', 'orCost', 'zone', 'duration', 'acts', 'firstAttack', 'withAttack', 'inAttack', 'choice', 'inForm', 'after', 'largest', 'cure', 'noSpells', 'unless', 'endsWhenIncapacitated'].every((k) => a[k] === undefined) && a.cost?.slot === undefined)) say('an action with `hit` is free, with `effects` or `modes` and nothing else but a `cost` of uses and its target: it is taken right after a hit');
      const c = a.target?.creature;
      if (!(c && typeof c === 'object' && !Object.keys(c).length && Object.keys(a.target).length === 1)) say('an action with `hit` is aimed at the creature hit: its target is `{ creature: {} }`, with no reach or range to aim by');
      for (const m of Array.isArray(a.modes) ? a.modes : []) if (m && (m.cost !== undefined || m.free !== undefined || m.target !== undefined)) say('a mode of an action with `hit` has no price or target of its own');
      for (const list of Array.isArray(a.modes) ? a.modes.map((m) => m?.effects) : [a.effects]) lintWithHitOwn(list, say, 'the action');
    }
    // `inAttack` (docs/specs/species.md, S6): the action takes the place of one attack of the Attack action on its creature's turn (a Breath Weapon): it spends one of the
    // attacks the Attack action has left, or, as its first attack, the action itself. Its time is `action`; it has steps to run (`effects` or `modes`).
    if (a?.inAttack !== undefined && !(a.inAttack === true && a.time === 'action' && (Array.isArray(a.effects) || Array.isArray(a.modes)) && ['gain', 'pool', 'form', 'renew', 'withAttack', 'firstAttack', 'zone', 'acts'].every((k) => a[k] === undefined))) say('action inAttack is true, on an action of time "action" with effects or modes (and no gain, pool, form, renew, withAttack, firstAttack, zone or acts): it takes the place of one attack of the Attack action');
    // `after: 'hit'`: used on a creature its creature hit with an attack roll this turn, once a turn; `orSlot`: with
    // its uses spent, a spell slot (a Pact Magic slot for a Warlock) restores one (Hurl Through Hell; addition E of docs/specs/homebrew-subclasses.md for any caster).
    // `after: 'weaponHit'` (addition F): the same, after a hit with a weapon (a spell attack and an Unarmed Strike are not one).
    if (a?.after !== undefined && !(['hit', 'weaponHit', 'damagingHit'].includes(a.after) && a.target?.creature)) say('action after is "hit", "weaponHit" or "damagingHit", on a creature');
    // `after: 'damagingHit'` (docs/specs/species.md, S9): a rider on a hit. When its creature hits a creature with an attack roll and deals damage to it, the action's steps
    // run on that creature at once, as often as uses allow, by its creature's standing instruction for it (`always` or `never`: reactions.js); it is never used by hand.
    // It is free, has plain `effects`, spends a use (its feature's own, or a `cost`), and its target is the creature hit: `{ creature: {} }`, with nothing to aim.
    // `largest` on the action: the creature hit is no larger than this size (Hill's Tumble: Large or smaller); a larger one is not one it works on, and spends nothing.
    if (a?.after === 'damagingHit') {
      if (!(a.time === 'free' && Array.isArray(a.effects) && a.effects.length && ['modes', 'gain', 'pool', 'form', 'renew', 'orSlot', 'orCost', 'zone', 'duration', 'acts', 'firstAttack', 'withAttack', 'inAttack', 'choice', 'inForm'].every((k) => a[k] === undefined))) say('an action after "damagingHit" is free, with plain `effects` and nothing else but a `cost` and its target: it rides on a hit that dealt damage');
      const c = a.target?.creature;
      if (c && typeof c === 'object' && Object.keys(c).length) say('an action after "damagingHit" is aimed at the creature hit: its target is `{ creature: {} }`, with no reach or range to aim by');
      if (a.largest !== undefined && !SIZES.includes(a.largest)) say(`action largest is a size (${SIZES.join(', ')}): the largest creature a rider on a hit works on`);
      if (!(owner?.uses || (a.cost && typeof a.cost === 'object' && a.cost.resource !== undefined))) say('an action after "damagingHit" spends a use each time: its feature needs `uses`, or the action a `cost` (an option cannot carry it)');
    } else if (a?.largest !== undefined) say('action largest is for an action after "damagingHit" (a rider on a hit)');
    // A feature's `after` is a hit on the creature the action is aimed at: a pool of healing or an extra action (`pool`, `gain`) has no creature to have hit.
    if (a?.after !== undefined && (a.pool !== undefined || a.gain !== undefined)) say('an action with `after` follows a hit on the creature it is aimed at, and cannot also have `pool` or `gain`: neither has a creature to have hit');
    if (a?.orSlot !== undefined && !(a.orSlot === true)) say('action orSlot is true or left out');
    // `withAttack` (docs/specs/on-hit.md, Decision 8): used when its creature takes the Attack action (Sacred Weapon), named on the attack; free, on the creature itself, with an `imbue` step.
    if (a?.withAttack !== undefined && !(a.withAttack === true && a.time === 'free' && a.target?.self && Array.isArray(a.effects) && a.effects.some((st) => st && 'imbue' in st))) say('action withAttack is true, on a free action aimed at its creature itself with an `imbue` step');
    // `inForm: <feature id>` (#525, addition J): the action is used only while its holder is in a form that feature gave (Combat Wild Shape: "while in a Wild Shape form").
    if (a?.inForm !== undefined) {
      if (!(typeof a.inForm === 'string' && ID.test(a.inForm))) say('action inForm names the feature whose form the holder must be in (a feature id)');
      if (cls === FEAT_CLASS) say('a feat or an item cannot say `inForm`: only a feature of a subclass can name the form feature of its class');
      if (a.form !== undefined) say('an action that takes a form cannot also say `inForm`: it is how a form is taken');
      if (a.time === 'reaction') say('an action with `inForm` is used by its holder: a Reaction is taken by a standing instruction, which does not look at a form');
    }
    // `choice` and the proficiency a feature's action lends for a time (addition C of docs/specs/homebrew-subclasses.md).
    lintActionChoice(a, cls, say);
    // `acts`: the feature's action also takes these actions (Patient Defense with a Focus Point: Disengage and Dodge).
    if (a?.acts !== undefined && !(Array.isArray(a.acts) && a.acts.length && allOf(['dash', 'disengage', 'dodge'])(a.acts) && new Set(a.acts).size === a.acts.length && a.target?.self)) say('action acts lists dash, disengage or dodge, on the creature itself');
    if (a?.unless !== undefined && a.unless !== 'heavy') say('action unless is "heavy" (not usable in Heavy armor) or left out');
    if (!ACTION_TIMES.includes(a?.time)) say(`action time is one of ${ACTION_TIMES.join(', ')}`);
    if (a?.duration !== undefined && !isDuration(a.duration)) say('action duration is a duration');
    if (a?.cost !== undefined) {
      lintActionCost(a, say);
      if (a.cost && typeof a.cost === 'object' && a.cost.slot !== undefined && cls === FEAT_CLASS) say('a feat or an item cannot have a slot cost: only a feature of a subclass can');
    }
    // `orCost`: paid from another pool when the feature's own uses are gone; `with`: only for a character that has that feature.
    if (a?.orCost !== undefined && !(a.orCost && ID.test(a.orCost.resource ?? '') && isInt(a.orCost.n) && a.orCost.n > 0 && Object.keys(a.orCost).every((k) => ['resource', 'n', 'with'].includes(k)) && (a.orCost.with === undefined || ID.test(a.orCost.with)))) say('orCost is { resource, n, with? }');
    if (a?.gain !== undefined) {
      const gn = a.gain;
      if (!gn || !Object.keys(gn).every((k) => ['action', 'attacks'].includes(k))) say('gain gives an action or attacks');
      if (gn?.action !== undefined && gn.action !== 1) say('gain.action is 1');
      if (gn?.attacks !== undefined) { if (!ID.test(gn.attacks.with ?? '')) say('gain.attacks is { with: attack id, n }'); lintAmount(gn.attacks.n, cls, say, 'gain.attacks.n'); }
    } else if (a?.form) {
      // A form (Wild Shape; forms.js): the creature takes the shape of a pack monster of one of
      // `types`, of Challenge Rating up to `maxCr`, with a Fly Speed only if `fly` is 1, for
      // `hours` hours, gaining `tempHp` Temporary Hit Points. Each may grow with the class.
      const fm = a.form, num = (x, ok) => (typeof x === 'number' ? ok(x) : x && typeof x === 'object' && x.byLevel && Object.keys(x).length === 1
        && Object.entries(x.byLevel).every(([l, v]) => isInt(+l) && +l >= 1 && +l <= LEVELS && typeof v === 'number' && ok(v)));
      if (!(fm && typeof fm === 'object' && Object.keys(fm).every((k) => ['types', 'maxCr', 'fly', 'hours', 'tempHp'].includes(k)))) say('form is { types, maxCr, fly, hours, tempHp? }');
      else {
        if (!(allOf(CREATURE_TYPES)(fm.types) && fm.types.length)) say('form.types lists creature types');
        if (!num(fm.maxCr, (v) => v >= 0 && v <= 30)) say('form.maxCr is a Challenge Rating, or one by level');
        if (!num(fm.fly, (v) => v === 0 || v === 1)) say('form.fly is 0 or 1, or one by level');
        if (!num(fm.hours, (v) => isInt(v) && v >= 1 && v <= 24)) say('form.hours is whole hours, or by level');
        if (fm.tempHp !== undefined) lintAmount(fm.tempHp, cls, say, 'form.tempHp');
      }
      if (!a.target?.self || a.effects !== undefined) say('a form is taken by its creature itself, with no effects');
    } else if (a?.pool) {
      if (!a.target?.creature) say('a pool of healing is aimed at a creature');
      // `cure`: the pool may also remove these conditions, `cost` points each (Lay On Hands' Poisoned).
      if (a.cure !== undefined && !(a.cure && allOf(CONDITIONS)(a.cure.conditions) && a.cure.conditions.length && isInt(a.cure.cost) && a.cure.cost > 0 && Object.keys(a.cure).length === 2)) say('cure is { conditions, cost }');
    } else if (a) {
      if (a.cure !== undefined) say('cure is for a pool of healing');
      // In class content a target's count may grow with the class ({ mod, min }: Abjure Foes); derive() puts in the number.
      const count = a.target?.creature?.count;
      if (amountish(count)) lintAmount(count, cls, say, 'target count');
      lintTarget(amountish(count) ? { ...a.target, creature: { ...a.target.creature, count: 1 } } : a.target, say, true);
      // `modes`: the feature does one of these, chosen when it is used ({ id, name, effects }), in place of `effects`.
      if (a.modes !== undefined) {
        if (a.effects !== undefined) say('an action has effects or modes, not both');
        if (!(Array.isArray(a.modes) && a.modes.length >= 2)) say('modes lists two or more');
        else for (const m of a.modes) {
          if (!(m && ID.test(m.id ?? '') && isText(m.name) && Object.keys(m).every((k) => MODE_KEYS.includes(k)))) say('a mode is { id, name, effects, target?, cost?, free? }');
          lintModeOwn(m, a, say);
          if (lintSteps(bakeValues(m?.effects, cls, say), say, { manual: false, rolledOk: cls !== FEAT_CLASS, hitOk: a.hit !== undefined }).counter) say('a `counter` step is for a spell cast as a Reaction to a spell being cast');
        }
      } else {
        const seen = Array.isArray(a.effects) || a.zone === undefined ? lintSteps(bakeValues(a.effects, cls, say), say, { manual: false, rolledOk: cls !== FEAT_CLASS, hitOk: a.hit !== undefined }) : {};      // a zone's missing `effects` is said below
        if (seen.counter) say('a `counter` step is for a spell cast as a Reaction to a spell being cast');
        // A zone's steps go off on one creature at a time, whenever it enters or starts or ends its turn there: not a creature made or moved by the holder.
        if (a.zone !== undefined && (seen.summons || seen.teleport)) say('the steps of a zone run on each creature that enters it: a summon or teleport step cannot be one of them');
        // An attack roll in a zone has no reach or range to check against: the steps run on the creature the zone caught, so an `attack` step is refused (a save step does the work).
        if (a.zone !== undefined) { let reuses = false; walkSteps(a.effects, (st) => { if (st && typeof st === 'object' && isRolled(st.modifier?.value)) reuses = true; }); if (reuses) say('the steps of a zone run on each creature that enters it: a modifier of `{ rolled: true }` cannot be one of them'); }
        if (a.zone !== undefined) { let rolls = false; walkSteps(a.effects, (st) => { if (st && typeof st === 'object' && 'attack' in st) rolls = true; }); if (rolls) say('the steps of a zone run on each creature that enters it, with no reach or range to roll an attack against: an attack step cannot be one of them (a save does the work)'); }
      }
    }
    lintNear(a, cls, say);
    for (const k of ['renew', 'noSpells', 'pool', 'firstAttack', 'endsWhenIncapacitated']) if (a?.[k] !== undefined && a[k] !== true) say(`action ${k} is true or left out`);
    // `zone` (addition D of docs/specs/homebrew-subclasses.md): the action's Emanation stays for its duration, moves with the holder, and its
    // `effects` go off on a creature that enters it or starts or ends its turn there, as a spell's zone (zones.js). Only a subclass's feature has one.
    if (a?.zone !== undefined) {
      if (cls === FEAT_CLASS) say('a feat or an item cannot carry a zone: only a feature of a subclass can');
      lintZone(a, say, true);
      if (a.time === 'reaction') say('a zone is set up by an action, a Bonus Action or a free use, not by a Reaction');
      if (!(Array.isArray(a.effects) && a.effects.length)) say('an action with a zone has `effects`: the steps that go off on each creature');
      for (const k of ['modes', 'form', 'gain', 'pool', 'cure', 'renew', 'after', 'firstAttack', 'acts', 'noSpells', 'orSlot']) {
        if (a[k] !== undefined) say(`an action with a zone cannot also have \`${k}\`: the zone runs the action's own \`effects\` and nothing else`);
      }
    }
  }
  if (g.reaction !== undefined) {
    // A Reaction taken by standing instruction that cuts the damage of the attack that hit:
    // { on: 'hit', cut: 'half' | { dice, add? }, seen?, types? }. `add` lists amounts that grow
    // with the class ({ mod }, { perLevel }); derive() bakes them into the dice. `seen`: only
    // against an attacker its creature can see. `types`: only if the attack deals one of them.
    const r = g.reaction;
    // Or `{ on: 'saveFailed', conditions, range }`: it or an ally within range fails a save against
    // an effect that would apply one of these conditions, and the save is rolled again with Advantage (Countercharm).
    if (r?.on === 'saveFailed') {
      if (!(allOf(CONDITIONS)(r.conditions) && r.conditions.length && isInt(r.range) && r.range > 0 && r.range % 5 === 0 && Object.keys(r).length === 3)) say('a saveFailed reaction is { on, conditions, range }');
    // Or `{ on: 'damaged', attack: 'melee', within }`: it takes damage from a hostile creature within
    // `within` feet, and makes one melee attack against it (Retaliation).
    // Or (docs/specs/species.md, S10) `{ on: 'damaged', cut: { dice, add? } }`: it takes any damage (not only a hit's) and reduces it by the dice and what `add` lists
    // (Stone's Endurance: 1d12 plus the Constitution modifier); or `{ on: 'damaged', within, effects }`: it takes damage from a creature within `within` feet, and the
    // steps run on that creature (Storm's Thunder). Either spends one of its feature's uses and the Reaction, by its standing instruction.
    // Or (docs/specs/prompts.md, stage P5) `{ on: 'rolled', of, when, within, sees?, dice, cost?, free? }`: a creature within `within` feet makes one of the rolls `of` lists
    // (`when: 'success'`: an attack roll that hits, a check or save that succeeds, any damage roll; `'either'`: pass or fail), and the dice are taken off it (or, with
    // `when: 'either'`, added or taken off, as its holder chooses). `sees`: only a creature the holder can see. `dice`: dice, or `{ die: <feature id> }` for the die that
    // feature's action hands out (Bardic Inspiration's, which grows with the class). `cost`: the feature a use is spent of. `free`: it takes no Reaction. `once`: once until
    // its holder rolls Initiative or finishes a Short or Long Rest (Boon of Fate; derive.js gives the feature that one use).
    } else if (r?.on === 'rolled') {
      for (const m of rolledReactionProblems(r)) say(m);
    } else if (r?.on === 'damaged' && (r.cut !== undefined || r.effects !== undefined)) {
      if (!Object.keys(r).every((k) => ['on', 'cut', 'within', 'effects'].includes(k)) || (r.cut !== undefined) === (r.effects !== undefined)) say('a damaged reaction that spends a use is { on, cut: { dice, add? } } or { on, within, effects }');
      else if (r.cut !== undefined) {
        if (!(r.cut && typeof r.cut === 'object' && !Array.isArray(r.cut) && isDice(r.cut.dice) && Object.keys(r.cut).every((k) => ['dice', 'add'].includes(k)) && r.within === undefined)) say('a damaged reaction that cuts is { on, cut: { dice, add? } }');
        else if (r.cut.add !== undefined) { if (!Array.isArray(r.cut.add)) say('reaction.cut.add is a list'); else for (const x of r.cut.add) lintAmount(x, cls, say, 'reaction.cut.add'); }
      } else {
        if (!(isInt(r.within) && r.within > 0 && r.within % 5 === 0 && r.within <= 300)) say('a damaged reaction with effects is { on, within, effects }: `within` is feet, a multiple of 5, up to 300');
        if (!(Array.isArray(r.effects) && r.effects.length)) say('reaction.effects lists the steps that run on the creature that dealt the damage');
        else { const seen = lintSteps(bakeValues(r.effects, cls, say), say, { manual: false, rolledOk: false }); if (seen.counter || seen.summons || seen.teleport) say('the steps of a damaged reaction run on the creature that dealt the damage: a counter, summon or teleport step cannot be one of them'); }
      }
      if (!owner?.uses) say('a damaged reaction that cuts or strikes back spends one of its feature\'s uses: the feature needs `uses` (an option cannot carry it)');
    } else if (r?.on === 'damaged' && r.resist !== undefined) {
      // Or `{ on: 'damaged', resist: true }`: it takes damage, and gains Resistance to that type to the end of the turn (Superior Hunter's Defense).
      if (!(r.resist === true && Object.keys(r).length === 2)) say('a damaged reaction that resists is { on, resist: true }');
    } else if (r?.on === 'damaged') {
      if (!(r.attack === 'melee' && isInt(r.within) && r.within > 0 && r.within % 5 === 0 && Object.keys(r).length === 3)) say('a damaged reaction is { on, attack: "melee", within }');
    // Or `{ on: 'attacks', of, attack: 'melee' }` (#537, addition I of homebrew-subclasses.md): a hostile creature under the lasting effect of this holder's feature `of` makes an attack,
    // and the holder makes one melee weapon attack against it first. Only a subclass's feature may state one.
    } else if (r?.on === 'attacks') {
      const why = attacksReactionProblem(r);
      if (why) say(why);
      if (cls === FEAT_CLASS) say('a feat or an item cannot state a reaction to a creature under its effect (`attacks`): only a feature of a subclass can');
    } else if (!r || typeof r !== 'object' || !Object.keys(r).every((k) => ['on', 'cut', 'seen', 'types'].includes(k))) say('reaction is { on, cut, seen?, types? }');
    else {
      if (r.on !== 'hit') say('reaction.on is "hit" (a feature that cuts the damage of a hit)');
      if (r.cut !== 'half' && !(r.cut && typeof r.cut === 'object' && isDice(r.cut.dice) && Object.keys(r.cut).every((k) => ['dice', 'add'].includes(k)))) say('reaction.cut is "half" or { dice, add? }');
      if (r.cut?.add !== undefined) { if (!Array.isArray(r.cut.add)) say('reaction.cut.add is a list'); else for (const x of r.cut.add) lintAmount(x, cls, say, 'reaction.cut.add'); }
      if (r.seen !== undefined && r.seen !== true) say('reaction.seen is true or left out');
      if (r.types !== undefined && !(allOf(DAMAGE_TYPES)(r.types) && r.types.length)) say('reaction.types lists damage types');
    }
  }
  // `freeCast`: for one of the feature's uses, cast a spell with no slot as a Magic action: any
  // spell of a class's list up to a level ({ list, maxLevel }), or one of these ({ spells }).
  if (g.freeCast !== undefined) for (const m of freeCastProblems(g.freeCast)) say(m);
  // `innate` (docs/specs/species.md, S2): spells the character knows and always has ready, outside every class's count, cast with the ability the
  // sheet chose for its species (or, on a class's feature, the ability `innate.ability` names): `{ spells?: [ids], pick?: { list, level, n }, ability? }`.
  // `pick` leaves a choice to the sheet (`species.spells`, by the feature's id): n spells of that level from that class's list; with `spells`
  // beside it, the listed spells are what the character has until the sheet picks (the High Elf's cantrip).
  if (g.innate !== undefined) for (const m of innateProblems(g.innate, cls)) say(m);
  // `metamagic`: a Metamagic option known, by its id, its cost from a pool (engine/casting.js, metamagicFor);
  // `metamagicMax`: so many options a spell while the feature `while` names has its effect going.
  if (g.metamagic !== undefined && !(g.metamagic && ['careful', 'distant', 'empowered', 'extended', 'heightened', 'quickened', 'seeking', 'subtle', 'transmuted', 'twinned'].includes(g.metamagic.id)
    && isInt(g.metamagic.cost) && g.metamagic.cost > 0 && ID.test(g.metamagic.pool ?? '') && Object.keys(g.metamagic).length === 3)) say('metamagic is { id, cost, pool }');
  if (g.metamagicMax !== undefined && !(g.metamagicMax && isInt(g.metamagicMax.n) && g.metamagicMax.n >= 2 && ID.test(g.metamagicMax.while ?? ''))) say('metamagicMax is { n, while }');
  // `exchange`: the feature's points buy spell slots by level (`costs`, from class level `minLevel`) and are bought by them.
  if (g.exchange !== undefined && !(g.exchange && Object.keys(g.exchange).length === 2 && ['costs', 'minLevel'].every((k) => g.exchange[k] && typeof g.exchange[k] === 'object'
    && Object.entries(g.exchange[k]).every(([l, v]) => isInt(+l) && +l >= 1 && +l <= 9 && isInt(v) && v > 0)))) say('exchange is { costs, minLevel } by slot level');
  // `swap`: with no action, give a spell slot or a use of a pool for a use of a pool or a level 1 slot (Font of Inspiration, Wild Resurgence;
  // engine/features.js, swap): a list of { id, give, get, onlyEmpty?, per? }.
  if (g.swap !== undefined) for (const m of swapProblems(g.swap, owner ? !!owner.uses : true)) say(m);
  // `restore`: on a Short Rest, points back to another feature's pool, at most `max`, for one use.
  if (g.restore !== undefined) { if (!(g.restore && ID.test(g.restore.of ?? '') && g.restore.max !== undefined && Object.keys(g.restore).length === 2)) say('restore is { of, max }'); else lintAmount(g.restore.max, cls, say, 'restore.max'); }
  // `cure`: more conditions another feature's pool may remove, at that pool's cost (Restoring Touch).
  if (g.cure !== undefined && !(g.cure && ID.test(g.cure.of ?? '') && allOf(CONDITIONS)(g.cure.conditions) && g.cure.conditions.length && Object.keys(g.cure).length === 2)) say('cure is { of: feature id, conditions }');
  if (g.ac !== undefined && !(g.ac && isInt(g.ac.base) && allOf(ABILITIES)(g.ac.abilities) && typeof g.ac.shield === 'boolean')) say('ac is { base, abilities, shield }');
  for (const k of ['armouredAc', 'rangedAttack', 'extraAttack', 'expertise', 'cantrips']) if (g[k] !== undefined && !(isInt(g[k]) && g[k] > 0 && g[k] <= 5)) say(`${k} is a small whole number`);
  if (g.speed !== undefined && !(g.speed && typeof g.speed === 'object')) say('speed is { add, unless? }');
  else if (g.speed !== undefined) { lintAmount(g.speed.add, cls, say, 'speed.add'); if (!['heavy', 'armour', undefined].includes(g.speed.unless)) say('speed.unless is heavy or armour'); }
  // `speeds`: climb and/or swim equal to Speed, or feet for climb, swim or fly ({ swim: 40 }: Ring of Swimming).
  if (g.speeds !== undefined && !(Array.isArray(g.speeds) ? allOf(['climb', 'swim'])(g.speeds) && g.speeds.length
    : g.speeds && typeof g.speeds === 'object' && Object.keys(g.speeds).length && Object.entries(g.speeds).every(([m, v]) => ['climb', 'swim', 'fly'].includes(m) && isInt(v) && v > 0 && v % 5 === 0 && v <= 300))) say('speeds lists climb and/or swim (equal to Speed), or gives feet for climb, swim or fly');
  if (g.setAbility !== undefined && !(g.setAbility && typeof g.setAbility === 'object' && Object.keys(g.setAbility).length && Object.entries(g.setAbility).every(([a, v]) => ABILITIES.includes(a) && isInt(v) && v >= 1 && v <= 30))) say('setAbility gives scores (1 to 30) for abilities');
  if (g.bareAc !== undefined && !(isInt(g.bareAc) && g.bareAc > 0 && g.bareAc <= 5)) say('bareAc is a small whole number');
  if (g.senseRange !== undefined && !validSenses(g.senseRange)) say('senseRange gives feet for special senses');
  if (g.senses !== undefined && !validSenses(g.senses)) say('senses gives feet for special senses');
  if (g.saves !== undefined && !(g.saves === 'all' || allOf(ABILITIES)(g.saves))) say('saves lists abilities, or is "all"');
  for (const k of ['sneak', 'martialArts']) if (g[k] !== undefined) lintAmount(g[k], cls, say, k);
  if (g.spells !== undefined && !(Array.isArray(g.spells) && g.spells.every((x) => ID.test(x)))) say('spells lists spell ids');
  if (g.hp !== undefined) lintAmount(g.hp, cls, say, 'hp');
  if (g.bonusActs !== undefined && !(allOf(BONUS_ACTS)(g.bonusActs) && g.bonusActs.length)) say(`bonusActs lists ${BONUS_ACTS.join(', ')}`);
  // `skills`: so many more, from the class's list or any (picked on the sheet's `skills`), or (#544, addition A of homebrew-subclasses.md) from a short list of skill ids,
  // picked on the sheet's `choices` for the feature, with `expertise: true` to have Expertise in them too. Only a subclass's feature may name a list.
  if (g.skills !== undefined) {
    const s = g.skills;
    if (s && typeof s === 'object' && Array.isArray(s.from)) {
      if (cls === FEAT_CLASS && !IN_SPECIES) say('a feat or an item cannot give skills from a list: only a feature of a subclass can');
      else if (IN_SPECIES && s.expertise !== undefined) say('a species\' skills from a list give proficiency only: `expertise` is a subclass feature\'s');
      else if (!(isInt(s.n) && s.n > 0 && s.n <= 5 && Object.keys(s).every((k) => ['n', 'from', 'expertise'].includes(k)) && allOf(Object.keys(SKILLS))(s.from) && new Set(s.from).size === s.from.length && s.from.length >= (IN_SPECIES ? 1 : 2) && s.n <= s.from.length)) say('skills from a list is { n, from: [skills], expertise? }: n is 1 to 5, the list has 2 or more different skills (a species may give one) and at least n of them (n as long as the list gives them with no choice)');
      else if (s.expertise !== undefined && s.expertise !== true) say('skills.expertise is true or left out');
    } else if (!(s && isInt(s.n) && s.n > 0 && ['class', 'any'].includes(s.from))) say('skills is { n, from: class | any }, or { n, from: [skills] }');
    else if (s.expertise !== undefined) say('skills.expertise is for skills chosen from a list');
  }
  if (g.abilityBonus !== undefined && !(g.abilityBonus && Object.entries(g.abilityBonus).every(([k, v]) => (ABILITIES.includes(k) && isInt(v)) || (k === 'max' && isInt(v))))) say('abilityBonus gives numbers for abilities and a max');
  // `proficiency.weapons`: `martial`, or (#544) weapons named by id, up to 12 (the id is checked against the SRD's and the pack's weapons for a subclass, in `lintSubclass`). Only a subclass's feature may name one.
  if (g.proficiency !== undefined) {
    const named = (x) => typeof x === 'string' && x !== 'martial';
    const ws = g.proficiency?.weapons;
    if (!(g.proficiency && Object.keys(g.proficiency).every((k) => ['weapons', 'armour'].includes(k)) && (ws === undefined || (Array.isArray(ws) && ws.every((x) => x === 'martial' || (named(x) && ID.test(x))) && new Set(ws).size === ws.length && ws.length <= 12)) && allOf(ARMOUR_CATEGORIES)(g.proficiency.armour ?? []))) say('proficiency gives weapons (martial, or up to 12 different weapons named by id) and armour categories');
    else if (ws?.some(named) && cls === FEAT_CLASS) say('a feat or an item cannot name the weapons it trains: only a feature of a subclass can');
  }
  if (g.recover !== undefined && !(g.recover && g.recover.levels === 'half-up' && isInt(g.recover.max))) say('recover is { levels: "half-up", max }');
  if (g.resist !== undefined && !allOf(DAMAGE_TYPES)(g.resist)) say('resist lists damage types');
  if (g.conditionImmune !== undefined && !(allOf(CONDITIONS)(g.conditionImmune) && g.conditionImmune.length)) say('conditionImmune lists conditions');
  if (g.spellLists !== undefined && !(Array.isArray(g.spellLists) && g.spellLists.length && g.spellLists.every((x) => ID.test(x)))) say('spellLists names classes whose spell lists it opens');
  if (g.critOn !== undefined && !(isInt(g.critOn) && g.critOn >= 15 && g.critOn <= 19)) say('critOn is the lowest d20 roll that is a Critical Hit');
  // `moveWith: { of }`: starting that feature's lasting effect with its action (not extending it) also
  // gives up to half the creature's Speed of movement in that turn (Instinctive Pounce with Rage).
  if (g.moveWith !== undefined && !(g.moveWith && ID.test(g.moveWith.of ?? '') && Object.keys(g.moveWith).length === 1)) say('moveWith is { of: feature id }');
  // `brutal`: once on its turn, after using the feature `after` that turn (Reckless Attack), the
  // creature gives up Advantage on one Strength attack roll that has no Disadvantage; on a hit it deals
  // `dice` more of the attack's type and one of `options` happens to the target (Brutal Strike; a
  // later feature adds options). An option is { id, name, effects, unique? }; `unique`: a target has
  // only the most recent one.
  if (g.brutal !== undefined) {
    const b = g.brutal;
    if (!b || typeof b !== 'object' || Array.isArray(b) || !Object.keys(b).every((k) => ['after', 'dice', 'options'].includes(k))) say('brutal is { after?, dice?, options }');
    else {
      if (b.after !== undefined && !ID.test(b.after)) say('brutal.after names a feature');
      if (b.dice !== undefined && !isDice(b.dice)) say(`brutal.dice is dice${diceWhy(b.dice)}`);
      if ((b.after === undefined) !== (b.dice === undefined)) say('brutal gives after and dice together (the feature itself), or neither (more options)');
      if (!(Array.isArray(b.options) && b.options.length)) say('brutal.options lists options');
      else for (const o of b.options) {
        if (!(o && ID.test(o.id ?? '') && isText(o.name) && Object.keys(o).every((k) => ['id', 'name', 'effects', 'unique'].includes(k)))) { say('a brutal option is { id, name, effects, unique? }'); continue; }
        if (o.unique !== undefined && o.unique !== true) say('a brutal option\'s unique is true or left out');
        lintSteps(bakeValues(o.effects, cls, say), say);
      }
    }
  }
  // `relentless`: dropping to 0 Hit Points without dying outright while the feature `while` has its
  // effect going, the creature makes a Constitution save, DC `dc` and `step` more for each earlier use
  // since its last rest; on a success its Hit Points become `hp` (Relentless Rage).
  if (g.relentless !== undefined) {
    const r = g.relentless;
    // Or (docs/specs/species.md, S7) `{ hp }` alone: no effect need be going and no save is made; it spends one of its feature's uses (Relentless Endurance).
    if (r && typeof r === 'object' && !Array.isArray(r) && Object.keys(r).length === 1 && r.hp !== undefined) {
      lintAmount(r.hp, cls, say, 'relentless.hp');
      if (!owner?.uses) say('relentless of `{ hp }` alone spends one of its feature\'s uses: the feature needs `uses` (an option cannot carry it)');
    } else if (!(r && ID.test(r.while ?? '') && isInt(r.dc) && r.dc > 0 && isInt(r.step) && r.step >= 0 && r.hp !== undefined && Object.keys(r).length === 4)) say('relentless is { while, dc, step, hp }, or { hp } on a feature with uses');
    else lintAmount(r.hp, cls, say, 'relentless.hp');
  }
  // `initiative`: when the creature rolls Initiative, the feature named in `regain` gets back all its
  // uses (or, with `upTo`, as many as make it that many), and with `heal` the creature regains that
  // many Hit Points (`addLevel`: plus its class level). With uses of its own, it spends one, and only
  // when it gives something back. `unless`: not if that other feature was used on this roll.
  if (g.initiative !== undefined) {
    const x = g.initiative;
    if (!(x && ID.test(x.regain ?? '') && Object.keys(x).every((k) => ['regain', 'upTo', 'heal', 'addLevel', 'unless'].includes(k)))) say('initiative is { regain, upTo?, heal?, addLevel?, unless? }');
    else {
      if (x.upTo !== undefined && !(isInt(x.upTo) && x.upTo > 0)) say('initiative.upTo is a whole number');
      if (x.heal !== undefined) lintAmount(x.heal, cls, say, 'initiative.heal', true);
      if (x.addLevel !== undefined && !(x.addLevel === true && x.heal !== undefined)) say('initiative.addLevel is true, with heal');
      if (x.unless !== undefined && !ID.test(x.unless)) say('initiative.unless names a feature');
    }
  }
  // `persist: { of, endsOn }`: that feature's lasting effect lasts its whole duration without being
  // extended, and ends early only when its creature has the condition `endsOn` (Persistent Rage).
  // `reroll: { cost, add? }`: when the creature fails a saving throw, it rolls it again, adding `add`
  // (an amount: Indomitable's Fighter level), for one use of the feature `cost`, and must use the new
  // roll. Taken by standing instruction (reactions.js, `always` or `never`) where the new roll could succeed.
  // `on` (stage P4, docs/specs/prompts.md): 'save' when left out; 'd20', any D20 Test (Stroke of Luck); 'spellAttack', the d20 of a spell's attack roll (Seeking Spell). `set`: the d20 becomes it, no new roll.
  if (g.reroll !== undefined) {
    if (!(g.reroll && ID.test(g.reroll.cost ?? '') && Object.keys(g.reroll).every((k) => ['cost', 'add', 'on', 'set'].includes(k)) && [undefined, 'save', 'd20', 'spellAttack'].includes(g.reroll.on) && [undefined, 20].includes(g.reroll.set))) say('reroll is { cost, add?, on?, set? }');
    else if (g.reroll.add !== undefined) lintAmount(g.reroll.add, cls, say, 'reroll.add');
  }
  // `missed: { modifier, ends }`: when the creature misses with an attack roll, it gains this modifier,
  // against that target only, until `ends` (Studied Attacks: Advantage on its next attack roll, to the
  // end of its next turn).
  if (g.missed !== undefined) {
    const x = g.missed;
    if (!(x && x.modifier && x.ends && Object.keys(x).length === 2 && ['turnStart', 'turnEnd'].includes(x.ends.on) && Object.keys(x.ends).length === 1)) say('missed is { modifier, ends: { on: turnStart | turnEnd } }');
    else { lintModifier(x.modifier, say); if (!x.modifier.on.startsWith('attack.roll')) say('missed gives a modifier on attack.roll'); }
  }
  // `evasion: true`: an effect that lets it make a Dexterity save for half damage does none on a
  // success and half on a failure, while it is not Incapacitated (Evasion).
  if (g.evasion !== undefined && g.evasion !== true) say('evasion is true');
  // `lucky: true` (species.md, S11): a natural 1 on the d20 of its creature's D20 Test (an attack roll, an ability check, a saving throw) is rolled again, once, and the
  // new roll is used. `nimble: true` (S12): its creature may move through the space of a creature at least one size larger, and may not end its move there.
  for (const k of ['lucky', 'nimble']) if (g[k] !== undefined && g[k] !== true) say(`${k} is true`);
  // `surfaces: true`: while it wears no armour and holds no Shield, it moves across water without
  // falling in, and may not stop there (Acrobatic Movement; vertical surfaces are the DM's).
  if (g.surfaces !== undefined && g.surfaces !== true) say('surfaces is true');
  // `selfCure: { conditions }`: at the end of each of its turns, one of these conditions it has ends
  // (the first of the list it has: Self-Restoration).
  if (g.selfCure !== undefined && !(g.selfCure && allOf(CONDITIONS)(g.selfCure.conditions) && g.selfCure.conditions.length && Object.keys(g.selfCure).length === 1)) say('selfCure is { conditions }');
  // `allTypes: { of }`: that feature's reaction is taken against an attack of any damage type (Deflect Energy).
  if (g.allTypes !== undefined && !(g.allTypes && ID.test(g.allTypes.of ?? '') && Object.keys(g.allTypes).length === 1)) say('allTypes is { of: feature id }');
  // `fleet: { of }`: after a Bonus Action that is not that feature, the creature may use it without
  // spending a Bonus Action, once a turn (Fleet Step with Step of the Wind).
  if (g.fleet !== undefined && !(g.fleet && ID.test(g.fleet.of ?? '') && Object.keys(g.fleet).length === 1)) say('fleet is { of: feature id }');
  // `cunning`: when its Sneak Attack deals damage, the creature may give up Sneak Attack dice (`cost`
  // each) for effects on the target after the damage (Cunning Strike), up to `max` effects (1 unless a
  // feature says 2: Improved Cunning Strike). An option is { id, name, cost, effects?, duration?,
  // needs?, size?, keepHidden? }: `duration`, a lasting effect for its steps (Poison's minute);
  // `needs`, gear it must carry (a Poisoner's Kit); `size`, the largest target it works on (Trip);
  // `keepHidden`, the attack does not end its hiding if it ends its turn behind Three-Quarters or Total
  // Cover from every enemy (Stealth Attack). A save step's `dc` may be an ability: 8 + Proficiency + it.
  if (g.cunning !== undefined) {
    const x = g.cunning;
    if (!(x && typeof x === 'object' && Object.keys(x).every((k) => ['max', 'options'].includes(k)) && (x.max !== undefined || x.options !== undefined))) say('cunning is { max?, options? }');
    else {
      if (x.max !== undefined && !(isInt(x.max) && x.max >= 1 && x.max <= 3)) say('cunning.max is 1 to 3');
      if (x.options !== undefined) {
        if (!(Array.isArray(x.options) && x.options.length)) say('cunning.options lists options');
        else for (const o of x.options) {
          if (!(o && ID.test(o.id ?? '') && isText(o.name) && isInt(o.cost) && o.cost >= 1 && o.cost <= 10 && Object.keys(o).every((k) => ['id', 'name', 'cost', 'effects', 'duration', 'needs', 'size', 'keepHidden'].includes(k)))) { say('a cunning option is { id, name, cost, effects?, duration?, needs?, size?, keepHidden? }'); continue; }
          if (o.effects === undefined && !o.keepHidden) say(`cunning option ${o.id} has effects or keepHidden`);
          if (o.effects !== undefined) lintSteps(bakeValues(o.effects, cls, say), say);
          if (o.duration !== undefined && !isDuration(o.duration)) say('a cunning option\'s duration is a duration');
          if (o.needs !== undefined && !ID.test(o.needs)) say('a cunning option\'s needs names gear');
          if (o.size !== undefined && !SIZES.includes(o.size)) say('a cunning option\'s size is a size');
          if (o.keepHidden !== undefined && o.keepHidden !== true) say('keepHidden is true');
        }
      }
    }
  }
  // `empowered: { school, list, ability }`: a spell of that school on that class's list adds the ability's
  // modifier to one of its damage rolls, the caster's pick (`cast` with `empower`: Empowered Evocation).
  if (g.empowered !== undefined && !(g.empowered && SCHOOLS.includes(g.empowered.school) && ID.test(g.empowered.list ?? '') && ABILITIES.includes(g.empowered.ability) && Object.keys(g.empowered).length === 3)) say('empowered is { school, list, ability }');
  // `overchannel: { list, maxSlot, die }`: a damaging spell of that list cast with a slot up to `maxSlot` may deal
  // its dice at their highest (`cast` with `overchannel: true`); from the second use before a Long Rest the caster
  // takes `die`s of Necrotic damage per slot level, one more each time, ignoring Resistance and Immunity.
  if (g.overchannel !== undefined && !(g.overchannel && ID.test(g.overchannel.list ?? '') && isInt(g.overchannel.maxSlot) && g.overchannel.maxSlot >= 1 && g.overchannel.maxSlot <= 9
    && [4, 6, 8, 10, 12].includes(g.overchannel.die) && Object.keys(g.overchannel).length === 3)) say('overchannel is { list, maxSlot, die }');
  // `afterHit: { modifier }`: a creature that hits it with an attack roll gets this modifier (on attack.roll), against
  // it only, until the end of the current turn (Multiattack Defense).
  if (g.afterHit !== undefined) {
    if (!(g.afterHit && g.afterHit.modifier && Object.keys(g.afterHit).length === 1)) say('afterHit is { modifier }');
    else { lintModifier(g.afterHit.modifier, say); if (g.afterHit.modifier.on !== 'attack.roll') say('afterHit gives a modifier on attack.roll'); }
  }
  // `markSpread: { spell, range }`: once a turn, when its attack damages a creature its `spell` marks (a modifier
  // the spell put on its caster against that creature), it may deal the mark's extra damage to another creature it
  // can see within `range` feet of the first (`attack` with `prey`: Superior Hunter's Prey).
  if (g.markSpread !== undefined && !(g.markSpread && ID.test(g.markSpread.spell ?? '') && isInt(g.markSpread.range) && g.markSpread.range > 0 && g.markSpread.range % 5 === 0 && Object.keys(g.markSpread).length === 2)) say('markSpread is { spell, range }');
  // `steadfast: { spell }`: taking damage does not make it save to keep Concentration on that spell (Relentless Hunter).
  if (g.steadfast !== undefined && !(g.steadfast && ID.test(g.steadfast.spell ?? '') && Object.keys(g.steadfast).length === 1)) say('steadfast is { spell }');
  // `spellRange: { spell, perLevel }`: that spell's range is longer by so many feet per class level (Eldritch Spear).
  if (g.spellRange !== undefined && !(g.spellRange && ID.test(g.spellRange.spell ?? '') && isInt(g.spellRange.perLevel) && g.spellRange.perLevel > 0 && Object.keys(g.spellRange).length === 2)) say('spellRange is { spell, perLevel }');
  // `repel: { spell, feet }`: a Large or smaller creature that spell hits with an attack roll may be pushed up to
  // `feet` straight away (`cast` with `repel`: Repelling Blast).
  if (g.repel !== undefined && !(g.repel && ID.test(g.repel.spell ?? '') && isInt(g.repel.feet) && g.repel.feet > 0 && g.repel.feet % 5 === 0 && Object.keys(g.repel).length === 2)) say('repel is { spell, feet }');
  // `restExhaustion: 'short'`: each Short Rest it finishes lowers its Exhaustion by 1 (Tireless).
  if (g.restExhaustion !== undefined && g.restExhaustion !== 'short') say('restExhaustion is "short"');
  // `forgoAttack: { spell }` (C9c, Pact of the Chain): when it takes the Attack action it may give up one of its attacks
  // so that its familiar made by `spell` makes one attack with its Reaction (`attack` with `familiar` and `via`).
  if (g.forgoAttack !== undefined && !(g.forgoAttack && ID.test(g.forgoAttack.spell ?? '') && Object.keys(g.forgoAttack).length === 1)) say('forgoAttack is { spell }');
  if (g.invest !== undefined) { const why = investProblem(g.invest); if (why) say(why); }
  if (g.attune !== undefined && !(isInt(g.attune) && g.attune >= 4 && g.attune <= 6)) say('attune is how many magic items it may be attuned to, 4 to 6');
  if (g.persist !== undefined && !(g.persist && ID.test(g.persist.of ?? '') && g.persist.endsOn === 'unconscious' && Object.keys(g.persist).length === 2)) say('persist is { of, endsOn: "unconscious" }');
  if (g.formOf !== undefined) { const why = formOfProblem(g.formOf, cls); if (why) say(why); }
  if (g.triggers !== undefined) triggersProblems(g.triggers, cls, say);
}
// `reaction: { on: 'attacks', of, attack: 'melee' }` (#537, addition I of homebrew-subclasses.md): when a hostile creature under the lasting effect of the holder's feature `of` makes an attack,
// the holder's Reaction is one melee weapon attack against it (Soul of Vengeance). Null if it is whole, or what is wrong. Which feature `of` may name is checked in the subclass (`lintSubclass`).
export const ATTACKS_REACTION_KEYS = ['on', 'of', 'attack'];
export function attacksReactionProblem(r) {
  if (!r || typeof r !== 'object' || Array.isArray(r) || Object.keys(r).length !== 3 || !ATTACKS_REACTION_KEYS.every((k) => Object.hasOwn(r, k)) || !ID.test(r.of ?? '') || r.attack !== 'melee') return 'an attacks reaction is { on: "attacks", of: a feature id, attack: "melee" }';
  return null;
}
// `triggers: { attackAction?, opportunityHit? }` (#534, addition H of homebrew-subclasses.md): what the holder does sets something off. Only a subclass's feature has one.
//   attackAction: { modifiers }   when it takes the Attack action on its turn in a fight: these modifiers go on it until the end of that turn, once a turn (Blade Flourish)
//   opportunityHit: { move: 'half' }   when its Opportunity Attack hits: up to half its Speed to move, without provoking (Relentless Avenger); spent with a `move` of its own
export const TRIGGER_KEYS = ['attackAction', 'opportunityHit'];
const isObj = (x) => !!x && typeof x === 'object' && !Array.isArray(x);
export function triggersProblems(x, cls, say) {
  if (!isObj(x) || !Object.keys(x).length) return say('triggers is { attackAction?, opportunityHit? }, with at least one');
  for (const k of Object.keys(x)) if (!TRIGGER_KEYS.includes(k)) say(`"${k}" is not a trigger a feature can state (${TRIGGER_KEYS.join(', ')})`);
  const a = x.attackAction, o = x.opportunityHit;
  if (a !== undefined) {
    if (!isObj(a) || !Object.keys(a).every((k) => k === 'modifiers')) say('triggers.attackAction is { modifiers }');
    else if (!Array.isArray(a.modifiers) || !a.modifiers.length || a.modifiers.length > 5) say('triggers.attackAction.modifiers is a list of 1 to 5 modifiers');
    else for (const [i, m] of bakeValues(a.modifiers, cls, say).entries()) {
      if (!isObj(m)) { say('a modifier of triggers.attackAction is { on, op, value, ... }'); continue; }
      lintModifier(m, say);
      // Feet are whole numbers: not dice, nor a column of the class table that holds dice (the bard's Bardic Inspiration die), however the linter stood the amount in.
      const raw = a.modifiers[i]?.value, col = raw && typeof raw === 'object' ? cls?.table?.[raw.column] : undefined;
      if (typeof m.on === 'string' && m.on.startsWith('speed') && (typeof m.value !== 'number' || (raw && typeof raw === 'object' && raw.die !== undefined) || (Array.isArray(col) && !col.every((v) => v === null || typeof v === 'number'))))
        say('a Speed modifier of triggers.attackAction is a number of feet (dice, and a class table of dice, are not feet)');
      for (const k of ['against', 'except', 'uses', 'onFail', 'cost']) if (m[k] !== undefined) say(`a modifier of triggers.attackAction lasts for the turn and is the holder's own: \`${k}\` is not for it`);
    }
  }
  if (o !== undefined && !(isObj(o) && Object.keys(o).length === 1 && o.move === 'half')) say('triggers.opportunityHit is { move: "half" }');
}
// `formOf: { of, maxCr?, types?, typesMaxCr?, forms?, tempHp?, cost? }` (#516 and #525, addition J of homebrew-subclasses.md): a feature of a subclass changes the form
// of the feature `of` (Wild Shape: a feature whose action has a `form`), as the class's own `form` says it, and at the class's own level:
//   maxCr      the highest Challenge Rating of a form (a number, or `{ byLevel }`); the higher of this and the feature's own stands
//   types      creature types the feature may also take the form of (not one it already takes)
//   typesMaxCr the highest Challenge Rating of a form of those `types` alone (a number, or `{ byLevel }`): the rating of an added type, in place of the feature's own;
//              only with `types` (#525; `maxCr` keeps its meaning of every form)
//   forms      named forms (monster ids of the SRD or of the pack) the feature may also take, whatever their type and Challenge Rating (#525)
//   tempHp     Temporary Hit Points more on taking a form (an amount of the class: a number, `{ perLevel }`, `{ byLevel }`, `{ column }`)
//   cost       `{ resource, n? }`: what a form of one of the `types` or `forms` it adds spends (n uses of that pool, 1 if n is left out), in place of a use of the feature itself;
//              with neither `types` nor `forms`, what every form spends
// At least one of maxCr, types, forms, tempHp or cost. Null if it is whole, or what is wrong.
export const FORM_OF_KEYS = ['of', 'maxCr', 'types', 'typesMaxCr', 'forms', 'tempHp', 'cost'];
export function formOfProblem(x, cls) {
  if (!x || typeof x !== 'object' || Array.isArray(x) || !Object.keys(x).every((k) => FORM_OF_KEYS.includes(k))) return `formOf is { ${FORM_OF_KEYS.join(', ')} }, with only of required`;
  if (!ID.test(x.of ?? '')) return 'formOf names the feature whose form it changes (of: a feature id)';
  if (Object.keys(x).filter((k) => k !== 'typesMaxCr').length < 2) return 'formOf changes something: maxCr, types, tempHp or cost, or forms';
  const cr = (v) => typeof v === 'number' && v >= 0 && v <= 30 && Number.isInteger(v * 8);
  const crOk = (r) => cr(r) || (r && typeof r === 'object' && !Array.isArray(r) && Object.keys(r).length === 1 && r.byLevel && typeof r.byLevel === 'object'
    && Object.keys(r.byLevel).length > 0 && Object.entries(r.byLevel).every(([l, v]) => isInt(+l) && String(+l) === l && +l >= 1 && +l <= LEVELS && cr(v)));
  if (x.maxCr !== undefined && !crOk(x.maxCr)) return 'formOf.maxCr is a Challenge Rating (a whole number, or a fraction in eighths), or { byLevel } of them';
  if (x.types !== undefined && !(Array.isArray(x.types) && x.types.length && allOf(CREATURE_TYPES)(x.types) && new Set(x.types).size === x.types.length)) return 'formOf.types lists creature types, each once';
  if (x.typesMaxCr !== undefined) {
    if (!crOk(x.typesMaxCr)) return 'formOf.typesMaxCr is a Challenge Rating (a whole number, or a fraction in eighths), or { byLevel } of them';
    if (x.types === undefined) return 'formOf.typesMaxCr is the rating of the types the grant adds, so it needs `types` (maxCr is the rating of every form)';
  }
  if (x.forms !== undefined && !(Array.isArray(x.forms) && x.forms.length && x.forms.length <= 20 && x.forms.every((m) => typeof m === 'string' && ID.test(m)) && new Set(x.forms).size === x.forms.length)) return 'formOf.forms lists monsters by id, from 1 to 20, each once';
  if (x.tempHp !== undefined) {
    let why = null;
    lintAmount(x.tempHp, cls, (m) => { why ??= m; }, 'formOf.tempHp');
    if (why) return why;
    // More Temporary Hit Points: every number it states (a number, a perLevel, a byLevel's values) is at least 1.
    const t = x.tempHp, low = typeof t === 'number' ? t < 1 : t && typeof t === 'object' && (t.perLevel < 1 || (t.byLevel && Object.values(t.byLevel).some((v) => v < 1)));
    if (low) return 'formOf.tempHp is at least 1 in every number it gives (a number, a perLevel, a value of byLevel)';
  }
  if (x.cost !== undefined && !(x.cost && typeof x.cost === 'object' && !Array.isArray(x.cost) && Object.keys(x.cost).every((k) => ['resource', 'n'].includes(k)) && ID.test(x.cost.resource ?? '')
    && (x.cost.n === undefined || (isInt(x.cost.n) && x.cost.n > 0 && x.cost.n <= 10)))) return 'formOf.cost is { resource, n? }, n from 1 to 10';
  return null;
}
// A freeCast of named spells may also say (#232): `atWill` (no uses), `self` (on its caster only), `dark` (only in
// Dim Light or Darkness), `sureSave` (its caster succeeds on the spell's saves), `maxTemp` (Temporary Hit Point
// dice at their highest) and `time: 'action'` (cast as a Magic action whatever its casting time).
const FREE_CAST_FLAGS = ['atWill', 'self', 'dark', 'sureSave', 'maxTemp'];
// And (#414, docs/specs/companions.md, amendment C9b), each optional and only on a freeCast of named spells: `forms` (extra
// pack monsters its caster may choose for a summon of forms), plus the keys below as they are built.
const FREE_CAST_LISTS = {
  ends: (v) => Array.isArray(v) && v.length >= 1 && v.length <= SUMMON_ENDS.length && v.every((x) => SUMMON_ENDS.includes(x)) && new Set(v).size === v.length,
  types: (v) => Array.isArray(v) && v.length >= 1 && v.length <= CREATURE_TYPES.length && v.every((x) => CREATURE_TYPES.includes(x)) && new Set(v).size === v.length,
  forms: (v) => Array.isArray(v) && v.length >= 1 && v.length <= 20 && v.every((id) => typeof id === 'string' && ID.test(id)) && new Set(v).size === v.length,
};
const validFreeCastCost = (c) => !!c && typeof c === 'object' && !Array.isArray(c) && Object.keys(c).length === 2 && c.slot === true && typeof c.uses === 'string' && ID.test(c.uses);
// What is wrong with an `innate` grant, one sentence for each thing (never throws, whatever it is given). `IN_SPECIES` is set while a species'
// features are linted: there the ability is the sheet's (`species.ability`) and a pick is allowed; a class's or a feat's feature names its ability and picks
// nothing; an item cannot carry one.
let IN_SPECIES = false;
function innateProblems(x, cls) {
  if (!x || typeof x !== 'object' || Array.isArray(x)) return ['innate is { spells?, pick?, ability? }'];
  const out = [];
  for (const k of Object.keys(x)) if (!['spells', 'pick', 'ability'].includes(k)) out.push(`innate has no "${typeof k === 'string' ? k.slice(0, 30) : '?'}"`);
  if (x.spells === undefined && x.pick === undefined) out.push('innate names spells, a pick, or both');
  if (x.spells !== undefined && !(Array.isArray(x.spells) && x.spells.length && x.spells.length <= 10 && x.spells.every((id) => typeof id === 'string' && ID.test(id)) && new Set(x.spells).size === x.spells.length)) out.push('innate.spells lists spell ids, each once (10 at most)');
  if (x.pick !== undefined) {
    const p = x.pick;
    if (!IN_SPECIES) out.push('innate.pick is for a species feature: the pick is kept on the sheet\'s species');
    else if (!(p && typeof p === 'object' && !Array.isArray(p) && Object.keys(p).length === 3 && typeof p.list === 'string' && ID.test(p.list) && isInt(p.level) && p.level >= 0 && p.level <= 9 && isInt(p.n) && p.n >= 1 && p.n <= 4)) out.push('innate.pick is { list, level, n }: a class\'s spell list, a spell level from 0 (a cantrip) to 9, and how many (1 to 4)');
    else if (Array.isArray(x.spells) && x.spells.length !== p.n) out.push('innate.spells beside a pick are what the pick replaces: as many as the pick chooses');
  }
  if (IN_SPECIES) { if (x.ability !== undefined) out.push('innate.ability is not for a species: the sheet chooses the ability with the species (`ability` on the species entry)'); }
  else if (!ABILITIES.includes(x.ability)) out.push(`innate.ability is the ability the spells are cast with (${ABILITIES.join(', ')})`);
  return out;
}
// What is wrong with a freeCast, one sentence for each thing, naming the key (never throws, whatever it is given).
const FC_WHAT = {
  forms: 'is a list of 1 to 20 pack monster ids, no repeats', types: 'is a list of 1 to 14 different creature types', ends: 'is a list of masterDies and/or longRest, no repeats',
  cost: 'is { slot: true, uses: <feature id> }', components: 'is "none"', time: 'is "action"',
  // `level` (#1042: the 2014 Tiefling's Hellish Rebuke "as a 2nd-level spell"): the level every spell of the free cast is cast at, from the spell's own level to 9; it scales as from a slot of that level.
  level: 'is a whole number from 1 to 9, and no lower than the level of each spell it names',
};
function freeCastProblems(x) {
  const base = 'freeCast is { list, maxLevel } or { spells }';
  if (!x || typeof x !== 'object' || Array.isArray(x)) return [base];
  // A list form may also say `components: "none"` (Divine Intervention: no Material components).
  const { components, ...byList } = x;
  if (Object.keys(byList).length === 2 && ID.test(x.list ?? '') && isInt(x.maxLevel) && x.maxLevel >= 1 && x.maxLevel <= 9 && (components === undefined || components === 'none')) return [];
  if (!(Array.isArray(x.spells) && x.spells.length > 0 && x.spells.every((id) => typeof id === 'string' && ID.test(id)))) return [base];
  const out = [];
  for (const k of Object.keys(x)) {
    const v = x[k];
    if (k === 'spells') continue;
    if (FREE_CAST_FLAGS.includes(k)) { if (v !== true) out.push(`freeCast ${k} is true or left out`); }
    else if (k === 'time') { if (v !== 'action') out.push(`freeCast ${k} ${FC_WHAT[k]}`); }
    else if (Object.hasOwn(FREE_CAST_LISTS, k)) { if (!FREE_CAST_LISTS[k](v)) out.push(`freeCast ${k} ${FC_WHAT[k]}`); }
    else if (k === 'cost') { if (!validFreeCastCost(v)) out.push(`freeCast ${k} ${FC_WHAT[k]}`); }
    else if (k === 'components') { if (v !== 'none') out.push(`freeCast ${k} ${FC_WHAT[k]}`); }
    else if (k === 'level') { if (!(isInt(v) && v >= 1 && v <= 9)) out.push(`freeCast ${k} ${FC_WHAT[k]}`); }
    else out.push(`freeCast has no "${k}"`);
  }
  if (x.cost !== undefined && x.atWill !== undefined) out.push('freeCast cost and atWill are two answers to what the cast spends: say one');
  if (x.cost !== undefined && x.level !== undefined) out.push('freeCast cost and level are two answers to the level it is cast at: a cost that pays a slot casts at that slot\'s level');
  return out;
}
const validFreeCast = (x) => freeCastProblems(x).length === 0;
// A reaction to another creature's roll (docs/specs/prompts.md, stage P5): what is wrong with it, as sentences. Used for a pack's feature and for a feature on a sheet.
function rolledReactionProblems(r) {
  const out = [], say = (m) => out.push(m);
  if (!Object.keys(r).every((k) => ['on', 'of', 'when', 'within', 'sees', 'dice', 'cost', 'free', 'once'].includes(k))) say('a rolled reaction is { on, of, when, within, sees?, dice, cost?, free?, once? }');
  if (r.once !== undefined && (r.once !== true || r.cost !== undefined)) say('reaction.once is true or left out, and takes no `cost`: it is once until its holder rolls Initiative or finishes a Short or Long Rest');
  if (!(allOf(ROLLED_KINDS)(r.of) && r.of.length && new Set(r.of).size === r.of.length)) say(`reaction.of lists the rolls it answers: ${ROLLED_KINDS.join(', ')}`);
  if (!ROLLED_WHEN.includes(r.when)) say(`reaction.when is one of ${ROLLED_WHEN.join(', ')}`);
  if (r.when === 'either' && Array.isArray(r.of) && r.of.includes('damage')) say('a rolled reaction with `when: "either"` answers D20 Tests, not damage rolls');
  if (!(isInt(r.within) && r.within > 0 && r.within % 5 === 0 && r.within <= 300)) say('reaction.within is feet, a multiple of 5, up to 300');
  if (r.sees !== undefined && r.sees !== true) say('reaction.sees is true or left out');
  if (r.free !== undefined && r.free !== true) say('reaction.free is true or left out');
  if (!(isDice(r.dice) || (r.dice && typeof r.dice === 'object' && !Array.isArray(r.dice) && Object.keys(r.dice).length === 1 && typeof r.dice.die === 'string' && ID.test(r.dice.die)))) say('reaction.dice is dice, or { die: <feature id> } for the die that feature hands out');
  if (r.cost !== undefined && !(typeof r.cost === 'string' && ID.test(r.cost))) say('reaction.cost is the id of the feature a use is spent of');
  return out;
}
function lintFeature(f, cls, say, ids) {
  const sub = (m) => say(`feature ${typeof f?.id === 'string' ? f.id : '(without an id)'}: ${m}`);
  if (!f || !ID.test(f.id ?? '') || ids.has(f.id)) return sub('needs a kebab-case id used once in the class');
  ids.add(f.id);
  if (!isText(f.name) || !isText(f.text)) sub('needs a name and text');
  if (!(isInt(f.level) && f.level >= 1 && f.level <= LEVELS)) sub('level is 1 to 20');
  if (!TIERS.includes(f.tier)) sub(`tier is one of ${TIERS.join(', ')}`);
  if (typeof f.checked !== 'boolean') sub('needs `checked`');
  if (f.uses !== undefined) {
    const u = f.uses;
    if (!u || typeof u !== 'object') sub('uses is { max, recharge, short? }');
    else {
      lintAmount(u.max, cls, sub, 'uses.max');
      const rest = (x) => RESTS.includes(x);
      if (!(rest(u.recharge) || (u.recharge && typeof u.recharge === 'object' && Object.entries(u.recharge).every(([l, r]) => isInt(+l) && +l >= 1 && +l <= LEVELS && rest(r))))) sub('uses.recharge is short or long, or by level');
      if (u.short !== undefined && !(isInt(u.short) && u.short > 0)) sub('uses.short is how many come back on a Short Rest');
    }
  }
  if (f.grants !== undefined) lintGrants(f.grants, cls, sub, f);
  // Skills from a list are picked on the sheet's `choices` for the feature, which a feature with options already uses for its option: so a feature has one or the other, and an option has no list (#544).
  if (Array.isArray(f.grants?.skills?.from) && f.options !== undefined) sub('skills from a list are picked on the same sheet entry as an option: a feature with options cannot also give them');
  if (f.grants?.action?.cost && !f.grants.action.cost.resource && f.grants.action.cost.slot === undefined) sub('a cost names a resource');
  // `feat: "any"`: the feature is a place for a feat of the player's choice, of any category, whose
  // prerequisites the character meets (Ability Score Improvement, Epic Boon). The feat is the sheet's
  // (derive.js, sheet `feats`); the feature grants nothing itself.
  // `feat: "origin"` (docs/specs/species.md, S4): a species' feature that is a place for an Origin feat (the Human's Versatile), at `species` on the sheet.
  if (f.feat !== undefined && IN_SPECIES) { if (!(f.feat === 'origin' && f.grants === undefined && f.options === undefined && f.uses === undefined)) sub('feat is "origin" in a species (a place for an Origin feat), on a feature that grants nothing else'); }
  else if (f.feat !== undefined && !(f.feat === 'any' && f.grants === undefined && f.options === undefined && f.uses === undefined)) sub('feat is "any", on a feature that grants nothing else');
  // `pick`: so many different options are chosen (Metamagic: 2), as a list; otherwise one.
  // Or a column of the class table (Eldritch Invocations: `{ column: 'invocations' }`), each level's count below the options'.
  if (f.pick !== undefined && !(Array.isArray(f.options) && (isInt(f.pick) ? f.pick >= 2 && f.pick < f.options.length
    : f.pick && Object.keys(f.pick).length === 1 && Array.isArray(cls.table?.[f.pick.column]) && cls.table[f.pick.column].every((n) => n === null || (isInt(n) && n < f.options.length))))) sub('pick is how many options are chosen (2 or more and fewer than there are), or { column }');
  if (f.options !== undefined) {
    if (!Array.isArray(f.options) || f.options.length < 2) sub('options lists two or more choices');
    else for (const o of f.options) {
      const os = (m) => sub(`option ${o?.id}: ${m}`);
      if (!ID.test(o?.id ?? '') || !isText(o.name) || !isText(o.text) || !TIERS.includes(o.tier)) os('needs an id, a name, text and a tier');
      if (o?.grants !== undefined) lintGrants(o.grants, cls, os);
      if (Array.isArray(o?.grants?.skills?.from)) os('an option cannot give skills from a list: the sheet\'s one choice for the feature is the option');
      if (o?.grants?.innate?.pick !== undefined) os('an option cannot leave a spell to pick: `innate.pick` is a feature\'s');
      // `requires` (#232): a class level, another option of this feature, or a spell the character knows (an Eldritch
      // Invocation's prerequisite). `uses`: the option's own uses, as a feature's (Gift of the Depths' Water Breathing).
      if (o?.requires !== undefined && !(o.requires && typeof o.requires === 'object' && Object.keys(o.requires).length && Object.keys(o.requires).every((k) => ['level', 'option', 'spell'].includes(k))
        && (o.requires.level === undefined || (isInt(o.requires.level) && o.requires.level >= 1 && o.requires.level <= LEVELS))
        && (o.requires.option === undefined || f.options.some((x) => x?.id === o.requires.option && x !== o)) && (o.requires.spell === undefined || ID.test(o.requires.spell)))) os('requires gives a level, another option of the feature, or a spell');
      if (o?.uses !== undefined && !(o.uses && isInt(o.uses.max) && o.uses.max > 0 && RESTS.includes(o.uses.recharge) && Object.keys(o.uses).length === 2)) os('uses is { max, recharge }');
      if (o?.grants?.freeCast && !o.uses && !o.grants.freeCast.atWill && !o.grants.freeCast.cost) os('a freeCast needs uses, atWill or a cost');
      if (o?.grants?.freeCast?.cost && o.uses) os('a freeCast with a cost spends that, and has no uses of its own');
      // `feat`: the option is that feat (a Fighting Style feat); it grants what the feat grants (lintPack checks it is one).
      if (o?.feat !== undefined && !(o.feat === o.id && o.grants === undefined)) os('an option that is a feat has the feat\'s id and no grants of its own');
    }
  }
  // A feature that only adds steps to another's (`with`: Sear Undead in Turn Undead) grants nothing of its own.
  if (f.grants?.freeCast && !f.uses && !f.grants.freeCast.atWill && !f.grants.freeCast.cost) sub('a freeCast needs uses, atWill or a cost');
  if (f.grants?.freeCast?.cost && f.uses) sub('a freeCast with a cost spends that, and has no uses of its own');
  // A feature whose whole effect is an aura's range growing at its level (Aura Expansion) grants nothing itself.
  if (f.tier === 'auto' && !f.grants && !f.options && !f.uses && !f.feat && !['spellcasting', 'pact-magic'].includes(f.id) && !withRefs(cls).has(f.id) && !byLevelAt(cls).has(f.level)) sub('marked auto but grants nothing');
  // A manual feature may still have its cost enforced: an action whose only steps are manual.
  const costOnly = (g) => Object.keys(g).length === 1 && Array.isArray(g.action?.effects) && g.action.effects.every((st) => !!st && typeof st === 'object' && 'manual' in st);
  if (f.tier === 'manual' && f.grants && !costOnly(f.grants)) sub('marked manual but grants something');
}
// The class levels at which an aura's range grows (`{ byLevel }`): a feature there may be that change (Aura Expansion).
function byLevelAt(cls) {
  const out = new Set();
  for (const f of [...(cls.features ?? []), ...(cls.subclass?.features ?? [])]) for (const l of Object.keys(f.grants?.aura?.range?.byLevel ?? {})) out.add(+l);
  return out;
}
// The features a class's steps name in `with` (a step kept only for a character that has that feature).
function withRefs(cls) {
  const out = new Set();
  const visit = (steps) => { for (const st of Array.isArray(steps) ? steps : []) { if (st?.with !== undefined) out.add(st.with); for (const b of ['onHit', 'onMiss', 'onFail', 'onSuccess']) visit(st?.[b]); } };
  for (const f of [...(cls.features ?? []), ...(cls.subclass?.features ?? [])]) for (const g of [f.grants, ...(f.options ?? []).map((o) => o.grants)]) {
    visit(g?.action?.effects); for (const m of g?.action?.modes ?? []) visit(m.effects);
  }
  return out;
}
const tableRow = (row) => Array.isArray(row) && row.length === LEVELS;
function lintClass(e, say) {
  if (!ID.test(e.id ?? '') || !isText(e.name) || !isText(e.source) || !isText(e.text)) say('needs a kebab-case id, a name, a source and text');
  if (typeof e.checked !== 'boolean') say('needs `checked`');
  if (![6, 8, 10, 12].includes(e.hitDie)) say('hitDie is 6, 8, 10 or 12');
  if (!(allOf(ABILITIES)(e.saves) && e.saves.length === 2)) say('saves lists two abilities');
  if (!allOf(ABILITIES)(e.primary)) say('primary lists abilities');
  if (!allOf(ARMOUR_CATEGORIES)(e.armour)) say('armour lists armour categories');
  if (!allOf(['simple', 'martial', 'martial-light', 'martial-finesse-or-light'])(e.weapons) || !e.weapons.length) say('weapons lists simple, martial, martial-light or martial-finesse-or-light');
  if (e.tools !== undefined && !isText(e.tools)) say('tools is text');
  const sk = e.skills;
  if (!(sk && isInt(sk.choose) && sk.choose > 0 && (sk.from === 'any' || (Array.isArray(sk.from) && sk.from.every((x) => Object.hasOwn(SKILLS, x)) && sk.from.length >= sk.choose)))) say('skills is { choose, from: [skills] | "any" }');
  for (const [k, row] of Object.entries(e.table ?? {})) {
    if (!ID.test(k)) say(`table column "${k}" must be kebab-case`);
    if (!tableRow(row) || !row.every((v) => v === null || isInt(v) || isDice(v))) say(`table column "${k}" has 20 entries, numbers, dice or null`);
  }
  const c = e.casting;
  if (c !== null) {
    if (!c || !ABILITIES.includes(c.ability) || !['prepared', 'pact'].includes(c.kind)) say('casting is null or { ability, kind: prepared | pact, ... }');
    else {
      if (!tableRow(c.cantrips) || !c.cantrips.every((n) => isInt(n) && n >= 0)) say('casting.cantrips has 20 numbers');
      if (!tableRow(c.prepared) || !c.prepared.every((n) => isInt(n) && n >= 0)) say('casting.prepared has 20 numbers');
      if (c.kind === 'prepared' && !(tableRow(c.slots) && c.slots.every((r) => Array.isArray(r) && r.length <= 9 && r.every((n) => isInt(n) && n > 0)))) say('casting.slots has 20 rows of slots by spell level');
      if (c.kind === 'pact' && !(tableRow(c.slots) && tableRow(c.slotLevel) && c.slots.every((n) => isInt(n) && n > 0) && c.slotLevel.every((n) => isInt(n) && n >= 1 && n <= 5))) say('pact casting has 20 slot counts and 20 slot levels');
      if (c.from !== undefined && !isInt(c.from)) say('casting.from is the level spellcasting starts');
      if (c.focus !== undefined && !(Array.isArray(c.focus) && c.focus.length >= 1 && c.focus.every((x) => CLASS_FOCUS.includes(x)))) say(`casting.focus is a list drawn from ${CLASS_FOCUS.join(', ')}`);
    }
  }
  // Multiclassing, optional (SRD "Multiclassing" and each class's "As a Multiclass Character"): the scores a
  // character needs to take or keep the class (`all` of them, or `any` one, at 13 or more), the armour
  // and weapon training and skill picks it gives when it is not the first class, and how its levels
  // count for the Multiclass Spellcaster table (`full`, `half` rounded up, `pact` apart, or null).
  // Left out, the class cannot be part of a character with several classes.
  const mc = e.multiclass;
  if (mc === undefined) { /* not multiclassable */ } else if (!mc || typeof mc !== 'object' || !Object.keys(mc).every((k) => ['requires', 'armour', 'weapons', 'skills', 'tools', 'caster'].includes(k))) say('multiclass is { requires, armour, weapons, skills?, tools?, caster }');
  else {
    const rq = mc.requires, keys = rq && typeof rq === 'object' ? Object.keys(rq) : [];
    if (!(keys.length === 1 && ['all', 'any'].includes(keys[0]) && allOf(ABILITIES)(rq[keys[0]]) && rq[keys[0]].length)) say('multiclass.requires is { all: [abilities] } or { any: [abilities] }');
    if (!allOf(ARMOUR_CATEGORIES)(mc.armour)) say('multiclass.armour lists armour categories');
    if (!allOf(['simple', 'martial'])(mc.weapons)) say('multiclass.weapons lists simple or martial');
    if (mc.skills !== undefined && !(isInt(mc.skills?.choose) && mc.skills.choose > 0 && ['any', 'class'].includes(mc.skills.from))) say('multiclass.skills is { choose, from: "any" | "class" }');
    if (mc.tools !== undefined && !isText(mc.tools)) say('multiclass.tools is text');
    if (![null, 'full', 'half', 'pact'].includes(mc.caster)) say('multiclass.caster is full, half, pact or null');
    if ((mc.caster === null) !== (e.casting === null) || (mc.caster === 'pact') !== (e.casting?.kind === 'pact')) say('multiclass.caster must agree with casting');
  }
  const ids = new Set();
  if (!Array.isArray(e.features) || !e.features.length) say('needs features');
  for (const f of e.features ?? []) lintFeature(f, e, say, ids);
  const sc = e.subclass;
  if (!sc || !ID.test(sc.id ?? '') || !isText(sc.name) || !isText(sc.text) || typeof sc.checked !== 'boolean') say('needs a subclass with an id, a name, text and `checked`');
  else {
    for (const f of sc.features ?? []) lintFeature(f, e, (m) => say(`subclass ${sc.id}: ${m}`), ids);
    if (sc.spells !== undefined && !Object.entries(sc.spells).every(([l, list]) => isInt(+l) && +l >= 1 && +l <= LEVELS && Array.isArray(list) && list.every((x) => ID.test(x)))) say('subclass spells are lists of spell ids by class level');
  }
  const known = new Set([...(e.features ?? []), ...(sc?.features ?? [])].map((f) => f?.id));
  for (const id of withRefs(e)) if (!known.has(id)) say(`a step comes \`with\` "${id}", which is not a feature of this class`);
  if (findFunction(e)) say('content is data only');
}

// ---------- a homebrew subclass of an SRD class (docs/specs/homebrew-subclasses.md, Decision 1; stage B1) ----------
// A subclass entry names the SRD class it belongs to (`class`) and holds what an SRD class's `subclass` object holds: `spells` by
// class level (always prepared) and `features`, in the class feature vocabulary. It is linted INSIDE its class: each feature goes to
// `lintFeature` with the class's own table and features around it, so an amount may name a column of the class table
// (`{ column: 'bardic-die' }`) and a cost the class's pools (`channel-divinity`). The class's own features are not linted again.
// The prefix of its ids, its source, `checked` and its name are the homebrew rules (`lintRules`), not this function's.
// What the linter reads of the SRD comes from `ctx.srd` or the reference the registry gave (`useSrdReference`): `classTable` (or
// `classes`), `feats` and `spells`. `ctx.spell(id)` says what a spell id is: { level }, null (not a spell of the SRD or the pack) or
// undefined (cannot be told here).
const SUBCLASS_FIRST = 3;
const SUBCLASS_NOTES = 500;                       // letters of `dmNotes` (homebrew.md, Decision 5)
const classTableOf = (ref) => ref?.classTable ?? ref?.classes;
// The SRD's subclasses by id, as `{ id, name, class }`, read from a table of classes (a homebrew one's id and name may not be theirs).
export function srdSubclassesOf(classes) {
  const out = {};
  for (const c of Object.values(classes ?? {})) if (c?.subclass?.id) out[c.subclass.id] = { id: c.subclass.id, name: c.subclass.name, class: c.id };
  return out;
}
// The highest spell level of the slots a class has at a class level (0 when it has none yet).
function highestSlot(cls, level) {
  const c = cls.casting;
  if (!c) return 0;
  if (c.kind === 'pact') return c.slotLevel?.[level - 1] ?? 0;
  return c.slots?.[level - 1]?.length ?? 0;
}
// The features a feature's grants name (`cost`: a pool, `ref`: any feature): [what, id].
function featureRefs(g) {
  const out = [];
  if (!g || typeof g !== 'object') return out;
  const add = (what, id) => { if (typeof id === 'string') out.push([what, id]); };
  const a = g.action;
  add('cost', a?.cost?.resource); add('cost', a?.orCost?.resource); add('ref', a?.orCost?.with);
  for (const m of Array.isArray(a?.modes) ? a.modes : []) add('cost', m?.cost?.resource);
  for (const list of [a?.effects, ...(Array.isArray(a?.modes) ? a.modes.map((m) => m?.effects) : [])]) walkSteps(list, (st) => { if (st && typeof st === 'object') add('ref', st.with); });
  for (const w of Array.isArray(g.swap) ? g.swap : []) { add('cost', w?.give?.resource); add('cost', w?.get?.resource); }
  add('ref', g.moveWith?.of); add('ref', g.restore?.of); add('ref', g.persist?.of); add('ref', g.fleet?.of);
  add('ref', g.metamagicMax?.while); add('ref', g.relentless?.while);
  add('cost', g.freeCast?.cost?.uses); add('cost', g.reroll?.cost); add('cost', g.metamagic?.pool);
  add('ref', g.initiative?.regain); add('ref', g.initiative?.unless); add('ref', g.brutal?.after);
  add('ref', g.formOf?.of); add('cost', g.formOf?.cost?.resource); add('ref', a?.inForm);
  if (g.reaction?.on === 'attacks') add('ref', g.reaction.of);
  return out;
}
// Every modifier (an object with a hook, an op and a number) in a list of features: in grants, auras and the steps of actions.
function modifiersIn(features) {
  const out = [], stack = grantsOf(features);
  while (stack.length) {
    const v = stack.pop();
    if (Array.isArray(v)) { for (const x of v) if (x && typeof x === 'object') stack.push(x); continue; }
    if (typeof v.on === 'string' && typeof v.op === 'string' && typeof v.value === 'number') out.push(v);
    for (const k of Object.keys(v)) if (v[k] && typeof v[k] === 'object') stack.push(v[k]);
  }
  return out;
}
// The grants of a list of features, options included.
const grantsOf = (features) => features.flatMap((f) => [f?.grants, ...(Array.isArray(f?.options) ? f.options.map((o) => o?.grants) : [])]).filter((g) => g && typeof g === 'object');
function lintSubclass(e, say, ctx = {}) {
  const ref = ctx.srd ?? SRD_REF, table = classTableOf(ref);
  if (!ID.test(e.id ?? '') || !isText(e.name) || !isText(e.text)) say('needs a kebab-case id, a name and text');
  if (!isText(e.source)) say('needs a source');
  if (typeof e.checked !== 'boolean') say('needs `checked`');
  if (findFunction(e)) say('content is data only');
  const cls = typeof e.class === 'string' && table && Object.hasOwn(table, e.class) ? table[e.class] : null;
  if (!cls) {
    if (typeof e.class === 'string' && e.class.startsWith('hb-')) say(`class "${e.class}" is a homebrew class: a subclass is of an SRD class (a homebrew class is not possible yet)`);
    else if (!table) say('cannot be checked: the SRD classes are not known to the linter');
    else say(`class ${typeof e.class === 'string' ? `"${e.class}"` : 'is missing; it'} is not an SRD class (one of ${Object.keys(table).join(', ')})`);
    return;
  }
  const features = Array.isArray(e.features) ? e.features : [];
  if (!features.length) say('needs features');
  for (const [what, x] of [['', e], ...(Array.isArray(e.features) ? e.features : []).map((f) => [`feature ${typeof f?.id === 'string' ? f.id : '(without an id)'}: `, f])]) {
    if (x && typeof x.dmNotes === 'string' && letters(x.dmNotes) > SUBCLASS_NOTES) say(`${what}the notes for the DM are ${letters(x.dmNotes)} letters long; the most is ${SUBCLASS_NOTES}`);
  }
  const host = { ...cls, subclass: e }, ids = new Set(), optionIds = new Set();
  for (const f of features) {
    lintFeature(f, host, say, ids);
    if (!f || typeof f !== 'object') continue;
    if (isInt(f.level) && f.level >= 1 && f.level < SUBCLASS_FIRST) say(`feature ${f.id}: level is ${SUBCLASS_FIRST} to ${LEVELS} (a subclass comes at class level ${SUBCLASS_FIRST}; move an older feature to ${SUBCLASS_FIRST} or later)`);
    for (const o of Array.isArray(f.options) ? f.options : []) {
      if (!o || typeof o !== 'object') continue;
      if (optionIds.has(o.id)) say(`feature ${f.id}: option ${o.id} is used twice in the subclass`);
      optionIds.add(o.id);
      if (o.feat === undefined) continue;
      // An option that is a feat is a Fighting Style feat of the SRD, or (#550, addition B of the survey) one of this same pack: `ctx.feat` tells which.
      if (typeof o.feat === 'string' && o.feat.startsWith('hb-')) {
        const at = `feature ${f.id}: option ${o.id}`, ft = ctx.feat ? ctx.feat(o.feat) : undefined;
        if (ft === false) say(`${at} names the feat "${o.feat}" of another pack: an option can only be a feat of this same pack`);
        else if (ft === null) say(`${at} names the feat "${o.feat}", which is not a feat of this pack: add it to the pack's feats`);
        else if (ft && typeof ft === 'object') {
          if (ft.category !== 'fighting-style') say(`${at} names the feat "${o.feat}", which is not a Fighting Style feat (its category is ${typeof ft.category === 'string' ? ft.category : 'missing'}): an option can only be one`);
          if (ft.increase !== undefined || ft.proficiencies !== undefined || ft.spellPick !== undefined) say(`${at} names the feat "${o.feat}", which gives ability points, skills or spells to choose: an option gives only what the feat's \`grants\` give, so the character would lose them`);
          if (ft.prerequisite && (ft.prerequisite.level !== undefined || ft.prerequisite.abilities !== undefined)) say(`${at} names the feat "${o.feat}", which has a level or ability prerequisite: an option is not checked against one`);
          if (ft.category === 'fighting-style' && (ft.name !== o.name || ft.tier !== o.tier)) say(`${at} has another name or tier than the feat ${typeof ft.name === 'string' ? ft.name : o.feat}`);
        }
        continue;
      }
      const ft = ref?.feats && typeof o.feat === 'string' && Object.hasOwn(ref.feats, o.feat) ? ref.feats[o.feat] : null;
      if (!ref?.feats) say(`feature ${f.id}: option ${o.id} is a feat, which cannot be checked here: the SRD feats are not known to the linter`);
      else if (!ft || ft.category !== 'fighting-style') say(`feature ${f.id}: option ${o.id} is a feat that is not a Fighting Style feat of the SRD (an option is also a Fighting Style feat of the same pack)`);
      else if (ft.name !== o.name || ft.tier !== o.tier) say(`feature ${f.id}: option ${o.id} has another name or tier than the feat ${ft.name}`);
    }
  }
  for (const id of optionIds) if (ids.has(id)) say(`"${id}" is the id of a feature and of an option: an id names one thing`);
  for (const id of [...ids, ...optionIds]) if (id === e.id) say(`"${id}" is the id of the subclass itself and of one of its features: an id names one thing`);
  // `{ rolled: true }` takes the number of the damage step before it, so it is held to what a literal number of the same modifier is, at the most the dice can roll
  // (40, or 120 for a speed), and to one target (several creatures would each roll their own number; a second target is addition G).
  for (const f of features) {
    for (const g of [f?.grants, ...(Array.isArray(f?.options) ? f.options.map((o) => o?.grants) : [])]) {
      const a = g && typeof g === 'object' ? g.action : null;
      if (!a || typeof a !== 'object') continue;
      const found = [];
      const look = (list) => { if (!Array.isArray(list)) return; list.forEach((st, i) => {
        if (!st || typeof st !== 'object') return;
        if (isRolled(st.modifier?.value)) found.push([st.modifier, list[i - 1]?.damage]);
        for (const b of BRANCHES) look(st[b]);
      }); };
      look(a.effects); for (const m of Array.isArray(a.modes) ? a.modes : []) look(m?.effects);
      if (!found.length) continue;
      const sub = (m) => say(`feature ${typeof f.id === 'string' ? f.id : '(without an id)'}: ${m}`);
      for (const [m, dice] of found) {
        // The die is a plain one, or the class's own column ({ column }: the largest die of the class table, at its highest level); anything else the dice check above says.
        const dice1 = typeof dice === 'string' ? [dice] : dice && typeof dice === 'object' && typeof dice.column === 'string' ? (cls?.table?.[dice.column] ?? []).filter((x) => typeof x === 'string') : [];
        const mostOf = (t) => { const d = /^(\d+)d(\d+)$/.exec(t); return d ? +d[1] * +d[2] : 0; };
        const top = dice1.reduce((a, t) => (mostOf(t) > mostOf(a) ? t : a), dice1[0] ?? ''), most = mostOf(top), speedTop = HOMEBREW_RANGES['speedModifier.value'][1], limit = SPEED_HOOKS.includes(m.on) ? speedTop : 40;
        if (most > limit) sub(`a modifier on "${m.on}" takes the number ${top} rolls, up to ${most}; ${SPEED_HOOKS.includes(m.on) ? `a speed may go up to ${speedTop}` : `only a speed may go past 40 (up to ${speedTop})`}, as for a number written out`);
      }
      const c = a.target?.creature?.count;
      if (a.target?.area || (c !== undefined && c !== 1)) sub('a modifier of `{ rolled: true }` is for an action with one target: several creatures would each roll their own number, and the modifier would be put once for each (a second creature near the first, `near`, shares the one roll: that is the way to a second target)');
      if (a.cost?.higher && (a.cost.higher.damage !== undefined || a.cost.higher.times !== undefined)) sub('a modifier of `{ rolled: true }` takes the number of a damage step that a slot would grow (`cost.higher` damage or times), so the number could pass what is checked here');
    }
  }
  // A number in a modifier may pass 40 only on a speed (a Fly Speed of 60); on any other hook it is held to the 40 a feat's is.
  for (const m of modifiersIn(features)) if (!SPEED_HOOKS.includes(m.on) && m.on !== 'senses' && Math.abs(m.value) > 40) say(`a modifier on "${m.on}" has the value ${m.value}; only a speed may go past 40 (up to ${HOMEBREW_RANGES['speedModifier.value'][1]})`);
  // What a cost, `with`, `of` or `while` names is a feature of the class or of this subclass (a cost: one with uses).
  const own = [...cls.features ?? [], ...features];
  const known = new Set(own.flatMap((f) => [f?.id, ...(Array.isArray(f?.options) ? f.options.map((o) => o?.id) : [])]));
  const pools = new Set(own.flatMap((f) => [...(f?.uses ? [f.id] : []), ...(Array.isArray(f?.options) ? f.options.filter((o) => o?.uses).map((o) => o.id) : [])]));
  for (const g of grantsOf(features)) for (const [what, id] of featureRefs(g)) {
    if (what === 'cost' && !pools.has(id)) say(`a cost names "${id}", which is not a feature with uses of the ${cls.name} or of this subclass`);
    else if (what === 'ref' && !known.has(id)) say(`a grant names "${id}", which is neither a feature of the ${cls.name} nor of this subclass`);
  }
  // `proficiency.weapons` names weapons of the SRD or of this pack (#544).
  if (ctx.weapon) for (const f of features) for (const g of [f?.grants, ...(Array.isArray(f?.options) ? f.options.map((o) => o?.grants) : [])]) {
    const ws = g && typeof g === 'object' && g.proficiency && typeof g.proficiency === 'object' ? g.proficiency.weapons : undefined;
    if (Array.isArray(ws)) for (const id of ws) if (typeof id === 'string' && id !== 'martial' && ctx.weapon(id) === false) say(`feature ${typeof f.id === 'string' ? f.id : '(without an id)'}: proficiency names "${id}", which is not a weapon of the SRD or of this pack`);
  }
  // `formOf` changes the form of a feature that takes one (Wild Shape); it adds no creature type the feature already takes, and a subclass gives one price for a feature's forms.
  const priced = new Set();
  for (const f of features) {
    const fo = f?.grants?.formOf;
    if (!fo || typeof fo !== 'object' || typeof fo.of !== 'string' || !known.has(fo.of)) continue;
    const base = own.find((x) => x?.id === fo.of), F = base?.grants?.action?.form;
    if (!F) { say(`feature ${f.id}: formOf names "${fo.of}", which does not take a form (a form is what Wild Shape gives)`); continue; }
    if (Array.isArray(fo.types)) for (const t of fo.types) if (Array.isArray(F.types) && F.types.includes(t)) say(`feature ${f.id}: formOf.types lists "${t}", a type ${base.name} already takes`);
    // A named form is a monster of the SRD or of this pack, of a type the feature does not already take (else the name changes nothing). A form of a type the same grant adds is allowed: it is how a type with a rating of its own has one form above it.
    if (Array.isArray(fo.forms) && ctx.monster) for (const id of fo.forms) {
      if (typeof id !== 'string') continue;
      const m = ctx.monster(id);
      if (m === null) say(`feature ${f.id}: formOf.forms names "${id}", which is not a monster of the SRD or of this pack`);
      else if (m && typeof m.type === 'string' && Array.isArray(F.types) && F.types.includes(m.type)) say(`feature ${f.id}: formOf.forms names "${id}", a ${m.type}, a type ${base.name} already takes`);
    }
    if (fo.cost !== undefined) {
      if (priced.has(fo.of)) say(`feature ${f.id}: formOf gives ${base.name} a second price: a subclass has one price for its forms`);
      priced.add(fo.of);
      // The pool the price names is one the character has by the level this feature gives the price, and holds as many uses as the price asks (where its maximum is a plain number).
      const owner = own.find((x) => x?.id === fo.cost.resource || (Array.isArray(x?.options) && x.options.some((o) => o?.id === fo.cost.resource)));
      const pool = owner?.id === fo.cost.resource ? owner : owner?.options?.find((o) => o?.id === fo.cost.resource), name = owner?.name ?? fo.cost.resource;
      if (owner && isInt(owner.level) && isInt(f.level) && owner.level > f.level) say(`feature ${f.id}: formOf prices the forms in ${name}, which the ${cls.name} gains at level ${owner.level}, after this feature's level ${f.level}: a character would have a price for a pool it lacks`);
      const max = pool?.uses?.max;
      if (isInt(max) && isInt(fo.cost.n) && fo.cost.n > max) say(`feature ${f.id}: formOf prices the forms at ${fo.cost.n} uses of ${name}, which has ${max}: no form could ever be taken`);
    }
  }
  // `reaction: { on: 'attacks', of }` (#537): the feature `of` is one whose action lasts and is aimed at a creature, which is what puts an effect on a creature for the holder to react to.
  for (const f of features) for (const g of [f?.grants, ...(Array.isArray(f?.options) ? f.options.map((o) => o?.grants) : [])]) {
    const id = g && typeof g === 'object' && g.reaction?.on === 'attacks' ? g.reaction.of : undefined;
    if (typeof id !== 'string' || !known.has(id)) continue;
    const base = own.find((x) => x?.id === id) ?? own.flatMap((x) => (Array.isArray(x?.options) ? x.options : [])).find((o) => o?.id === id), a = base?.grants?.action;
    if (!(a && typeof a === 'object' && typeof a.duration === 'string' && a.duration !== 'instant' && a.target?.creature && a.time !== 'reaction')) say(`feature ${f.id}: reaction.of names "${id}", which has no action that lasts and is aimed at a creature (what the reaction answers is a lasting effect that action puts on a creature)`);
  }
  // `inForm` on a feature's action (#525): the holder must be in a form of the feature it names, which must be one that takes a form (Wild Shape).
  for (const f of features) for (const g of [f?.grants, ...(Array.isArray(f?.options) ? f.options.map((o) => o?.grants) : [])]) {
    const id = g && typeof g === 'object' ? g.action?.inForm : undefined;
    if (typeof id !== 'string' || !known.has(id)) continue;
    if (!own.find((x) => x?.id === id)?.grants?.action?.form) say(`feature ${f.id}: inForm names "${id}", which does not take a form (a form is what Wild Shape gives)`);
  }
  // Always-prepared spells, by class level (3 to 20): the class must cast, and a spell must be one a caster of that level has slots for.
  const sp = e.spells;
  if (sp === undefined) return;
  if (!sp || typeof sp !== 'object' || Array.isArray(sp)) return say('spells are lists of spell ids by class level');
  if (Object.keys(sp).length && !cls.casting) say(`the ${cls.name} has no Spellcasting, so spells given to a subclass of it would never be prepared: leave them out`);
  for (const [l, list] of Object.entries(sp)) {
    const lv = +l;
    if (!(isInt(lv) && String(lv) === l && lv >= SUBCLASS_FIRST && lv <= LEVELS)) { say(`spells: "${l}" is not a class level from ${SUBCLASS_FIRST} to ${LEVELS}`); continue; }
    if (!(Array.isArray(list) && list.length && list.every((x) => typeof x === 'string' && ID.test(x)))) { say(`spells: class level ${l} is a list of spell ids`); continue; }
    if (new Set(list).size !== list.length) say(`spells: class level ${l} names a spell twice`);
    if (!cls.casting) continue;
    const top = highestSlot(cls, lv);
    for (const id of list) {
      const sd = ctx.spell?.(id);
      if (sd === null) say(`spells: class level ${l}: "${id}" is not a spell of the SRD or of this pack`);
      else if (sd && typeof sd.level === 'number' && sd.level > top) say(`spells: class level ${l}: "${id}" is a level ${sd.level} spell, and a ${cls.name} of level ${l} has slots up to level ${top}`);
    }
  }
}
// What a spell id is, for the spells a subclass names: a spell of the pack (`pack`: a Map or Set of its spells' ids, or none given) or of the SRD
// (not an id of any homebrew: the lookups hold a table's homebrew while it is installed).
function spellLookup(ref, packId, pack) {
  return (id) => {
    if (id.startsWith('hb-')) {
      if (pack) return (pack instanceof Map ? pack.get(id) : pack.has(id) ? {} : undefined) ?? null;
      return packId && !id.startsWith(`hb-${packId}-`) ? null : undefined;
    }
    if (!ref?.spells) return undefined;
    return Object.hasOwn(ref.spells, id) ? ref.spells[id] : null;
  };
}

// What a weapon id is, for the weapons a subclass trains (#544): true for a weapon of the SRD or (`ids`, the pack's weapon ids) of the pack, false for an id that is neither (an id of any
// other homebrew is not), undefined when it cannot be told (no SRD reference; a homebrew id and no pack to look in).
function weaponLookup(ref, packId, ids) {
  return (id) => {
    if (id.startsWith('hb-')) { if (ids) return ids.has(id); return packId && !id.startsWith(`hb-${packId}-`) ? false : undefined; }
    if (!ref?.weapons) return undefined;
    return Object.hasOwn(ref.weapons, id);
  };
}

// What a feat id is, for the Fighting Style feat an option of a subclass may be (#550): the feat's record in the pack (`feats`: a Map by id, or a list of feats), `false` for a homebrew id
// of another pack, `null` for an id of this pack that is not among the pack's feats, undefined when it cannot be told (no list of the pack's feats, or no pack id to tell the packs by).
function featLookup(packId, feats) {
  const map = feats instanceof Map ? feats : Array.isArray(feats) ? new Map(feats.filter((x) => x && typeof x === 'object').map((x) => [x.id, x])) : null;
  return (id) => {
    if (packId && !id.startsWith(`hb-${packId}-`)) return false;
    return map ? map.get(id) ?? null : undefined;
  };
}

// What a monster id is, for the forms a subclass names (#525): the monster's record in the pack (`pack`: a Map of its monsters by id) or in the SRD; null for an id that is neither
// (an id of any other homebrew is not: the lookups hold a table's homebrew while it is installed); undefined when it cannot be told (a homebrew id and no pack to look in).
function monsterLookup(ref, packId, pack) {
  return (id) => {
    if (id.startsWith('hb-')) {
      if (pack) return pack.get(id) ?? null;
      return packId && !id.startsWith(`hb-${packId}-`) ? null : undefined;
    }
    if (!ref?.monsters) return undefined;
    return Object.hasOwn(ref.monsters, id) ? ref.monsters[id] : null;
  };
}

// ---------- feats (content/srd52/feats.js) ----------
// A feat (SRD "Feats"): its category, prerequisite, whether it can be taken again, and what it gives:
// ability score points to place (`increase`), skill or tool proficiencies to pick (`proficiencies`),
// spells to pick (`spellPick`), and what a class feature can grant (`grants`). The choices are the
// sheet's (derive.js, sheet `feats`). Design: docs/specs/rules-expansion.md, "Feats" amendment.
export const FEAT_CATEGORIES = ['origin', 'general', 'fighting-style', 'epic-boon'];
// A feature named in a prerequisite: a Fighting Style feature, or the Spellcasting feature.
export const FEAT_FEATURES = ['fighting-style', 'spellcasting'];
// What a feat's grants are linted against: a class with no table, so an amount is a number, an ability modifier or `{ prof }`.
const FEAT_CLASS = { id: 'feat', table: {}, features: [], subclass: { features: [] } };
function lintFeatDef(e, say) {
  if (!ID.test(e.id ?? '') || !isText(e.name) || !isText(e.source) || !isText(e.text)) say('needs a kebab-case id, a name, a source and text');
  for (const k of Object.keys(e)) if (!['id', 'name', 'category', 'prerequisite', 'repeatable', 'tier', 'source', 'checked', 'text', 'increase', 'proficiencies', 'spellPick', 'grants'].includes(k)) say(`"${k}" is not something a feat has`);
  if (typeof e.checked !== 'boolean') say('needs `checked`');
  if (!TIERS.includes(e.tier)) say(`tier is one of ${TIERS.join(', ')}`);
  if (!FEAT_CATEGORIES.includes(e.category)) say(`category is one of ${FEAT_CATEGORIES.join(', ')}`);
  const pr = e.prerequisite;
  if (pr !== undefined) {
    if (!pr || typeof pr !== 'object' || !Object.keys(pr).length || !Object.keys(pr).every((k) => ['level', 'abilities', 'feature'].includes(k))) say('prerequisite is { level?, abilities?, feature? }');
    else {
      if (pr.level !== undefined && !(isInt(pr.level) && pr.level >= 1 && pr.level <= LEVELS)) say('prerequisite.level is a character level');
      if (pr.abilities !== undefined && !(pr.abilities && Object.keys(pr.abilities).length === 2 && allOf(ABILITIES)(pr.abilities.any) && pr.abilities.any.length && isInt(pr.abilities.min) && pr.abilities.min > 1 && pr.abilities.min <= 20)) say('prerequisite.abilities is { any: [abilities], min }');
      if (pr.feature !== undefined && !FEAT_FEATURES.includes(pr.feature)) say(`prerequisite.feature is one of ${FEAT_FEATURES.join(', ')}`);
    }
  }
  if (e.repeatable !== undefined && !(e.repeatable === true || (e.repeatable === 'list' && e.spellPick))) say('repeatable is true, or "list" for a feat that picks a spell list');
  const inc = e.increase;
  if (inc !== undefined && !(inc && Object.keys(inc).length === 3 && allOf(ABILITIES)(inc.from) && inc.from.length && new Set(inc.from).size === inc.from.length
    && isInt(inc.points) && inc.points >= 1 && inc.points <= 2 && [20, 30].includes(inc.max))) say('increase is { from: [abilities], points: 1 or 2, max: 20 or 30 }');
  if (e.proficiencies !== undefined && !(e.proficiencies && Object.keys(e.proficiencies).length === 1 && isInt(e.proficiencies.n) && e.proficiencies.n >= 1 && e.proficiencies.n <= 5)) say('proficiencies is { n }');
  const sp = e.spellPick;
  if (sp !== undefined && !(sp && Object.keys(sp).length === 4 && Array.isArray(sp.lists) && sp.lists.length && sp.lists.every((x) => ID.test(x)) && allOf(ABILITIES)(sp.abilities) && sp.abilities.length
    && isInt(sp.cantrips) && sp.cantrips >= 0 && sp.cantrips <= 4 && isInt(sp.level1) && sp.level1 >= 0 && sp.level1 <= 2)) say('spellPick is { lists, abilities, cantrips, level1 }');
  if (e.grants !== undefined) lintGrants(e.grants, FEAT_CLASS, say);
  const gives = e.increase || e.proficiencies || e.spellPick || e.grants;
  if (e.tier === 'auto' && !gives) say('marked auto but gives nothing');
  if (e.tier === 'manual' && gives) say('marked manual but gives something');
  if (findFunction(e)) say('content is data only');
}

// ---------- species (docs/specs/species.md, S1) ----------
// A species: its creature type, the sizes a sheet may pick from, its Speed, the abilities its spells may use (chosen once on the
// sheet), its features and at most one `lineage`, a choice whose options bring features of their own. A feature is a class feature,
// checked by `lintFeature` as a feat's grants are (`FEAT_CLASS`: no class table, so an amount is a number, an ability modifier, `{ prof }`,
// `{ perLevel }` or `{ byLevel }`, read at the character level). What a species cannot say yet is refused here with its reason, so
// nothing a species names is dropped quietly by `derive`.
export const SPECIES_SIZES = ['small', 'medium'];          // the sizes a sheet may have (derive.js, validate)
const SPECIES_KEYS = ['id', 'name', 'source', 'checked', 'tier', 'text', 'type', 'sizes', 'speed', 'ability', 'features', 'lineage', 'dmNotes'];
const LINEAGE_KEYS = ['name', 'options'], LINEAGE_OPTION_KEYS = ['id', 'name', 'text', 'features'];
// The grants a species' feature may not carry yet, and why (each is a later job of the spec, or a class's alone).
const SPECIES_NOT_YET = {
  spells: 'a species gives spells with `innate` (S2): `spells` adds to a class\'s prepared list, which a species has not',
  cantrips: 'a species gives cantrips with `innate` (S2): `cantrips` adds to a class\'s count, which a species has not',
  spellLists: 'a species gives spells with `innate` (S2): `spellLists` widens a class\'s list, which a species has not',
  triggers: '`triggers` are a class\'s or a subclass\'s feature\'s only',
  formOf: '`formOf` changes a feature of the same class, which a species has not',
  attune: 'more Attunement from a species is not read by the engine yet',
};
const TIER_RANK = { auto: 2, assist: 1, manual: 0 };
function lintSpecies(e, say, ctx = {}) {
  IN_SPECIES = true;
  try { lintSpeciesCore(e, say, ctx); } finally { IN_SPECIES = false; }
}
function lintSpeciesCore(e, say, ctx) {
  if (!ID.test(e.id ?? '') || !isText(e.name) || !isText(e.source) || !isText(e.text)) say('needs a kebab-case id, a name, a source and text');
  for (const k of Object.keys(e)) if (!SPECIES_KEYS.includes(k)) say(`"${k}" is not something a species has`);
  if (typeof e.checked !== 'boolean') say('needs `checked`');
  if (!TIERS.includes(e.tier)) say(`tier is one of ${TIERS.join(', ')}`);
  if (!CREATURE_TYPES.includes(e.type)) say(`type is a creature type (${CREATURE_TYPES.join(', ')}); every SRD species is humanoid`);
  if (!(Array.isArray(e.sizes) && e.sizes.length && allOf(SPECIES_SIZES)(e.sizes) && new Set(e.sizes).size === e.sizes.length)) say('sizes lists small, medium or both: the sizes a sheet may pick from, the first when it names none');
  if (!(isInt(e.speed) && e.speed >= 5 && e.speed <= 60 && e.speed % 5 === 0)) say('speed is its Speed in feet, a multiple of 5 from 5 to 60');
  if (e.ability !== undefined && !(allOf(ABILITIES)(e.ability) && e.ability.length && new Set(e.ability).size === e.ability.length)) say('ability lists the abilities its spells may use, each once');
  if (e.dmNotes !== undefined && !(typeof e.dmNotes === 'string' && letters(e.dmNotes) <= SUBCLASS_NOTES)) say(`dmNotes is text of at most ${SUBCLASS_NOTES} letters`);
  if (findFunction(e)) say('content is data only');
  if (!Array.isArray(e.features)) { say('features is a list (it may be empty)'); return; }
  const own = new Set(), lows = [];
  // One feature of the species or of a lineage option, with what a species may not say. `ids` is the set of ids used so far in that list.
  const one = (f, ids, sub) => {
    lintFeature(f, FEAT_CLASS, (m) => sub(m.replace('a feat or an item cannot', 'a species cannot').replace('used once in the class', 'used once in the species (a lineage option\'s feature ids are not the species\' own)')), ids);
    if (!f || typeof f !== 'object') return;
    if (TIERS.includes(f.tier)) lows.push(f.tier);
    for (const o of Array.isArray(f.options) ? f.options : []) if (TIERS.includes(o?.tier)) lows.push(o.tier);      // an option chosen is played as a feature of its own tier
    const fs = (m) => sub(`feature ${typeof f.id === 'string' ? f.id : '(without an id)'}: ${m}`);
    for (const g of [f.grants, ...(Array.isArray(f.options) ? f.options.map((o) => o?.grants) : [])]) {
      if (!g || typeof g !== 'object') continue;
      for (const [k, why] of Object.entries(SPECIES_NOT_YET)) if (g[k] !== undefined) fs(why);
      if (g.skills?.from === 'class') fs('a species has no class list: its skills are `from: "any"` or a list of skills');
      // A free cast in a species is of spells the same feature gives (`innate`): else the spell would not be one the character knows. And its spells are spells
      // of the SRD or of the same pack (`ctx.spell`, as a subclass's).
      const fc = g.freeCast, inn = g.innate;
      if (fc !== undefined && !(fc && Array.isArray(fc.spells) && inn && Array.isArray(inn.spells) && fc.spells.every((id) => inn.spells.includes(id)) && fc.list === undefined)) fs('a species\' free cast is of spells the same feature gives: `freeCast: { spells }` beside `innate: { spells }` that names them');
      for (const id of [...(Array.isArray(inn?.spells) ? inn.spells : []), ...(Array.isArray(fc?.spells) ? fc.spells : [])]) if (typeof id === 'string' && ID.test(id) && ctx.spell?.(id) === null) fs(`"${id}" is not a spell of the SRD or of this pack`);
      if (fc?.level !== undefined && Array.isArray(fc.spells)) for (const id of fc.spells) { const sd = typeof id === 'string' && ID.test(id) ? ctx.spell?.(id) : undefined; if (sd && typeof sd.level === 'number' && (sd.level === 0 || sd.level > fc.level)) fs(sd.level === 0 ? `freeCast.level is for a spell of level 1 or more: "${id}" is a cantrip` : `freeCast.level ${fc.level} is lower than the level of "${id}" (${sd.level})`); }
      if (inn?.pick && typeof inn.pick === 'object' && typeof inn.pick.list === 'string' && ctx.list && ctx.list(inn.pick.list) === false) fs(`innate.pick names the spell list "${inn.pick.list.slice(0, 40)}", which is not a class of the SRD`);
      if (inn !== undefined && e.ability === undefined) fs('innate spells need the abilities they may be cast with: `ability` on the species');
    }
    for (const o of Array.isArray(f.options) ? f.options : []) if (o?.requires?.spell !== undefined) fs(`option ${o.id}: a species option cannot require a spell (it has no class whose spells it reads)`);
  };
  for (const f of e.features) one(f, own, say);
  for (const f of e.features) if (f && typeof f === 'object' && typeof f.id === 'string') own.add(f.id);
  // What a cost may name: a feature with uses of the species, or of the same lineage option.
  const pools = (list) => new Set(list.filter((f) => f && typeof f === 'object' && f.uses).map((f) => f.id));
  const costs = (list, open, sub) => {
    for (const f of list) {
      if (!f || typeof f !== 'object') continue;
      const a = f.grants?.action, names = [a?.cost?.resource, ...(Array.isArray(a?.modes) ? a.modes.map((m) => m?.cost?.resource) : [])].filter((x) => x !== undefined);
      for (const r of names) if (!open.has(r)) sub(`feature ${f.id}: a cost names "${r}", which is not a feature with uses of this species`);
    }
  };
  costs(e.features, pools(e.features), say);
  const lin = e.lineage;
  if (lin !== undefined) {
    if (!lin || typeof lin !== 'object' || Array.isArray(lin)) say('lineage is { name, options }');
    else {
      for (const k of Object.keys(lin)) if (!LINEAGE_KEYS.includes(k)) say(`"${k}" is not something a lineage has`);
      if (!isText(lin.name)) say('lineage needs a name');
      if (!(Array.isArray(lin.options) && lin.options.length >= 2)) say('lineage.options lists two or more choices');
      else {
        const seen = new Set();
        for (const o of lin.options) {
          const os = (m) => say(`lineage ${typeof o?.id === 'string' ? o.id : '(without an id)'}: ${m}`);
          if (!o || typeof o !== 'object' || Array.isArray(o)) { say('a lineage option is { id, name, text, features }'); continue; }
          for (const k of Object.keys(o)) if (!LINEAGE_OPTION_KEYS.includes(k)) os(`"${k}" is not something a lineage option has`);
          if (!ID.test(o.id ?? '') || seen.has(o.id)) os('needs a kebab-case id used once in the lineage');
          seen.add(o.id);
          if (!isText(o.name) || !isText(o.text)) os('needs a name and text');
          if (!Array.isArray(o.features)) { os('features is a list'); continue; }
          // A lineage's features are played beside the species' own, so their ids are not the species' features' ids (its choices are kept by feature id).
          const ids = new Set(own);
          for (const f of o.features) one(f, ids, os);
          costs(o.features, new Set([...pools(e.features), ...pools(o.features)]), os);
        }
      }
    }
  }
  // The ids the features get in the record (derive.js, speciesFeatures): `species-<id>`, `species-<lineage>-<id>` for a lineage's, and `-<option>` after either
  // for an option chosen. Two that come out the same (a feature "x-y" beside feature "x"'s option "y"; a lineage "a"'s feature "b" beside the species'
  // feature "a-b") would make a sheet that cannot be played, so they are refused, for the species alone and with each lineage option in turn.
  const recIds = (list, pre, label) => list.filter((f) => f && typeof f === 'object' && typeof f.id === 'string').flatMap((f) => [[`${pre}${f.id}`, `${label}feature ${f.id}`],
    ...(Array.isArray(f.options) ? f.options : []).filter((o) => typeof o?.id === 'string').map((o) => [`${pre}${f.id}-${o.id}`, `${label}feature ${f.id}'s option ${o.id}`])]);
  const sets = Array.isArray(lin?.options) && lin.options.length ? lin.options.filter((o) => o && typeof o === 'object' && ID.test(o.id ?? '') && Array.isArray(o.features)).map((o) => [o.id, o.features]) : [[null, []]];
  const told = new Set();
  for (const [lid, list] of sets) {
    const seen = new Map();
    for (const [rid, what] of [...recIds(e.features, 'species-', ''), ...recIds(list, `species-${lid}-`, `lineage ${lid}'s `)]) {
      if (!seen.has(rid)) seen.set(rid, what);
      else if (!told.has(rid)) { told.add(rid); say(`${seen.get(rid)} and ${what} would both be "${rid}" in a character's record: rename one`); }
    }
  }
  // A species is no higher a tier than its lowest feature or option (any lineage option's counts: the entry cannot know which one is chosen).
  if (TIERS.includes(e.tier) && lows.some((t) => TIER_RANK[t] < TIER_RANK[e.tier])) say(`tier is ${e.tier}, but a feature is ${lows.reduce((a, b) => (TIER_RANK[b] < TIER_RANK[a] ? b : a))}: a species is no higher than its lowest feature`);
}

// ---------- magic items (content/srd52/magic-items.js) ----------
// A magic item (SRD "Magic Items"): what it is, whether it needs Attunement and from whom, where it must
// be worn or held for its magic, the mundane item it is made from, its bonus, and what it grants while
// active (worn or held, and attuned if it needs it). `activate` describes its uses, run by the `use` action with
// `item` (engine/features.js, E18): effect steps on the effect runner; a spell cast from it goes through the
// cast path (engine/casting.js, castFromItem; #284), `upTo` the highest level extra charges raise it to (one
// charge a level past the use's own) and `self` that it targets only its user.
// `switch` (#2197: Sun Blade) makes a use turn the item on and off: `{ time, switch: { on, off, why?, light? } }`, the words of the button each way,
// what an attack with it says while it is off ("has no blade: light it first") and the light it sheds while on. Off, the item's magic does not apply.
// Design: docs/specs/rules-expansion.md, "Magic items" amendment.
export const ITEM_CATEGORIES = ['armor', 'potion', 'ring', 'rod', 'scroll', 'staff', 'wand', 'weapon', 'wondrous'];
export const RARITIES = ['common', 'uncommon', 'rare', 'very-rare', 'legendary', 'artifact', 'varies'];
// Where an item is worn or held. The SRD lets a creature wear one of each of the first six at a time ("Multiple
// Items of the Same Kind"), one Shield, and up to three Ioun Stones orbiting its head.
export const WEAR = ['feet', 'hands', 'wrists', 'armour', 'head', 'cloak', 'shield', 'weapon', 'ring', 'neck', 'waist', 'body', 'eyes', 'orbit', 'carried'];
export const WEAR_ONE = ['feet', 'hands', 'wrists', 'armour', 'head', 'cloak', 'shield'];
export const ITEM_VARIANTS = ['damageType', 'spell'];
function lintItem(e, say, ctx = {}) {
  if (!ID.test(e.id ?? '') || !isText(e.name) || !isText(e.source) || !isText(e.text)) say('needs a kebab-case id, a name, a source and text');
  for (const k of Object.keys(e)) if (!['id', 'name', 'category', 'rarity', 'attune', 'wear', 'base', 'bonus', 'damageType', 'properties', 'trained', 'mithral', 'grants', 'variant', 'charges', 'activate', 'tier', 'source', 'checked', 'text'].includes(k)) say(`"${k}" is not something an item has`);
  if (typeof e.checked !== 'boolean') say('needs `checked`');
  if (!TIERS.includes(e.tier)) say(`tier is one of ${TIERS.join(', ')}`);
  if (!ITEM_CATEGORIES.includes(e.category)) say(`category is one of ${ITEM_CATEGORIES.join(', ')}`);
  if (!RARITIES.includes(e.rarity)) say(`rarity is one of ${RARITIES.join(', ')}`);
  if (!WEAR.includes(e.wear)) say(`wear is one of ${WEAR.join(', ')}`);
  const at = e.attune;
  if (at !== undefined && !(at === true || (at && typeof at === 'object' && Object.keys(at).length === 1 && ((Array.isArray(at.by) && at.by.length && at.by.every((x) => ID.test(x))) || at.spellcaster === true)))) say('attune is true, { by: [class ids] } or { spellcaster: true }');
  const b = e.base;
  if (b !== undefined) {
    const list = (v, ids) => v === 'any' || (Array.isArray(v) && v.length && v.every((x) => !ids || ids.has(x)));
    if (!b || typeof b !== 'object' || Object.keys(b).length !== 1) say('base is { weapon } or { armour }');
    else if (b.weapon !== undefined) { if (!(list(b.weapon, ctx.weapons) || b.weapon === 'melee')) say('base.weapon is "any", "melee" or weapon ids of the pack'); if (e.wear !== 'weapon') say('a weapon is worn as a weapon'); }
    else if (b.armour !== undefined) { if (!list(b.armour, ctx.armour)) say('base.armour is "any" or armour ids of the pack'); if (e.wear !== 'armour') say('armour is worn as armour'); }
    else say('base is { weapon } or { armour }');
  }
  if (e.bonus !== undefined && !(isInt(e.bonus) && e.bonus >= 1 && e.bonus <= 3 && (b || e.wear === 'shield'))) say('bonus is 1 to 3, on a weapon, armour or a Shield');
  if (e.damageType !== undefined && !(DAMAGE_TYPES.includes(e.damageType) && b?.weapon)) say('damageType is a damage type, on a weapon');
  if (e.properties !== undefined && !(allOf(WEAPON_PROPERTIES)(e.properties) && e.properties.length && b?.weapon)) say('properties are weapon properties, on a weapon');
  if (e.trained !== undefined && !((e.trained === true && b?.armour) || (b?.weapon && Array.isArray(e.trained) && e.trained.length && e.trained.every((x) => ID.test(x) && (!ctx.weapons || ctx.weapons.has(x)))))) say('trained is true, on armour, or weapon ids of the pack, on a weapon (training with one of them is training with it)');
  if (e.mithral !== undefined && !(e.mithral === true && b?.armour)) say('mithral is true, on armour');
  if (e.variant !== undefined && !ITEM_VARIANTS.includes(e.variant)) say(`variant is one of ${ITEM_VARIANTS.join(', ')}`);
  if (e.charges !== undefined && !(e.charges && isInt(e.charges.max) && e.charges.max > 0 && e.charges.max <= 50 && Object.keys(e.charges).every((k) => ['max', 'regain'].includes(k)) && (e.charges.regain === undefined || isDice(e.charges.regain)))) say('charges is { max, regain? }');
  if (e.grants !== undefined) {
    lintGrants(e.grants, FEAT_CLASS, say);
    for (const k of Object.keys(e.grants ?? {})) if (['action', 'reaction', 'extraAttack', 'sneak', 'martialArts', 'freeCast', 'metamagic', 'metamagicMax', 'exchange', 'swap', 'restore', 'recover', 'cure', 'skills', 'expertise', 'cantrips', 'spellLists', 'spells', 'proficiency', 'hp', 'formOf', 'triggers', 'innate'].includes(k)) say(`an item does not grant "${k}" (a class feature's)`);
    const chosen = JSON.stringify(e.grants).includes('"chosen"');
    if (chosen !== (e.variant === 'damageType' && !!e.grants)) say('a modifier\'s "chosen" damage type goes with variant "damageType"');
  }
  if (e.activate !== undefined) {
    if (!Array.isArray(e.activate) || !e.activate.length) say('activate is a list of uses');
    else for (const u of e.activate) {
      const us = (m) => say(`activate: ${m}`);
      if (!u || typeof u !== 'object' || !Object.keys(u).every((k) => ['name', 'time', 'cost', 'consumed', 'spell', 'level', 'upTo', 'self', 'dc', 'effects', 'hit', 'duration', 'switch'].includes(k))) { us('a use is { name?, time, cost?, consumed?, spell?, level?, upTo?, self?, dc?, effects?, hit?, duration?, switch? }'); continue; }
      if (!ACTION_TIMES.includes(u.time)) us(`time is one of ${ACTION_TIMES.join(', ')}`);
      if (u.switch !== undefined) {
        const w = u.switch, words = (v) => isText(v) && v.length <= 60, feet = (n) => isInt(n) && n >= 0 && n <= 600 && n % 5 === 0;
        if (!(w && typeof w === 'object' && !Array.isArray(w) && Object.keys(w).every((k) => ['on', 'off', 'why', 'light'].includes(k)) && words(w.on) && words(w.off) && (w.why === undefined || (isText(w.why) && w.why.length <= 120)))) us('switch is { on, off, why?, light? }: the words that turn it on and off, and what an attack says while it is off');
        const l = w?.light;
        if (l !== undefined && !(l && typeof l === 'object' && !Array.isArray(l) && Object.keys(l).length === 2 && feet(l.bright) && feet(l.dim) && l.bright + l.dim > 0)) us('switch.light is { bright, dim }: feet of Bright and Dim Light, multiples of 5');
        if (!['action', 'bonus', 'free'].includes(u.time) || Object.keys(u).some((k) => !['time', 'switch'].includes(k))) us('a switch is { time, switch }, taking an action, a Bonus Action or nothing');
        if (e.activate.filter((x) => x?.switch !== undefined).length > 1) us('an item has one switch');
        if (e.bonus === undefined && e.damageType === undefined && e.properties === undefined && e.grants === undefined && l === undefined) us('a switch turns something off: a bonus, a damage type, properties, grants or a light');
        continue;
      }
      if (u.cost !== undefined && !(isInt(u.cost) && u.cost > 0 && e.charges)) us('cost is charges, on an item with charges');
      if (u.consumed !== undefined && u.consumed !== true) us('consumed is true or left out');
      if (u.spell !== undefined && !(ID.test(u.spell) && (!ctx.spells || ctx.spells.has(u.spell)))) us(`spell "${u.spell}" is not in the pack`);
      if (u.level !== undefined && !(isInt(u.level) && u.level >= 1 && u.level <= 9 && u.spell)) us('level is a spell level, with a spell');
      // `hit: { with: "this", melee? }` (docs/specs/on-hit.md, Decision 4; stage O3): the use is a choice made right after a hit with the item itself (Staff of Striking), offered and paid for at the hit and never used by hand: free, with steps (a damage step
      // may be `withHit`) and nothing of a spell, and `upTo` is how many times its charge cost may be paid at one hit.
      if (u.hit !== undefined) {
        const h = u.hit;
        if (!(h && typeof h === 'object' && !Array.isArray(h) && Object.keys(h).every((k) => ['with', 'melee'].includes(k)) && h.with === 'this' && (h.melee === undefined || h.melee === true))) us('hit is { with: "this", melee?: true }');
        if (!(u.time === 'free' && Array.isArray(u.effects) && u.spell === undefined && u.consumed === undefined && u.duration === undefined && u.dc === undefined && u.self === undefined && u.level === undefined)) us('a use with `hit` is free, with effects, and has no spell, `consumed`, `duration`, `dc`, `self` or `level`');
        if (e.wear !== 'weapon' || !b?.weapon) us('a use with `hit` is of a weapon: the attack it goes with is one made with the item itself');
      }
      if (u.upTo !== undefined && !(isInt(u.upTo) && u.cost && ((u.upTo > (u.level ?? 1) && u.upTo <= 9 && u.spell) || (u.hit !== undefined && u.upTo >= 2 && u.upTo <= 9 && u.cost * u.upTo <= (e.charges?.max ?? 0))))) us('upTo is a higher spell level that more charges reach, with a spell and a cost, or, with `hit`, how many times the cost may be paid at one hit (2 to 9, and no more than the item holds)');
      // `duration` (Decision 7): how long the use's `nextHit` step stays armed; only with such a step.
      if (u.duration !== undefined && !(isDuration(u.duration) && /^[1-9]\d* (round|minute|hour|day)s?$/.test(u.duration) && Array.isArray(u.effects) && u.effects.some((x) => x && typeof x === 'object' && 'nextHit' in x))) us('duration is a timed duration such as "1 minute", on a use with a `nextHit` step');
      if (u.self !== undefined && !(u.self === true && u.spell)) us('self is true, with a spell');
      if (u.dc !== undefined && !(isInt(u.dc) && u.dc >= 5 && u.dc <= 30 && u.spell)) us('dc is a save DC, with a spell');
      if ((u.spell === undefined) === (u.effects === undefined)) us('a use casts a spell or has effects');
      if (u.effects !== undefined) { lintSteps(u.effects, us, { manual: false, ...(u.hit !== undefined ? { hitOk: true } : {}), ...(u.duration !== undefined ? { nextOk: true } : {}) }); if (u.hit !== undefined) lintWithHitOwn(u.effects, us, 'the use'); }
      if (u.name !== undefined && !isText(u.name)) us('name is text');
    }
  }
  // A use whose steps the engine runs (a potion's healing) or a spell it casts (#284) is something it applies.
  const runs = (e.activate ?? []).some((u) => u?.spell || u?.switch || (Array.isArray(u?.effects) && u.effects.some((st) => st && !('manual' in st))));
  const gives = e.grants || e.bonus || e.base || e.wear === 'shield' || runs;
  if (e.tier === 'auto' && !gives) say('marked auto but gives nothing the engine applies');
  if (e.tier === 'manual' && (e.grants || e.bonus)) say('marked manual but gives something');
  if (findFunction(e)) say('content is data only');
}

// The prices table (docs/specs/shops.md, task P1): every number a whole number, the coins in the SRD's order with Copper Piece
// the unit and the Gold Piece 100 of them, the rarities in the order of RARITIES (an Artifact is priceless: `gp: null`, and only an
// Artifact), values and scroll costs rising, and `checked`. What a number is, the SRD says: it is compared in the test.
const PRICE_COINS = ['cp', 'sp', 'ep', 'gp', 'pp'];
const PRICE_KEYS = ['id', 'name', 'source', 'checked', 'text', 'coins', 'perPound', 'selling', 'rarities', 'consumableDivisor', 'scrollMultiple', 'addsBaseCost', 'scrolls'];
export function lintPrices(t, say) {
  if (!t || typeof t !== 'object' || Array.isArray(t)) return say('is { id, name, source, checked, text, coins, perPound, selling, rarities, consumableDivisor, scrollMultiple, addsBaseCost, scrolls }');
  for (const k of Object.keys(t)) if (!PRICE_KEYS.includes(k)) say(`"${k}" is not something the prices have`);
  if (!ID.test(t.id ?? '') || !isText(t.name) || !isText(t.source) || !isText(t.text)) say('needs an id in kebab-case, a name, a source and text');
  if (typeof t.checked !== 'boolean') say('needs `checked`');
  const rows = (list, what, keys) => {
    if (!Array.isArray(list)) { say(`${what} is a list`); return false; }
    if (list.every((r) => r && typeof r === 'object' && !Array.isArray(r) && Object.keys(r).length === keys.length && keys.every((k) => Object.hasOwn(r, k)))) return true;
    say(`${what}: a row is { ${keys.join(', ')} }`);
    return false;
  };
  const rising = (list, key, what) => { for (let i = 1; i < list.length; i++) if (!(list[i][key] > list[i - 1][key])) { say(`${what} must rise from one row to the next`); break; } };
  if (rows(t.coins, 'coins', ['id', 'name', 'cp'])) {
    if (t.coins.map((c) => c.id).join() !== PRICE_COINS.join()) say(`coins are ${PRICE_COINS.join(', ')}, in that order`);
    else {
      if (!t.coins.every((c) => isText(c.name) && isInt(c.cp) && c.cp > 0)) say('each coin has a name and a worth in copper pieces, a whole number above 0');
      else {
        rising(t.coins, 'cp', 'the coins\' worth');
        if (t.coins[0].cp !== 1) say('the Copper Piece is the unit: its worth is 1');
        if (t.coins[3].cp !== 100) say('the Gold Piece is the game\'s main coin: 100 copper pieces');
      }
    }
  }
  if (!(isInt(t.perPound) && t.perPound > 0)) say('perPound is how many coins weigh a pound, a whole number above 0');
  const sell = t.selling;
  if (!(sell && typeof sell === 'object' && Object.keys(sell).join() === 'equipment,trade,valuable' && Object.values(sell).every((n) => isInt(n) && n >= 1 && n <= 100))) say('selling is { equipment, trade, valuable }: percents of cost, from 1 to 100');
  if (rows(t.rarities, 'rarities', ['id', 'name', 'gp'])) {
    const want = RARITIES.filter((r) => r !== 'varies');
    if (t.rarities.map((r) => r.id).join() !== want.join()) say(`rarities are ${want.join(', ')}, in that order`);
    else {
      const priced = t.rarities.filter((r) => r.id !== 'artifact');
      if (!t.rarities.every((r) => isText(r.name)) || !priced.every((r) => isInt(r.gp) && r.gp > 0)) say('each rarity has a name and a value in GP, a whole number above 0, except the Artifact');
      else rising(priced, 'gp', 'the values by rarity');
      if (t.rarities.at(-1).gp !== null) say('an Artifact is priceless: `gp: null`');
    }
  }
  if (!(isInt(t.consumableDivisor) && t.consumableDivisor >= 2)) say('consumableDivisor is the number a consumable item\'s value is divided by, a whole number from 2');
  if (!(isInt(t.scrollMultiple) && t.scrollMultiple >= 1)) say('scrollMultiple is how many times its scribing cost a Spell Scroll is worth, a whole number from 1');
  if (typeof t.addsBaseCost !== 'boolean') say('addsBaseCost is true or false');
  if (rows(t.scrolls, 'scrolls', ['level', 'gp'])) {
    if (t.scrolls.length !== 10 || !t.scrolls.every((r, i) => r.level === i)) say('scrolls are the levels 0 (a cantrip) to 9, in order');
    else if (!t.scrolls.every((r) => isInt(r.gp) && r.gp > 0)) say('each Spell Scroll cost is in GP, a whole number above 0');
    else rising(t.scrolls, 'gp', 'the Spell Scroll costs');
  }
  if (findFunction(t)) say('content is data only');
}

// Table rules (content/srd52/table-rules.js; rules-expansion.md, R12): where the engine reads one, a closed list, and what an entry has. Not a homebrew kind.
export const RULE_POINTS = ['carry', 'spell.materials'];
const RULE_KEYS = ['id', 'name', 'text', 'point', 'choices', 'default', 'source', 'checked'], CHOICE_KEYS = ['id', 'name', 'text'];
function lintTableRule(e, say, points) {
  for (const k of Object.keys(e)) if (!RULE_KEYS.includes(k)) say(`"${k}" is not something a table rule has (it has ${RULE_KEYS.join(', ')})`);
  if (!ID.test(e.id ?? '')) say('needs an id');
  if (!isText(e.name) || !isText(e.text) || !isText(e.source) || typeof e.checked !== 'boolean') say('needs name, text, source and checked');
  if (!RULE_POINTS.includes(e.point)) say(`point is one of ${RULE_POINTS.join(', ')}`);
  else if (points.has(e.point)) say(`another rule is at the point "${e.point}" already`);
  points.add(e.point);
  const list = Array.isArray(e.choices) ? e.choices : [], ids = new Set();
  if (list.length < 2) say('needs at least two choices');
  for (const c of list) {
    if (!c || typeof c !== 'object' || !ID.test(c.id ?? '') || !isText(c.name) || !isText(c.text)) { say('a choice is { id, name, text }'); continue; }
    for (const k of Object.keys(c)) if (!CHOICE_KEYS.includes(k)) say(`"${k}" is not something a choice has`);
    if (ids.has(c.id)) say(`duplicate choice "${c.id}"`);
    ids.add(c.id);
  }
  if (!ids.has(e.default)) say('default is one of its choices');
}

// `opts.strict`: the gate for a homebrew pack (docs/specs/homebrew.md, Decision 2): the budget first (and nothing else
// if it fails), then the closed key lists, the homebrew id, source and `checked` rules, on top of the lint below.
// `opts.keys`: the closed key lists alone (the SRD pack passes them). Without options, as it always was.
export function lintPack(doc, opts = {}) {
  if (!opts.strict) return lintPackCore(doc, opts);
  // Strict mode never throws, whatever it is given: what it cannot read it refuses in a sentence.
  try { return lintPackCore(doc, opts); } catch { return ['pack: could not be checked, because something in it is not the shape a pack has']; }
}
function lintPackCore(doc, opts) {
  if (opts.strict) { const over = budget(doc, opts.limits); if (over.length) return over; }
  const { pack, spells = [], monsters = [], summons, pregens = [], conditions = [], objects = [], classes = [], weapons = [], armour = [], gear = [], feats, items, multiclass, advancement, prices, subclasses, species, tableRules = [] } = doc;
  const rulePoints = new Set();
  const problems = [];
  const strict = opts.strict || opts.keys ? strictOptions(doc, opts, problems) : null;
  if (strict && problems.length) return problems;               // the document's own shape is wrong: nothing below can be read
  if (!pack || !ID.test(pack.id ?? '') || !isText(pack.name) || !isText(pack.license) || !isText(pack.attribution)) problems.push('pack: needs id, name, license and attribution');
  // What a subclass reads of the pack and of the SRD: a spell id is a spell of this pack (with its level) or of the SRD.
  const subclassCtx = { srd: opts.srd, feat: featLookup(pack?.id, Array.isArray(feats) ? feats : []), weapon: weaponLookup(opts.srd ?? SRD_REF, pack?.id, new Set((Array.isArray(weapons) ? weapons : []).filter((w) => w && typeof w === 'object').map((w) => w.id))), spell: spellLookup(opts.srd ?? SRD_REF, pack?.id, new Map((Array.isArray(spells) ? spells : []).filter((x) => x && typeof x === 'object').map((x) => [x.id, x]))),
    monster: monsterLookup(opts.srd ?? SRD_REF, pack?.id, new Map((Array.isArray(monsters) ? monsters : []).filter((x) => x && typeof x === 'object').map((x) => [x.id, x]))) };
  // What a species reads of the pack and of the SRD: a spell id (the pack's own spells when the pack has any, as the SRD pack does; else the SRD's) and a class's spell list.
  const ownSpells = new Map((Array.isArray(spells) ? spells : []).filter((x) => x && typeof x === 'object').map((x) => [x.id, x])), ownClasses = new Set((Array.isArray(classes) ? classes : []).map((c) => c?.id));
  const srdRef = opts.srd ?? SRD_REF;
  const speciesCtx = { spell: (id) => (ownSpells.has(id) ? ownSpells.get(id) : opts.strict || !ownSpells.size ? spellLookup(srdRef, pack?.id, ownSpells)(id) : null),
    list: (id) => (ownClasses.has(id) ? true : classTableOf(srdRef) ? Object.hasOwn(classTableOf(srdRef), id) : undefined) };
  const itemCtx = { weapons: new Set(weapons.map((w) => w.id)), armour: new Set(armour.filter((a) => a.category !== 'shield').map((a) => a.id)), spells: spells.length ? new Set(spells.map((x) => x.id)) : null };
  const gearCtx = { gear: new Map((Array.isArray(gear) ? gear : []).map((g) => [g?.id, g])), things: new Set([...(Array.isArray(gear) ? gear : []), ...weapons, ...armour].map((x) => x?.id)) };
  const armsIds = new Set([...weapons, ...armour].map((x) => x?.id));
  for (const [kind, list, lint] of [['gear', gear, (e, say) => { lintGear(e, say, gearCtx); if (armsIds.has(e.id)) say('a weapon or armour has this id'); }], ['spells', spells, lintSpell], ['monsters', monsters, lintMonster], ['summons', summons ?? [], lintSummonBlock], ['conditions', conditions, lintCondition], ['objects', objects, lintObject], ['classes', classes, lintClass], ['weapons', weapons, lintWeapon], ['armour', armour, lintArmour], ['feats', feats ?? [], lintFeatDef], ['items', items ?? [], (e, say) => lintItem(e, say, itemCtx)],
    ['subclasses', subclasses ?? [], (e, say) => lintSubclass(e, say, subclassCtx)], ['species', species ?? [], (e, say) => lintSpecies(e, say, speciesCtx)],
    ['tableRules', tableRules, (e, say) => lintTableRule(e, say, rulePoints)]]) {
    const seen = new Set();
    for (const e of list) {
      const say = (m) => problems.push(`${kind}/${shortId(e)}: ${m}`);
      if (!e || typeof e !== 'object') { problems.push(`${kind}: an entry is not an object`); continue; }
      if (seen.has(e.id)) say('duplicate id');
      seen.add(e.id);
      if (strict && lintShape(kind, e, say, strict) && strict.homebrew) continue;
      lint(e, say);
      if (strict) lintRules(kind, e, say, strict);
    }
  }
  const spellIds = new Set(spells.map((s) => s.id));
  // A feature or an option id is used once in the pack: not by another feature or option of any subclass, and not by any entry of the pack (a spell, a feat,
  // an item, a subclass ...): an id names one thing, and a feature's uses and a feat's free casts are kept by id.
  const taken = new Map();
  for (const [kind, list] of [['spells', spells], ['monsters', monsters], ['items', items ?? []], ['feats', feats ?? []], ['objects', objects], ['weapons', weapons], ['armour', armour], ['subclasses', subclasses ?? []], ['species', species ?? []]]) {
    for (const x of Array.isArray(list) ? list : []) if (x && typeof x === 'object' && typeof x.id === 'string' && !taken.has(x.id)) taken.set(x.id, `${kind}/${x.id}`);
  }
  const ownedBy = new Map();
  for (const sc of Array.isArray(subclasses) ? subclasses : []) {
    if (!sc || typeof sc !== 'object') continue;
    for (const f of Array.isArray(sc.features) ? sc.features : []) for (const x of [f, ...(Array.isArray(f?.options) ? f.options : [])]) {
      if (!x || typeof x !== 'object' || typeof x.id !== 'string' || (x !== f && x.feat !== undefined)) continue;
      if (taken.has(x.id)) problems.push(`subclasses/${shortId(sc)}: "${x.id}" is also the id of ${taken.get(x.id)}; a feature or option id is used once in the pack`);
      else if (ownedBy.has(x.id) && ownedBy.get(x.id) !== sc.id) problems.push(`subclasses/${shortId(sc)}: "${x.id}" is also used in ${ownedBy.get(x.id)}; a feature or option id is used once in the pack`);
      else ownedBy.set(x.id, sc.id);
    }
  }
  // What a summon step names is in the pack: a summon block or a pack monster (not both of one id), with the
  // block's own variants and types; forms are pack monsters.
  // (Checked when the pack's summon blocks are given: spells linted alone are not.)
  const blocks = new Map((summons ?? []).map((b) => [b.id, b])), beasts = new Map(monsters.map((m) => [m.id, m]));
  for (const b of summons ?? []) if (beasts.has(b.id)) problems.push(`summons/${b.id}: a pack monster has the same id`);
  if (summons !== undefined) for (const sp of spells) {
    walkSteps(sp.effects, (st) => {
      if (!st || !('summon' in st)) return;
      const say = (m) => problems.push(`spells/${sp.id}: ${m}`);
      if (st.forms !== undefined) {
        if (Array.isArray(st.forms)) for (const id of st.forms) if (!beasts.has(id)) say(`a form is not a pack monster: "${id}"`);
        if (st.variants !== undefined) say('a summon of forms has no variants');
        return;
      }
      const b = blocks.get(st.summon), m = beasts.get(st.summon);
      if (!b && !m) return say(`summons "${st.summon}", which is neither a summon block nor a pack monster`);
      const same = (x, y) => JSON.stringify([...(x ?? [])].sort()) === JSON.stringify([...(y ?? [])].sort());
      if (b) {
        if (!same(st.variants, b.variants)) say(`the summon step's variants must be the block's: ${(b.variants ?? []).join(', ') || 'none'}`);
        if (!same(st.types, b.types)) say(`the summon step's types must be the block's: ${(b.types ?? []).join(', ') || 'none'}`);
        if (sp.level < b.level) say(`the block "${b.id}" is cast at level ${b.level} or higher`);
      } else if (st.variants !== undefined) say('a pack monster has no variants to pick from');
    });
  }
  // Spells a class always has prepared must be in the pack, and a cost must name a feature with uses.
  for (const c of classes) {
    const say = (m) => problems.push(`classes/${c?.id ?? '?'}: ${m}`);
    const all = [...(c.features ?? []), ...(c.subclass?.features ?? [])], grants = [];
    for (const f of all) { if (f.grants) grants.push(f.grants); for (const o of f.options ?? []) if (o.grants) grants.push(o.grants); }
    for (const g of grants) for (const id of g.spells ?? []) if (!spellIds.has(id)) say(`grants a spell that is not in the pack: "${id}"`);
    for (const list of Object.values(c.subclass?.spells ?? {})) for (const id of list) if (!spellIds.has(id)) say(`subclass spell not in the pack: "${id}"`);
    // An option that is a feat (a Fighting Style) names a feat of the pack, with its name and tier.
    // (Checked when the pack's feats are given: a class linted alone is not.)
    const featIds = new Map((feats ?? []).map((x) => [x.id, x]));
    if (feats) for (const f of all) for (const o of f.options ?? []) if (o.feat !== undefined) {
      const ft = featIds.get(o.feat);
      if (!ft) say(`option ${o.id} of ${f.id} names a feat that is not in the pack: "${o.feat}"`);
      else if (ft.name !== o.name || ft.tier !== o.tier) say(`option ${o.id} of ${f.id} has another name or tier than the feat ${ft.name}`);
    }
    const pools = new Set(all.filter((f) => f.uses).map((f) => f.id));
    for (const g of grants) if (g.action?.cost?.resource !== undefined && !pools.has(g.action.cost.resource)) say(`a cost names "${g.action.cost.resource}", which is not a feature with uses`);
    // A freeCast's extra keys (#414) need what they change: a summon step of forms, of types, and pack monsters for the forms.
    if (spells.length) for (const g of grants) {
      const fc = g.freeCast;
      if (!validFreeCast(fc) || !fc.spells) continue;           // the feature's own linter says what is wrong with its shape
      const steps = [];
      for (const id of fc.spells) walkSteps(spells.find((x) => x.id === id)?.effects, (st) => { if (st && typeof st === 'object' && 'summon' in st) steps.push(st); });
      if (fc.types !== undefined && !steps.some((st) => Array.isArray(st.types) && fc.types.some((x) => st.types.includes(x)))) say('a freeCast with `types` needs a spell with a summon step that offers one of them');
      if (fc.level !== undefined) for (const id of fc.spells) { const lv = spells.find((x) => x.id === id)?.level; if (isInt(lv) && (lv === 0 || lv > fc.level)) say(lv === 0 ? `freeCast.level is for a spell of level 1 or more: "${id}" is a cantrip` : `freeCast.level ${fc.level} is lower than the level of "${id}" (${lv})`); }
      if (fc.cost !== undefined && !pools.has(fc.cost.uses)) say(`a freeCast cost names "${fc.cost.uses}", which is not a feature with uses`);
      if (fc.ends !== undefined && !steps.some((st) => st.bond)) say('a freeCast with `ends` needs a spell with a summon step that has a bond');
      if (fc.forms !== undefined) {
        if (!steps.some((st) => st.forms !== undefined)) say('a freeCast with `forms` needs a spell with a summon step of forms');
        if (monsters.length) for (const id of fc.forms) if (!beasts.has(id)) say(`a freeCast form is not a pack monster: "${id}"`);
      }
    }
  }
  // A monster's casting trait (DEBT M6, stage 1) names spells of the pack or the SRD; a group's `level` is for a spell of level 1 or more and no lower
  // than its own; a spell that asks for a save needs the stat block's DC, and one that makes an attack roll its attack bonus (SRD "Spellcasting": the
  // stat block gives each "if any spells require" it).
  for (const m of Array.isArray(monsters) ? monsters : []) {
    for (const t of isObj(m) && Array.isArray(m.traits) ? m.traits : []) {
      const c = isObj(t) ? t.cast : undefined;
      if (!isObj(c) || !Array.isArray(c.groups)) continue;
      const say = (x) => problems.push(`monsters/${shortId(m)}: trait ${t.id}: ${x}`);
      for (const g of c.groups) for (const id of isObj(g) && Array.isArray(g.spells) ? g.spells : []) {
        if (typeof id !== 'string' || !ID.test(id)) continue;
        const sd = speciesCtx.spell(id);
        if (sd === null) { say(`"${id}" is not a spell of the SRD or of this pack`); continue; }
        if (!isObj(sd)) continue;
        if (g.level !== undefined && isInt(sd.level) && (sd.level === 0 || sd.level > g.level)) say(sd.level === 0 ? `a group's level is for spells of level 1 or more: "${id}" is a cantrip` : `a group's level ${g.level} is lower than the level of "${id}" (${sd.level})`);
        let save = false, roll = false;
        walkSteps(sd.effects, (st) => { if (st && typeof st === 'object') { if ('save' in st) save = true; if ('attack' in st && st.kind === 'spell') roll = true; } });
        if (save && c.dc === undefined) say(`"${id}" asks for a saving throw: give the stat block's spell save DC (cast.dc)`);
        if (roll && c.attack === undefined) say(`"${id}" makes a spell attack roll: give the stat block's spell attack bonus (cast.attack)`);
      }
    }
  }
  // A feat's spell lists are classes of the pack.
  const classIds = new Set(classes.map((c) => c.id));
  for (const ft of feats ?? []) for (const l of ft.spellPick?.lists ?? []) if (!classIds.has(l)) problems.push(`feats/${ft.id}: spell list "${l}" is not a class of the pack`);
  // The Multiclass Spellcaster table: 20 rows of slots by spell level.
  if (multiclass !== undefined && !(multiclass && tableRow(multiclass.slots) && multiclass.slots.every((r) => Array.isArray(r) && r.length >= 1 && r.length <= 9 && r.every((n) => isInt(n) && n > 0)) && typeof multiclass.checked === 'boolean'))
    problems.push('multiclass: the Multiclass Spellcaster table is 20 rows of slots by spell level, with `checked`');
  // The Character Advancement table: levels 1 to 20 in order, XP rising from 0, Proficiency Bonus +2 to +6 never falling.
  if (advancement !== undefined) {
    const rows = advancement?.levels;
    const good = tableRow(rows) && typeof advancement.checked === 'boolean' && rows.every((r, i) => r && Object.keys(r).length === 3 && r.level === i + 1 && isInt(r.xp) && isInt(r.prof) && r.prof >= 2 && r.prof <= 6
      && (i === 0 ? r.xp === 0 && r.prof === 2 : r.xp > rows[i - 1].xp && r.prof >= rows[i - 1].prof));
    if (!good) problems.push('advancement: the Character Advancement table is levels 1 to 20 of { level, xp, prof }, XP rising from 0, with `checked`');
  }
  // The prices of the SRD (content/srd52/prices.js): coins, the selling rule, magic item values by rarity, Spell Scroll costs.
  if (prices !== undefined) lintPrices(prices, (m) => problems.push(`prices: ${m}`));
  for (const p of pregens) {
    const say = (m) => problems.push(`pregens/${p?.id ?? '?'}: ${m}`);
    if (!ID.test(p.id ?? '')) say('id must be kebab-case');
    for (const id of p.spells ?? []) if (!spellIds.has(id)) say(`knows a spell that is not in the pack: "${id}"`);
    for (const k of ['skills', 'expertise']) if (p[k] !== undefined && !(Array.isArray(p[k]) && p[k].every((x) => Object.hasOwn(SKILLS, x)))) say(`${k} must be a list of skills`);
    if (p.expertise?.some((x) => !(p.skills ?? []).includes(x))) say('expertise needs proficiency in the same skill');
    if (p.tools !== undefined && !(Array.isArray(p.tools) && p.tools.every((x) => ID.test(x)))) say('tools must be a list of kebab-case ids');
    const fn = findFunction(p);
    if (fn) say(`contains a function at ${fn}; content is data only`);
  }
  return problems;
}

// ---------- a character typed in by hand (quick entry) ----------
// A finished record with its numbers already worked out, the same shape as a pregenerated
// character. Only the fields listed here are accepted, so a record can never carry anything
// else into the game (an owner, a side, a hidden flag). Returns a list of problems.
const RECORD_FIELDS = ['name', 'cls', 'level', 'size', 'ac', 'acBase', 'hp', 'speed', 'speeds', 'senses', 'hover', 'prof', 'abil', 'saveProf', 'skills', 'expertise', 'tools',
  'attacks', 'castAbil', 'spells', 'slots', 'features', 'gear', 'resist', 'vuln', 'immune', 'look',
  // Made by derive() from a sheet (derive.js): features as the engine plays them, the Hit Die, what is worn.
  'feats', 'hitDie', 'armour', 'shield', 'untrained', 'critOn', 'bonusActs', 'pact', 'conditionImmune',
  // A character with more than one class (derive.js): its classes and levels, its Hit Dice by size,
  // and the spellcasting ability of each spell whose class's differs from `castAbil`.
  'classes', 'hitDice', 'spellAbil',
  // A creature type other than Humanoid, from a species (derive.js; docs/specs/species.md, Decision 1). A Humanoid's record has none.
  'type'];
// `abil` (the ability it uses), `weapon` (its equipment id) and `time: 'bonus'` (a Bonus Action
// attack, the Monk's Unarmed Strike) come from derive().
const ATTACK_FIELDS = ['id', 'name', 'type', 'bonus', 'damage', 'dtype', 'reach', 'range', 'finesse', 'abil', 'weapon', 'time', 'dc', 'untrained', 'die', 'plus', 'magic', 'trained', 'off'];
// A feature in a record: what derive() made of a class feature, its numbers put in.
const FEAT_FIELDS = ['id', 'name', 'tier', 'text', 'uses', 'modifiers', 'action', 'recover', 'reaction', 'aura', 'freeCast', 'metamagic', 'metamagicMax', 'exchange', 'swap', 'restore',
  'moveWith', 'brutal', 'relentless', 'initiative', 'reroll', 'missed', 'evasion', 'surfaces', 'selfCure', 'fleet', 'cunning',
  'empowered', 'overchannel', 'afterHit', 'markSpread', 'steadfast', 'restExhaustion', 'spellRange', 'repel', 'forgoAttack', 'invest', 'triggers',
  // `own` (a magic weapon's feature): its `damage.dealt` modifiers with `attack.weapon` are for hits with that weapon.
  'own',
  // `endure` (docs/specs/species.md, S7): what derive() makes of `relentless: { hp }`, the kind that spends the feature's own uses and makes no save (Relentless Endurance).
  'endure', 'lucky', 'nimble'];
// A feature's swaps: { id, give, get, onlyEmpty?, per? }. `give` is { slot: true } or { resource, n? }; `get` is { slot: level } or { resource, n? }.
// `per: 'turn'` is once on each of the creature's turns; `per: 'use'` spends one use of the feature itself (it must have uses).
export function swapProblems(list, uses = true) {
  if (!Array.isArray(list) || !list.length || list.length > 4) return ['swap is a list of 1 to 4 { id, give, get, onlyEmpty?, per? }'];
  const out = [], ids = new Set();
  const side = (v, give) => {
    if (!v || typeof v !== 'object' || Array.isArray(v)) return false;
    if (v.slot !== undefined) return Object.keys(v).length === 1 && (give ? v.slot === true : isInt(v.slot) && v.slot >= 1 && v.slot <= 9);
    return ID.test(v.resource ?? '') && Object.keys(v).every((k) => ['resource', 'n'].includes(k)) && (v.n === undefined || (isInt(v.n) && v.n >= 1 && v.n <= 5));
  };
  for (const w of list) {
    if (!w || typeof w !== 'object' || !ID.test(w.id ?? '') || ids.has(w.id) || !Object.keys(w).every((k) => ['id', 'give', 'get', 'onlyEmpty', 'per'].includes(k))) { out.push('each swap is { id, give, get, onlyEmpty?, per? }, with its own id'); continue; }
    ids.add(w.id);
    if (!side(w.give, true)) out.push(`swap ${w.id}: give is { slot: true } or { resource, n? }`);
    if (!side(w.get, false)) out.push(`swap ${w.id}: get is { slot: level } or { resource, n? }`);
    if (w.give?.slot && w.get?.slot) out.push(`swap ${w.id}: a slot is not given for a slot`);
    if (w.onlyEmpty !== undefined && !(w.onlyEmpty === true && w.get?.resource !== undefined)) out.push(`swap ${w.id}: onlyEmpty is true, for a pool it gets`);
    if (w.per !== undefined && !['turn', 'use'].includes(w.per)) out.push(`swap ${w.id}: per is turn or use`);
    if (w.per === 'use' && !uses) out.push(`swap ${w.id}: per use needs the feature to have uses`);
  }
  return out;
}
function lintFeat(f, say) {
  if (!f || typeof f !== 'object' || Array.isArray(f)) return say('A feature is a record.');
  for (const k of Object.keys(f)) if (!FEAT_FIELDS.includes(k)) say(`"${k}" is not something a feature has.`);
  if (!ID.test(f.id ?? '') || !isText(f.name) || f.name.length > 60) say('A feature needs a kebab-case id and a name.');
  if (!TIERS.includes(f.tier)) say(`Feature ${f.name}: its tier is auto, assist or manual.`);
  if (f.text !== undefined && !(typeof f.text === 'string' && f.text.length <= 1200)) say(`Feature ${f.name}: its text is up to 1200 letters.`);
  const sub = (m) => say(`Feature ${f.name}: ${m}`);
  if (f.uses !== undefined && !(f.uses && Number.isInteger(f.uses.max) && f.uses.max >= 0 && f.uses.max <= 200 && RESTS.includes(f.uses.recharge) && (f.uses.short === undefined || (Number.isInteger(f.uses.short) && f.uses.short > 0)))) sub('its uses are { max, recharge: short | long, short? }.');
  if (f.modifiers !== undefined) { if (!Array.isArray(f.modifiers) || f.modifiers.length > 10) sub('its modifiers are a list.'); else for (const m of f.modifiers) lintModifier(m, sub); }
  if (f.action !== undefined) {
    const a = f.action;
    if (!a || !ACTION_TIMES.includes(a.time)) sub('its action has a time.');
    else if (a.form) {
      const fm = a.form;
      if (!(fm && allOf(CREATURE_TYPES)(fm.types) && typeof fm.maxCr === 'number' && [0, 1].includes(fm.fly) && isInt(fm.hours) && fm.hours >= 1 && fm.hours <= 24
        && (fm.tempHp === undefined || (isInt(fm.tempHp) && fm.tempHp >= 0 && fm.tempHp <= 100)))) sub('its form is { types, maxCr, fly, hours, tempHp? }.');
    } else if (!a.gain && !a.pool) {
      lintTarget(a.target, sub, true);
      if (a.largest !== undefined && !(a.after === 'damagingHit' && SIZES.includes(a.largest))) sub('its action\'s `largest` is a size, on an action after "damagingHit".');
      // An action that takes other actions may have no steps left for this character (Patient Defense below level 10).
      if (a.modes === undefined) { if (!(a.acts && Array.isArray(a.effects) && !a.effects.length)) lintSteps(a.effects, sub, { manual: false, rolledOk: true, hitOk: a.hit !== undefined }); }
      else if (!(Array.isArray(a.modes) && a.modes.length >= 2 && a.modes.length <= 10 && a.modes.every((m) => m && ID.test(m.id ?? '') && isText(m.name)))) sub('its modes are a list of { id, name, effects, target?, cost?, free? }.');
      else for (const m of a.modes) { lintModeOwn(m, a, sub); lintSteps(m.effects, sub, { manual: false, rolledOk: true, hitOk: a.hit !== undefined }); }
    }
    if (a?.cost !== undefined) lintActionCost(a, (m) => sub(`${m}.`));
    // A record's `near` is held to what the gate holds a pack's to (the record may have been made by another build): a creature to be the first, one target, 5 to 60 feet, and damage to begin with.
    if (a && typeof a === 'object') lintNear(a, null, (m) => sub(`${m}.`));
    if (a && typeof a === 'object') lintActionChoice(a, null, (m) => sub(`${m}.`));
    if (a?.gain?.attacks !== undefined && !(ID.test(a.gain.attacks.with ?? '') && isInt(a.gain.attacks.n) && a.gain.attacks.n > 0 && a.gain.attacks.n <= 5)) sub('it gains attacks { with, n }.');
    if (a?.duration !== undefined && !isDuration(a.duration)) sub('its duration is a duration.');
    if (a?.cure !== undefined && !(a.pool && a.cure && allOf(CONDITIONS)(a.cure.conditions) && isInt(a.cure.cost) && a.cure.cost > 0)) sub('its cure is { conditions, cost }, on a pool.');
  }
  if (f.recover !== undefined && !(f.recover && f.recover.levels === 'half-up' && isInt(f.recover.max))) sub('it recovers { levels: half-up, max }.');
  if (f.freeCast !== undefined && !(validFreeCast(f.freeCast) && (f.uses || f.freeCast.atWill || f.freeCast.cost) && !(f.freeCast.cost && f.uses))) sub('its freeCast is { list, maxLevel } or { spells }, with uses, atWill or a cost (a cost and no uses).');
  if (f.metamagic !== undefined && !(f.metamagic && typeof f.metamagic.id === 'string' && isInt(f.metamagic.cost) && f.metamagic.cost > 0 && f.metamagic.cost <= 10 && ID.test(f.metamagic.pool ?? ''))) sub('its metamagic is { id, cost, pool }.');
  if (f.metamagicMax !== undefined && !(f.metamagicMax && isInt(f.metamagicMax.n) && f.metamagicMax.n >= 2 && f.metamagicMax.n <= 3 && ID.test(f.metamagicMax.while ?? ''))) sub('its metamagicMax is { n, while }.');
  if (f.exchange !== undefined && !(f.uses && f.exchange && ['costs', 'minLevel'].every((k) => f.exchange[k] && Object.values(f.exchange[k]).every((v) => isInt(v) && v > 0)))) sub('its exchange is { costs, minLevel }, with uses.');
  if (f.swap !== undefined) for (const m of swapProblems(f.swap, !!f.uses)) sub(`its ${m}.`);
  if (f.restore !== undefined && !(f.uses && f.restore && ID.test(f.restore.of ?? '') && isInt(f.restore.max) && f.restore.max >= 0 && f.restore.max <= 20)) sub('its restore is { of, max }, with uses.');
  if (f.action?.orCost !== undefined && !(ID.test(f.action.orCost.resource ?? '') && isInt(f.action.orCost.n) && f.action.orCost.n > 0)) sub('its orCost is { resource, n }.');
  if (f.aura !== undefined) {
    const au = f.aura;
    if (!(au && Object.keys(au).every((k) => ['range', 'modifiers', 'immune'].includes(k)) && isInt(au.range) && au.range > 0 && au.range <= 300 && au.range % 5 === 0
      && (au.immune === undefined || (allOf(CONDITIONS)(au.immune) && au.immune.length)) && (au.modifiers === undefined || (Array.isArray(au.modifiers) && au.modifiers.length <= 10)))) sub('its aura is { range, modifiers?, immune? }.');
    else for (const m of au.modifiers ?? []) lintModifier(m, sub);
  }
  if (f.moveWith !== undefined && !(f.moveWith && ID.test(f.moveWith.of ?? ''))) sub('its moveWith is { of }.');
  if (f.brutal !== undefined) {
    const b = f.brutal;
    if (!(b && (b.dice === undefined || isDice(b.dice)) && (b.after === undefined || ID.test(b.after)) && Array.isArray(b.options) && b.options.length && b.options.length <= 10
      && b.options.every((o) => o && ID.test(o.id ?? '') && isText(o.name)))) sub('its brutal is { after?, dice?, options }.');
    else for (const o of b.options) lintSteps(o.effects, sub);
  }
  if (f.endure !== undefined && !(f.endure && typeof f.endure === 'object' && Object.keys(f.endure).length === 1 && isInt(f.endure.hp) && f.endure.hp > 0 && f.endure.hp <= 100 && f.uses)) sub('its endure is { hp }, on a feature with uses.');
  if (f.relentless !== undefined && !(f.relentless && ID.test(f.relentless.while ?? '') && isInt(f.relentless.dc) && isInt(f.relentless.step) && isInt(f.relentless.hp) && f.relentless.hp > 0 && f.relentless.hp <= 100)) sub('its relentless is { while, dc, step, hp }.');
  if (f.initiative !== undefined && !(f.initiative && ID.test(f.initiative.regain ?? '') && (f.initiative.upTo === undefined || isInt(f.initiative.upTo))
    && (f.initiative.heal === undefined || isDice(f.initiative.heal)) && (f.initiative.unless === undefined || ID.test(f.initiative.unless)))) sub('its initiative is { regain, upTo?, heal?, unless? }.');
  for (const k of ['evasion', 'surfaces', 'lucky', 'nimble']) if (f[k] !== undefined && f[k] !== true) sub(`its ${k} is true.`);
  if (f.cunning !== undefined) {
    const x = f.cunning;
    if (!(x && (x.max === undefined || (isInt(x.max) && x.max >= 1 && x.max <= 3)) && (x.options === undefined || (Array.isArray(x.options) && x.options.length <= 10 && x.options.every((o) => o && ID.test(o.id ?? '') && isText(o.name) && isInt(o.cost)))))) sub('its cunning is { max?, options? }.');
    else for (const o of x.options ?? []) if (o.effects) lintSteps(o.effects, sub);
  }
  if (f.selfCure !== undefined && !(f.selfCure && allOf(CONDITIONS)(f.selfCure.conditions) && f.selfCure.conditions.length)) sub('its selfCure is { conditions }.');
  if (f.afterHit !== undefined) { if (!(f.afterHit && f.afterHit.modifier?.on === 'attack.roll')) sub('its afterHit is { modifier } on attack.roll.'); else lintModifier(f.afterHit.modifier, sub); }
  if (f.markSpread !== undefined && !(f.markSpread && ID.test(f.markSpread.spell ?? '') && isInt(f.markSpread.range) && f.markSpread.range > 0 && f.markSpread.range <= 300)) sub('its markSpread is { spell, range }.');
  if (f.steadfast !== undefined && !(f.steadfast && ID.test(f.steadfast.spell ?? ''))) sub('its steadfast is { spell }.');
  if (f.restExhaustion !== undefined && f.restExhaustion !== 'short') sub('its restExhaustion is "short".');
  if (f.spellRange !== undefined && !(f.spellRange && ID.test(f.spellRange.spell ?? '') && isInt(f.spellRange.add) && f.spellRange.add > 0 && f.spellRange.add <= 600)) sub('its spellRange is { spell, add }.');
  if (f.repel !== undefined && !(f.repel && ID.test(f.repel.spell ?? '') && isInt(f.repel.feet) && f.repel.feet > 0 && f.repel.feet <= 30)) sub('its repel is { spell, feet }.');
  if (f.forgoAttack !== undefined && !(f.forgoAttack && ID.test(f.forgoAttack.spell ?? ''))) sub('its forgoAttack is { spell }.');
  if (f.invest !== undefined && investProblem(f.invest)) sub(`${investProblem(f.invest)}.`);
  if (f.empowered !== undefined && !(f.empowered && SCHOOLS.includes(f.empowered.school) && ID.test(f.empowered.list ?? '') && ABILITIES.includes(f.empowered.ability))) sub('its empowered is { school, list, ability }.');
  if (f.overchannel !== undefined && !(f.overchannel && ID.test(f.overchannel.list ?? '') && isInt(f.overchannel.maxSlot) && f.overchannel.maxSlot >= 1 && f.overchannel.maxSlot <= 9 && [4, 6, 8, 10, 12].includes(f.overchannel.die))) sub('its overchannel is { list, maxSlot, die }.');
  if (f.fleet !== undefined && !(f.fleet && ID.test(f.fleet.of ?? ''))) sub('its fleet is { of }.');
  if (f.action?.acts !== undefined && !(Array.isArray(f.action.acts) && allOf(['dash', 'disengage', 'dodge'])(f.action.acts))) sub('its action acts lists dash, disengage or dodge.');
  if (f.reroll !== undefined && !(f.reroll && ID.test(f.reroll.cost ?? '') && (f.reroll.add === undefined || (isInt(f.reroll.add) && f.reroll.add >= 0 && f.reroll.add <= 30)) && [undefined, 'save', 'd20', 'spellAttack'].includes(f.reroll.on) && [undefined, 20].includes(f.reroll.set))) sub('its reroll is { cost, add?, on?, set? }.');
  if (f.missed !== undefined) { if (!(f.missed && f.missed.modifier && ['turnStart', 'turnEnd'].includes(f.missed.ends?.on))) sub('its missed is { modifier, ends }.'); else lintModifier(f.missed.modifier, sub); }
  if (f.triggers !== undefined) triggersProblems(f.triggers, FEAT_CLASS, (m) => sub(`its ${m}.`));
  if (f.reaction?.on === 'saveFailed') {
    const r = f.reaction;
    if (!(allOf(CONDITIONS)(r.conditions) && r.conditions.length && isInt(r.range) && r.range > 0 && r.range <= 300)) sub('its saveFailed reaction is { on, conditions, range }.');
  } else if (f.reaction?.on === 'damaged' && (f.reaction.cut !== undefined || f.reaction.effects !== undefined)) {
    const r = f.reaction;
    if (!(f.uses && ((r.cut && isDice(r.cut.dice) && Object.keys(r.cut).length === 1 && Object.keys(r).length === 2) || (Array.isArray(r.effects) && r.effects.length && isInt(r.within) && r.within > 0 && r.within <= 300 && Object.keys(r).length === 3)))) sub('its damaged reaction that spends a use is { on, cut: { dice } } or { on, within, effects }, on a feature with uses.');
  } else if (f.reaction?.on === 'damaged' && f.reaction.resist !== undefined) {
    if (!(f.reaction.resist === true && Object.keys(f.reaction).length === 2)) sub('its damaged reaction that resists is { on, resist: true }.');
  } else if (f.reaction?.on === 'damaged') {
    const r = f.reaction;
    if (!(r.attack === 'melee' && isInt(r.within) && r.within > 0 && r.within <= 30 && Object.keys(r).length === 3)) sub('its damaged reaction is { on, attack: "melee", within }.');
  } else if (f.reaction?.on === 'attacks') {
    if (attacksReactionProblem(f.reaction)) sub('its attacks reaction is { on: "attacks", of: a feature id, attack: "melee" }.');
  } else if (f.reaction?.on === 'rolled') {
    if (rolledReactionProblems(f.reaction).length) sub('its rolled reaction is { on, of, when, within, sees?, dice, cost?, free? }.');
  } else if (f.reaction !== undefined) {
    const r = f.reaction;
    if (!(r && r.on === 'hit' && (r.cut === 'half' || (r.cut && isDice(r.cut.dice) && Object.keys(r.cut).length === 1))
      && Object.keys(r).every((k) => ['on', 'cut', 'seen', 'types'].includes(k)) && (r.seen === undefined || r.seen === true)
      && (r.types === undefined || (allOf(DAMAGE_TYPES)(r.types) && r.types.length)))) sub('its reaction is { on, cut: "half" | { dice }, seen?, types? }.');
  }
  if (findFunction(f)) sub('it is data only.');
}
// extraAttack: the Attack action makes 1 + n attacks (Extra Attack at Fighter 5 is 1, at 11 is 2, at 20 is 3).
const FEATURES = { secondWind: (v) => isInt(v) && v >= 0 && v <= 10, sneak: isDice, extraAttack: (v) => isInt(v) && v >= 1 && v <= 3 };
export function lintRecord(r, { spells = {} } = {}) {
  const bad = [], say = (m) => bad.push(m);
  if (!r || typeof r !== 'object' || Array.isArray(r)) return ['A character is a record.'];
  if (findFunction(r)) return ['A character is data only.'];
  for (const k of Object.keys(r)) if (!RECORD_FIELDS.includes(k)) say(`"${k}" is not something a character record has.`);
  if (r.conditionImmune !== undefined && !(allOf(CONDITIONS)(r.conditionImmune) && r.conditionImmune.length)) say('Its condition immunities are a list of conditions.');
  const within = (v, lo, hi) => isInt(v) && v >= lo && v <= hi;
  const list = (v, ok, max = 40) => Array.isArray(v) && v.length <= max && v.every(ok);
  if (!(isText(r.name) && r.name.length <= 40)) say('It needs a name of up to 40 letters.');
  if (r.cls !== undefined && !(isText(r.cls) && r.cls.length <= 40)) say('Its class is a short piece of text.');
  if (!within(r.level, 1, 20)) say('Its level is 1 to 20.');
  if (r.size !== undefined && !SIZES.includes(r.size)) say(`Its size is one of ${SIZES.join(', ')}.`);
  if (!within(r.ac, 1, 40)) say('Its Armor Class is 1 to 40.');
  if (r.acBase !== undefined && !within(r.acBase, 1, 40)) say('Its base Armor Class (what its armour or its way of working it out gives, before a Shield and bonuses) is 1 to 40.');
  if (!within(r.hp, 1, 999)) say('Its Hit Points are 1 to 999.');
  if (!(within(r.speed, 0, 300) && r.speed % 5 === 0)) say('Its Speed is a multiple of 5 feet.');
  if (r.speeds !== undefined && !(r.speeds && typeof r.speeds === 'object' && Object.entries(r.speeds).every(([m, v]) => MOVE_MODES.includes(m) && m !== 'walk' && within(v, 5, 300) && v % 5 === 0))) say(`Its other speeds are multiples of 5 feet for climb, swim, fly or burrow.`);
  if (r.senses !== undefined && !validSenses(r.senses)) say(`Its senses are feet, in multiples of 5, for ${SENSES.join(', ')}.`);
  if (r.hover !== undefined && typeof r.hover !== 'boolean') say('Hover is true or false.');
  if (!within(r.prof, 2, 9)) say('Its Proficiency Bonus is 2 to 9.');
  if (!(r.abil && typeof r.abil === 'object' && Object.keys(r.abil).length === 6 && ABILITIES.every((a) => within(r.abil[a], 1, 30)))) say('It needs all six ability scores, each 1 to 30.');
  if (r.saveProf !== undefined && !list(r.saveProf, oneOf(ABILITIES))) say('Its saving throw proficiencies are abilities.');
  for (const k of ['skills', 'expertise']) if (r[k] !== undefined && !list(r[k], (x) => Object.hasOwn(SKILLS, x))) say(`Its ${k} must be skills.`);
  if (r.expertise?.some?.((x) => !(r.skills ?? []).includes(x))) say('Expertise needs proficiency in the same skill.');
  if (r.tools !== undefined && !list(r.tools, (x) => typeof x === 'string' && ID.test(x))) say('Its tools are kebab-case ids such as thieves-tools.');
  const ids = new Set();
  if (r.attacks !== undefined && !Array.isArray(r.attacks)) say('Its attacks are a list.');
  for (const a of Array.isArray(r.attacks) ? r.attacks.slice(0, 13) : []) {
    const sub = (m) => say(`Attack "${a?.name ?? a?.id}": ${m}`);
    if (!a || typeof a !== 'object') { say('An attack is a record.'); continue; }
    for (const k of Object.keys(a)) if (!ATTACK_FIELDS.includes(k)) sub(`"${k}" is not something an attack has.`);
    if (!ID.test(a.id ?? '') || ids.has(a.id)) sub('it needs a kebab-case id used once.');
    ids.add(a.id);
    if (!(isText(a.name) && a.name.length <= 40)) sub('it needs a name.');
    if (!['melee', 'ranged'].includes(a.type)) sub('it is melee or ranged.');
    if (!within(a.bonus, -5, 30)) sub('its bonus to hit is a whole number.');
    if (!isDice(a.damage)) sub(`its damage "${a.damage}" is not dice like 1d8+3${diceWhy(a.damage)}.`);
    if (!DAMAGE_TYPES.includes(a.dtype)) sub(`unknown damage type "${a.dtype}".`);
    if (a.type === 'melee' && !(within(a.reach, 5, 30) && a.reach % 5 === 0)) sub('a melee attack needs a reach in feet.');
    if (a.type === 'ranged' && !(Array.isArray(a.range) && a.range.length === 2 && a.range.every((n) => within(n, 5, 2000)) && a.range[0] <= a.range[1])) sub('a ranged attack needs a range of [normal, long] in feet.');
    if (a.finesse !== undefined && typeof a.finesse !== 'boolean') sub('finesse is true or false.');
    if (a.untrained !== undefined && a.untrained !== true) sub('untrained is true or left out.');
    if (a.trained !== undefined && a.trained !== true) sub('trained is true or left out.');
    if (a.magic !== undefined && a.magic !== true) sub('magic is true or left out.');
    if (a.off !== undefined && !(isText(a.off) && a.off.length <= 240)) sub('off says why it can\'t be made now.');
    if (a.plus !== undefined && !within(a.plus, 0, 3)) sub('plus is a magic bonus from 0 to 3.');
    if (a.die !== undefined && !isDice(a.die)) sub(`die is the dice its damage rolls${diceWhy(a.die)}.`);
    if (a.abil !== undefined && !['str', 'dex'].includes(a.abil)) sub('it uses Strength or Dexterity.');
    if (a.dc !== undefined && !['unarmed-strike', 'unarmed-strike-bonus'].includes(a.id)) sub('only an Unarmed Strike has a save DC.');
    else if (a.dc !== undefined && !within(a.dc, 1, 40)) sub('its save DC is a whole number from 1 to 40.');
    if (a.weapon !== undefined && !ID.test(a.weapon)) sub('its weapon is an id.');
    if (a.time !== undefined && a.time !== 'bonus') sub('its time is "bonus" or left out.');
  }
  if ((r.attacks?.length ?? 0) - (r.attacks?.some((a) => a?.id === 'unarmed-strike') ? 1 : 0) > 12) say('Twelve attacks at most.');   // the Unarmed Strike every built character has (#440) is not counted
  if (r.castAbil !== undefined && !ABILITIES.includes(r.castAbil)) say('Its spellcasting ability is an ability.');
  if (r.spells !== undefined && !list(r.spells, (x) => typeof x === 'string' && Object.hasOwn(spells, x), 400)) say('It knows a spell that is not in the game.');
  if (r.spells?.length && !r.castAbil) say('A character with spells needs a spellcasting ability.');
  if (r.slots !== undefined && !(r.slots && typeof r.slots === 'object' && Object.entries(r.slots).every(([l, n]) => within(+l, 1, 9) && within(n, 0, 9)))) say('Its spell slots are a number for each level 1 to 9.');
  if (r.features !== undefined && !(r.features && typeof r.features === 'object' && Object.entries(r.features).every(([k, v]) => Object.hasOwn(FEATURES, k) && FEATURES[k](v)))) say(`Its features can be: ${Object.keys(FEATURES).join(', ')}.`);
  if (r.gear !== undefined && !list(r.gear, (x) => typeof x === 'string' && x.length > 0 && x.length <= 60, 60)) say('Its gear is a list of short names.');
  for (const k of ['resist', 'vuln', 'immune']) if (r[k] !== undefined && !list(r[k], oneOf(DAMAGE_TYPES))) say(`${k} must be damage types.`);
  if (r.feats !== undefined) {
    if (!Array.isArray(r.feats) || r.feats.length > 60) say('Its features are a list.');
    else { const seen = new Set(); for (const f of r.feats) { lintFeat(f, say); if (seen.has(f?.id)) say(`Feature ${f?.name} is listed twice.`); seen.add(f?.id); } }
    const pools = new Set((Array.isArray(r.feats) ? r.feats : []).filter((f) => f?.uses).map((f) => f.id));
    for (const f of Array.isArray(r.feats) ? r.feats : []) if (f?.action?.cost?.resource !== undefined && !pools.has(f.action.cost.resource)) say(`Feature ${f.name} costs "${f.action.cost.resource}", which it does not have.`);
    for (const f of Array.isArray(r.feats) ? r.feats : []) for (const m of Array.isArray(f?.action?.modes) ? f.action.modes : []) if (m?.cost?.resource !== undefined && !pools.has(m.cost.resource)) say(`Feature ${f.name}: its mode ${m.id} costs "${m.cost.resource}", which it does not have.`);
  }
  if (r.hitDie !== undefined && ![6, 8, 10, 12].includes(r.hitDie)) say('Its Hit Die is d6, d8, d10 or d12.');
  if (r.classes !== undefined && !(Array.isArray(r.classes) && r.classes.length >= 2 && r.classes.length <= 12 && r.classes.every((c) => c && ID.test(c.id ?? '') && within(c.level, 1, 19) && (c.subclass === undefined || ID.test(c.subclass)))
    && r.classes.reduce((n, c) => n + c.level, 0) === r.level)) say('Its classes are a list of { id, level, subclass? } whose levels add up to its level.');
  if (r.hitDice !== undefined && !(r.hitDice && typeof r.hitDice === 'object' && Object.entries(r.hitDice).every(([d, n]) => ['6', '8', '10', '12'].includes(d) && within(n, 1, 20))
    && Object.values(r.hitDice).reduce((a, b) => a + b, 0) === r.level)) say('Its Hit Dice are a count for each size, d6 to d12, adding up to its level.');
  if (r.spellAbil !== undefined && !(r.spellAbil && typeof r.spellAbil === 'object' && Object.entries(r.spellAbil).every(([id, a]) => (r.spells ?? []).includes(id) && ABILITIES.includes(a)))) say('Its spells\' abilities name spells it has and abilities.');
  if (r.armour !== undefined && !['none', 'light', 'medium', 'heavy'].includes(r.armour)) say('What it wears is none, light, medium or heavy armour.');
  for (const k of ['shield', 'pact']) if (r[k] !== undefined && r[k] !== true) say(`${k} is true or left out.`);
  if (r.untrained !== undefined && !(Array.isArray(r.untrained) && r.untrained.length >= 1 && r.untrained.length <= 2 && r.untrained.every((x) => isText(x) && x.length <= 60))) say('What it wears without training is a list of one or two short names.');
  if (r.critOn !== undefined && !within(r.critOn, 15, 19)) say('Its Critical Hit range starts at 15 to 19.');
  if (r.bonusActs !== undefined && !(Array.isArray(r.bonusActs) && r.bonusActs.every((x) => BONUS_ACTS.includes(x)))) say(`Its Bonus Action options are ${BONUS_ACTS.join(', ')}.`);
  if (r.type !== undefined && !(CREATURE_TYPES.includes(r.type) && r.type !== 'humanoid')) say(`Its creature type is one of ${CREATURE_TYPES.filter((t) => t !== 'humanoid').join(', ')}, or left out for a Humanoid.`);
  if (r.look !== undefined && !(r.look && Object.keys(r.look).every((k) => k === 'color') && /^#[0-9a-fA-F]{6}$/.test(r.look.color ?? ''))) say('Its look is a colour like #c8553d.');
  return bad;
}

// How much of each kind is entered, at which tier, and how much is still unchecked against the SRD.
export function coverage(kinds) {
  const out = {};
  for (const [kind, list] of Object.entries(kinds)) {
    out[kind] = { total: list.length, auto: 0, assist: 0, manual: 0, unchecked: 0 };
    for (const e of list) {
      if (TIERS.includes(e.tier)) out[kind][e.tier]++;
      else if (kind === 'conditions') out[kind][e.also ? 'assist' : 'auto']++;      // a condition with a leftover is partly applied
      if (e.checked !== true) out[kind].unchecked++;
    }
  }
  return out;
}

// How many of each class's features (its subclass's included) work fully, partly, or are text for
// the DM. A feature with options counts as its own tier.
export function featureCoverage(classes) {
  const out = {};
  for (const c of classes) {
    const row = out[c.id] = { auto: 0, assist: 0, manual: 0, unchecked: 0, total: 0 };
    for (const f of [...c.features, ...(c.subclass?.features ?? [])]) { row[f.tier]++; row.total++; if (f.checked !== true) row.unchecked++; }
  }
  return out;
}

// ---------- homebrew: the budget, strict mode and lintEntry (docs/specs/homebrew.md, Decisions 1, 2 and 6; task B1) ----------
// A homebrew pack is untrusted input. `budget(doc)` runs first: one walk with its own stack (no recursion), which stops
// at the first container nested too deep and at the most bytes a pack may have, so a hostile document is refused in
// time bounded by the limits, whatever its size or shape. Only a document within the budget is linted, strictly:
// every object has a closed list of keys, ids carry the pack's prefix, nothing claims to be checked against a rulebook.

// The kinds a homebrew pack may hold (Decision 1), in the order a pack lists them.
// `subclasses`: a subclass of an SRD class (docs/specs/homebrew-subclasses.md, Decision 1, stage B1).
// `species`: a species in the shape of the SRD's (docs/specs/species.md, Decision 5, stage SP7).
export const HOMEBREW_ENTRY_KINDS = ['spells', 'monsters', 'items', 'feats', 'objects', 'weapons', 'armour', 'subclasses', 'species'];
// The owner's limits (Decision 2; confirmed in #380). `packs` is per table, the rest per pack.
export const HOMEBREW_LIMITS = Object.freeze({
  packs: 4,                 // packs on one table
  packBytes: 256 * 1024,    // the pack document, as JSON (UTF-8 bytes)
  entries: 200,             // entries in one pack, all kinds together
  entryBytes: 8 * 1024,     // one entry, as JSON
  subclassBytes: 16 * 1024, // one subclass, as JSON: it holds up to 12 features (the largest SRD subclass is under 4 KB; homebrew-subclasses.md, question 2)
  speciesBytes: 16 * 1024,  // one species, as JSON: a lineage of up to 12 options, each with its own features (the largest SRD species, the Dragonborn, is over 8 KB; species.md, question Q9)
  text: 1500,               // letters of a `text` (and of a manual step's text)
  name: 60,                 // letters of a `name`
  string: 200,              // letters of any other string, keys included
  steps: 40,                // effect steps in one entry, nested ones included
  stepDepth: 6,             // lists of steps inside steps (`onHit` inside `onFail` ...), the entry's own list being 1
  depth: 16,                // objects and lists inside each other, the document being 1
});
const BAD_KEYS = ['__proto__', 'constructor', 'prototype'];
const TEXT_KEYS = ['text', 'manual', 'dmNotes'];
const NEWLINE_KEYS = ['text', 'dmNotes'];       // the only places a line break may be
const STEP_LISTS = ['effects', ...BRANCHES, 'onFails'];
// Characters no name, id or text may hold (by Unicode property: Cc, Cf, Zs, Zl, Zp, Co, Cn and lone surrogates, a few invisible
// letters and marks; the only blank allowed is U+0020, and the line break in `text` and `dmNotes`): control characters (C0, DEL, C1; a line break only in `text` and `dmNotes`), the
// soft hyphen, bidirectional controls (U+061C, U+200E/F, U+202A-E, U+2066-9), zero-width characters (U+200B-D, U+2060-4, U+FEFF,
// U+180E), line and paragraph separators, other invisible format characters, tag characters (U+E0000-E007F) and a lone
// surrogate. Written with escapes so the source shows what is refused.
const CONTROL = /(?! )[\p{Cc}\p{Cf}\p{Zs}\p{Zl}\p{Zp}\p{Co}\p{Cn}\p{Cs}\u034f\ufffc\u17b4\u17b5\u115f\u1160\u3164\uffa0\u2800\u180b-\u180d\ufe00-\ufe0f\u{e0100}-\u{e01ef}]/u;
const CONTROL_NL = /(?![ \n])[\p{Cc}\p{Cf}\p{Zs}\p{Zl}\p{Zp}\p{Co}\p{Cn}\p{Cs}\u034f\ufffc\u17b4\u17b5\u115f\u1160\u3164\uffa0\u2800\u180b-\u180d\ufe00-\ufe0f\u{e0100}-\u{e01ef}]/u;
// A name is Latin-script only for now: letters (A-Z, the accented letters of Latin-1, Latin Extended-A and the Latin
// Extended Additional block), digits, single spaces inside it and ' - , . ( ) & : ! ? / + and the typographic apostrophe (the SRD's own names use + and U+2019). No combining mark survives NFC.
const NAME_OK = /^[A-Za-z0-9\u00c0-\u00d6\u00d8-\u00f6\u00f8-\u00ff\u0100-\u017f\u1e00-\u1eff'\u2019+\-,.()&:!?/]+(?: [A-Za-z0-9\u00c0-\u00d6\u00d8-\u00f6\u00f8-\u00ff\u0100-\u017f\u1e00-\u1eff'\u2019+\-,.()&:!?/]+)*$/;
export const nameProblem = (s) => (NAME_OK.test(s.normalize('NFC')) ? null : 'a name holds only Latin letters (with accents), digits, single spaces and the marks \' \u2019 + - , . ( ) & : ! ? /');
const badChar = (s, key) => (NEWLINE_KEYS.includes(key) ? CONTROL_NL : CONTROL).test(s);
const letters = (s) => { let n = 0; for (let i = 0; i < s.length; i++) { const c = s.charCodeAt(i); if (c < 0xdc00 || c > 0xdfff || i === 0 || s.charCodeAt(i - 1) < 0xd800 || s.charCodeAt(i - 1) > 0xdbff) n++; } return n; };
// UTF-8 bytes of a string as JSON writes it (quotes and escapes included).
function jsonBytes(s) {
  const j = JSON.stringify(s);
  let n = 0;
  for (let i = 0; i < j.length; i++) {
    const c = j.charCodeAt(i);
    if (c < 0x80) n += 1; else if (c < 0x800) n += 2;
    else if (c >= 0xd800 && c <= 0xdbff && i + 1 < j.length && j.charCodeAt(i + 1) >= 0xdc00 && j.charCodeAt(i + 1) <= 0xdfff) { n += 4; i++; } else n += 3;
  }
  return n;
}
const plainObject = (x) => { const p = Object.getPrototypeOf(x); return p === Object.prototype || p === null; };
const shortId = (e) => (e && typeof e === 'object' && typeof e.id === 'string' ? (e.id.length > 80 ? `${e.id.slice(0, 80)}...` : e.id) : '?');
const thousands = (n) => String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
const at = (path) => (path ? ` at ${path}` : '');

// Walks one value with an explicit stack. `level` is the nesting of the value's container (the pack document is 1,
// an entry is 3). Says what is over a limit; returns the JSON bytes counted (it stops counting past `room`).
function scan(root, level, limits, say, room, base = '') {
  let bytes = 0, steps = 0, over = false;
  const stack = [[root, level, base, 0, base || null]];
  while (stack.length && !over) {
    const [v, lv, path, sd, key] = stack.pop();
    if (v === undefined) { bytes += 4; continue; }                       // in a list JSON writes null; an object's is skipped below
    if (v === null || typeof v === 'boolean') { bytes += v ? 4 : v === null ? 4 : 5; continue; }
    if (typeof v === 'number') {
      if (!Number.isFinite(v)) { say(`a number${at(path)} is not one JSON can hold`); continue; }
      bytes += String(v).length; continue;
    }
    if (typeof v === 'string') {
      bytes += jsonBytes(v);
      const n = letters(v), most = TEXT_KEYS.includes(key) ? limits.text : key === 'name' ? limits.name : limits.string;
      if (n > most) say(`${key === 'name' ? 'the name' : TEXT_KEYS.includes(key) ? 'the text' : 'a piece of text'}${at(path)} is ${thousands(n)} letters long; the most is ${thousands(most)}`);
      if (key === 'name' && !badChar(v, key)) { const np = nameProblem(v); if (np) say(`the name${at(path)} is not allowed: ${np}`); }
      if (badChar(v, key)) say(`the text${at(path)} has a control character, or an invisible or direction-changing one (or a line break outside \`text\`); text is plain text`);
      continue;
    }
    if (typeof v !== 'object') { say(`${typeof v === 'function' ? 'a function' : `a ${typeof v}`}${at(path)} is not data; content is data only`); continue; }
    if (!Array.isArray(v) && !plainObject(v)) { say(`something${at(path)} is not plain data (only objects, lists, text, numbers, true, false and null)`); continue; }
    if (lv > limits.depth) { say(`it nests deeper than ${limits.depth} levels${at(path)}`); continue; }
    if (Array.isArray(v)) {
      // A list is measured before it is walked: each element takes at least two bytes of JSON, so a length the room cannot
      // hold is refused at once (an in-memory array can be `new Array(1e9)`), and a list with gaps is not data.
      if (bytes + 2 * v.length > room + 2) { bytes = room + 1; over = true; continue; }          // the caller says the bytes are over
      if (Object.keys(v).length !== v.length) { say(`a list${at(path)} has gaps in it; a list is a run of values`); continue; }
      const list = STEP_LISTS.includes(key), d = list ? sd + 1 : sd;
      if (list && d > limits.stepDepth) { say(`its steps nest deeper than ${limits.stepDepth} levels${at(path)}`); continue; }
      if (list) steps += v.length;
      bytes += 2 + Math.max(0, v.length - 1);
      for (let i = v.length - 1; i >= 0; i--) stack.push([v[i], lv + 1, `${path}[${i}]`, d, list ? null : key]);
    } else {
      const keys = Object.keys(v).filter((k) => v[k] !== undefined);
      bytes += 2 + Math.max(0, keys.length - 1);
      for (let i = keys.length - 1; i >= 0; i--) {
        const k = keys[i], p = path ? `${path}.${k}` : k;
        bytes += jsonBytes(k) + 1;
        if (BAD_KEYS.includes(k)) { say(`it has a key "${k}"${at(path)}, which no content may have`); continue; }
        if (letters(k) > limits.string) say(`a key${at(path)} is ${thousands(letters(k))} letters long; the most is ${thousands(limits.string)}`);
        if (CONTROL.test(k)) say(`a key${at(path)} has a character that cannot be shown or that hides what it says`);
        stack.push([v[k], lv + 1, p, sd, k]);
      }
    }
    if (bytes > room) over = true;
  }
  return { bytes, steps, over };
}

// The most bytes one entry of a kind may be: a subclass holds many features, so it has twice the room of the others.
const entryBytesOf = (kind, L) => (kind === 'subclasses' ? L.subclassBytes : kind === 'species' ? L.speciesBytes : L.entryBytes);
// A species' lineage holds its features three containers deeper than a subclass holds its own (`lineage`, `options`, the option), so a feature there may nest as deep as
// a subclass's does: the SRD's own Dragonborn (a Breath Weapon with two modes, a save and dice by level, in each ancestry) reaches 17.
const SPECIES_DEPTH = 3;
// And its steps are counted over every lineage option's features, of which a sheet plays one: twice the room, as its bytes have (the Dragonborn's ten Breath Weapons hold 41).
const limitsOf = (kind, L) => (kind === 'species' ? { ...L, depth: L.depth + SPECIES_DEPTH, steps: L.steps * 2 } : L);
// The budget of one homebrew pack document (a parsed object). Returns plain sentences, [] when it is within every limit.
export function budget(doc, limits = HOMEBREW_LIMITS) {
  const L = { ...HOMEBREW_LIMITS, ...limits }, problems = [], MOST = 20;
  const push = (m) => { if (problems.length < MOST) problems.push(m); };
  if (!doc || typeof doc !== 'object' || Array.isArray(doc) || !plainObject(doc)) return ['pack: is not a pack document'];
  const keys = Object.keys(doc).filter((k) => doc[k] !== undefined);
  let bytes = 2 + Math.max(0, keys.length - 1), entries = 0, stop = false;
  for (const k of keys) {
    bytes += jsonBytes(k) + 1;
    if (BAD_KEYS.includes(k)) { push(`pack: it has a key "${k}", which no content may have`); continue; }
    const v = doc[k];
    if (!Array.isArray(v)) {
      const r = scan(v, 2, L, (m) => push(`pack: ${m}`), L.packBytes - bytes, k);
      bytes += r.bytes;
      if (r.over) { stop = true; break; }
      continue;
    }
    if (letters(k) > L.string) { push(`pack: a key is ${thousands(letters(k))} letters long; the most is ${thousands(L.string)}`); continue; }
    entries += v.length;
    if (entries > L.entries) { push(`pack: it has more than ${thousands(L.entries)} entries; the most a pack may have is ${thousands(L.entries)}`); stop = true; break; }
    bytes += 2 + Math.max(0, v.length - 1);
    for (const e of v) {
      const label = `${k}/${shortId(e)}`;
      const most = entryBytesOf(k, L);
      const r = scan(e, 3, limitsOf(k, L), (m) => push(`${label}: ${m}`), Math.min(L.packBytes - bytes, most));
      bytes += r.bytes;
      if (r.bytes > most) push(`${label}: it is over ${thousands(most)} bytes as JSON; the most for one entry is ${thousands(most)}`);
      if (r.steps > limitsOf(k, L).steps) push(`${label}: it has ${r.steps} effect steps; the most for one entry is ${limitsOf(k, L).steps}`);
      if (bytes > L.packBytes) { stop = true; break; }
    }
    if (stop) break;
  }
  if (bytes > L.packBytes) push(`pack: it is over ${thousands(L.packBytes)} bytes as JSON; the most for a pack is ${thousands(L.packBytes)}`);
  return problems;
}
// The budget of one entry alone (lintEntry), measured as it would be inside a pack (an entry is nested at level 3).
export function budgetEntry(kind, entry, limits = HOMEBREW_LIMITS) {
  const L = { ...HOMEBREW_LIMITS, ...limits }, problems = [], label = `${kind}/${shortId(entry)}`;
  const most = entryBytesOf(kind, L);
  const r = scan(entry, 3, limitsOf(kind, L), (m) => { if (problems.length < 20) problems.push(`${label}: ${m}`); }, most);
  if (r.bytes > most) problems.push(`${label}: it is over ${thousands(most)} bytes as JSON; the most for one entry is ${thousands(most)}`);
  if (r.steps > limitsOf(kind, L).steps) problems.push(`${label}: it has ${r.steps} effect steps; the most for one entry is ${limitsOf(kind, L).steps}`);
  return problems;
}
// How many packs a table may have: `packs` is the table's list after the change.
export function budgetTable(packs, limits = HOMEBREW_LIMITS) {
  const most = { ...HOMEBREW_LIMITS, ...limits }.packs, n = Array.isArray(packs) ? packs.length : NaN;
  if (!Number.isInteger(n)) return ['table: packs must be a list'];
  return n > most ? [`table: a table may have ${most} homebrew packs; this would make ${n}`] : [];
}

// ---------- strict mode: the closed key lists ----------
// Every key an object of each shape may have. Written from the linter above and from what the engine reads; a test
// holds every SRD entry of the seven kinds to them (so they are never stricter than the vocabulary), and docs/specs
// homebrew.md, Decision 6, has shapes.js derive them in B2. A shape of `null` keys has its keys checked by the
// linter already (a map of skills, of states, of levels); its values are walked for the shapes below.
const STEP_KEYS = {
  attack: ['kind', 'bonus', 'advantageIf', 'leap', 'onHit', 'onMiss'], save: ['dc', 'around', 'half', 'advantageIf', 'succeedIf', 'types', 'sleep', 'onFail', 'onSuccess'], damage: ['type', 'times', 'onZero', 'onKill', 'withHit', 'explode'],
  heal: ['addMod', 'atLeast', 'rest'], tempHp: ['addMod', 'atLeast'], condition: ['ends', ...HOLD_KEYS, 'whileIn', 'cureSave', 'whileCond', 'dominate', 'noActions', 'noStand'], modifier: ['ends', 'to', 'whileCond', 'allies'], confuse: ['ends'], move: ['dir', 'largest', 'reaction'], fall: [], set: ['of', 'from'],
  reveal: [], resource: [], counter: [], teleport: ['see', 'blocked', 'familiarity', 'bring', 'node'], cure: [], kill: [], remains: [], endConcentration: [], maxHp: [], abilityDrop: [], imbue: [], weaponAttack: [], nextHit: [], grant: [], stabilize: [], resize: [], polymorph: ['cr', 'types', 'not', 'size', 'keep', 'early'], meld: [], banish: ['home', 'forever'], light: ['replaces', 'object', 'anyObject', 'ends', 'to'], dispel: ['dc', 'zones'], revive: ['within', 'unit'], eachTurn: ['atZero', 'whileCond', 'allies'], afterEnd: [], extraAction: [], bonusAct: [], endSpell: [], release: [], arm: [], endSpell: [], command: [], ward: [], sense: ['feet'], cut: [], water: [], overgrow: [], objects: [], wall: [], upfall: [], levitate: [],
  summon: SUMMON_STEP_KEYS.filter((k) => k !== 'summon'), manual: ['named'], glyph: [], portal: [], noCast: [], lights: [],
};
// Why a key a reader might expect is not one (the sentence follows "is not something ... has").
const NOT_HERE = {
  'subclasses.casting': 'a subclass cannot give its class spellcasting (spell slots need a spellcasting table the class entry does not have)',
  'subclasses.subclass': 'a subclass is of an SRD class, and has no subclass of its own',
  'feature.feat': 'a subclass has no feat slot (a feat of the player\'s choice is a class feature)',
  'feature.casting': 'a subclass cannot give its class spellcasting',
  'species.languages': 'the engine keeps no languages',
  'species.abilities': 'in SRD 5.2 a background raises ability scores, not a species; `ability` lists the abilities its spells may use',
  'species.size': 'a species lists the sizes a sheet may pick from: `sizes`',
  'speciesOption.feat': 'an option of a species feature is not a feat',
};
const AMOUNT_KEYS = ['perLevel', 'column', 'mod', 'min', 'die', 'byLevel', 'prof'];
const SHAPES = {
  spells: { what: 'a spell', keys: ['id', 'name', 'source', 'level', 'school', 'classes', 'time', 'range', 'components', 'duration', 'concentration', 'ritual', 'target', 'effects', 'higher', 'tier', 'checked', 'text', 'kinds', 'roll', 'choice', 'costly', 'terrain', 'zone', 'reaction', 'hit', 'again', 'pry', 'material'] },
  monsters: { what: 'a monster', keys: ['id', 'name', 'source', 'size', 'type', 'cr', 'xp', 'pb', 'ac', 'hp', 'speed', 'senses', 'abilities', 'initiative', 'languages', 'skills', 'resist', 'vulnerable', 'immune', 'conditionImmune', 'saves', 'hover', 'mount', 'traits', 'actions', 'legendary', 'tier', 'checked', 'text'] },
  items: { what: 'an item', keys: ['id', 'name', 'category', 'rarity', 'attune', 'wear', 'base', 'bonus', 'damageType', 'properties', 'trained', 'mithral', 'grants', 'variant', 'charges', 'activate', 'tier', 'source', 'checked', 'text'] },
  feats: { what: 'a feat', keys: ['id', 'name', 'category', 'prerequisite', 'repeatable', 'tier', 'source', 'checked', 'text', 'increase', 'proficiencies', 'spellPick', 'grants'] },
  objects: { what: 'an object', keys: ['id', 'name', 'kind', 'source', 'tier', 'checked', 'text', 'states', 'initial', 'use', 'triggers', 'find', 'dc', 'connects', 'magic', 'hp', 'breaks', 'size', 'loose', 'reset', 'carries', 'deck', 'floats'] },
  weapons: { what: 'a weapon', keys: ['id', 'name', 'category', 'kind', 'damage', 'type', 'properties', 'mastery', 'range', 'versatile', 'ammo', 'twoHandedUnlessMounted', 'weight', 'cost', 'source', 'checked'] },
  armour: { what: 'armour', keys: ['id', 'name', 'category', 'ac', 'dex', 'stealth', 'strength', 'weight', 'cost', 'source', 'checked'] },
  // A subclass of an SRD class (docs/specs/homebrew-subclasses.md, Decision 2): what an SRD class's `subclass` holds, with the class it belongs to.
  subclasses: { what: 'a subclass', keys: ['id', 'name', 'class', 'source', 'checked', 'text', 'spells', 'features', 'dmNotes'] },
  feature: { what: 'a subclass feature', keys: ['id', 'name', 'level', 'tier', 'checked', 'text', 'uses', 'grants', 'options', 'pick', 'dmNotes'] },
  option: { what: 'an option of a subclass feature', keys: ['id', 'name', 'text', 'tier', 'grants', 'requires', 'uses', 'feat'] },
  // A species (docs/specs/species.md, Decisions 1 and 5): its features are class features, and its lineage's options hold features of their own.
  species: { what: 'a species', keys: SPECIES_KEYS },
  lineage: { what: 'a lineage', keys: LINEAGE_KEYS },
  lineageOption: { what: 'a lineage option', keys: LINEAGE_OPTION_KEYS },
  speciesFeature: { what: 'a species feature', keys: ['id', 'name', 'level', 'tier', 'checked', 'text', 'uses', 'grants', 'options', 'pick', 'feat', 'dmNotes'] },
  innate: { what: 'innate spells', keys: ['spells', 'pick', 'ability'] },
  innatePick: { what: 'a pick of innate spells', keys: ['list', 'level', 'n'] },
  speciesOption: { what: 'an option of a species feature', keys: ['id', 'name', 'text', 'tier', 'grants', 'requires', 'uses'] },
  featureUses: { what: 'a feature\'s uses', keys: ['max', 'recharge', 'short'] },
  requires: { what: 'what an option requires', keys: ['level', 'option', 'spell'] },
  spellMap: { what: 'spells by class level', keys: null },
  hitRider: { what: 'a hit rider', keys: ['with'] },
  target: { what: 'a target', keys: ['self', 'creature', 'area', 'near', 'object', 'wall'] },
  area: { what: 'an area', keys: ['shape', 'size', 'range', 'width', 'height', 'exceptCaster', 'types', 'choose', 'count', 'placed', 'space', 'path', 'ring'] },
  ring: { what: 'the ring a wall may be', keys: ['size', 'height'] },
  creature: { what: 'a creature target', keys: ['count', 'repeat', 'within', 'reach', 'range', 'types', 'dead', 'held', 'see'] },
  modifier: { what: 'a modifier', keys: ['on', 'op', 'value', 'types', 'scope', 'against', 'uses', 'once', 'onFail', 'after', 'cost', 'except', 'stack', 'spell', 'from', 'magic', 'when', 'atLeast', 'fades', 'inZone', 'opposite', 'within', 'hover', 'unsensed'] },
  value: { what: 'a modifier value', keys: [...AMOUNT_KEYS, 'rolled', 'base', 'ability', 'speed'] },
  scope: { what: 'a scope', keys: ['skill', 'ability', 'condition', 'tool', 'sense', 'surface', 'find', 'sleep'] },
  ends: { what: 'an ending', keys: ['on', 'after', 'of', 'by', 'save', 'at', 'dc', 'orDamaged', 'keeps', 'whole', 'damaged', 'tally', 'onFails', 'stays', 'shake', 'second'] },
  again: { what: 'a spell\'s later action', keys: ['time', 'aim', 'open', 'move', 'moves', 'turn', 'shift', 'direct', 'unsaved', 'bolts', 'target', 'range', 'effects', 'higher', 'ends', 'other', 'lights'] },
  other: { what: 'a spell\'s second later action', keys: ['target', 'range', 'effects', 'higher'] },
  higher: { what: 'casting higher', keys: ['level', 'targets', 'slot', 'range', 'duration'] },
  slot: { what: 'casting with a higher slot', keys: ['damage', 'heal', 'tempHp', 'times', 'targets', 'value', 'hours', 'size', 'allDamage'] },
  choice: { what: 'a choice', keys: ['of', 'from'] },
  zone: { what: 'a zone', keys: ['on', 'once', 'atCast', 'spare', 'budget', 'effects', 'move', 'seen', 'foes', 'hold', 'with', 'beside', 'ward', 'caster', 'still', 'drift', 'wane', 'phases', 'anchor', 'touch', 'light', 'side', 'wind', 'lights', 'fissures'] },
  phase: { what: 'a phase of a zone', keys: ['from', 'to', 'effects', 'bolts', 'terrain', 'manual'] },
  bolts: { what: 'the bolts a phase lets the caster call', keys: ['count', 'effects'] },
  drift: { what: 'how a zone drifts', keys: ['feet', 'choose', 'carry'] },
  wane: { what: 'how a wall wanes', keys: ['height', 'dice'] },
  beside: { what: 'what a zone gives its caster beside it', keys: ['feet', 'modifier'] },
  terrain: { what: 'terrain', keys: ['difficult', 'obscured', 'gas', 'noRanged', 'lasts', 'silence', 'light', 'bright', 'dark', 'globe', 'shell', 'size', 'cost', 'toward', 'disperses', 'onObject'] },
  reaction: { what: 'a reaction', keys: ['on', 'blocks', 'of', 'ac', 'attack', 'manual'] },
  material: { what: 'a spell\'s material', keys: MATERIAL_KEYS },
  bond: { what: 'a summon bond', keys: SUMMON_BOND_KEYS },
  count: { what: 'a summon count', keys: ['slot', 'base', 'above'] },
  over: { what: 'what a summon replaces', keys: ['speed'] },
  forms: { what: 'summon forms', keys: ['type', 'cr'] },
  legendary: { what: 'a legendary block', keys: LEGENDARY_KEYS },
  legendaryActions: { what: 'legendary actions', keys: ['uses', 'options'] },
  legendaryOption: { what: 'a legendary action', keys: LEGENDARY_OPTION_KEYS },
  legendaryMove: { what: 'a legendary move', keys: LEGENDARY_MOVE_KEYS },
  legendaryResistance: { what: 'Legendary Resistance', keys: ['day'] },
  legendaryLair: { what: 'the lair numbers', keys: ['uses', 'resistance', 'xp'] },
  trait: { what: 'a trait', keys: ['id', 'name', 'text', 'modifiers', 'reaction', 'dragFree', 'flyby', 'cast'] },
  monsterCast: { what: 'a monster\'s spellcasting', keys: MONSTER_CAST_KEYS },
  monsterCastGroup: { what: 'a group of a monster\'s spells', keys: MONSTER_CAST_GROUP_KEYS },
  action: { what: 'an action', keys: ['id', 'name', 'text', 'time', 'target', 'effects', 'uses', 'recharge', 'multiattack'] },
  uses: { what: 'uses', keys: ['per', 'n'] },
  attackEntry: { what: 'a multiattack entry', keys: ['action', 'times'] },
  orList: { what: 'a multiattack', keys: ['or'] },
  abilities: { what: 'ability scores', keys: ABILITIES },
  state: { what: 'a state', keys: ['name', 'blocks', 'hidden', 'light'] },
  light: { what: 'light', keys: ['bright', 'dim'] },
  objectDc: { what: 'DCs', keys: ['save', 'find'] },
  find: { what: '`find`', keys: ['to', 'action', 'skill', 'feet', 'note', 'then'] },
  findThen: { what: '`find.then`', keys: ['to', 'action', 'skill', 'feet', 'dc', 'note'] },
  trigger: { what: 'a trigger', keys: ['on', 'from', 'to', 'feet', 'who', 'area', 'cone', 'calm', 'effects'] },
  reset: { what: '`reset`', keys: ['from', 'to', 'times'] },
  use: { what: 'a use', keys: ['id', 'name', 'from', 'to', 'time', 'key', 'check', 'cost', 'effects', 'onFail', 'tells'] },
  useFail: { what: 'what a failed check does', keys: ['to', 'effects'] },
  useCost: { what: 'an item cost', keys: ['item', 'bundle'] },
  check: { what: 'a check', keys: ['ability', 'skill', 'tool', 'dc'] },
  activate: { what: 'an item use', keys: ['name', 'time', 'cost', 'consumed', 'spell', 'level', 'upTo', 'self', 'dc', 'effects', 'hit', 'duration', 'switch'] },
  switch: { what: 'a switch', keys: ['on', 'off', 'why', 'light'] },
  itemHit: { what: 'an item hit', keys: ['with', 'melee'] },
  nextHit: { what: 'a nextHit step', keys: ['effects'] },
  attune: { what: 'attunement', keys: ['by', 'spellcaster'] },
  arm: { what: 'an arm step', keys: ['damage', 'type', 'addMod', 'time', 'range'] },
  water: { what: 'a water step', keys: ['mode', 'by', 'size'] },
  wall: { what: 'a wall step', keys: ['panels'] },
  bring: { what: 'a `bring`', keys: ['count', 'within', 'size'] },
  glyph: { what: 'a glyph step', keys: [] },
  portal: { what: 'a portal step', keys: [] },
  grant: { what: 'a grant step', keys: ['item', 'count'] },
  lights: { what: 'a lights step', keys: ['count', 'dim', 'apart'] },
  weaponAttack: { what: 'a weaponAttack step', keys: ['abil', 'types', 'extra'] },
  imbue: { what: 'an imbue step', keys: ['weapons', 'melee', 'nonmagical', 'abil', 'die', 'plus', 'attackAdd', 'types', 'extra', 'extraType', 'uses', 'per'] },
  base: { what: 'a base item', keys: ['weapon', 'armour'] },
  charges: { what: 'charges', keys: ['max', 'regain'] },
  prerequisite: { what: 'a prerequisite', keys: ['level', 'abilities', 'feature'] },
  anyAbility: { what: 'an ability prerequisite', keys: ['any', 'min'] },
  increase: { what: 'an ability increase', keys: ['from', 'points', 'max'] },
  proficiencies: { what: 'proficiencies', keys: ['n'] },
  spellPick: { what: 'a spell pick', keys: ['lists', 'abilities', 'cantrips', 'level1'] },
  grants: { what: 'grants', keys: GRANTS },
  freeCast: { what: 'a freeCast', keys: ['list', 'maxLevel', 'spells', ...FREE_CAST_FLAGS, 'time', ...Object.keys(FREE_CAST_LISTS), 'cost', 'components', 'level'] },
  freeCastCost: { what: 'a freeCast cost', keys: ['slot', 'uses'] },
  aura: { what: 'an aura', keys: ['range', 'modifiers', 'immune'] },
  formOf: { what: 'a form grant', keys: FORM_OF_KEYS },
  triggers: { what: 'a trigger list', keys: TRIGGER_KEYS },
  attackTrigger: { what: 'the trigger on taking the Attack action', keys: ['modifiers'] },
  hitTrigger: { what: 'the trigger after an Opportunity Attack hits', keys: ['move'] },
  formCost: { what: 'the price of a form', keys: ['resource', 'n'] },
  map: { what: 'a map', keys: null },
  speedMap: { what: 'speeds', keys: null }, senseMap: { what: 'senses', keys: null }, skillMap: { what: 'skills', keys: null }, saveMap: { what: 'saves', keys: null },
  abilityMap: { what: 'ability scores', keys: null }, levelMap: { what: 'a table by level', keys: null }, durationMap: { what: 'a table of durations by slot level', keys: null },
  open: { what: 'a value', keys: null },
};
// The shape of a child: by its parent's shape and its key. A list's items take the shape given for the list.
const CHILD = {
  spells: { target: 'target', effects: 'steps', higher: 'higher', choice: 'choice', zone: 'zone', terrain: 'terrain', reaction: 'reaction', hit: 'hitRider', again: 'again', material: 'material' },
  zone: { effects: 'steps', caster: 'steps', beside: 'beside', drift: 'drift', wane: 'wane', phases: 'phase[]' },
  phase: { effects: 'steps', bolts: 'bolts', terrain: 'terrain' },
  bolts: { effects: 'steps' },
  again: { target: 'target', effects: 'steps', higher: 'higher', other: 'other' },
  other: { target: 'target', effects: 'steps', higher: 'higher' },
  beside: { modifier: 'modifier' },
  monsters: { speed: 'speedMap', senses: 'senseMap', skills: 'skillMap', saves: 'saveMap', abilities: 'abilities', traits: 'trait[]', actions: 'action[]', legendary: 'legendary' },
  legendary: { actions: 'legendaryActions', resistance: 'legendaryResistance', lair: 'legendaryLair' },
  legendaryActions: { options: 'legendaryOption[]' },
  legendaryOption: { target: 'target', effects: 'steps', move: 'legendaryMove' },
  items: { attune: 'attune', base: 'base', charges: 'charges', grants: 'grants', activate: 'activate[]' },
  feats: { prerequisite: 'prerequisite', increase: 'increase', proficiencies: 'proficiencies', spellPick: 'spellPick', grants: 'grants' },
  objects: { states: 'states', find: 'find', dc: 'objectDc', reset: 'reset', triggers: 'trigger[]', use: 'use[]' },
  find: { then: 'findThen' },
  subclasses: { spells: 'spellMap', features: 'feature[]' },
  species: { features: 'speciesFeature[]', lineage: 'lineage' },
  lineage: { options: 'lineageOption[]' },
  lineageOption: { features: 'speciesFeature[]' },
  speciesFeature: { uses: 'featureUses', grants: 'grants', options: 'speciesOption[]' },
  speciesOption: { grants: 'grants', requires: 'requires', uses: 'featureUses' },
  feature: { uses: 'featureUses', grants: 'grants', options: 'option[]' },
  option: { grants: 'grants', requires: 'requires', uses: 'featureUses' },
  featureUses: { max: 'value' },
  target: { creature: 'creature', area: 'area' },
  area: { ring: 'ring' },
  modifier: { value: 'value', scope: 'scope' },
  value: { byLevel: 'levelMap' },
  higher: { level: 'levelMap', targets: 'levelMap', slot: 'slot', range: 'levelMap', duration: 'durationMap' },
  trait: { modifiers: 'modifier[]', reaction: 'reaction', cast: 'monsterCast' },
  monsterCast: { groups: 'monsterCastGroup[]' },
  action: { target: 'target', effects: 'steps', uses: 'uses', multiattack: 'multiattack' },
  state: { light: 'light' },
  trigger: { effects: 'steps' }, use: { check: 'check', cost: 'useCost', effects: 'steps', onFail: 'useFail' }, useFail: { effects: 'steps' }, activate: { effects: 'steps', hit: 'itemHit', switch: 'switch' }, switch: { light: 'light' }, nextHit: { effects: 'steps' },
  prerequisite: { abilities: 'anyAbility' },
  grants: { modifiers: 'modifier[]', aura: 'aura', abilityBonus: 'abilityMap', setAbility: 'abilityMap', senses: 'senseMap', senseRange: 'senseMap', freeCast: 'freeCast', innate: 'innate', formOf: 'formOf', triggers: 'triggers' },
  innate: { pick: 'innatePick' },
  triggers: { attackAction: 'attackTrigger', opportunityHit: 'hitTrigger' },
  attackTrigger: { modifiers: 'modifier[]' },
  freeCast: { cost: 'freeCastCost' },
  formOf: { maxCr: 'value', typesMaxCr: 'value', tempHp: 'value', cost: 'formCost' },
  aura: { range: 'value', modifiers: 'modifier[]' },
  bond: {}, over: { speed: 'speedMap' },
};
// Inside a shape the linter closes in its own way (grants' many parts, a map's values), steps and modifiers are still
// found by their key and held to their lists.
const BY_KEY = { effects: 'steps', modifiers: 'modifier[]', modifier: 'modifier', target: 'target', zone: 'zone', choice: 'choice' };

// `visit(shape, key, value, path, owner)` (optional) is called for every key of every shape the walk meets; a step's shape
// is `step.<kind>`. The value checks of strict mode ride on it.
export function lintKeys(kind, entry, say, visit) {
  const stack = [[entry, kind, '']];
  while (stack.length) {
    const [v, shape, path] = stack.pop();
    if (v === null || typeof v !== 'object') continue;
    const where = path ? `${path}: ` : '';
    if (shape.endsWith('[]')) { if (Array.isArray(v)) v.forEach((x, i) => { visit?.(shape, i, x, `${path}[${i}]`, v); stack.push([x, shape.slice(0, -2), `${path}[${i}]`]); }); continue; }
    if (shape === 'steps') {
      if (!Array.isArray(v)) continue;
      v.forEach((st, i) => {
        if (!st || typeof st !== 'object' || Array.isArray(st)) { visit?.('step[]', i, st, `${path}[${i}]`, v); return; }
        const p = `${path}[${i}]`, kinds = STEPS.filter((k) => Object.hasOwn(st, k));
        if (kinds.length !== 1) return;                       // the linter says so already
        const allowed = ['when', 'ifChoice', 'failedBy', 'failedByLess', kinds[0], ...STEP_KEYS[kinds[0]]];
        for (const k of Object.keys(st)) {
          if (BAD_KEYS.includes(k)) { say(`${p}: has a key "${k}", which no content may have`); continue; }
          if (!allowed.includes(k)) { say(`${p}: "${k}" is not something a ${kinds[0]} step has`); continue; }
          visit?.(`step.${kinds[0]}`, k, st[k], `${p}.${k}`, st);
          const child = BRANCHES.includes(k) ? 'steps' : kinds[0] === 'summon' ? { bond: 'bond', count: 'count', reassert: 'count', over: 'over', forms: Array.isArray(st.forms) ? 'open' : 'forms' }[k] ?? 'open'
            : k === 'modifier' ? 'modifier' : k === 'imbue' ? 'imbue' : k === 'weaponAttack' ? 'weaponAttack' : k === 'nextHit' ? 'nextHit' : k === 'grant' ? 'grant' : k === 'lights' ? 'lights' : k === 'arm' ? 'arm' : k === 'water' ? 'water' : k === 'wall' ? 'wall' : k === 'bring' ? 'bring' : k === 'ends' ? 'ends' : 'open';
          stack.push([st[k], child, `${p}.${k}`]);
        }
      });
      continue;
    }
    if (shape === 'multiattack') { stack.push([v, Array.isArray(v) ? 'attackEntry[]' : 'orList', path]); continue; }
    if (shape === 'orList' || shape === 'states') {
      for (const k of Object.keys(v)) { if (BAD_KEYS.includes(k)) { say(`${where}has a key "${k}", which no content may have`); continue; }
        if (shape === 'orList' && k !== 'or') { say(`${where}"${k}" is not something a multiattack has`); continue; }
        if (shape === 'orList') { visit?.('orList', k, v[k], `${path}.${k}`, v); if (Array.isArray(v.or)) v.or.forEach((l, i) => stack.push([l, 'attackEntry[]', `${path}.or[${i}]`])); } else { visit?.('states', k, v[k], `${path ? `${path}.` : ''}states.${k}`, v); stack.push([v[k], 'state', `${path ? `${path}.` : ''}states.${k}`]); } }
      continue;
    }
    if (shape === 'material' && Array.isArray(v)) { stack.push([v, 'material[]', path]); continue; }      // one material, or a list of them
    const S = SHAPES[shape];
    for (const k of Object.keys(v)) {
      if (BAD_KEYS.includes(k)) { say(`${where}has a key "${k}", which no content may have`); continue; }
      if (S.keys && !Array.isArray(v) && !S.keys.includes(k)) { say(`${where}"${k}" is not something ${S.what} has${NOT_HERE[`${shape}.${k}`] ? `: ${NOT_HERE[`${shape}.${k}`]}` : ''}`); continue; }
      const p = Array.isArray(v) ? `${path}[${k}]` : path ? `${path}.${k}` : k;
      visit?.(shape, k, v[k], p, v);
      const child = CHILD[shape]?.[k] ?? (S.keys === null || shape === 'grants' || shape === 'open' ? BY_KEY[k] ?? 'open' : 'open');
      stack.push([v[k], child === 'states' ? 'states' : child, child === 'states' ? path : p]);
    }
  }
}
// Every feature of a species: its own, then each lineage option's.
const speciesFeaturesOf = (e) => [...(Array.isArray(e?.features) ? e.features : []), ...(Array.isArray(e?.lineage?.options) ? e.lineage.options.flatMap((o) => (Array.isArray(o?.features) ? o.features : [])) : [])];
// The features of an entry that holds class features: a subclass's, or a species' with its lineage options'.
const featuresIn = (kind, e) => (kind === 'species' ? speciesFeaturesOf(e) : Array.isArray(e?.features) ? e.features : []);
// Values the linter above leaves unchecked because the SRD pack's are known good; a homebrew pack's are not.
function lintUnchecked(kind, e, say) {
  const size = (n) => n === undefined || (typeof n === 'number' && Number.isFinite(n) && n >= 0 && n <= 10000);
  if (kind === 'monsters' && e.hover !== undefined && e.hover !== true) say('hover is true or left out');
  if (kind === 'weapons' || kind === 'armour') {
    if (!size(e.weight)) say('weight is pounds, a number from 0 to 10,000');
    if (e.cost !== undefined && !(size(e.cost) || (typeof e.cost === 'string' && /^(\d{1,6}|\d{1,3}(,\d{3})+) (CP|SP|EP|GP|PP)$/.test(e.cost)))) say('cost is a number or a price like "5 GP"');
  }
  if (kind === 'weapons' && e.ammo !== undefined && !ID.test(e.ammo)) say('ammo names a kind of ammunition, in kebab-case');
  if (kind === 'weapons' && e.twoHandedUnlessMounted !== undefined && e.twoHandedUnlessMounted !== true) say('twoHandedUnlessMounted is true or left out');
  const steps = [];
  const lists = kind === 'spells' ? [e.effects] : kind === 'monsters' ? [...(e.actions ?? []), ...(Array.isArray(e.legendary?.actions?.options) ? e.legendary.actions.options : [])].map((a) => a?.effects)
    : kind === 'objects' ? [...(e.use ?? []), ...(e.triggers ?? [])].map((u) => u?.effects) : kind === 'items' ? (e.activate ?? []).map((u) => u?.effects)
    : kind === 'subclasses' || kind === 'species' ? grantsOf(featuresIn(kind, e)).flatMap((g) => [g.action?.effects, ...(Array.isArray(g.action?.modes) ? g.action.modes.map((m) => m?.effects) : [])]) : [];
  for (const l of lists) walkSteps(l, (st) => { if (st && typeof st === 'object') steps.push(st); });
  for (const st of steps) {
    if (st.half !== undefined && typeof st.half !== 'boolean') say('a save step\'s `half` is true or false');
    if (st.largest !== undefined && !SIZES.includes(st.largest)) say(`a move or condition step's \`largest\` is one of ${SIZES.join(', ')}`);
  }
  const area = kind === 'spells' ? [e.target?.area] : kind === 'monsters' ? [...(e.actions ?? []), ...(Array.isArray(e.legendary?.actions?.options) ? e.legendary.actions.options : [])].map((a) => a?.target?.area) : [];
  for (const a of area) if (a?.height !== undefined && !(isInt(a.height) && a.height > 0 && a.height % 5 === 0)) say('an area\'s height is feet, a multiple of 5');
}

// ---------- strict mode: values (fix round 1 of #389: the numbers, the types, the characters) ----------
// Strict mode checks what a value IS, not only which key it sits under. Every number in an entry has a whole-number range
// in HOMEBREW_RANGES, found by the name of the object that holds it and its key ("area.size", "step.times", "speed.*"); a
// number with no range is refused. The ceilings are written from what play needs: about twice the largest value the SRD
// pack uses for that field (a test computes the SRD's maxima and holds every SRD entry inside them), and for a field the
// SRD never uses, what a table could want. The engine itself still trusts a number it is handed by other means (DEBT).
const FEET = [5, 1000];
export const HOMEBREW_RANGES = Object.freeze({
  // creatures
  'abilities.*': [1, 40], 'abilityBonus.*': [0, 10], 'abilityBonus.max': [1, 40], 'setAbility.*': [1, 40],
  'monsters.ac': [1, 50], 'monsters.cr': [0, 60, 8], 'monsters.hp': [1, 1400], 'monsters.initiative': [-10, 40], 'monsters.pb': [2, 18], 'monsters.xp': [0, 310000],
  'saves.*': [-10, 30], 'skills.*': [-10, 40], 'senses.*': [0, 300], 'senseRange.*': [0, 150], 'speed.*': [0, 300], 'speeds.*': [0, 100],
  'action.recharge': [2, 6], 'uses.n': [1, 10], 'multiattack.times': [1, 10], 'or.times': [1, 10], 'reaction.ac': [1, 10],
  'forms.cr': [0, 60, 8],
  'outline.dim': [5, 20],      // the feet of Dim Light an outlined object sheds (Faerie Fire: 10; the ceiling is twice that)
  'lights.count': [1, 8], 'lights.dim': [5, 20], 'lights.apart': [5, 40], 'again.lights': [5, 120],      // Dancing Lights: four lights, 10 ft of Dim Light, 20 ft apart, moved 60 ft
  'objects.push': [5, 20],      // the feet a spell pushes loose objects (Thunderwave: 10; the ceiling is twice that)
  'objects.hp': [1, 67],      // an object's Hit Points (the SRD's Object Hit Points table tops out at 27 for a Large object; the ceiling is 2.5 times that)
  // legendary actions (docs/specs/legendary.md, Decision 1); `lair.xp` is about twice the SRD's largest (41,000)
  // a monster's spellcasting (DEBT M6, stage 1): its DC and attack bonus (the Archmage's DC 17; the SRD's highest DC is 24), uses a day (the Archmage's 3) and the level a group casts at
  'cast.dc': [5, 30], 'cast.attack': [-5, 20], 'groups.day': [1, 6], 'groups.level': [1, 9],
  'legendary.uses': [1, 5],  'options.cost': [1, 3], 'resistance.day': [1, 10], 'lair.uses': [1, 5], 'lair.resistance': [1, 10], 'lair.xp': [0, 100000],
  // an imbue step (docs/specs/on-hit.md, Decision 8): a magic bonus, a bonus to attack rolls, and the levels and slot levels they are given by
  'grant.count': [1, 20], 'noCast.every': [1, 60], 'imbue.plus': [1, 3], 'imbue.uses': [1, 100], 'imbue.attackAdd': [-5, 10], 'imbue.min': [-5, 10], 'attackAdd.min': [-5, 10], 'bySlot.*': [1, 3],
  // spells
  'spells.level': [0, 9], 'spells.range': [1, 10560000],
  'material.gp': [0.01, 50000, 100],          // a spell's Material component: 1 CP (True Strike) upwards; True Resurrection's diamonds are 25,000 GP
  'material.count': [2, 20],
  'area.size': FEET, 'area.range': [5, 225],        // a monster's sphere or cylinder centred up to so far away (90 feet is the SRD's largest, the Adult Green Dragon's Noxious Miasma)
  'area.height': [5, 300], 'area.width': [5, 100], 'area.choose': [2, 20], 'area.count': [2, 20],
  'terrain.light': [5, 120], 'terrain.size': [5, 30], 'terrain.cost': [2, 4], 'creature.count': [1, 20], 'creature.range': [5, 1200], 'arm.range': [5, 120], 'water.by': [5, 20], 'wall.panels': [1, 10], 'bring.count': [1, 16], 'bring.within': [5, 25], 'water.size': [5, 200], 'creature.reach': [0, 120], 'creature.within': [5, 100], 'target.near': [5, 60],
  'targets.#': [1, 20], 'range.#': [5, 240], 'slot.targets': [1, 20], 'slot.times': [1, 10], 'slot.value': [1, 40],
  'count.slot': [1, 9], 'count.base': [0, 30], 'count.above': [0, 30], 'reassert.slot': [1, 9], 'reassert.base': [0, 30], 'reassert.above': [0, 30],
  'bond.range': [5, 1000], 'bond.leash': [5, 150], 'bond.teleport': [5, 60], 'freeCast.maxLevel': [1, 9], 'freeCast.level': [1, 9],
  // steps and modifiers
  'step.failedBy': [1, 10], 'step.failedByLess': [1, 10], 'step.bonus': [-10, 40], 'step.dc': [1, 50], 'step.dispel': [0, 9], 'step.revive': [1, 2], 'step.within': [1, 500], 'step.allies': [5, 60], 'step.feet': [5, 240], 'step.around': [5, 30], 'step.escape': [1, 40], 'step.holds': [1, 20], 'step.times': [1, 10], 'step.atLeast': [1, 100], 'step.move': [5, 120], 'step.fall': [1, 100], 'step.teleport': [5, 1000], 'step.cut': [5, 10], 'step.cr': [0, 4, 8],
  'modifier.value': [-40, 40], 'modifier.within': [5, 120], 'modifier.atLeast': [1, 20], 'speedModifier.value': [-120, 300], 'senseModifier.value': [5, 240], 'modifier.uses': [1, 1], 'value.perLevel': [1, 10], 'value.min': [0, 20], 'value.prof': [1, 4], 'value.base': [1, 26], 'byLevel.#': [-40, 40],
  'ends.dc': [1, 50], 'step.leap': [5, 60], 'ends.tally': [2, 5], 'zone.budget': [1, 120], 'zone.move': [5, 60], 'drift.feet': [5, 50], 'zone.side': [5, 30], 'wane.height': [5, 100], 'wane.dice': [1, 3], 'phases.from': [2, 10], 'bolts.count': [1, 12], 'phases.to': [2, 10], 'ring.size': [10, 50], 'ring.height': [5, 50], 'again.move': [5, 120], 'again.range': [5, 1200], 'beside.feet': [5, 30], 'slot.hours': [1, 8], 'slot.size': [5, 40],
  // items, feats, objects, weapons, armour
  'items.bonus': [1, 3], 'charges.max': [1, 50], 'activate.cost': [1, 20], 'activate.dc': [5, 30], 'activate.level': [1, 9], 'activate.upTo': [1, 9],
  'increase.max': [20, 30], 'increase.points': [1, 2], 'prerequisite.level': [1, 20], 'proficiencies.n': [1, 5], 'spellPick.cantrips': [0, 4], 'spellPick.level1': [0, 2],
  'grants.armouredAc': [0, 10], 'grants.bareAc': [0, 10], 'grants.rangedAttack': [0, 10], 'aura.range': [5, 100],
  'light.bright': [0, 100], 'light.dim': [0, 100], 'dc.save': [1, 50], 'dc.find': [1, 50], 'check.dc': [1, 50], 'trigger.feet': [5, 100], 'trigger.area': [5, 100], 'trigger.cone': [5, 30], 'reset.times': [1, 6], 'find.feet': [5, 30], 'then.feet': [5, 30], 'then.dc': [1, 50], 'cost.bundle': [2, 100],
  'weapons.range': [1, 1200], 'weapons.weight': [0, 40, 16], 'weapons.cost': [0, 3000], 'armour.ac': [1, 20], 'armour.dex': [0, 10], 'armour.strength': [1, 30],
  'armour.weight': [0, 130, 16], 'armour.cost': [0, 3000],
  // a subclass's features: a subclass comes at class level 3 (SRD 5.2), and `uses.max` may be a number or an amount (`max.*`)
  'features.level': [3, 20], 'features.pick': [2, 12], 'requires.level': [3, 20], 'uses.max': [1, 20], 'uses.short': [1, 20], 'max.min': [0, 20], 'max.perLevel': [1, 10], 'max.prof': [1, 4],
  // the numbers of such an amount in a step (`damage: { mod: 'wis', min: 1, die: 6 }`)
  'damage.min': [0, 20], 'heal.min': [0, 20], 'tempHp.min': [0, 20], 'damage.die': [4, 12], 'heal.die': [4, 12], 'tempHp.die': [4, 12],
  // a subclass's `formOf` (#516): a Challenge Rating (a fraction of eighths, as a monster's), more Temporary Hit Points
  'formOf.maxCr': [0, 30, 8], 'formOf.typesMaxCr': [0, 30, 8], 'formOf.tempHp': [1, 100],
  // a species' Speed in feet (species.md, Decision 1): a sheet's is 5 to 60
  'pick.level': [0, 9], 'pick.n': [1, 4], 'value.speed': [1, 1], 'relentless.hp': [1, 100], 'reaction.within': [5, 150],
  'species.speed': [5, 60], 'speciesFeatures.level': [1, 20], 'speciesFeatures.pick': [2, 12], 'hp.perLevel': [1, 10],
  'heal.drain': [0.5, 1, 2], 'maxHp.drain': [1, 1], 'damage.perLevel': [1, 10], 'heal.perLevel': [1, 10], 'tempHp.perLevel': [1, 10], 'damage.prof': [1, 4], 'heal.prof': [1, 4], 'tempHp.prof': [1, 4],
});
// Where a subclass's number may go further than the range every kind has: the SRD's own Draconic Sorcerer sets a Fly Speed of 60 by a modifier (a speed).
// (A modifier of a subclass may reach 120 here, but `lintSubclass` holds every hook but a speed to 40, as a feat's are.)
const SUBCLASS_RANGES = Object.freeze({ 'modifier.value': [-120, 120] });
// A species' features come at character levels 1 to 20 (a subclass's from class level 3), and its Speed is a sheet's: 5 to 60 feet.
const SPECIES_RANGES = Object.freeze({ 'requires.level': [1, 20] });
const SPEED_HOOKS = ['speed', 'speed.fly', 'speed.climb', 'speed.swim'];
// A Challenge Rating of a subclass's `formOf` by level (`byLevel` takes whole numbers elsewhere) may be a fraction of eighths, as the plain one's is (`formOf.maxCr`).
const FORM_CR = Object.freeze([0, 30, 8]), FORM_CR_PATH = /\.formOf\.(maxCr|typesMaxCr)\.byLevel\.\d+$/;
// What a `grants` may hold beyond the fields above (a feature's grants are many shapes; none needs a big number).
const GRANTS_ANY = [-100, 100];
// Dice written as a string, one roll: how many, how many sides, and the flat part. The SRD pack's largest, measured over every
// dice string of every entry (homebrew-dice.test.js computes them): 26 dice (the Ancient Red Dragon's 26d6), 12 sides (Poison
// Spray's d12) and a flat 70 (Heal). The ceilings are about twice those (#408: the sides were 100, eight times the SRD's, and
// the cause of "50d100"). What one use rolls in all is the work estimate's to hold (HOMEBREW_WORK.dice, below).
export const HOMEBREW_DICE = Object.freeze({ count: 50, sides: 24, flat: 140 });
export const HOMEBREW_DURATIONS = Object.freeze({ round: 12, minute: 20, hour: 48, day: 60 });
export const HOMEBREW_COST = 3000;                // gold pieces: the dearest thing the SRD sells costs 1,500 GP
const COIN_GP = { CP: 0.01, SP: 0.1, EP: 0.5, GP: 1, PP: 10 };
// The length a list may have, by the name of the object that holds it and its key (`*.step` for any owner). About twice the
// SRD's longest (and never under 8 for a short list); a list with no ceiling is refused. Lists in a feature's grants take GRANTS_LEN.
export const HOMEBREW_LENGTHS = Object.freeze({
  '*.step': 20, 'imbue.weapons': 20, 'imbue.types': 14, 'weaponAttack.types': 14, '*.blocks': 2, 'area.types': 14, 'creature.types': 14, 'freeCast.forms': 20, 'formOf.forms': 20, 'freeCast.spells': 30, 'freeCast.types': 14, 'freeCast.ends': 2, 'monsters.action': 10, 'monsters.trait': 20, 'cast.inAc': 4, 'monsters.reaction': 4, 'cast.groups': 12, 'groups.spells': 12, 'legendary.options': 8, 'options.use': 3, 'action.multiattack': 6, 'multiattack.or': 6, 'multiattack.action': 8, 'or.action': 8,
  'abilities.any': 6, 'action.recharge': 2, 'attune.by': 8, 'aura.modifier': 8, 'base.armour': 20, 'base.weapon': 20, 'bond.ends': 2, 'choice.from': 24, 'creature.range': 2,
  'grants.conditionImmune': 14, 'grants.modifier': 8, 'grants.resist': 13, 'grants.speeds': 3, 'increase.from': 6, 'items.activate': 10, 'items.properties': 9, 'items.trained': 2, 'modifier.types': 14,
  'modifier.when': 8, 'modifier.from': 14, 'monsters.conditionImmune': 14, 'monsters.immune': 13, 'monsters.languages': 10, 'monsters.resist': 13, 'monsters.vulnerable': 13, 'objects.trigger': 6,
  // a subclass: 12 features, 13 options to a feature (the SRD's own Fiendish Resilience has 12), 5 spells at a class level (homebrew-subclasses.md, question 2)
  'subclasses.features': 12, 'features.options': 13, 'spells.#': 5,
  // a species: 12 features, a lineage of 12 options with 6 features each (species.md, question Q9); its sizes (small, medium) and the abilities its spells may use
  'action.acts': 8, 'action.modes': 8, 'cut.add': 4, 'innate.spells': 10, 'skills.from': 18, 'species.features': 12, 'lineage.options': 12, 'options.features': 6, 'species.sizes': 2, 'species.ability': 6,
  'objects.use': 12, 'reaction.blocks': 8, 'reaction.of': 14, 'spellPick.abilities': 6, 'spellPick.lists': 8, 'spells.classes': 8, 'spells.components': 3, 'spells.kinds': 4, 'spells.material': 4, 'material.item': 4, 'material.also': 6, 'step.advantageIf': 4, 'step.succeedIf': 4,
  'step.cure': 14, 'step.eachTurn': 4, 'step.afterEnd': 3, 'ends.onFails': 2, 'step.extraAction': 5, 'step.bonusAct': 3, 'caster.bonusAct': 3, 'step.forms': 40, 'step.ifChoice': 9, 'step.types': 14, 'step.zones': 10, 'step.home': 14, 'step.not': 14, 'step.keep': 8, 'step.variants': 14, 'step.when': 4, 'trait.modifier': 8, 'trigger.from': 20, 'use.from': 20, 'weapons.properties': 9, 'weapons.range': 2, 'zone.on': 4, 'zone.phases': 9, 'zone.caster': 4,
});
const GRANTS_LEN = 30;
// The work one use of an entry may cause (see workOf): the most steps run, the creatures a table is taken to have, and the
// most attacks of one Multiattack. The SRD's own largest are printed in the build note of fix round 2. The steps ceiling is
// measured, not a multiple of the SRD's: the heaviest accepted cast and monster turn at a table of 30 stay well under a second
// and a megabyte (a test in homebrew-values.test.js); it lets an area spell hold 20 steps of work.
// `dice`: the most dice faces one use may roll (#408; diceOf counts them as the engine does). The engine refuses an action over
// 1,200 (effects.js, WORK.dice); this is three quarters of that, so a use the gate admits has a quarter to spare. This file cannot
// import effects.js (it imports this one), so a test (homebrew-dice.test.js) compares the two sets of ceilings and fails if the
// gate's passes the engine's: steps 600 of 1,000, dice 900 of 1,200, attacks 14 of 20, events measured.
export const HOMEBREW_WORK = Object.freeze({ steps: 600, creatures: 30, attacks: 14, dice: 900 });
const NAME_ALIAS = { modifiers: 'modifier', traits: 'trait', actions: 'action', triggers: 'trigger' };
const nameOf = (k) => (STEP_LISTS.includes(k) ? 'step' : /^\d+$/.test(k) ? '#' : NAME_ALIAS[k] ?? k);
// What owns the fields inside an object: its key's name, except that the legendary block's `actions` (uses, options) is not a creature's actions: its fields are the legendary block's ("legendary.uses", "legendary.options").
const ownerOf = (owner, key) => (owner === 'legendary' && key === 'actions' ? 'legendary' : nameOf(key));
const rangeOf = (owner, key, inGrants) => HOMEBREW_RANGES[`${owner}.${key}`] ?? HOMEBREW_RANGES[`${owner}.*`] ?? (owner === 'speedModifier' || owner === 'senseModifier' ? rangeOf('modifier', key, inGrants) : inGrants ? GRANTS_ANY : undefined);
// The numbers of an entry with the name that finds their range: [context, value, path, inGrants].
export function numbersOf(kind, entry) {
  const out = [], stack = [];
  for (const k of Object.keys(entry)) stack.push([entry[k], kind, k, k, false]);
  while (stack.length) {
    const [v, owner, key, path, g] = stack.pop();
    if (typeof v === 'number') out.push([`${owner}.${nameOf(key)}`, v, path, g, owner, nameOf(key)]);
    else if (Array.isArray(v)) v.forEach((x, i) => stack.push([x, owner, key, `${path}[${i}]`, g]));
    // A modifier on a speed (Fly's Fly Speed of 60) is held to the speeds' range, not the 40 of every other modifier.
    // A species' features come at character levels from 1 (a subclass's from class level 3), so their numbers have ranges of their own ("speciesFeatures.level").
    else if (v && typeof v === 'object') { const own = nameOf(key) === 'modifier' && SPEED_HOOKS.includes(v.on) ? 'speedModifier' : nameOf(key) === 'modifier' && v.on === 'senses' ? 'senseModifier' : kind === 'species' && key === 'features' ? 'speciesFeatures' : ownerOf(owner, key); for (const k of Object.keys(v)) stack.push([v[k], own, k, `${path}.${k}`, g || key === 'grants']); }
  }
  return out;
}
// The lists of an entry with the name that finds their ceiling: [context, length, path, inGrants, owner, key].
export function arraysOf(kind, entry) {
  const out = [], stack = [];
  for (const k of Object.keys(entry)) stack.push([entry[k], kind, k, k, false]);
  while (stack.length) {
    const [v, owner, key, path, g] = stack.pop();
    if (Array.isArray(v)) { out.push([`${owner}.${nameOf(key)}`, v.length, path, g, owner, nameOf(key)]); v.forEach((x, i) => stack.push([x, owner, key, `${path}[${i}]`, g])); }
    else if (v && typeof v === 'object') for (const k of Object.keys(v)) stack.push([v[k], ownerOf(owner, key), k, `${path}.${k}`, g || key === 'grants']);
  }
  return out;
}
export const lengthOf = (owner, key, inGrants) => HOMEBREW_LENGTHS[`${owner}.${key}`] ?? HOMEBREW_LENGTHS[`*.${key}`] ?? (inGrants ? GRANTS_LEN : undefined);
// ----- the work of one use -----
// The worst-case number of steps one use of an entry can run: every branch taken, a damage step `times` over, a spell's or an
// action's steps once for each creature it can reach (its chosen creatures or count, or the table's creatures for an area), a
// monster's worst single action or worst Multiattack (entries times their counts, an alternative taking the dearest).
const isN = (x) => typeof x === 'number' && Number.isFinite(x);
function listWork(list, more = 0) {
  let n = 0;
  if (!Array.isArray(list)) return 0;
  for (const st of list) {
    if (!st || typeof st !== 'object') continue;
    let kids = 0;
    for (const b of BRANCHES) kids += listWork(st[b], more);
    n += (1 + kids) * ('damage' in st ? Math.max(1, (isN(st.times) ? st.times : 1) + more) : 1);
  }
  return n;
}
function targetsOf(t) {
  if (!t || typeof t !== 'object' || t.self) return 1;
  if (t.area) return isN(t.area.choose) ? t.area.choose : HOMEBREW_WORK.creatures;
  return isN(t.creature?.count) ? t.creature.count : 1;
}
const actionWork = (a) => (a && typeof a === 'object' && !a.multiattack ? targetsOf(a.target) * listWork(a.effects) : 0);
const attackEntries = (m) => (Array.isArray(m) ? [m] : m && Array.isArray(m.or) ? m.or.filter(Array.isArray) : []);
// What a monster's Multiattack makes: [attacks, steps] of its dearest alternative.
function multiWork(ma, byId) {
  let attacks = 0, steps = 0;
  for (const list of attackEntries(ma)) {
    let a = 0, w = 0;
    for (const en of list) {
      if (!en || typeof en !== 'object') continue;
      const times = isN(en.times) ? Math.max(1, en.times) : 1;
      const names = Array.isArray(en.action) ? en.action : [en.action];
      a += times; w += times * Math.max(1, ...names.map((id) => (typeof id === 'string' && byId.has(id) ? actionWork(byId.get(id)) : 1)));
    }
    attacks = Math.max(attacks, a); steps = Math.max(steps, w);
  }
  return [attacks, steps];
}
// { work, attacks, what } for an entry of any kind (0 where it runs no steps).
export function workOf(kind, e) {
  let work = 0, attacks = 0, what = '', dice = 0, diceWhat = '';
  const take = (n, w) => { if (n > work) { work = n; what = w; } };
  const takeDice = (n, w) => { if (n > dice) { dice = n; diceWhat = w; } };
  if (kind === 'spells') {
    // Estimated at the top: a 9th-level slot (each level above the spell's adds `higher.slot.targets` creatures and
    // `higher.slot.times` repeats) and, for a cantrip, character level 20 (`higher.targets` by level).
    const up = e.level >= 1 && e.level < 9 && e.higher?.slot ? 9 - e.level : 0, hs = e.higher?.slot ?? {};
    const levelTargets = Math.max(0, ...Object.values(e.higher?.targets && typeof e.higher.targets === 'object' ? e.higher.targets : {}).filter(isN));
    let targets = targetsOf(e.target);
    if (!(e.target?.area && !isN(e.target.area.choose))) targets = Math.max(targets + up * (isN(hs.targets) ? hs.targets : 0), levelTargets);
    take(targets * listWork(e.effects, up * (isN(hs.times) ? hs.times : 0)), 'cast at its highest level');
    const steps = scaledSteps(e, up);
    takeDice(diceFor(steps, targets, !!e.target?.area || (targets > 1 && !e.target?.creature?.repeat)), 'cast at its highest level');
    // A zone goes off for one creature at a time, rolling for each: a creature that moves into it (as many as the table has
    // when the zone itself moves onto them), or two ticks in one end of turn (the end of one creature's, the start of the next).
    // A zone of its caster's turns (`casterTurnStart`, `casterTurnEnd`) goes off on every creature in the area at once, the dice rolled once for all: the table's creatures, for each phase's steps (the dearest) or the zone's own.
    if (e.zone && typeof e.zone === 'object' && Array.isArray(e.zone.on) && e.zone.on.some((x) => x === 'casterTurnStart' || x === 'casterTurnEnd')) {
      const lists = Array.isArray(e.zone.phases) ? e.zone.phases.flatMap((p) => [p?.effects, p?.bolts?.effects]) : [e.zone.effects ?? e.effects];
      for (const l of lists) if (Array.isArray(l)) takeDice(diceFor(l, HOMEBREW_WORK.creatures, true), 'zone, going off at its caster\'s turn');
    }
    if (e.zone && typeof e.zone === 'object') takeDice((Array.isArray(e.zone.on) && e.zone.on.includes('enter') ? HOMEBREW_WORK.creatures : 2) * diceFor(steps, 1, false), 'zone, going off');
    // A later action with steps and an aim of its own (`again.effects`, #1021) is a use of its own: counted as a cast of that aim and those steps at the highest slot, and the dearer of the two is the spell's.
    const g = e.again;
    if (g && typeof g === 'object' && Array.isArray(g.effects) && g.target && typeof g.target === 'object') {
      const later = workOf('spells', laterDef(e, g));
      take(later.work, 'its later action, cast at its highest level'); takeDice(later.dice, 'its later action, cast at its highest level');
      // The second function (`again.other`, #1119) is a use of its own too.
      if (g.other && typeof g.other === 'object' && Array.isArray(g.other.effects) && g.other.target && typeof g.other.target === 'object') {
        const second = workOf('spells', laterDef(e, { time: g.time, ...g.other }));
        take(second.work, 'its second later action, cast at its highest level'); takeDice(second.dice, 'its second later action, cast at its highest level');
      }
    }
  }
  else if (kind === 'monsters' && Array.isArray(e.actions)) {
    const byId = new Map(e.actions.filter((a) => a && typeof a.id === 'string').map((a) => [a.id, a]));
    for (const a of e.actions) {
      if (!a || typeof a !== 'object') continue;
      take(actionWork(a), `action "${a.id}"`);
      // Each attack of a Multiattack is an action of its own to the engine, so it is the dearest attack that counts.
      if (!a.multiattack) takeDice(diceFor(a.effects, targetsOf(a.target), !!a.target?.area), `action "${a.id}"`);
      if (a.multiattack) { const [n, w] = multiWork(a.multiattack, byId); attacks = Math.max(attacks, n); take(w, `Multiattack "${a.id}"`); }
    }
    // A legendary option with effects of its own runs like an action (one use at a time).
    for (const o of Array.isArray(e.legendary?.actions?.options) ? e.legendary.actions.options : []) {
      if (!o || typeof o !== 'object') continue;
      take(actionWork(o), `legendary action "${o.id}"`);
      takeDice(diceFor(o.effects, targetsOf(o.target), !!o.target?.area), `legendary action "${o.id}"`);
    }
  } else if (kind === 'objects') for (const u of [...(Array.isArray(e.use) ? e.use : []), ...(Array.isArray(e.triggers) ? e.triggers : [])]) {
    take((u?.area ? HOMEBREW_WORK.creatures : 1) * listWork(u?.effects), 'use');
    takeDice(diceFor(u?.effects, u?.area ? HOMEBREW_WORK.creatures : 1, !!u?.area), 'use');
  }
  else if (kind === 'items') for (const u of Array.isArray(e.activate) ? e.activate : []) { take(listWork(u?.effects), 'use'); takeDice(diceFor(u?.effects, 1, false), 'use'); }
  // A subclass: each action of each feature and option (and each mode of one), as a creature's action is.
  else if (kind === 'subclasses' || kind === 'species') for (const f of featuresIn(kind, e)) for (const g of [f?.grants, ...(Array.isArray(f?.options) ? f.options.map((o) => o?.grants) : [])]) {
    const a = g && typeof g === 'object' ? g.action : null;
    if (!a || typeof a !== 'object') continue;
    // A slot that pays for it (addition E): estimated at a 9th-level slot, as a spell's is, so a use the gate admits at the lowest level cannot pass the ceiling at the highest.
    const slot = a.cost && typeof a.cost === 'object' && isInt(a.cost.slot) && a.cost.slot >= 1 && a.cost.slot < 9 && a.cost.higher && typeof a.cost.higher === 'object' ? { up: 9 - a.cost.slot, hs: a.cost.higher } : null;
    const grownEffects = slot && Array.isArray(a.effects) ? scaledSteps({ effects: a.effects, higher: { slot: slot.hs } }, slot.up) : a.effects;
    for (const steps of [a.effects, ...(Array.isArray(a.modes) ? a.modes.map((m) => m?.effects) : [])]) {
      const grown = slot && steps === a.effects ? grownEffects : steps;
      // A second creature near the first (addition G) takes the damage steps the action begins with, on top of the first target's work (the roll is shared: no dice more).
      const mode = Array.isArray(a.modes) ? a.modes.find((m) => m?.effects === steps) : null, near = mode?.target?.near ?? a.target?.near;
      const aim = mode?.target && typeof mode.target === 'object' && !('near' in mode.target) ? mode.target : a.target;      // a mode aimed by a target of its own (species.md, S5)
      const second = near !== undefined ? listWork(grown?.slice?.(0, nearRun(grown)), slot && steps === a.effects && isN(slot.hs.times) ? slot.up * slot.hs.times : 0) : 0;
      take(targetsOf(aim) * listWork(grown, slot && steps === a.effects && isN(slot.hs.times) ? slot.up * slot.hs.times : 0) + second, `action of the feature "${shortId(f)}"`);
      takeDice(diceFor(grown, targetsOf(aim), !!aim?.area), `action of the feature "${shortId(f)}"`);
    }
    // A zone goes off for one creature at a time, as a spell's does (above): one that moves into it, or two ticks in one end of turn.
    if (a.zone && typeof a.zone === 'object' && Array.isArray(a.effects)) takeDice((Array.isArray(a.zone.on) && a.zone.on.includes('enter') ? HOMEBREW_WORK.creatures : 2) * diceFor(grownEffects, 1, false), `zone of the feature "${shortId(f)}", going off`);
  }
  return { work, attacks, what, dice, diceWhat };
}

// ----- the dice of one use (#408) -----
// The engine counts the dice faces an action rolls for damage and healing (effects.js, `spend('dice', ...)`: the leading count of
// each roll, a damage step's once for each repeat, an attack's doubled for a critical hit) and refuses an action over a ceiling.
// So the estimate counts the same: `own` is dice outside an attack roll, which an area (or several creatures at once) rolls once
// and shares; `each` is dice under an attack roll (doubled, as a critical hit does) and healing, which are rolled for each creature.
const diceCount = (x) => { const m = typeof x === 'string' ? /^\s*(\d+)d/.exec(x) : null; return m ? +m[1] : 0; };
function listDice(list, atk = false) {
  let own = 0, each = 0;
  if (!Array.isArray(list)) return { own, each };
  for (const st of list) {
    if (!st || typeof st !== 'object') continue;
    if ('damage' in st) { const d = diceCount(st.damage) * Math.max(1, isN(st.times) ? Math.ceil(st.times) : 1); if (atk) each += 2 * d; else own += d; }
    for (const k of ['heal', 'tempHp']) if (k in st) each += diceCount(st[k]);
    if (st.arm && typeof st.arm === 'object') each += 2 * diceCount(st.arm.damage);      // an attack the spell gives: its dice, doubled for a critical hit
    const inner = atk || 'attack' in st;
    for (const b of BRANCHES) { const r = listDice(st[b], inner); own += r.own; each += r.each; }
  }
  return { own, each };
}
// A spell's steps as cast at a 9th-level slot by a level 20 caster: the first damage, heal and temporary Hit Points step grow by
// `higher.slot` for each level above the spell's, the first damage step repeats more, and a cantrip's first damage step is
// its dice for character level 20 (effects.js, scaleSteps, which finds the first step of a kind the same way).
function scaledSteps(e, up) {
  const steps = structuredClone(Array.isArray(e.effects) ? e.effects : []);
  const first = (list, key) => {
    for (const st of list) {
      if (!st || typeof st !== 'object') continue;
      if (key in st) return st;
      for (const b of BRANCHES) if (Array.isArray(st[b])) { const f = first(st[b], key); if (f) return f; }
    }
    return null;
  };
  const byLevel = e.higher?.level && typeof e.higher.level === 'object' ? e.higher.level : null;
  if (byLevel) {
    const reached = Object.keys(byLevel).map(Number).filter((l) => l <= 20).sort((x, y) => y - x)[0], dmg = first(steps, 'damage');
    if (reached !== undefined && dmg && typeof byLevel[reached] === 'string') dmg.damage = byLevel[reached];
  }
  const hs = e.higher?.slot && typeof e.higher.slot === 'object' ? e.higher.slot : null;
  if (up > 0 && hs) {
    // A burst around the target (a save step with `around`) is what the extra damage grows (effects.js `scaleSteps`).
    const burst = (() => { for (const st of steps) if (st && typeof st === 'object' && 'save' in st && st.around !== undefined && Array.isArray(st.onFail)) return first(st.onFail, 'damage'); return null; })();
    for (const k of ['damage', 'heal', 'tempHp']) { const st = typeof hs[k] === 'string' ? (k === 'damage' && burst ? burst : first(steps, k)) : null; if (st) st[k] = `${diceCount(st[k]) + diceCount(hs[k]) * up}d6`; }
    // `allDamage`: every damage step grows, not only the first.
    if (hs.allDamage === true && typeof hs.damage === 'string') { const grow = (list) => { for (const st of list) { if (!st || typeof st !== 'object') continue; if (typeof st.damage === 'string') st.damage = `${diceCount(st.damage) + diceCount(hs.damage) * up}d6`; for (const b of BRANCHES) if (b !== 'eachTurn' && Array.isArray(st[b])) grow(st[b]); } }; grow(steps); }
    const st = isN(hs.times) ? first(steps, 'damage') : null;
    if (st) st.times = (isN(st.times) ? st.times : 1) + hs.times * up;
  }
  return steps;
}
// The dice one use rolls on `n` creatures: shared damage once, the rest for each creature; or all of it for each.
const diceFor = (steps, n, shared) => { const { own, each } = listDice(steps); return shared ? own + n * each : n * (own + each); };
const DICE_STR = /^([+-]?)(?:(\d+)d(\d+))?(?:([+-]\d+))?$/;
// A dice string's count, sides and flat part within the limits, or a sentence.
function diceProblem(s) {
  const m = DICE_STR.exec(s);
  if (!m || !s.length || !/d|^[+-]\d+$/.test(s)) return null;
  const D = HOMEBREW_DICE;
  if (m[2] !== undefined && (+m[2] < 1 || +m[2] > D.count)) return `"${s}" rolls ${thousands(+m[2])} dice; the most is ${D.count}`;
  if (m[3] !== undefined && (+m[3] < 2 || +m[3] > D.sides)) return `"${s}" has dice of ${thousands(+m[3])} sides; they have 2 to ${D.sides}`;
  const flat = m[4] !== undefined ? Math.abs(+m[4]) : m[2] === undefined ? Math.abs(+s) : 0;
  if (flat > D.flat) return `"${s}" adds ${thousands(flat)}; the most is ${D.flat}`;
  return null;
}
function lintNumbers(kind, e, say) {
  for (const [ctx, n, path, g, owner, key] of arraysOf(kind, e)) {
    const most = lengthOf(owner, key, g);
    if (most === undefined) say(`${path}: a list is not allowed here (no length is set for "${ctx}")`);
    else if (n > most) say(`${path}: a list of ${n}; the most is ${most}`);
  }
  if (kind === 'monsters' && Array.isArray(e.traits) && Array.isArray(e.actions)) {
    const reactions = e.traits.filter((t) => t?.reaction).length + e.actions.filter((a) => a?.time === 'reaction').length;
    if (reactions > HOMEBREW_LENGTHS['monsters.reaction']) say(`it has ${reactions} reactions; the most is ${HOMEBREW_LENGTHS['monsters.reaction']}`);
  }
  const { work, attacks, what, dice, diceWhat } = workOf(kind, e);
  if (attacks > HOMEBREW_WORK.attacks) say(`its Multiattack makes ${thousands(attacks)} attacks; the most is ${HOMEBREW_WORK.attacks}`);
  else if (work > HOMEBREW_WORK.steps) say(`one use (its ${what}) can run ${thousands(work)} steps, counting every branch, every repeat and every creature it reaches (up to ${HOMEBREW_WORK.creatures} at a table); the most is ${HOMEBREW_WORK.steps}`);
  else if (dice > HOMEBREW_WORK.dice) say(`one use (its ${diceWhat}) can roll ${thousands(dice)} dice, counting every repeat, the double dice of a critical hit and every creature that rolls its own (up to ${HOMEBREW_WORK.creatures} at a table); the most is ${thousands(HOMEBREW_WORK.dice)}`);
  // A homebrew revive (docs/specs/rules-expansion.md, B1): all its Hit Points (`'max'`) or a reach in days or years only as the SRD has them, in a spell of level 5 or
  // more (Raise Dead and above); otherwise minutes, at most 2 (Revivify's own reach is 1). The 500 of `step.within` is the ceiling of a day- or year-long reach.
  for (const st of (function* walk(v) { if (Array.isArray(v)) for (const x of v) yield* walk(x); else if (v && typeof v === 'object') { if ('revive' in v) yield v; for (const x of Object.values(v)) yield* walk(x); } })(e)) {
    const long = st.revive === 'max' || (st.unit !== undefined && st.unit !== 'minute');
    if (long && !(kind === 'spells' && Number.isInteger(e.level) && e.level >= 5)) say('a revive with all its Hit Points ("max") or a reach in days or years is for a spell of level 5 or more');
    else if (!long && Number.isInteger(st.within) && st.within > 2) say(`a revive's reach of ${st.within} minutes is too long; the most is 2 (or days, in a spell of level 5 or more)`);
  }
  for (const [ctx, v, path, g, owner, key] of numbersOf(kind, e)) {
    const r = (kind === 'subclasses' && (FORM_CR_PATH.test(path) ? FORM_CR : SUBCLASS_RANGES[`${owner}.${key}`])) || (kind === 'species' && SPECIES_RANGES[`${owner}.${key}`]) || rangeOf(owner, key, g);
    if (!r) { say(`${path}: a number is not allowed here (no range is set for "${ctx}")`); continue; }
    const [lo, hi, frac] = r;
    if (!(frac ? Math.abs(v * frac - Math.round(v * frac)) < 1e-6 : Number.isInteger(v)) || v < lo || v > hi) say(`${path}: ${v} is not allowed; ${frac ? 'a number' : 'a whole number'} from ${thousands(lo)} to ${thousands(hi)}`);
  }
  const stack = Object.values(e);
  while (stack.length) {
    const v = stack.pop();
    if (typeof v === 'string') {
      const d = diceProblem(v), du = /^([1-9]\d*) (round|minute|hour|day)s?$/.exec(v), c = /^([\d,]{1,12}) (CP|SP|EP|GP|PP)$/.exec(v);
      if (d) say(`dice ${d}`);
      if (du && +du[1] > HOMEBREW_DURATIONS[du[2]]) say(`a duration of ${thousands(+du[1])} ${du[2]}s is too long; the most is ${HOMEBREW_DURATIONS[du[2]]}`);
      if (c) { const gp = +c[1].replace(/,/g, '') * COIN_GP[c[2]]; if (gp > HOMEBREW_COST) say(`a price of ${c[1]} ${c[2]} is ${thousands(Math.round(gp))} gold pieces; the most is ${thousands(HOMEBREW_COST)} gold pieces`); }
    } else if (Array.isArray(v)) for (const x of v) stack.push(x);
    else if (v && typeof v === 'object') for (const k of Object.keys(v)) stack.push(v[k]);
  }
}

// The type of every field, by the shape that holds it (the shapes of SHAPES; a step's is `step.<kind>`):
//   b true or false, t true, s text, id a kebab-case name of at most 60 letters, id[] a list of them, i a number (its range is in HOMEBREW_RANGES), n a number (a fraction may be), d dice, o an object,
//   a a list, s[] a list of text, i[] a list of numbers, '|' either; '*' is the type of every key of a map; '?' is checked by the
//   kind's own linter alone (a feature's grants have many shapes).
const WORDS = { id: 'a kebab-case name', 'id[]': 'a list of kebab-case names', b: 'true or false', t: 'true', s: 'text', i: 'a whole number', n: 'a number', d: 'dice like 2d6+3', o: 'an object', a: 'a list', 's[]': 'a list of text', 'i[]': 'a list of numbers', 'o[]': 'a list of objects' };
const isId = (x) => typeof x === 'string' && x.length <= 60 && ID.test(x);
const fits = (spec, v) => spec.split('|').some((t) => (t === 'id' ? isId(v) : t === 'id[]' ? Array.isArray(v) && v.every(isId) : t === 'b' ? typeof v === 'boolean' : t === 't' ? v === true : t === 's' ? typeof v === 'string' : t === 'i' || t === 'n' ? typeof v === 'number'
  : t === 'd' ? typeof v === 'string' && (DICE.test(v) || /^\d{1,3}$/.test(v)) && v.length > 0 : t === 'o' ? !!v && typeof v === 'object' && !Array.isArray(v) : t === 'a' ? Array.isArray(v)
  : t === 's[]' ? Array.isArray(v) && v.every((x) => typeof x === 'string') : t === 'i[]' ? Array.isArray(v) && v.every((x) => typeof x === 'number') : t === '?'));
const describe = (spec) => spec.split('|').map((t) => WORDS[t] ?? t).join(' or ');
// Every step shape also takes the margin guards of a step under a save's failure (#1605: `failedBy`, `failedByLess`), added below the table.
const HOMEBREW_TYPES_BASE = ({
  spells: { id: 's', name: 's', source: 's', level: 'i', school: 's', classes: 'id[]', time: 's', range: 'i|s', components: 'id[]', duration: 's', concentration: 'b', ritual: 'b', target: 'o', effects: 'a', higher: 'o', tier: 's', checked: 'b', text: 's', kinds: 's[]', choice: 'o', costly: 'b', terrain: 'o', zone: 'o', reaction: 'o', roll: 's', hit: 'o', again: 'o', pry: 's', material: 'o|a' },
  monsters: { id: 's', name: 's', source: 's', size: 's', type: 's', cr: 'n', xp: 'i', pb: 'i', ac: 'i', hp: 'i', speed: 'o', senses: 'o', abilities: 'o', initiative: 'i', languages: 's[]', skills: 'o', resist: 's[]', vulnerable: 's[]', immune: 's[]', conditionImmune: 's[]', saves: 'o', hover: '?', mount: 's', traits: 'a', actions: 'a', legendary: 'o', tier: 's', checked: 'b', text: 's' },
  items: { id: 's', name: 's', category: 's', rarity: 's', attune: 'b|o', wear: 's', base: 'o', bonus: 'i', damageType: 's', properties: 's[]', trained: 'b|s[]', mithral: 'b', grants: 'o', variant: 's', charges: 'o', activate: 'a', tier: 's', source: 's', checked: 'b', text: 's' },
  feats: { id: 's', name: 's', category: 's', prerequisite: 'o', repeatable: 's|b', tier: 's', source: 's', checked: 'b', text: 's', increase: 'o', proficiencies: 'o', spellPick: 'o', grants: 'o' },
  objects: { id: 's', name: 's', kind: 's', source: 's', tier: 's', checked: 'b', text: 's', states: 'o', initial: 's', use: 'a', triggers: 'a', find: 'o', dc: 'o', connects: 'b', magic: 'b', hp: 'i', breaks: 's', size: 's', loose: 'b', reset: 'o', carries: 't', deck: 's', floats: 't' },
  weapons: { id: 's', name: 's', category: 's', kind: 's', damage: 'd', type: 's', properties: 's[]', mastery: 's', range: 'i[]', versatile: 'd', ammo: 's', twoHandedUnlessMounted: '?', weight: 'n', cost: 's|i', source: 's', checked: 'b' },
  armour: { id: 's', name: 's', category: 's', ac: 'i', dex: 'i|s', stealth: 's', strength: 'i', weight: 'n', cost: 's|i', source: 's', checked: 'b' },
  subclasses: { id: 's', name: 's', class: 's', source: 's', checked: 'b', text: 's', spells: 'o', features: 'a', dmNotes: 's' },
  feature: { id: 's', name: 's', level: 'i', tier: 's', checked: 'b', text: 's', uses: 'o', grants: 'o', options: 'a', pick: 'i|o', dmNotes: 's' },
  option: { id: 's', name: 's', text: 's', tier: 's', grants: 'o', requires: 'o', uses: 'o', feat: 's' },
  species: { id: 's', name: 's', source: 's', checked: 'b', tier: 's', text: 's', type: 's', sizes: 's[]', speed: 'i', ability: 's[]', features: 'a', lineage: 'o', dmNotes: 's' },
  lineage: { name: 's', options: 'a' },
  lineageOption: { id: 's', name: 's', text: 's', features: 'a' },
  speciesFeature: { id: 's', name: 's', level: 'i', tier: 's', checked: 'b', text: 's', uses: 'o', grants: 'o', options: 'a', pick: 'i|o', feat: 's', dmNotes: 's' },
  innate: { spells: 'id[]', pick: 'o', ability: 's' }, innatePick: { list: 'id', level: 'i', n: 'i' },
  speciesOption: { id: 's', name: 's', text: 's', tier: 's', grants: 'o', requires: 'o', uses: 'o' },
  featureUses: { max: 'i|o', recharge: 's|o', short: 'i' },
  requires: { level: 'i', option: 's', spell: 's' },
  spellMap: { '*': 's[]' },
  target: { self: 'b', creature: 'o', area: 'o', near: 'i', object: 'o', wall: 'o' },
  area: { shape: 's', size: 'i', range: 'i', width: 'i', height: 'i', exceptCaster: 'b', types: 's[]', choose: 'i', count: 'i', placed: 'b', space: 's', path: 'b', ring: 'o' },
  ring: { size: 'i', height: 'i' },
  creature: { count: 'i', repeat: 'b', within: 'i', reach: 'i', range: 'i[]', types: 's[]', dead: 'b', held: 'b', see: 'b' },
  modifier: { on: 's', op: 's', value: 'i|s|o', types: 's[]', scope: 'o', against: 's', uses: 'i', once: 's', onFail: 'b', after: 'b', cost: 's', except: 's', stack: 'b', spell: 's', from: 's[]', magic: 'b', when: 's[]', atLeast: 'i', fades: 's', inZone: 'b', opposite: 'b', within: 'i', hover: 'b', unsensed: 'b' },
  value: { perLevel: 'i', column: 's', mod: 's', min: 'i', die: 's', byLevel: 'o', prof: 'i', base: 'i', ability: 's', speed: 'i' },
  scope: { skill: 's', ability: 's', condition: 's', tool: 's', sense: 's', surface: 's', find: 'b', sleep: 'b' },
  ends: { on: 's', after: 's', of: 's', by: 's', save: 's', at: 's', dc: 'i', orDamaged: 'b', keeps: 'b', whole: 'b', damaged: 's', tally: 'i', onFails: 'a', stays: 'b', shake: 'b', second: 'b' },
  higher: { level: 'o', targets: 'o', slot: 'o', range: 'o', duration: 'o' },
  again: { time: 's', aim: 's', open: 'b', move: 'i', moves: 'b', turn: 'b', shift: 'b', direct: 'b', unsaved: 'b', bolts: 'b', target: 'o', range: 'i|s', effects: 'a', higher: 'o', ends: 'b', other: 'o', lights: 'i' },
  other: { target: 'o', range: 'i|s', effects: 'a', higher: 'o' },
  slot: { damage: 'd', heal: 'd', tempHp: 'd', times: 'i', targets: 'i', value: 'i', hours: 'i', size: 'i', allDamage: 'b' },
  choice: { of: 's', from: 's[]' },
  zone: { on: 's[]', once: 's', atCast: 'b', spare: 'b', budget: 'i', effects: 'a', move: 'i', seen: 'b', foes: 'b', hold: 'b', with: 's', beside: 'o', ward: 'b|s', caster: 'a', still: 'b', drift: 'o', wane: 'o', phases: 'a', anchor: 's', touch: 'o', light: 'o', side: 'i', wind: 'b', lights: 'b', fissures: 'b' },
  phase: { from: 'i', to: 'i', effects: 'a', bolts: 'o', terrain: 'o', manual: 's' },
  bolts: { count: 'i', effects: 'a' },
  drift: { feet: 'i', choose: 'b', carry: 'b' },
  wane: { height: 'i', dice: 'i' },
  beside: { feet: 'i', modifier: 'o' },
  terrain: { difficult: 'b|s', obscured: 's', gas: 'b', noRanged: 'b', lasts: 's', silence: 'b', light: 'i', bright: 'b', dark: 'b', globe: 'b', shell: 'b', size: 'i', cost: 'i', toward: 'b', disperses: 's', onObject: 'b' },
  reaction: { on: 's', blocks: 's[]', of: 's[]', ac: 'i', attack: 's', manual: 's' },
  material: { item: 's|a', gp: 'n', consumed: 't', note: 's', also: 's[]', says: 's', count: 'i', together: 't', stuff: 't', coin: 't', weapon: 't' },
  hitRider: { with: 's' },
  bond: { kind: 's', turn: 's', orders: 's', range: 'i', at0: 's', ends: 's[]', leash: 'i', noAttack: 'b', mount: 's', first: 's', cost: 's', thing: 'b', teleport: 'i' },
  count: { slot: 'i', base: 'i', above: 'i' },
  over: { speed: 'o' },
  forms: { type: 's', cr: 'n' },
  legendary: { actions: 'o', resistance: 'o', lair: 'o' },
  legendaryActions: { uses: 'i', options: 'a' },
  legendaryOption: { id: 'id', name: 's', text: 's', cost: 'i', move: 'o', use: 'id[]', target: 'o', effects: 'a', again: 's', manual: 's' },
  legendaryMove: { speed: 's', mode: 's', provokes: 'b', after: 'b' },
  legendaryResistance: { day: 'i' },
  legendaryLair: { uses: 'i', resistance: 'i', xp: 'i' },
  trait: { id: 'id', name: 's', text: 's', modifiers: 'a', reaction: 'o', dragFree: 'b', flyby: 'b', cast: 'o' },
  monsterCast: { ability: 's', dc: 'i', attack: 'i', groups: 'a', inAc: 'id[]' },
  monsterCastGroup: { spells: 'id[]', atWill: 't', day: 'i', level: 'i', self: 't' },
  action: { id: 'id', name: 's', text: 's', time: 's', target: 'o', effects: 'a', uses: 'o', recharge: 'i[]', multiattack: 'a|o' },
  uses: { per: 's', n: 'i' },
  attackEntry: { action: 's|s[]', times: 'i' },
  orList: { or: 'a' },
  abilities: { str: 'i', dex: 'i', con: 'i', int: 'i', wis: 'i', cha: 'i' },
  state: { name: 's', blocks: 's[]', hidden: 'b', light: 'o' },
  light: { bright: 'i', dim: 'i' },
  objectDc: { save: 'i', find: 'i' },
  find: { to: 's', action: 's', skill: 's', feet: 'i', note: 's', then: 'o' },
  findThen: { to: 's', action: 's', skill: 's', feet: 'i', dc: 'i', note: 's' },
  trigger: { on: 's', from: 's[]', to: 's', feet: 'i', who: 's', area: 'i', cone: 'i', calm: 'b', effects: 'a' },
  reset: { from: 's', to: 's', times: 'i' },
  use: { id: 'id', name: 's', from: 's[]', to: 's', time: 's', key: 'b', check: 'o', cost: 'o', effects: 'a', onFail: 'o', tells: 's' },
  useFail: { to: 's', effects: 'a' },
  useCost: { item: 's', bundle: 'i' },
  check: { ability: 's', skill: 's', tool: 'id', dc: 'i' },
  activate: { name: 's', time: 's', cost: 'i', consumed: 'b', spell: 'id', level: 'i', upTo: 'i', self: 'b', dc: 'i', effects: 'a', hit: 'o', duration: 's', switch: 'o' },
  switch: { on: 's', off: 's', why: 's', light: 'o' },
  itemHit: { with: 's', melee: 'b' },
  nextHit: { effects: 'a' },
  attune: { by: 's[]', spellcaster: 'b' },
  base: { weapon: 's|s[]', armour: 's|s[]' },
  charges: { max: 'i', regain: 'd' },
  prerequisite: { level: 'i', abilities: 'o', feature: 's' },
  anyAbility: { any: 's[]', min: 'i' },
  increase: { from: 's[]', points: 'i', max: 'i' },
  proficiencies: { n: 'i' },
  spellPick: { lists: 's[]', abilities: 's[]', cantrips: 'i', level1: 'i' },
  freeCast: { list: 'id', maxLevel: 'i', spells: 'id[]', atWill: 'b', self: 'b', dark: 'b', sureSave: 'b', maxTemp: 'b', time: 's', forms: 'id[]', types: 's[]', ends: 's[]', cost: 'o', components: 's', level: 'i' },
  freeCastCost: { slot: 't', uses: 'id' },
  triggers: { attackAction: 'o', opportunityHit: 'o' }, attackTrigger: { modifiers: 'a' }, hitTrigger: { move: 's' },
  formOf: { of: 'id', maxCr: 'n|o', types: 's[]', typesMaxCr: 'n|o', forms: 'id[]', tempHp: 'i|o', cost: 'o' },
  formCost: { resource: 'id', n: 'i' },
  grants: { modifiers: 'a', aura: 'o', abilityBonus: 'o', setAbility: 'o', senses: 'o', senseRange: 'o', speeds: 'o|s[]', resist: 's[]', conditionImmune: 's[]', armouredAc: 'i', bareAc: 'i', rangedAttack: 'i', spells: 's[]', bonusActs: 's[]', saves: 's|s[]' },
  aura: { range: 'i|o', modifiers: 'a', immune: 's[]' },
  speedMap: { '*': 'i' }, senseMap: { '*': 'i' }, skillMap: { '*': 'i' }, saveMap: { '*': 'i' }, abilityMap: { '*': 'i' }, levelMap: { '*': 'i|d' }, durationMap: { '*': 's' },
  states: { '*': 'o' }, 'trait[]': { '*': 'o' }, 'monsterCastGroup[]': { '*': 'o' }, 'phase[]': { '*': 'o' }, 'legendaryOption[]': { '*': 'o' }, 'action[]': { '*': 'o' }, 'modifier[]': { '*': 'o' }, 'trigger[]': { '*': 'o' }, 'use[]': { '*': 'o' }, 'activate[]': { '*': 'o' }, 'attackEntry[]': { '*': 'o' }, 'feature[]': { '*': 'o' }, 'option[]': { '*': 'o' }, 'speciesFeature[]': { '*': 'o' }, 'speciesOption[]': { '*': 'o' }, 'lineageOption[]': { '*': 'o' }, 'material[]': { '*': 'o' },
  'step.attack': { attack: 's', kind: 's', bonus: 'i', advantageIf: 's[]', leap: 'i', onHit: 'a', onMiss: 'a' },
  'step.save': { save: 's', dc: 'i', around: 'i', half: 'b', advantageIf: 's[]', succeedIf: 's[]', types: 'o', sleep: 's', onFail: 'a', onSuccess: 'a' },
  'step.damage': { damage: 'd', type: 's', times: 'i|d', onZero: 'a', onKill: 'a', withHit: 'b', explode: 'b' },
  'step.heal': { heal: 'd|o', addMod: 'b', atLeast: 'i', rest: 's' }, 'step.maxHp': { maxHp: 'o' }, 'step.abilityDrop': { abilityDrop: 'o' }, 'step.tempHp': { tempHp: 'd', addMod: 'b', atLeast: 'i' },
  'step.condition': { condition: 's', ends: 'o', escape: 'i|o', largest: 's', holds: 'i', escapeDis: 'b', whileHeld: 'b', whileIn: 'b', cureSave: 's', whileCond: 's', dominate: 'b', noActions: 'b', noStand: 'b' }, 'step.modifier': { modifier: 'o', ends: 'o', to: 's', whileCond: 's', allies: 'i' },
  'step.move': { move: 'i|s', dir: 's', largest: 's', reaction: 'b' }, 'step.fall': { fall: 'i|s' }, 'step.set': { set: 's', of: 's', from: 's' }, 'step.reveal': { reveal: 's' }, 'step.resource': { resource: 's' },
  'step.counter': { counter: 's' }, 'step.teleport': { teleport: 'i|s', see: 'b', blocked: 'a', familiarity: 's', bring: 'o', node: 'b' }, 'step.cure': { cure: 's[]' }, 'step.kill': { kill: 'b' }, 'step.remains': { remains: 's' },
  'step[]': { '*': 'o' },
  'step.endConcentration': { endConcentration: 'b' }, 'step.imbue': { imbue: 'o' }, 'step.weaponAttack': { weaponAttack: 'o' }, 'step.nextHit': { nextHit: 'o' }, 'step.noCast': { noCast: 'o' }, 'step.grant': { grant: 'o' }, 'step.stabilize': { stabilize: 'b' }, 'step.resize': { resize: 's' }, 'step.polymorph': { polymorph: 's', cr: 'n', types: 's[]', not: 's[]', size: 's', keep: 's[]', early: 'b' }, 'step.light': { light: 'o', replaces: 'b', object: 'b', anyObject: 'b', ends: 'o', to: 's' }, 'step.dispel': { dispel: 'i', dc: 'i', zones: 'id[]' }, 'step.revive': { revive: 'i|s', within: 'i', unit: 's' }, 'step.eachTurn': { eachTurn: 'a', atZero: 'b', whileCond: 's', allies: 'i' }, 'step.afterEnd': { afterEnd: 'a' }, 'step.extraAction': { extraAction: 'a' }, 'step.bonusAct': { bonusAct: 's[]' }, 'step.endSpell': { endSpell: 'b' }, 'step.release': { release: 'b' }, 'step.arm': { arm: 'o' }, 'step.command': { command: 's' }, 'step.ward': { ward: 's' }, 'step.sense': { sense: 's', feet: 'i' }, 'step.cut': { cut: 'i' }, 'step.meld': { meld: 'b' }, 'step.banish': { banish: 'b', home: 's[]', forever: 'b' }, 'step.water': { water: 'o' }, 'step.overgrow': { overgrow: 'b' }, 'step.objects': { objects: 'o' }, 'step.wall': { wall: 'o' }, 'step.glyph': { glyph: 's' }, 'step.portal': { portal: 'b' }, 'step.lights': { lights: 'o' }, 'step.upfall': { upfall: 'b' }, 'step.levitate': { levitate: 'b' }, 'step.confuse': { confuse: 'b', ends: 'o' }, 'step.manual': { manual: 's', named: 'b' },
  arm: { damage: 's', type: 's', addMod: 'b', time: 's', range: 'i' },
  water: { mode: 's', by: 'i', size: 'i' },
  wall: { panels: 'i' },
  bring: { count: 'i', within: 'i', size: 's' },
  grant: { item: 'id', count: 'i' },
  lights: { count: 'i', dim: 'i', apart: 'i' },
  weaponAttack: { abil: 's', types: 's[]', extra: 'o' },
  imbue: { weapons: 'id[]', melee: 'b', nonmagical: 'b', abil: 's', die: 's|o', plus: 'i|o', attackAdd: 'i|o', types: 's[]', extra: 's|o', extraType: 's', uses: 'i', per: 's' },
  'step.summon': { summon: 's', forms: 'o|s[]', types: 's[]', variants: 's[]', count: 'i|o', reassert: 'o', on: 's', over: 'o', one: 's', bond: 'o' },
  'step.manual': { manual: 's', named: 'b' },
});
export const HOMEBREW_TYPES = Object.freeze(Object.fromEntries(Object.entries(HOMEBREW_TYPES_BASE).map(([k, v]) => [k, k.startsWith('step.') && k !== 'step[]' ? { ...v, failedBy: 'i', failedByLess: 'i' } : v])));
// The check a key gets while the key lists are walked: its type, in words, or null.
function typeProblem(shape, key, value) {
  const T = HOMEBREW_TYPES[shape];
  const spec = T?.[key] ?? T?.['*'] ?? (shape.startsWith('step.') && (key === 'when' || key === 'ifChoice') ? 's[]' : shape.startsWith('step.') && (key === 'failedBy' || key === 'failedByLess') ? 'i' : undefined);
  if (!spec || spec === '?' || fits(spec, value)) return null;
  // Dice refused for a count or a bound say why, as a typed record's attack does (`diceWhy`; #1418, T186 (4)).
  return `must be ${describe(spec)}${spec.split('|').includes('d') ? diceWhy(value) : ''}`;
}

const PACK_DOC_KEYS = ['format', 'v', 'pack', ...HOMEBREW_ENTRY_KINDS];
// The sentence for a key of a pack document that is not a kind of homebrew (the registry says the same; `classes` has its own).
export const packKeyProblem = (k) => (k === 'classes'
  ? 'pack: "classes" cannot be homebrew: a homebrew class is not possible yet; a subclass of an SRD class is (`subclasses`)'
  : `pack: "${k}" cannot be homebrew (the kinds are ${HOMEBREW_ENTRY_KINDS.join(', ')})`);
const PACK_HEAD_KEYS = ['id', 'name', 'version', 'license', 'attribution'];
// What strict mode needs for a pack: the document's own shape checked, and the options for each entry.
function strictOptions(doc, opts, problems) {
  const homebrew = !!opts.strict, id = doc?.pack?.id;
  if (homebrew) {
    for (const k of Object.keys(doc)) if (!PACK_DOC_KEYS.includes(k)) problems.push(packKeyProblem(k));
    for (const k of HOMEBREW_ENTRY_KINDS) if (doc[k] !== undefined && !Array.isArray(doc[k])) problems.push(`${k}: must be a list`);
    if (doc.format !== 'hextable-pack' || doc.v !== 1) problems.push('pack: format must be "hextable-pack", v 1');
    const head = doc.pack;
    if (head && typeof head === 'object') {
      for (const k of Object.keys(head)) if (!PACK_HEAD_KEYS.includes(k)) problems.push(`pack: "${k}" is not something a pack has (it has ${PACK_HEAD_KEYS.join(', ')})`);
      if (head.version !== undefined && !(isInt(head.version) && head.version >= 1)) problems.push('pack: version is a whole number from 1');
    }
    for (const k of HOMEBREW_ENTRY_KINDS) if (Array.isArray(doc[k])) doc[k].forEach((x) => { if (!x || typeof x !== 'object' || Array.isArray(x)) problems.push(`${k}: an entry is not an object`); });
    if (typeof id === 'string' && (id === SRD_PACK_ID || (opts.srd ?? SRD_REF)?.pack === id)) problems.push(`pack: "${id}" is the SRD pack's id`);
  }
  return { homebrew, pack: id, srd: opts.srd };
}
// The SRD pack id a homebrew pack may not take, and the SRD's entries (their ids and names): `useSrdReference` is called by
// registry.js with the content lookups, so a caller of lintPack or lintEntry passes nothing and still gets the rule.
const SRD_PACK_ID = 'srd52';
let SRD_REF = null;
export function useSrdReference(ref) { SRD_REF = ref; }
const CONFUSABLE = { '\u0430': 'a', '\u0435': 'e', '\u043e': 'o', '\u0440': 'p', '\u0441': 'c', '\u0443': 'y', '\u0445': 'x', '\u0456': 'i', '\u0458': 'j', '\u0455': 's', '\u04bb': 'h', '\u0501': 'd',
  '\u0391': 'a', '\u0392': 'b', '\u0395': 'e', '\u0397': 'h', '\u0399': 'i', '\u039a': 'k', '\u039c': 'm', '\u039d': 'n', '\u039f': 'o', '\u03a1': 'p', '\u03a4': 't', '\u03a7': 'x', '\u03b9': 'i', '\u03bf': 'o', '\u03bd': 'v', '\u0131': 'i' };
// A name as it reads: NFKD, marks removed, case folded, look-alike letters made Latin, and only letters and digits kept ("Fire-ball", "Fire_ball" and "F\u00edreball" are "fireball").
export const nameKey = (s) => s.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().replace(/\u00df/g, 'ss').replace(/[\u0391-\u03bf\u0430-\u0501\u0131]/g, (c) => CONFUSABLE[c] ?? c).replace(/[^\p{L}\p{Nd}]/gu, '');
const SRD_POOLS = new WeakMap();
function srdPools(classes) {
  let pools = SRD_POOLS.get(classes);
  if (!pools) {
    pools = new Set();
    for (const c of Object.values(classes)) for (const f of [...(c.features ?? []), ...(c.subclass?.features ?? [])]) { if (f.uses) pools.add(f.id); for (const o of f.options ?? []) if (o.uses) pools.add(o.id); }
    SRD_POOLS.set(classes, pools);
  }
  return pools;
}
// What homebrew subclasses are held against: the SRD's own, read from its classes (and from `ref.subclasses`, but never a homebrew id in it).
function subclassReference(ref) {
  const out = srdSubclassesOf(classTableOf(ref));
  for (const [id, v] of Object.entries(ref?.subclasses ?? {})) if (!id.startsWith('hb-')) out[id] = v;
  return out;
}
const SRD_NAMES = new WeakMap();
function srdNames(table) {
  let names = SRD_NAMES.get(table);
  if (!names) { names = new Set(); for (const id of Object.keys(table)) if (typeof table[id]?.name === 'string') names.add(nameKey(table[id].name)); SRD_NAMES.set(table, names); }
  return names;
}
// What strict mode checks of an entry's shape: the key lists, the type of every value and, for homebrew, every number and
// every dice string. When it says anything, the kind's own linter is not run: it reads what the types now vouch for.
function lintShape(kind, e, say, { homebrew }) {
  if (!HOMEBREW_ENTRY_KINDS.includes(kind)) { if (homebrew) say(`${kind} cannot be homebrew`); return 0; }
  let bad = 0;                                                   // wrong types and numbers: what the kind's linter must not be given
  lintKeys(kind, e, say, (shape, key, value, path) => {
    // Extra familiar forms are not for homebrew yet (#414): a feature that adds forms could make any SRD monster a familiar.
    if (homebrew && shape === 'freeCast' && key === 'forms') { bad++; say('A homebrew feature cannot add familiar forms yet.'); return; }
    // Nor what changes a familiar or lets it attack (#464): a feat could otherwise arm any caster's familiar.
    if (homebrew && shape === 'grants' && (key === 'invest' || key === 'forgoAttack')) { bad++; say('A homebrew feature cannot change a familiar or let it attack yet.'); return; }
    // Nor a swap of a spell slot for a use of a pool, or the other way round (#726 job 7): the engine's limits for it are not in the homebrew tables yet.
    if (homebrew && shape === 'grants' && key === 'swap') { bad++; say('A homebrew feature cannot swap a spell slot for a use of a pool yet (swap).'); return; }
    // Nor may a feat or an item change what a class feature's form is (#516): `formOf` is for the features of a subclass.
    if (homebrew && shape === 'grants' && key === 'formOf' && kind !== 'subclasses') { bad++; say('Only a subclass\'s feature can change the form of a class feature (formOf).'); return; }
    // Nor may a feat or an item state a trigger on what its holder does (#534): `triggers` is for the features of a subclass.
    if (homebrew && shape === 'grants' && key === 'triggers' && kind !== 'subclasses') { bad++; say('Only a subclass\'s feature can state a trigger on what its holder does (triggers).'); return; }
    // The spells of a subclass are by class level: a whole number from 3 to 20.
    if (shape === 'spellMap' && !/^(?:[3-9]|1\d|20)$/.test(String(key))) { bad++; say(`spells: "${String(key).slice(0, 20)}" is not a class level from ${SUBCLASS_FIRST} to ${LEVELS}`); return; }
    // A subclass's damage, healing or Temporary Hit Points may be an amount of its class (`{ column: 'bardic-die' }`, `{ mod, min, die }`): the feature linter checks it
    // against the class's table. Nothing else may carry one: the engine reads dice there.
    const featured = kind === 'subclasses' || kind === 'species';      // a species' features are class features too (species.md, Decision 1): the feature linter checks its amounts
    if (featured && (shape === 'step.damage' || shape === 'step.heal' || shape === 'step.tempHp') && key === shape.slice(5) && value && typeof value === 'object' && !Array.isArray(value)) return;
    // And a save step's DC may be an ability of the class (`dc: 'wis'`: 8 + Proficiency Bonus + its modifier), which the feature linter checks.
    if (featured && shape === 'step.save' && key === 'dc' && typeof value === 'string') return;
    // A heal or Temporary Hit Points step may add an ability's modifier (`addMod: 'wis'`), as a class feature's may.
    if (featured && (shape === 'step.heal' || shape === 'step.tempHp') && key === 'addMod' && typeof value === 'string') return;
    const t = typeProblem(shape, key, value); if (t) { bad++; say(`${path} ${t}`); }
  });
  if (homebrew && !bad) lintNumbers(kind, e, (m) => { bad++; say(m); });
  return bad;
}
// The homebrew rules for an entry that passed its kind's linter: id, source, `checked` and the name (Decision 1).
function lintRules(kind, e, say, { homebrew, pack, srd }) {
  if (!homebrew || !HOMEBREW_ENTRY_KINDS.includes(kind)) return;
  const ref = srd ?? SRD_REF;
  lintUnchecked(kind, e, say);
  // A freeCast's cost names a feature that has uses: one of the SRD's (a homebrew feat has none of its own).
  const cu = e.grants?.freeCast?.cost?.uses;
  if (kind === 'feats' && typeof cu === 'string' && !(ref?.classes && srdPools(ref.classes).has(cu))) say(`its freeCast cost names "${cu}", which is not a feature with uses in the SRD`);
  // `freeCast.level` (#1042) is no lower than the level of each SRD spell it names (a spell of the pack is held to it in its own linter, where the pack's spells are known).
  const fcl = e.grants?.freeCast;
  if (kind === 'feats' && isInt(fcl?.level) && Array.isArray(fcl.spells)) for (const id of fcl.spells) { const sd = typeof id === 'string' && ID.test(id) ? spellLookup(ref, pack, new Map())(id) : undefined; if (sd && typeof sd.level === 'number' && (sd.level === 0 || sd.level > fcl.level)) say(sd.level === 0 ? `freeCast.level is for a spell of level 1 or more: "${id}" is a cantrip` : `freeCast.level ${fcl.level} is lower than the level of "${id}" (${sd.level})`); }
  const prefix = `hb-${pack}-`;
  // The SRD's subclasses live inside its classes, so its reference for them is read from the classes (and never holds a homebrew id).
  const table = kind === 'subclasses' ? subclassReference(ref) : ref?.[kind];
  if (kind === 'subclasses') for (const f of Array.isArray(e.features) ? e.features : []) {
    const wrong = (x) => typeof x !== 'string' || !x.startsWith(prefix) || !ID.test(x.slice(prefix.length));
    if (f && typeof f === 'object' && f.checked !== false && typeof f.checked === 'boolean') say(`feature ${shortId(f)}: homebrew is not checked against any rulebook: \`checked\` must be false`);
    if (f && typeof f === 'object' && typeof f.id === 'string' && wrong(f.id)) say(`feature ${shortId(f)}: a feature id is "${prefix}" followed by a kebab-case name, so it can never be the id of a class feature (whose uses and choices it would share)`);
    for (const o of Array.isArray(f?.options) ? f.options : []) if (o && typeof o === 'object' && o.feat === undefined && wrong(o.id)) say(`feature ${shortId(f)}: option ${shortId(o)}: an option id is "${prefix}" followed by a kebab-case name`);
  }
  // A species (species.md, Decision 5): the id, every feature id and every lineage option id carry the prefix, and no feature claims to be checked.
  if (kind === 'species') {
    const wrong = (x) => typeof x !== 'string' || !x.startsWith(prefix) || !ID.test(x.slice(prefix.length));
    for (const o of Array.isArray(e.lineage?.options) ? e.lineage.options : []) if (o && typeof o === 'object' && wrong(o.id)) say(`lineage ${shortId(o)}: a lineage option id is "${prefix}" followed by a kebab-case name`);
    for (const f of speciesFeaturesOf(e)) {
      if (f && typeof f === 'object' && f.checked !== false && typeof f.checked === 'boolean') say(`feature ${shortId(f)}: homebrew is not checked against any rulebook: \`checked\` must be false`);
      if (f && typeof f === 'object' && typeof f.id === 'string' && wrong(f.id)) say(`feature ${shortId(f)}: a feature id is "${prefix}" followed by a kebab-case name, so it can never be the id of an SRD species' feature`);
    }
  }
  if (typeof e.id !== 'string' || !e.id.startsWith(prefix) || !ID.test(e.id.slice(prefix.length))) {
    const taken = typeof e.id === 'string' && table && Object.hasOwn(table, e.id);
    say(taken ? `"${e.id}" is the id of an SRD entry, and homebrew cannot replace it: give it an id that starts "${prefix}"`
      : `a homebrew id is "${prefix}" followed by a kebab-case name, like "${prefix}ember-burst"`);
  }
  if (e.checked !== false) say('homebrew is not checked against any rulebook: `checked` must be false');
  if (e.source !== `homebrew:${pack}`) say(`its source must be "homebrew:${pack}"`);
  if (typeof e.name === 'string' && table && srdNames(table).has(nameKey(e.name))) say(`the name "${e.name}" is the name of an SRD ${kind === 'armour' ? 'armour' : kind === 'subclasses' ? 'subclass' : kind === 'species' ? 'species' : kind.replace(/s$/, '')}: give it a name of its own, so nobody takes it for the SRD's`);
}

// One entry of one kind, by the linter of its kind (Decision 6). Strict by default: then the entry's budget first (and
// nothing else if it fails), the closed key lists, and the homebrew rules for `ctx.pack`, the homebrew pack's id.
//   ctx: { strict = true, pack, srd: { spells: { id: ... }, ... } (the SRD's ids, for a plainer sentence),
//          spells, weapons, armour (ids an item may name: Sets or lists), keys (the key lists alone, not strict),
//          limits }
// Only checks of one entry: what lintPack checks across a pack (duplicate ids, what a summon names) is not done here.
const ENTRY_LINTERS = {
  spells: lintSpell, monsters: (e, say) => lintMonster(e, say), summons: lintSummonBlock, conditions: lintCondition, objects: lintObject, classes: lintClass,
  weapons: lintWeapon, armour: lintArmour, feats: lintFeatDef, items: lintItem,
  species: (e, say, c) => lintSpecies(e, say, { spell: spellLookup(c?.srd ?? SRD_REF, c?.pack, c?.spells), list: (id) => (classTableOf(c?.srd ?? SRD_REF) ? Object.hasOwn(classTableOf(c?.srd ?? SRD_REF), id) : undefined) }),
  subclasses: (e, say, c) => lintSubclass(e, say, { srd: c?.srd, feat: featLookup(c?.pack, c?.feats), weapon: weaponLookup(c?.srd ?? SRD_REF, c?.pack, c?.weapons), spell: spellLookup(c?.srd ?? SRD_REF, c?.pack, c?.spells), monster: monsterLookup(c?.srd ?? SRD_REF, c?.pack, undefined) }),
};
const asSet = (x) => (x === undefined || x === null ? undefined : x instanceof Set ? x : new Set(x));
export function lintEntry(kind, entry, ctx = {}) {
  // Never throws, whatever it is given (a wrong kind, no pack, an entry that is not the shape it must be): sentences.
  try { return lintEntryCore(kind, entry, ctx ?? {}); } catch { return [`${typeof kind === 'string' ? kind : 'entry'}/${shortId(entry)}: could not be checked, because something in it is not the shape an entry has`]; }
}
function lintEntryCore(kind, entry, ctx) {
  if (typeof kind !== 'string' || !Object.hasOwn(ENTRY_LINTERS, kind)) return [`lintEntry: unknown kind (one of ${Object.keys(ENTRY_LINTERS).join(', ')})`];
  const strict = ctx.strict ?? true;
  if (strict && !HOMEBREW_ENTRY_KINDS.includes(kind)) return [`${kind}/${shortId(entry)}: ${kind} cannot be homebrew`];
  if (strict && !(typeof ctx.pack === 'string' && ID.test(ctx.pack))) return [`${kind}/${shortId(entry)}: strict mode needs the homebrew pack's id (ctx.pack)`];
  if (strict) { const over = budgetEntry(kind, entry, ctx.limits); if (over.length) return over; }
  if (!entry || typeof entry !== 'object' || Array.isArray(entry)) return [`${kind}: an entry is not an object`];
  const problems = [], say = (m) => problems.push(`${kind}/${shortId(entry)}: ${m}`);
  const o = { homebrew: strict, pack: ctx.pack, srd: ctx.srd };
  if ((strict || ctx.keys) && lintShape(kind, entry, say, o) && strict) return problems;
  ENTRY_LINTERS[kind](entry, say, { feats: ctx.feats, weapons: asSet(ctx.weapons), armour: asSet(ctx.armour), spells: ctx.spells instanceof Map ? ctx.spells : asSet(ctx.spells) ?? null, srd: ctx.srd, pack: ctx.pack });
  if (strict || ctx.keys) lintRules(kind, entry, say, o);
  return problems;
}

// ---------- clarifications (docs/specs/spells-on-the-sheet.md, "Clarifications on the spell card") ----------
// content/clarifications.js is { [spell id]: [{ by, text }] }: what people look up about a spell, kept apart from the SRD entries. It is not SRD text and not rules,
// and no engine code reads it; the spell card shows it, each line under its label. This is its checker: `npm run content` and clarifications.test.js run it.
export const CLARIFICATION_BY = ['official', 'common', 'open'];
export const CLARIFICATION_MAX_TEXT = 240;
export const CLARIFICATION_MAX_PER_SPELL = 6;
export function lintClarifications(table, spellIds) {
  const problems = [], known = spellIds instanceof Set ? spellIds : new Set(spellIds);
  if (!table || typeof table !== 'object' || Array.isArray(table)) return ['clarifications: not a table of spell ids'];
  for (const [id, list] of Object.entries(table)) {
    const at = `clarifications/${id}`;
    if (!known.has(id)) problems.push(`${at}: not a spell in the pack`);
    if (!Array.isArray(list) || !list.length) { problems.push(`${at}: needs a list of lines`); continue; }
    if (list.length > CLARIFICATION_MAX_PER_SPELL) problems.push(`${at}: ${list.length} lines, at most ${CLARIFICATION_MAX_PER_SPELL}`);
    const seen = new Set();
    list.forEach((c, i) => {
      const n = `${at}[${i}]`;
      if (!c || typeof c !== 'object' || Array.isArray(c)) { problems.push(`${n}: not an object`); return; }
      for (const k of Object.keys(c)) if (k !== 'by' && k !== 'text') problems.push(`${n}: unknown field "${k}"`);
      if (!CLARIFICATION_BY.includes(c.by)) problems.push(`${n}: "by" must be one of ${CLARIFICATION_BY.join(', ')}`);
      if (typeof c.text !== 'string' || !c.text.trim()) { problems.push(`${n}: needs a text`); return; }
      if (c.text.length > CLARIFICATION_MAX_TEXT) problems.push(`${n}: text is ${c.text.length} letters, at most ${CLARIFICATION_MAX_TEXT}`);
      if (c.text !== c.text.trim() || /\s{2,}|[\r\n]/.test(c.text)) problems.push(`${n}: text has stray spaces or line breaks`);
      if (/https?:|www\./i.test(c.text)) problems.push(`${n}: text carries a link`);
      if (/\bD\s*&\s*D\b|(?:&|\band)\s+Dragons\b/.test(c.text)) problems.push(`${n}: text names another game's trademark (say "fifth edition")`);
      if (seen.has(c.text)) problems.push(`${n}: same text twice`);
      seen.add(c.text);
    });
  }
  return problems;
}
