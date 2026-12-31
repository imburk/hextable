// The plain-language reader: what an entry does, in words, worked out from the data the engine runs
// (docs/specs/homebrew.md, Decision 6, row H3, task B3).
//
//   readEntry(kind, entry, ctx) -> { kind, title, tier, lines, doesNot, numbers, text, problems, hash }
//
// The DM approves this reading, never the data (Decision 8). So each sentence here says what effects.js and the cast
// handler (engine/casting.js) do with a field, and a field the engine ignores or hands to the DM is said to be so.
// The sentences are this project's own. Nothing the author wrote (name, `text`, a manual step) is mixed into them:
// the name is the title, a manual step's words are quoted after "the DM does this", and `text` is returned on its
// own, beside the reading, capped in length.
//
// `lines`     the reading, in the order the engine works: what it is, each step in the order it runs (nested steps
//             indented two spaces a level), how it is aimed, how it grows, how long it lasts, the tier.
// `doesNot`   what the DM does by hand: each manual step's words, and each part the engine hands over.
// `numbers`   every number the entry holds, with where it is: { at, value, unit }.
// `problems`  what the reader could not read (wrong types, odd keys, too big); empty for an entry the linter passes.
// `hash`      SHA-256 of the entry's canonical JSON (keys sorted), or null for one too big to read.
//
// Pure and bounded: no I/O, no clock, no randomness; a hostile entry (huge, deep, odd keys, wrong types, a getter that
// throws) gets a short plain answer and never a throw. Every kind of entry a pack can hold is read: spells, monsters, items, feats,
// weapons, armour, objects and subclasses (task B13, three parts; docs/specs/homebrew-subclasses.md, stage B3).
import { ACTION_HIT_WITH, SPELL_HIT_WITH, SIZES, ABILITIES, ACTION_TIMES, AREA_SHAPES, ARMOUR_CATEGORIES, BONUS_ACTS, BRANCHES, CAST_TIMES, CHOICES, CONDITIONS, CREATURE_TYPES, SLEEPS, AFFLICTIONS, STONE_SHAPES, RESIZES, WATERS, WARDS, COMMANDS, CURSES, DAMAGE_TYPES, FEAT_CATEGORIES, FEAT_FEATURES,
  GRANTS, HOOKS, ITEM_CATEGORIES, ITEM_VARIANTS, OPS, PRIES, RARITIES, REACTION_TRIGGERS, REMAINS, SCHOOLS, SKILLS, SPELL_KINDS, SPELL_ROLLS, STEPS, SUMMON_ENDS, SUMMON_KINDS, SUMMON_ONE, SUMMON_TURNS,
  TIERS, WEAPON_PROPERTIES, WEAR, WEAR_ONE, MASTERIES, OBJECT_BLOCKS, OBJECT_KINDS, TRIGGERS, USE_TIMES, HP_TAG, WITHIN_TAG, withinOk, isDuration, lintEntry, isDice, diceWhy, MONSTER_CAST_KEYS, MONSTER_CAST_GROUP_KEYS } from './schema.js';
// index.js first: it loads effects.js whole (effects.js reached first would meet a cycle through durations.js).
import { CONTENT } from './index.js';
import { actionProfile, aimable, BENEFICIAL_CONDITIONS, spellKinds, spellRoll, WORK } from '../effects.js';

// ---------- limits ----------
export const READER_LIMITS = { depth: 24, nodes: 5000, string: 4000, quote: 600, title: 80, text: 2000, lines: 400, line: 900, problems: 20, numbers: 1000 };
const FORBIDDEN = ['__proto__', 'constructor', 'prototype'];

// ---------- words for the closed lists (a test holds each list and its words equal) ----------
export const ABILITY_WORDS = { str: 'Strength', dex: 'Dexterity', con: 'Constitution', int: 'Intelligence', wis: 'Wisdom', cha: 'Charisma' };
export const CAST_TIME_WORDS = { action: 'action', bonus: 'Bonus Action', reaction: 'Reaction', minute: '1 minute', '10 minutes': '10 minutes', hour: '1 hour',
  '8 hours': '8 hours', '12 hours': '12 hours', '24 hours': '24 hours' };
export const AREA_WORDS = {
  sphere: (a) => `a ${a.size}-foot sphere`,
  cylinder: (a) => `a cylinder ${a.size} feet in radius and ${a.height ?? a.size} feet high`,
  cone: (a) => `a ${a.size}-foot cone`,
  line: (a) => `a line ${a.size} feet long and ${a.width ?? 5} feet wide`,
  cube: (a) => `a ${a.size}-foot cube`,
  emanation: (a) => `a ${a.size}-foot emanation`,
};
// Where the engine lays each shape out (engine/world.js, aimArea).
export const AREA_PLACE = {
  sphere: (range) => (range > 0 ? `is centred on a point the caster picks within ${range} feet` : 'is centred on the caster\'s own space'),
  cylinder: (range) => (range > 0 ? `is centred on a point the caster picks within ${range} feet` : 'is centred on the caster\'s own space'),
  cone: () => 'spreads from the caster in a direction the caster picks',
  line: () => 'runs from the caster in a direction the caster picks',
  cube: (range) => (range > 0 ? `is placed at a point the caster picks within ${range} feet` : 'is laid out from the caster in a direction the caster picks'),
  emanation: () => 'reaches out from the caster all round',
};
export const REMAINS_WORDS = { 'frozen-statue': 'a frozen statue', dust: 'a pile of dust' };
// `reaction.of` (#1048): a reaction to damage of some types, from anything, aimed at the caster itself.
export const REACTION_OF_WORDS = 'when the caster takes damage of one of these types, from any source, before it lands (the type taken is the spell\'s chosen damage type; with damage of more than one of them at once the engine does not cast it, and the DM is told); it is aimed at the caster';
export const REACTION_WORDS = {
  hit: 'when an attack roll hits the caster',
  cast: 'when the caster sees a hostile creature within the spell\'s range casting a spell; it is aimed at that creature',
  damaged: 'when a hostile creature the caster can see within the spell\'s range damages the caster; it is aimed at that creature',
  fall: 'when the caster, or an ally of the caster that the caster can see within the spell\'s range, falls far enough to be hurt; the fall is slowed to a landing with no damage and not Prone, and up to five creatures that fall together are covered',
  rolled: 'when a creature within range makes a roll its feature names (a feature\'s reaction, not a spell\'s: docs/specs/prompts.md, stage P5)',
};
export const SUMMON_KIND_WORDS = { familiar: 'familiar', steed: 'steed', summon: 'summoned creature', undead: 'undead servant', object: 'animated object', servant: 'servant', pet: 'pet' };
export const SUMMON_TURN_WORDS = { own: 'It rolls Initiative and takes its own turns.', after: 'It acts on the caster\'s count, right after (or before) the caster\'s turn.', none: 'It has no turn of its own: it moves only when the caster commands it, on the caster\'s turn.' };
export const SUMMON_END_WORDS = { masterDies: 'when the caster dies', longRest: 'when the caster finishes a Long Rest' };
export const SUMMON_ONE_WORDS = {
  reform: 'If the caster already has one from this spell, casting it again gives that one the new form instead of making another.',
  replace: 'If the caster already has one from this spell, casting it again replaces that one.',
};
export const CURSE_WORDS = { str: 'Strength', dex: 'Dexterity', con: 'Constitution', int: 'Intelligence', wis: 'Wisdom', cha: 'Charisma', attacks: 'Disadvantage on attack rolls against the caster', dodge: 'the forced Dodge action', damage: 'extra Necrotic damage' };
export const AFFLICTION_WORDS = { exhaustion: 'one level of Exhaustion', charmed: 'the Charmed condition', petrified: 'the Petrified condition', curse: 'a curse', 'ability-score': 'a reduction to an ability score', 'hit-point-maximum': 'a reduction to the Hit Point maximum' };
export const CHOICE_WORDS = { skill: 'a skill', ability: 'an ability', damageType: 'a damage type', condition: 'a condition', command: 'a one-word command', curse: 'a curse', familiarity: 'how familiar the destination is', affliction: 'which affliction it ends', shape: 'what to shape the stone into', resize: 'whether to enlarge or reduce', water: 'which effect on the water', ward: 'one or more kinds of creature to set it against', beast: 'a Beast to take the form of', form: 'a creature to take the form of', symbol: 'which effect the symbol bears', calm: 'which of its two effects the creatures that fail get', side: 'which side of the wall works on creatures near it', colour: 'the colour of its light', lightForm: 'separate lights or one glowing form' };
export const RESIZE_WORDS = { enlarge: 'Enlarge (one size category larger)', reduce: 'Reduce (one size category smaller)' };
export const CALM_WORDS = { immunity: 'Immunity to Charmed and Frightened', indifference: 'Indifference (the DM runs it)' };
export const WATER_WORDS = { flood: 'Flood (the standing water rises)', part: 'Part Water (a trench opens)', redirect: 'Redirect Flow (the DM runs it)', whirlpool: 'Whirlpool (the DM runs it)' };
export const SHAPE_WORDS = { passage: 'a 5-foot passage cut through a wall', other: 'any other shape (a weapon, a coffer, a statue, a door shaped shut)' };
// A spell's roll in plain words (`roll`: 'attack', 'save:<ability>' or 'none').
export const ROLL_WORDS = (r, weapon = false) => (r === 'attack' ? (weapon ? 'the caster makes a weapon attack roll with the spellcasting ability (not a spell attack)' : 'the caster makes a spell attack roll') : r === 'none' ? 'no attack roll and no saving throw' : `the target makes a ${ABILITY_WORDS[r.slice(5)] ?? r.slice(5)} saving throw`);
// `pry` (#1556): what a spell does to a creature that a lasting effect (`{ on: "pry", op: "immune" }`) can shield it from.
export const PRY_WORDS = { sense: 'senses a creature\'s emotions or alignment', read: 'reads a creature\'s thoughts', locate: 'magically finds where a creature is', learn: 'gathers information about a creature', watch: 'observes a creature from afar', control: 'controls a creature\'s mind' };
export const KIND_WORDS = { damage: 'damage', healing: 'healing', control: 'control', utility: 'utility' };
export const TIER_WORDS = {
  auto: 'Tier: auto. The engine rolls and applies all of this.',
  assist: 'Tier: assist. The engine applies the steps above; the DM applies the rest of the description.',
  manual: 'Tier: manual. The DM applies this spell; the engine only shows the description.',
};
// What ends a lasting condition or modifier (`ends.on`; schema.js lintSteps).
export const ENDS_ON = ['turnStart', 'turnEnd', 'save', 'damaged', 'armour', 'acts'];
// When a zone goes off (`zone.on`; schema.js lintZone).
export const ZONE_ON_WORDS = { enter: 'enters the area (or the area reaches it)', step: 'moves 5 feet on the ground within the area, or into it', turnStart: 'starts its turn there', turnEnd: 'ends its turn there' };

// Where a modifier attaches: a noun for the thing it changes.
export const HOOK_WORDS = {
  check: 'ability checks', save: 'saving throws', 'attack.roll': 'its attack rolls', 'attack.received': 'attack rolls made against it',
  'damage.dealt': 'the damage it deals', 'damage.taken': 'damage it takes', ac: 'its Armor Class', speed: 'its Speed', initiative: 'its Initiative',
  'save.str': 'Strength saving throws', 'save.dex': 'Dexterity saving throws', 'save.con': 'Constitution saving throws', 'save.int': 'Intelligence saving throws',
  'save.wis': 'Wisdom saving throws', 'save.cha': 'Charisma saving throws', 'save.death': 'Death Saving Throws', concentration: 'saving throws to keep Concentration',
  'spell.dc': 'its spell save DC', 'spell.attack': 'its spell attack rolls', 'hp.max': 'its Hit Point maximum', carry: 'its carrying capacity',
  'speed.fly': 'its Fly Speed', 'speed.climb': 'its Climb Speed', 'speed.swim': 'its Swim Speed', d20: 'a D20 Test it fails', opportunity: 'Opportunity Attacks', 'hp.zero': 'a drop to 0 Hit Points', condition: 'a condition', terrain: 'Difficult Terrain', invisible: 'the Invisible condition', senses: 'its senses', surface: 'the surface it walks on', breath: 'its breathing', leap: 'its leaps', healing: 'the healing it regains', pry: 'spells that read, sense, find or watch it, or control its mind',
};
// What a modifier does to that thing. `v` is the value in words, `h` the hook's noun.
export const OP_WORDS = {
  add: (v, h) => `${v} to ${h}`,
  set: (v, h) => `${h} set to ${v}`,
  min: (v, h) => `${h} of at least ${v}`,
  max: (v, h) => `${h} of at most ${v}`,
  advantage: (v, h) => `Advantage on ${h}`,
  disadvantage: (v, h) => `Disadvantage on ${h}`,
  autoFail: (v, h) => `automatic failure on ${h}`,
  autoSucceed: (v, h) => `automatic success on ${h}`,
  resist: (v, h) => `Resistance to ${h}`,
  vulnerable: (v, h) => `Vulnerability to ${h}`,
  immune: (v, h) => `Immunity to ${h}`,
  crit: (v, h) => `a Critical Hit on every hit, among ${h}`,
  floor: (v, h) => `any d20 roll lower than ${v} counting as ${v} on ${h}`,
  proficient: (v, h) => `proficiency on ${h}`,
  critDie: (v, h) => `${v} added to ${h}`,
  mirror: (v, h) => `the caster takes the same damage, among ${h}`,
  duplicates: (v, h) => `${v} duplicates that take a hit among ${h}`,
  retort: (v, h) => `${v} dealt to the attacker of a hit among ${h}`,
  mul: (v, h) => `${h} multiplied by ${v}`,
  deny: (v, h) => `no benefit from ${h}`,
  baseAc: (v, h) => `${h} worked out from a base of ${v}, in place of its own base if that is better (it uses one way of working it out, and a Shield and bonuses still add). The engine puts it only on a built character that wears no armor; for any other creature it tells the DM, who decides and sets the number`,
};
// Situations the engine tests (`when`, `advantageIf`).
export const TAG_WORDS = {
  within5: 'the two are within 5 feet of each other', beyond5: 'the two are more than 5 feet apart', ranged: 'it is a ranged attack', melee: 'it is a melee attack',
  'attack.advantage': 'the attack roll has Advantage', 'attack.disadvantage': 'the attack roll has Disadvantage', 'target.prone': 'the target is Prone',
  'target.unconscious': 'the target is Unconscious', 'attacker.unseen': 'the target cannot see the attacker', 'target.unseen': 'the attacker cannot see the target', 'target.seen': 'the attacker can see the target', 'target.enemy': 'the target is on another side than the caster',
  'ally.adjacentToTarget': 'an ally of the attacker who can act (is not Incapacitated) is within 5 feet of the target', 'enemy.adjacent': 'an enemy is within 5 feet of the attacker',
  'long.range': 'the attack is at long range', 'target.halfCover': 'the target has Half Cover', 'target.threeQuartersCover': 'the target has Three-Quarters Cover',
  'target.seesSource': 'the target can see the one the attack comes from (the attacker), or, for a spell that lays out an area, at least one space of its area', 'attack.hit': 'the damage comes from an attack roll that hit', 'attack.weapon': 'the attack is made with a weapon (an Unarmed Strike is not)', 'attack.weaponOrUnarmed': 'the attack is made with a weapon or is an Unarmed Strike', 'attack.nonmagical': 'the attack is not magical (not a spell, and not a magic weapon)',
  'attack.str': 'the attack uses Strength', 'attack.spell': 'it is a spell\'s attack roll', 'self.notIncapacitated': 'it is not Incapacitated',
  'spell.cantrip': 'the damage is a cantrip\'s', 'target.fought': 'the caster\'s side is fighting the target', 'check.proficient': 'the check uses one of its proficiencies', 'check.unskilled': 'the check uses a skill and none of its proficiencies',
  'attack.opportunity': 'it is an Opportunity Attack', 'target.notFiend': 'the target is not a Fiend', 'target.fiendOrUndead': 'the target is a Fiend or an Undead',
  'target.notGrappler': 'the target is not a creature that grapples the attacker', 'target.grappledBySelf': 'the target is Grappled by the attacker',
  'check.escape': 'the check is made to escape a grapple', 'target.ally': 'the target is on the caster\'s side',
  'target.largeOrLarger': 'the target is Large, Huge or Gargantuan',
};
// The two numeric tags of a step's `when` (#907; schema.js `HP_TAG`): the words, or null for any other string.
// `target.within:N` (#916; schema.js `WITHIN_TAG`): the words, or null for any other string.
export const withinTagWords = (t) => { const m = typeof t === 'string' && withinOk(t) ? WITHIN_TAG.exec(t) : null; return m ? `the target is within ${m[1]} feet of the one the modifier is for` : null; };
export const hpTagWords = (t) => { const m = typeof t === 'string' ? HP_TAG.exec(t) : null; return m ? (m[1] === 'AtMost' ? `the target has ${m[2]} Hit Points or fewer` : `the target has more than ${m[2]} Hit Points`) + ' (Temporary Hit Points do not count)' : null; };
// What the engine can tell of each tag, where it is asked (modifiers.js `judge`; a test PLAYS every tag in every place through
// `apply()` and holds these tables equal to what the engine does, so the reading cannot drift from it again, #430).
// `judge(tag, sit)` answers true, false or "cannot tell" (null), from the pieces of `sit` the caller has: a place that does not
// supply a piece cannot judge the tags that need it.
//  - a STEP's `when` (effects.js exec) and a save's `advantageIf` are asked with the caster, the target and, only below an attack's
//    `onHit` or `onMiss`, how the roll went (Advantage or Disadvantage). A step that cannot be judged is NOT run: the DM is told.
//  - a MODIFIER's `when` (modifiers.js `modifiers`) is asked with whatever its hook's caller knows. A modifier whose tag cannot be
//    judged is skipped, without a word to anybody: it never takes effect.
const WHERE = ['within5', 'beyond5', 'target.prone', 'target.unconscious', 'attacker.unseen', 'target.unseen', 'target.seen', 'target.seesSource', 'target.enemy', 'target.ally', 'ally.adjacentToTarget', 'enemy.adjacent', 'target.fought', 'target.notFiend', 'target.fiendOrUndead', 'target.largeOrLarger', 'target.notGrappler', 'target.grappledBySelf'];
export const JUDGED_STEP = WHERE;
export const JUDGED_STEP_AFTER_ATTACK = [...WHERE, 'attack.advantage', 'attack.disadvantage'];
export const JUDGED_ADVANTAGE_IF = WHERE;
// Modifier hooks by what their caller supplies.
//   attack hooks: the attacker, the target, whether it is ranged, a spell's, an Opportunity Attack, and (for a character's attack,
//                 which names its ability, and for a spell's) whether it uses Strength.
//   damage hook:  the attacker, the target, and whether it came from a hit, a weapon, a cantrip.
//   holder hooks: only the creature itself (as the "target"), which the modifier is on.
//   bare hooks:   nothing but the creature the modifier is on.
const SEES = ['target.prone', 'target.unconscious', 'attacker.unseen', 'target.unseen', 'target.seen', 'target.seesSource', 'target.enemy', 'target.ally', 'ally.adjacentToTarget', 'enemy.adjacent', 'target.fought', 'target.notFiend', 'target.fiendOrUndead', 'target.largeOrLarger', 'target.notGrappler', 'target.grappledBySelf', 'within5', 'beyond5', 'self.notIncapacitated'];
export const ATTACK_HOOKS = ['attack.roll', 'attack.received'];
export const DAMAGE_HOOKS = ['damage.dealt'];
export const HOLDER_HOOKS = ['check', 'save', 'save.str', 'save.dex', 'save.con', 'save.int', 'save.wis', 'save.cha', 'save.death', 'concentration', 'd20', 'ac', 'hp.zero', 'condition', 'terrain', 'invisible', 'senses', 'surface', 'breath'];
// `damage.taken` is judged for what dealt the damage where the engine knows it: an attack with a weapon (`attack.weapon`) and whether it was magical (`attack.nonmagical`); other damage knows neither.
export const TAKEN_HOOKS = ['damage.taken'];
const SPEEDS = ['speed', 'speed.fly', 'speed.climb', 'speed.swim'];
export const BARE_HOOKS = ['speed', 'speed.fly', 'speed.climb', 'speed.swim', 'initiative', 'spell.dc', 'spell.attack', 'opportunity'];
// Hooks nothing calls `modifiers()` for: a trait's modifier there changes nothing (`hp.max` is applied by the step that puts it on, whatever its `when` says).
export const UNREAD_HOOKS = ['hp.max', 'carry'];
export const JUDGED_ON = {
  ...Object.fromEntries(ATTACK_HOOKS.map((h) => [h, [...SEES, 'ranged', 'melee', 'attack.spell', 'attack.opportunity', 'attack.str']])),
  ...Object.fromEntries(DAMAGE_HOOKS.map((h) => [h, [...SEES, 'attack.hit', 'attack.weapon', 'attack.weaponOrUnarmed', 'spell.cantrip']])),
  ...Object.fromEntries(TAKEN_HOOKS.map((h) => [h, ['target.prone', 'target.unconscious', 'target.notFiend', 'target.fiendOrUndead', 'target.largeOrLarger', 'self.notIncapacitated', 'attack.weapon', 'attack.nonmagical']])),
  ...Object.fromEntries(HOLDER_HOOKS.map((h) => [h, ['target.prone', 'target.unconscious', 'target.notFiend', 'target.fiendOrUndead', 'target.largeOrLarger', 'self.notIncapacitated', ...(h === 'check' ? ['check.proficient', 'check.unskilled', 'check.escape'] : [])]])),
  ...Object.fromEntries(BARE_HOOKS.map((h) => [h, ['self.notIncapacitated']])),
  ...Object.fromEntries(UNREAD_HOOKS.map((h) => [h, []])),
  leap: [],                                  // `leapOf` reads no `when` tag (Jump)
  healing: [],                               // `healsMax` reads no `when` tag (Beacon of Hope, #1367)
  pry: [],                                   // `pryBarred` reads no `when` tag (Mind Blank, #1556)
};
// Judged only some of the time. At the attack hooks `attack.str` is known for a character's attack (it says which ability it uses) and for a
// spell's (never Strength), and never for a creature's own action. At `damage.dealt`, the damage of a character's attack from its sheet knows
// whether it was ranged and which ability it used; the damage of a spell or of a creature's action (effects.js) knows neither.
// (At `check`, `check.escape` holds only for the `escape` action's check, and is false for every other check the engine rolls.)
export const JUDGED_SOMETIMES = { 'attack.roll': ['attack.str'], 'attack.received': ['attack.str'], 'damage.dealt': ['ranged', 'melee', 'attack.str'] };
// Judged, but never true there: a creature making a Death Saving Throw is at 0 Hit Points and so Incapacitated.
export const NEVER_TRUE = { 'save.death': ['self.notIncapacitated'] };
// A modifier that adds dice only to a roll that failed (`onFail`: Bardic Inspiration) is asked again when the roll has failed (rolls.js `rescue`), with
// the creature alone as the "target": of the tags above, only these can hold then.
export const ON_FAIL_JUDGED = ['target.prone', 'target.unconscious', 'target.notFiend', 'target.fiendOrUndead', 'target.largeOrLarger', 'self.notIncapacitated'];
// Tags that, at a hook where the creature itself is the "target", are about that creature.
export const SELF_TAG_WORDS = { 'target.prone': 'it is Prone', 'target.unconscious': 'it is Unconscious', 'target.notFiend': 'it is not a Fiend', 'target.fiendOrUndead': 'it is a Fiend or an Undead' };

// ---------- small helpers ----------
const isInt = Number.isInteger;
const isObj = (x) => !!x && typeof x === 'object' && !Array.isArray(x);
// Dice are what the checker calls dice (schema.js `DICE`: up to 999 dice of 1 to 999 sides and a flat part up to 999), imported above as `isDice`: a string the
// checker refuses ("1000d6", "1d8+5000") is "not dice" here too, in the same words (#1407, T178 (5)), and with the reason the checker gives for a count or a bound
// (`diceWhy`: "1,000 dice; the most is 999"), so a reading says why (#1418, T186 (4)).
const MOD_DICE = /^[+-]?\d+d\d+([+-]\d+)?$/;
const cap = (s, n) => (s.length > n ? `${s.slice(0, n)}…` : s);
// Author text for display: no control characters, one line, capped.
// eslint-disable-next-line no-control-regex
const clean = (s, n) => cap(String(s).replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]+/g, ' ').replace(/\s+/g, ' ').trim(), n);
const ID = /^[a-z0-9]+(-[a-z0-9]+)*$/;
// An author's string inside the reading's own sentence: always between quotation marks, and with none of its own, so that nothing the author wrote can end
// the quotation and carry on as the reading's voice (Decision 6: the author's words are quoted, never in the reading's own sentences; #430).
const plain = (s, n) => clean(s, n).replace(/["\u201c\u201d\u201e\u00ab\u00bb]/g, "'");
const qt = (s, n) => `"${plain(s, n)}"`;
// An id or key shown in a sentence: as written if it is a plain id, otherwise not at all.
const shown = (k) => (typeof k === 'string' && k.length <= 40 && /^[A-Za-z0-9_.-]+$/.test(k) ? `"${k}"` : 'an unreadable name');
const list = (xs, and = 'and') => (xs.length <= 1 ? xs.join('') : `${xs.slice(0, -1).join(', ')} ${and} ${xs.at(-1)}`);
const cond = (id) => (typeof id === 'string' && Object.hasOwn(CONTENT.conditions, id) && typeof CONTENT.conditions[id].name === 'string' ? CONTENT.conditions[id].name : shown(id));
const cap1 = (s) => s.charAt(0).toUpperCase() + s.slice(1);
const signed = (v) => (typeof v === 'number' ? (v >= 0 ? `+${v}` : `${v}`) : /^[+-]/.test(v) ? v : `+${v}`);
const nameOf = (lookup, id) => (typeof id === 'string' && Object.hasOwn(CONTENT[lookup] ?? {}, id) && typeof CONTENT[lookup][id].name === 'string' ? qt(CONTENT[lookup][id].name, 60) : shown(id));
const ordinal = (n) => `${n}${n % 100 >= 11 && n % 100 <= 13 ? 'th' : ['th', 'st', 'nd', 'rd'][n % 10] ?? 'th'}`;
const feetOf = (range) => (range === 'self' ? 0 : range === 'touch' ? 5 : range);

// ---------- a bounded, inert copy of the input ----------
// Own enumerable string keys only, no forbidden key, no function, depth and node count bounded, long strings cut.
// Everything after this works on the copy, so a getter or a Proxy is touched once, here, inside a try.
function tidy(input, problems) {
  let nodes = 0, over = false;
  const say = (m) => { if (problems.length < READER_LIMITS.problems) problems.push(m); };
  const copy = (v, depth, path) => {
    if (++nodes > READER_LIMITS.nodes) { over = true; return undefined; }
    if (v === null || typeof v === 'boolean') return v;
    if (typeof v === 'number') { if (!Number.isFinite(v)) say(`${path || 'the entry'} is not a finite number.`); return Number.isFinite(v) ? v : null; }
    if (typeof v === 'string') { if (v.length > READER_LIMITS.string) { say(`${path || 'the entry'} is a string of ${v.length} characters; the reader keeps ${READER_LIMITS.string}.`); return v.slice(0, READER_LIMITS.string); } return v; }
    if (typeof v === 'function') { say(`${path || 'the entry'} is a function; content is data only.`); return undefined; }
    if (typeof v !== 'object') { say(`${path || 'the entry'} is not data the reader knows (${typeof v}).`); return undefined; }
    if (depth >= READER_LIMITS.depth) { over = true; return undefined; }
    if (Array.isArray(v)) {
      const n = Math.min(v.length, READER_LIMITS.nodes);
      const out = [];
      for (let i = 0; i < n && !over; i++) out.push(copy(v[i], depth + 1, `${path}[${i}]`));
      if (v.length > n) over = true;
      return out;
    }
    const out = {};
    for (const k of Object.keys(v)) {
      if (over) break;
      if (FORBIDDEN.includes(k)) { say(`${path || 'the entry'} has a key ${shown(k)}, which no entry may have.`); continue; }
      const kk = /^[A-Za-z0-9_.-]{1,40}$/.test(k) ? k : '(odd key)';          // a key the author chose is never put into a sentence as it is
      const x = copy(v[k], depth + 1, path ? `${path}.${kk}` : kk);
      if (x !== undefined) out[k] = x;
    }
    return out;
  };
  const value = copy(input, 0, '');
  return { value, over };
}

// ---------- canonical JSON and SHA-256 (pure; no crypto module, so it runs in the browser too) ----------
function canonical(v) {
  if (Array.isArray(v)) return `[${v.map((x) => (x === undefined ? 'null' : canonical(x))).join(',')}]`;
  if (isObj(v)) return `{${Object.keys(v).sort().map((k) => `${JSON.stringify(k)}:${canonical(v[k])}`).join(',')}}`;
  return JSON.stringify(v) ?? 'null';
}
const K = new Uint32Array([0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5, 0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3,
  0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174, 0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da, 0x983e5152, 0xa831c66d,
  0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967, 0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070, 0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a,
  0x5b9cca4f, 0x682e6ff3, 0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2]);
export function sha256(text) {
  const bytes = new TextEncoder().encode(text), n = bytes.length;
  const padded = new Uint8Array(((n + 9 + 63) >> 6) << 6);
  padded.set(bytes); padded[n] = 0x80;
  const dv = new DataView(padded.buffer);
  dv.setUint32(padded.length - 8, Math.floor(n / 0x20000000)); dv.setUint32(padded.length - 4, (n << 3) >>> 0);
  const H = new Uint32Array([0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19]), W = new Uint32Array(64);
  const rot = (x, r) => (x >>> r) | (x << (32 - r));
  for (let o = 0; o < padded.length; o += 64) {
    for (let i = 0; i < 16; i++) W[i] = dv.getUint32(o + i * 4);
    for (let i = 16; i < 64; i++) {
      const s0 = rot(W[i - 15], 7) ^ rot(W[i - 15], 18) ^ (W[i - 15] >>> 3), s1 = rot(W[i - 2], 17) ^ rot(W[i - 2], 19) ^ (W[i - 2] >>> 10);
      W[i] = (W[i - 16] + s0 + W[i - 7] + s1) >>> 0;
    }
    let [a, b, c, d, e, f, g, h] = H;
    for (let i = 0; i < 64; i++) {
      const t1 = (h + (rot(e, 6) ^ rot(e, 11) ^ rot(e, 25)) + ((e & f) ^ (~e & g)) + K[i] + W[i]) >>> 0;
      const t2 = ((rot(a, 2) ^ rot(a, 13) ^ rot(a, 22)) + ((a & b) ^ (a & c) ^ (b & c))) >>> 0;
      h = g; g = f; f = e; e = (d + t1) >>> 0; d = c; c = b; b = a; a = (t1 + t2) >>> 0;
    }
    H[0] += a; H[1] += b; H[2] += c; H[3] += d; H[4] += e; H[5] += f; H[6] += g; H[7] += h;
  }
  return [...H].map((x) => x.toString(16).padStart(8, '0')).join('');
}

// ---------- the reading ----------
// Keys the engine reads, per object; any other key is said to be unused (strict lint, task B1, refuses them).
const SPELL_KEYS = ['id', 'name', 'source', 'level', 'school', 'classes', 'time', 'range', 'components', 'costly', 'duration', 'concentration', 'ritual', 'target', 'effects',
  'higher', 'tier', 'checked', 'text', 'kinds', 'roll', 'choice', 'terrain', 'zone', 'reaction', 'hit', 'again', 'pry', 'material'];
const STEP_KEYS = {
  attack: ['kind', 'bonus', 'advantageIf', 'leap'], save: ['half', 'dc', 'around', 'advantageIf', 'succeedIf', 'types', 'sleep'], damage: ['type', 'times', 'withHit', 'explode'], heal: ['addMod', 'atLeast', 'rest'], tempHp: ['addMod', 'atLeast'], condition: ['ends', 'escape', 'largest', 'holds', 'escapeDis', 'whileHeld', 'whileIn', 'cureSave', 'whileCond', 'dominate', 'noActions', 'noStand'],
  modifier: ['ends', 'to', 'whileCond', 'allies'], confuse: ['ends'], noCast: [], move: ['dir', 'largest', 'reaction'], fall: [], set: ['of', 'from'], reveal: [], resource: [], counter: [], teleport: ['see', 'familiarity', 'bring', 'node'], cure: [], kill: [], remains: [],
  endConcentration: [], maxHp: [], abilityDrop: [], imbue: [], weaponAttack: [], nextHit: [], grant: [], stabilize: [], resize: [], polymorph: ['cr', 'types', 'not', 'size', 'keep', 'early'], meld: [], banish: ['home', 'forever'], glyph: [], portal: [], lights: [], light: ['replaces', 'object', 'anyObject', 'ends', 'to'], dispel: ['dc', 'zones'], revive: ['within', 'unit'], eachTurn: ['atZero', 'whileCond', 'allies'], afterEnd: [], extraAction: [], bonusAct: [], endSpell: [], release: [], arm: [], command: [], ward: [], sense: ['feet'], cut: [], cut: [], water: [], overgrow: [], objects: [], wall: [], upfall: [], levitate: [], manual: ['named'], summon: ['forms', 'types', 'variants', 'count', 'reassert', 'on', 'over', 'one', 'bond'],
};
const MOD_KEYS = ['on', 'op', 'value', 'types', 'scope', 'against', 'uses', 'once', 'onFail', 'after', 'cost', 'except', 'stack', 'spell', 'from', 'magic', 'when', 'atLeast', 'fades', 'inZone', 'opposite', 'within', 'hover', 'unsensed'];

//   ctx (all optional):
//     pack     the id of the homebrew pack the entry belongs to. With it (or, without it, an id in the entry's own `source`, "homebrew:<pack>", or an id
//              that begins "hb-") the reader asks strict mode (`lintEntry`) whether a table would load the entry, and an entry it would REFUSE is
//              read as before, but its first line says so, `refused` is true and `refusals` holds the checker's sentences. An SRD entry is not asked.
//     strict   false: do not ask (an entry made only to try the reader's sentences, whose id and source are not a pack's).
//     spells, weapons, armour   ids an item may name (see `lintEntry`); feats   the pack's feats (a list or a Map by id), for a subclass option that is a feat of the pack (#550).
//   Returns also `refused`: true or false when strict mode was asked, null when it was not; and `refusals`: strict mode's sentences, up to 20.
export function readEntry(kind, entry, ctx = {}) {
  try {
    return refusal(kind, entry, ctx ?? {}, readOrThrow(kind, entry));
  } catch {
    return { kind: (typeof kind === 'string' && Object.hasOwn(KIND_NAMES, kind) ? KIND_NAMES[kind] : typeof kind === 'string' ? kind.slice(0, 20) : ''), title: '(unreadable entry)', tier: null, lines: ['The reader could not read this entry. It cannot be approved.'], doesNot: [], numbers: [], text: null, problems: ['The entry could not be read.'], hash: null, refused: null, refusals: [] };
  }
}
const PLURAL = { spell: 'spells', monster: 'monsters', item: 'items', feat: 'feats', weapon: 'weapons', armour: 'armour', object: 'objects', subclass: 'subclasses', species: 'species' };
// Would a table load this entry? Strict mode's answer (schema.js `lintEntry`), asked for homebrew only.
function refusal(kind, entry, ctx, r) {
  r.refused = null; r.refusals = [];
  const k = typeof kind === 'string' && Object.hasOwn(KIND_NAMES, kind) ? KIND_NAMES[kind] : null;
  if (!k || !READ_KINDS.includes(k) || ctx.strict === false || !isObj(entry)) return r;
  let pack = typeof ctx.pack === 'string' ? ctx.pack : null;
  if (!pack && typeof entry.source === 'string') pack = /^homebrew:([a-z0-9]+(-[a-z0-9]+)*)$/.exec(entry.source)?.[1] ?? null;
  if (!pack && typeof entry.id === 'string' && entry.id.startsWith('hb-')) pack = /^hb-([a-z0-9]+)-/.exec(entry.id)?.[1] ?? 'unknown';
  if (!pack) return r;
  const problems = lintEntry(PLURAL[k], entry, { pack, srd: CONTENT, ...(ctx.spells ? { spells: ctx.spells } : {}), ...(ctx.weapons ? { weapons: ctx.weapons } : {}), ...(ctx.feats ? { feats: ctx.feats } : {}), ...(ctx.armour ? { armour: ctx.armour } : {}) });
  r.refused = problems.length > 0;
  r.refusals = problems.slice(0, READER_LIMITS.problems).map((x) => cap(String(x), 300));
  if (r.refused) r.lines.unshift(`REFUSED: this entry breaks the rules a table checks (${problems.length} problem${problems.length === 1 ? '' : 's'}, listed apart from this reading), so a table would not load it and it cannot be approved. What follows is how the engine would read it if it were loaded.`);
  return r;
}

// The kinds of entry (the pack's list names, and the singular) and which of them are read so far.
export const KIND_NAMES = { spell: 'spell', spells: 'spell', monster: 'monster', monsters: 'monster', item: 'item', items: 'item', feat: 'feat', feats: 'feat',
  weapon: 'weapon', weapons: 'weapon', armour: 'armour', armor: 'armour', object: 'object', objects: 'object', subclass: 'subclass', subclasses: 'subclass', species: 'species' };
export const READ_KINDS = ['spell', 'monster', 'item', 'feat', 'weapon', 'armour', 'object', 'subclass', 'species'];
const IS_THE = { spell: 'a spell', monster: 'a monster', item: 'an item', feat: 'a feat', weapon: 'a weapon', armour: 'an armour', object: 'an object', subclass: 'a subclass', species: 'a species' };

function readOrThrow(kind, entry) {
  const problems = [];
  const k = typeof kind === 'string' && Object.hasOwn(KIND_NAMES, kind) ? KIND_NAMES[kind] : null;
  if (!k || !READ_KINDS.includes(k)) {
    const say = k ? `The reader does not read ${k === 'armour' ? 'armour' : `${k}s`} yet; this kind of entry is not read.` : 'The reader does not know this kind of entry.';
    return { kind: k ?? clean(typeof kind === 'string' ? kind : '', 20), title: '(not read)', tier: null, lines: [say], doesNot: [], numbers: [], text: null, problems: [], hash: null, refused: null, refusals: [] };
  }
  const { value: e, over } = tidy(entry, problems);
  if (over || !isObj(e)) {
    const why = over ? 'This entry is too large or too deeply nested to read. It cannot be approved.' : `This is not ${IS_THE[k]} entry (it is not an object). It cannot be approved.`;
    return { kind: k, title: '(unreadable entry)', tier: null, lines: [why], doesNot: [], numbers: [], text: null, problems: [...problems, why], hash: null, refused: null, refusals: [] };
  }
  const MAKE = { monster: MonsterReading, item: ItemReading, feat: FeatReading, weapon: WeaponReading, armour: ArmourReading, object: ObjectReading, subclass: SubclassReading, species: SpeciesReading };
  const R = new (MAKE[k] ?? Reading)(e, problems);
  R[MAKE[k] ? k : 'spell']();
  return R.result(sha256(canonical(e)));
}

class Reading {
  constructor(def, problems) {
    this.def = def;
    this.lines = [];
    this.doesNot = [];
    this.numbers = [];
    this.problems = problems;
    this.cut = 0;
    this.kind = 'spell';
    this.actor = 'the caster';          // who acts in a step's sentence: a monster's action is its creature's
    this.mon = false;                   // reading a monster (its actions' steps, not a spell's)
    this.itm = false;                   // reading an item's use or a feat's action (steps run on the user alone, with no spell stats of their own)
    this.obj = false;                   // reading the use or the trigger of a thing on the map (steps run from the thing, which keeps no lasting effect and has its own save DC)
    this.words = null;                  // how the step sentences name the actor and the spell, for a monster, an item or a feat
    this.saveDcs = [];                  // the DC of each save the steps being read sit under (a number, or null), the innermost last
    this.base = 0;                      // extra indent, for the steps of an action under its heading
    this.manualSteps = 0;
    this.never = 0;                     // parts the reading says never take effect (a modifier whose `when` the engine can never judge there)
    this.afterAtk = 0;                  // how many attack branches (`onHit`, `onMiss`) the steps being read sit under
    this.failed = false;                // a use that says what its failed check does (`onFail`) is being read
    this.pre = '';                      // path prefix of the numbers an action holds (`actions.0.`)
  }
  line(text, depth = 0) {
    if (this.lines.length >= READER_LIMITS.lines) { this.cut++; return; }
    this.lines.push(`${'  '.repeat(Math.min(depth + this.base, 12))}${cap(this.voice(text), READER_LIMITS.line)}`);
  }
  dm(text) { if (this.doesNot.length < READER_LIMITS.lines) this.doesNot.push(cap(this.voice(text), READER_LIMITS.line)); }
  // The step sentences were written for a spell's caster; a creature's action, an item's use and a feat's action are said in their own words.
  voice(text) {
    const w = this.words;
    if (!w) return text;
    // Never inside quotes: that is the author's own text.
    return text.split(/("[^"]*")/).map((part, i) => (i % 2 ? part : part.replace(/\b([Tt])he caster\b/g, (m, c) => (c === 'T' ? cap1(w.who) : w.who)).replace(/\b([Tt])he spell\b/g, (m, c) => (c === 'T' ? cap1(w.spell) : w.spell)).replace(/\ba spell\b(?! attack)/g, w.aSpell))).join('');
  }
  bad(text) { if (this.problems.length < READER_LIMITS.problems) this.problems.push(cap(text, READER_LIMITS.line)); }
  num(at, value, unit) { if (this.numbers.length < READER_LIMITS.numbers) this.numbers.push({ at, value, unit }); }
  // A costly or consumed Material component (rules-expansion.md, R12): one material or a list. A name the SRD's own spells use is said as it is; any other is the author's and is quoted.
  material(v) {
    const xs = Array.isArray(v) ? v.slice(0, 8) : [v];
    const namesOf = (x) => (Array.isArray(x) ? x.slice(0, 8) : [x]), named = (x) => namesOf(x).length > 0 && namesOf(x).every((n) => typeof n === 'string' && n.trim());
    if (!xs.length || !xs.every((m) => isObj(m) && named(m.item))) { this.bad('`material` is not { item, gp, consumed, note }, or a list of them.'); return; }
    const srd = new Set(Object.values(CONTENT.spells).filter((s) => String(s.source).startsWith('SRD')).flatMap((s) => [s.material ?? []].flat().flatMap((m) => [m.item, m.also ?? []].flat())));
    const name = (n) => (srd.has(n) ? n : qt(n, READER_LIMITS.title)), more = [];
    const said = xs.map((m, i) => {
      const items = namesOf(m.item), first = items[0].trim(), many = typeof m.count === 'number' && m.count > 1;
      const what = items.length > 1 ? `${items.slice(0, -1).map(name).join(', ')} or ${name(items.at(-1))}` : name(items[0]);
      // No article before a stuff ("Diamond Dust", "Holy Water"), only before a thing.
      const art = m.stuff === true || /^(powdered|salt) |(dust|water|incense|ink|oil|powder)$/i.test(first) ? '' : `${aAn(first)} `;
      const worth = typeof m.gp === 'number' && m.gp > 0 ? ` worth ${m.gp < 1 ? `${Math.round(m.gp * 100)} CP (${m.gp} GP)` : `${m.gp} GP`} or more` : '';
      if (worth) this.num(Array.isArray(v) ? `material.${i}.gp` : 'material.gp', m.gp, 'GP');
      if (many) this.num(Array.isArray(v) ? `material.${i}.count` : 'material.count', m.count, '');
      const note = typeof m.note === 'string' && m.note.trim() ? ` (note: ${qt(m.note, 200)})` : '';
      if (Array.isArray(m.also) && named(m.also)) more.push(`${what} may also be written as ${namesOf(m.also).map(name).join(' or ')}.`);
      if (typeof m.says === 'string') more.push(`Any name with the word ${qt(m.says, 20)} serves too.`);
      if (m.stuff === true) more.push(`${what} is divided by its value: what is left over stays.`);
      if (m.together === true) more.push(`Several of ${what} add up to the value.`);
      if (m.coin === true) more.push(`${what} is taken from the purse.`);
      if (m.weapon === true) more.push('Any weapon the caster has ready serves.');
      return `${many ? `${m.count} of ` : art}${what}${worth}${many && worth ? ' each' : ''}${m.consumed === true ? ', used up' : ''}${note}`;
    });
    this.line(`Material component: ${said.join('; and ')}.`);
    for (const line of more) this.line(line);
  }
  // `of` on a drain heal or a `maxHp` step: a damage type of the closed list that a damage step before it in the same list has.
  drainOf(of, at, o) {
    if (of === undefined) return;
    if (!DAMAGE_TYPES.includes(of)) this.bad(`Step ${at}: \`of\` is a damage type.`);
    else if (!(o.damageTypes ?? []).includes(of)) this.bad(`Step ${at}: \`of: '${of}'\` needs a damage step of that type before it in the same list.`);
  }
  odd(obj, known, where) {
    for (const k of Object.keys(obj)) if (!known.includes(k)) this.bad(`${where} has a key ${shown(k)} the engine does not use.`);
  }
  // The name inside a sentence: quoted. (`title` is the name on its own, for the page to show beside the reading.)
  titleQ() { const n = this.def.name; return typeof n === 'string' && n.trim() ? qt(n, READER_LIMITS.title) : '(no name)'; }
  title() { const n = this.def.name; return typeof n === 'string' && n.trim() ? clean(n, READER_LIMITS.title) : '(no name)'; }
  // The tier sentence, true to what the reading above says: an auto entry that hands parts to the DM, or has parts that never take effect, says so.
  tierSentence(tier, words) {
    const dm = this.doesNot.length > 0, nv = this.never > 0;
    if (tier === 'auto' && (dm || nv)) {
      this.line(`Tier: auto, but ${list([dm ? 'the engine hands the parts listed for the DM to the DM' : null, nv ? 'the engine never applies the parts said above never to take effect, and tells nobody' : null].filter(Boolean))}.`);
    } else {
      this.line(words[tier]);
      if (nv) this.line('Parts of this entry never take effect, as said above: the engine does not apply them and tells nobody.');
    }
  }
  // An amount of dice in a step: dice, or (in a subclass, which has the class table behind it) what derive.js puts in from the class: a column of the table,
  // a modifier's worth of dice, a die by class level. Words, or null when it is neither.
  amt(v, at) {
    if (isDice(v)) return v;
    if (!this.sub || !isObj(v)) return null;
    if (typeof v.mod === 'string' && isInt(v.die) && ABILITY_WORDS[v.mod]) { this.num(`${at}.die`, v.die, 'die'); if (isInt(v.min)) this.num(`${at}.min`, v.min, 'dice'); return `as many d${v.die} as the ${ABILITY_WORDS[v.mod]} modifier${isInt(v.min) ? ` (at least ${v.min})` : ''}`; }
    if (typeof v.column === 'string') return `the die the class table gives in its column ${shown(v.column)} at the class level`;
    if (isObj(v.byLevel) && Object.keys(v.byLevel).length && Object.values(v.byLevel).every(isDice)) {
      for (const [l, x] of Object.entries(v.byLevel)) this.num(`${at}.byLevel.${l}`, x, 'dice');
      return list(Object.entries(v.byLevel).sort((a, b) => a[0] - b[0]).map(([l, x]) => `${x} from ${this.lvWord ?? 'class level'} ${l}`));
    }
    // A flat amount by the Proficiency Bonus or by level (derive.js bakes it to a number: a species' Bonus Action that gives Temporary Hit Points equal to the Proficiency Bonus).
    if (isInt(v.prof) && Object.keys(v).length === 1) { this.num(`${at}.prof`, v.prof, 'times the Proficiency Bonus'); return `a number equal to ${v.prof === 1 ? '' : `${v.prof} times `}the Proficiency Bonus of`; }
    if (isInt(v.perLevel) && Object.keys(v).length === 1) { this.num(`${at}.perLevel`, v.perLevel, `for each ${this.lvWord === 'character level' ? 'character level' : 'class level'}`); return `${v.perLevel} for each ${this.lvWord === 'character level' ? 'character level' : 'class level'} of`; }
    return null;
  }
  // `addMod: "wis"` on a step of a subclass: the modifier is added where derive.js bakes the step.
  plusMod(st) { return this.sub && typeof st.addMod === 'string' && ABILITY_WORDS[st.addMod] ? ` plus the ${ABILITY_WORDS[st.addMod]} modifier` : ''; }
  // The subject of a step inside a branch.
  it() { return this.aim === 'self' && !isObj(this.def.hit) ? this.actor : 'it'; }          // a hit spell's steps work on the creature hit
  result(hash) {
    if (this.cut) this.lines.push(`… and ${this.cut} more lines not shown.`);
    const d = this.def;
    return {
      kind: this.kind, title: this.title(), tier: TIERS.includes(d.tier) ? d.tier : null,
      lines: this.lines, doesNot: this.doesNot, numbers: this.numbers, text: typeof d.text === 'string' ? clean(d.text, READER_LIMITS.text) : null, problems: this.problems, hash,
    };
  }

  // `addMod` in a creature's action (effects.js: `step.addMod ? src.healMod : 0`; a creature's action has no `healMod`).
  noMod(at) {
    this.bad(`Step ${at}: a creature's action has no spellcasting modifier, so \`addMod\` gives an amount that is not a number.`);
    this.line('The engine has no spellcasting modifier for a creature\'s action: adding it gives an amount that is not a number, so the engine applies none of it and tells the DM. This entry should not be approved.', 1);
    this.dm(`The healing of step ${at}: it adds a modifier the engine does not have: applying the amount.`);
  }

  // `addMod` on a thing on the map (effects.js: `step.addMod ? src.healMod : 0`; a thing on the map has no `healMod`).
  noObjMod(at, what) {
    this.bad(`Step ${at}: a thing on the map has no spellcasting modifier, so \`addMod\` gives an amount that is not a number.`);
    this.line('A thing on the map has no spellcasting modifier: adding it gives an amount that is not a number, so the engine applies none of it and tells the DM. This entry should not be approved as it is.', 1);
    this.dm(`The ${what} of step ${at}: it adds a modifier the thing does not have: applying the amount.`);
  }

  // ----- the spell as a whole -----
  spell() {
    const d = this.def;
    this.odd(d, SPELL_KEYS, 'The spell');
    this.header();
    this.casting();
    const t = isObj(d.target) ? d.target : null;
    if (!t) this.bad('The spell has no target the reader can read.');
    const aim = this.aimOf(t);
    this.aim = aim;
    // A spell that lasts makes a lasting effect; an instant one makes a bound effect only if a step ends on a turn, a save or damage.
    this.lasting = d.duration !== 'instant' || this.bound();
    this.fx = d.duration !== 'instant' ? 'spell' : this.lasting ? 'bound' : null;
    this.choice();
    const steps = Array.isArray(d.effects) ? d.effects : null;
    if (!steps || !steps.length) this.bad('The spell has no list of steps the reader can read.');
    if (aim === 'none') {
      this.line(`The engine cannot lay out this area (${this.noneWhy}), so it has nobody to apply the steps to: it hands each step below to the DM.`);
      this.dm('Every step of this spell: the engine cannot lay out its area.');
    }
    if (d.zone !== undefined) this.zone(aim);
    let who = d.zone !== undefined ? 'that creature' : this.subject(t);
    const first = steps?.[0];
    // A first step whose sentence does not speak of the target: name the target first.
    const silent = isObj(first) && (['manual', 'set', 'resource', 'counter', 'summon'].some((x) => x in first) || ('reveal' in first && first.reveal !== 'target') || ('modifier' in first && first.to === 'caster'));
    if (who !== 'the caster' && d.zone === undefined && silent) { this.line(`It is aimed at ${who}.`); who = who.startsWith('each ') ? 'each of them' : 'the target'; }
    if (steps && this.idle) this.idleSteps(steps, who);
    else if (steps) this.steps(steps, 'effects', 0, who, { top: true });
    this.aiming(t, aim);
    this.terrain(aim);
    this.higher();
    this.laterAction(aim);
    this.duration();
    this.tierLine();
    this.line(d.checked === true ? 'Marked as checked against the rules text.' : 'Not checked against any rulebook.');
  }

  header() {
    const d = this.def, bits = [];
    const lvl = isInt(d.level) && d.level >= 0 && d.level <= 9 ? d.level : null;
    if (lvl === null) this.bad('The spell\'s level is not a whole number from 0 to 9.'); else this.num('level', d.level, 'spell level');
    const school = SCHOOLS.includes(d.school) ? d.school : null;
    if (!school) this.bad('The spell\'s school is not one the engine knows.');
    bits.push(lvl === 0 ? `${school ?? 'unknown school'} cantrip` : `level ${lvl ?? '?'} ${school ?? 'spell of an unknown school'}`);
    if (d.range === 'self' || d.range === 'touch') bits.push(d.range);
    else if (typeof d.range === 'number' && d.range > 0) { bits.push(`${d.range} feet`); this.num('range', d.range, 'feet'); } else { bits.push('unreadable range'); this.bad('The spell\'s range is not self, touch or feet.'); }
    if (CAST_TIMES.includes(d.time)) { bits.push(CAST_TIME_WORDS[d.time]); const m = /^(\d+) /.exec(d.time); if (m) this.num('time', d.time, 'casting time'); } else { bits.push('unreadable casting time'); this.bad('The spell\'s casting time is not one the engine knows.'); }
    if (isDuration(d.duration)) { bits.push(d.duration); if (/^\d/.test(d.duration)) this.num('duration', d.duration, 'duration'); } else { bits.push('unreadable duration'); this.bad('The spell\'s duration is not one the engine knows.'); }
    if (d.concentration === true) bits.push('concentration');
    this.line(`${this.titleQ()} (${bits.join(', ')}).`);
    const comps = Array.isArray(d.components) ? d.components.filter((c) => ['v', 's', 'm'].includes(c)) : [];
    if (!Array.isArray(d.components) || comps.length !== d.components.length) this.bad('The spell\'s components are not a list of v, s and m.');
    const cw = { v: 'Verbal', s: 'Somatic', m: 'Material' };
    if (comps.length) this.line(`Components: ${list(comps.map((c) => cw[c]))}${comps.includes('v') ? ' (speaking it gives away a hidden caster)' : ''}${d.costly === true ? '; the Material component has a cost or is used up, so Subtle Spell cannot hide the casting' : ''}.`);
    else this.line('Components: none.');
    if (d.material !== undefined) this.material(d.material);
    if (typeof d.concentration !== 'boolean' || typeof d.ritual !== 'boolean') this.bad('concentration and ritual are not both true or false.');
    if (d.ritual === true) this.line('It is marked as a ritual: it can be cast as a Ritual (10 minutes longer, with no spell slot) from a prepared spell, outside a fight.');
    if (Array.isArray(d.classes) && d.classes.length) this.line(`On the spell lists of: ${list(d.classes.slice(0, 20).map((c) => (typeof c === 'string' && ID.test(c) ? c : 'an unreadable class')))}.`);
    if (d.kinds !== undefined && !(Array.isArray(d.kinds) && d.kinds.every((x) => SPELL_KINDS.includes(x)))) this.bad('`kinds` is not a list of damage, healing, control and utility.');
    if (d.roll !== undefined && !SPELL_ROLLS.includes(d.roll)) this.bad(`\`roll\` is not one of ${SPELL_ROLLS.join(', ')}.`);
    if (d.pry !== undefined) {
      if (!PRIES.includes(d.pry)) this.bad(`\`pry\` is not one of ${PRIES.join(', ')}.`);
      else if (!(d.target?.self === true || isObj(d.target?.creature)) || d.target?.area !== undefined || d.zone !== undefined || d.reaction !== undefined) this.bad('`pry` is for a spell aimed at creatures or at its caster (not an area, a zone or a reaction).');
      else this.line(d.target.self === true
        ? `It ${PRY_WORDS[d.pry]}. A creature a lasting effect shields from such spells is left out: the engine tells the DM alone which creatures on the map are shielded, and the caster nothing.`
        : `It ${PRY_WORDS[d.pry]}. A creature a lasting effect shields from such spells is an invalid target: it seems to succeed on its saving throw (no die is rolled), or the spell does nothing to it.`);
    }
    const kinds = this.structOk() ? spellKinds(d) : [];
    this.line(kinds.length ? `Sorted under: ${list(kinds.map((x) => KIND_WORDS[x]))}.` : 'Sorted under no kind: the engine cannot tell what it is for, so the list shows it under every kind.');
    const roll = this.structOk() ? spellRoll(d) : null;
    if (roll) this.line(`Its roll: ${ROLL_WORDS(roll, Array.isArray(d.effects) && d.effects.some((st) => isObj(st) && 'weaponAttack' in st))}${d.roll === undefined ? ' (read from its steps, since the entry does not say)' : ''}.`);
    else if (this.structOk()) this.line('Its roll: the entry does not say, and the steps cannot tell, so the list shows no roll for it.');
  }

  casting() {
    const d = this.def;
    if (d.hit !== undefined) {
      if (isObj(d.hit) && SPELL_HIT_WITH.includes(d.hit.with)) this.line(`It is cast right after its caster hits with ${d.hit.with === 'melee' ? 'a Melee weapon or an Unarmed Strike' : 'a weapon'}, as a Bonus Action (the engine asks at the hit, or the attack names it ahead; it is never cast by hand), and its steps work on the creature that was hit.`);
      else this.bad('The spell\'s `hit` is not one the engine knows.');
    }
    if (d.time === 'action' || d.time === 'bonus') return;
    if (d.time === 'reaction') {
      const r = d.reaction;
      if (!isObj(r)) {
        this.line('It is cast as a Reaction, but it names nothing that sets it off. The engine does not cast it; the DM applies it.');
        return this.dm('Casting it: a Reaction with nothing named to set it off.');
      }
      this.odd(r, ['on', 'blocks', 'of'], 'The reaction');
      if (!REACTION_TRIGGERS.includes(r.on)) return this.bad('The reaction names no trigger the engine knows.');
      const types = Array.isArray(r.of) && r.of.length && r.of.every((x) => DAMAGE_TYPES.includes(x)) ? r.of : null;
      if (r.of !== undefined && !types) return this.bad('The reaction\'s `of` is not a list of damage types.');
      this.line(`It is cast as a Reaction, by the caster's standing instruction for it (never, always, or ask${this.acGain() ? ', or only when it turns a hit into a miss' : ''}; the default is never, so nothing happens until the player sets it), ${types ? `${REACTION_OF_WORDS}: ${list(types, 'or')}` : REACTION_WORDS[r.on]}.`);
      if (Array.isArray(r.blocks) && r.blocks.length) this.line(`Being aimed at by ${list(r.blocks.slice(0, 10).map((x) => nameOf('spells', x)), 'or')} also sets it off, and while it lasts that spell does the caster no damage.`);
      return;
    }
    if (CAST_TIMES.includes(d.time)) this.line(`It takes ${CAST_TIME_WORDS[d.time]} to cast, so it cannot be cast during a fight.`);
  }

  // Does the spell raise the caster's Armor Class (so that its Reaction offers "only when it turns a hit into a miss")? reactions.js `acGain`.
  acGain() { let g = false; this.walk((st) => { if (isObj(st.modifier) && st.modifier.on === 'ac' && ['add', 'set', 'min'].includes(st.modifier.op)) g = true; }); return g; }
  structOk() {
    let ok = true, n = 0;
    const visit = (steps, depth) => {
      if (!Array.isArray(steps) || depth > READER_LIMITS.depth) { ok = false; return; }
      for (const st of steps) {
        if (++n > READER_LIMITS.nodes || !isObj(st)) { ok = false; return; }
        if (isObj(st.modifier) && typeof st.modifier.on !== 'string') ok = false;
        for (const b of BRANCHES) if (st[b] !== undefined) visit(st[b], depth + 1);
      }
    };
    visit(this.def.effects, 0);
    return ok;
  }
  // Every step, depth first, in the order effects.js walks them.
  walk(visit) {
    const go = (steps, path, depth) => {
      if (!Array.isArray(steps) || depth > READER_LIMITS.depth) return;
      steps.forEach((st, i) => { if (!isObj(st)) return; visit(st, `${path}.${i}`); for (const b of BRANCHES) if (Array.isArray(st[b])) go(st[b], `${path}.${i}.${b}`, depth + 1); });
    };
    go(this.def.effects, 'effects', 0);
  }
  bound() {
    let b = false;
    this.walk((st) => { if ((isObj(st.ends) && ['turnStart', 'turnEnd', 'save', 'damaged'].includes(st.ends.on)) || 'noCast' in st) b = true; });
    return b;
  }

  aimOf(t) {
    if (!t) return 'none';
    const kinds = ['self', 'creature', 'area', 'object', 'wall'].filter((k) => k in t);
    const orObject = kinds.length === 2 && 'creature' in t && 'object' in t && !this.mon && this.def.effects?.some?.((st) => st && ('dispel' in st || st.objects?.disintegrate === true));      // Dispel Magic: a creature, or a glyph the party has found; Disintegrate: or a nonmagical object
    if (orObject) { this.odd(t, ['creature', 'object'], 'The target'); if (!isObj(t.object) || Object.keys(t.object).length) this.bad('`target.object` is not an empty object.'); if (!isObj(t.creature)) { this.bad('`target.creature` is not an object.'); t.creature = {}; } return 'creature'; }
    if (kinds.length !== 1) { this.bad('The target names none, or more than one, of self, creature, area, object and wall.'); this.noneWhy = 'the target is unreadable'; return 'none'; }
    this.odd(t, ['self', 'creature', 'area', 'object', 'wall'], 'The target');
    if (t.self) return 'self';
    if (t.object) { if (!isObj(t.object) || Object.keys(t.object).length) this.bad('`target.object` is not an empty object.'); return this.mon ? 'none' : 'object'; }
    if (t.wall) { if (!isObj(t.wall) || Object.keys(t.wall).length) this.bad('`target.wall` is not an empty object.'); return this.mon ? 'none' : 'wall'; }
    if (t.creature) { if (!isObj(t.creature)) { this.bad('`target.creature` is not an object.'); t.creature = {}; } return 'creature'; }
    const a = t.area;
    if (!isObj(a) || !AREA_SHAPES.includes(a.shape) || !(typeof a.size === 'number' && a.size > 0)) { this.bad('The area has no shape the engine knows, or no size in feet.'); this.noneWhy = 'its shape or size is unreadable'; return 'none'; }
    this.odd(a, ['shape', 'size', 'height', 'width', 'exceptCaster', 'types', 'choose', 'count', ...(this.mon ? ['range'] : ['placed', 'space', 'path', 'ring'])], 'The area');
    const range = feetOf(this.def.range);
    // A spell's sphere is centred within its range, at least 1 foot; a creature's action goes off only where its own `range` says.
    const within = !this.mon && ['sphere', 'cylinder'].includes(a.shape) ? Math.max(1, typeof range === 'number' ? range : 0) : range;
    if (aimable(a, within) && !(this.mon && a.count > 1)) return 'area';
    this.noneWhy = a.count > 1 ? `the caster arranges ${a.count} of these shapes` : a.shape === 'line' ? 'a line placed at a distance is the DM\'s to place'
      : this.mon && ['sphere', 'cylinder'].includes(a.shape) ? `a ${a.shape} goes off at a point within its range, and this one names no range` : a.shape === 'cube' ? 'a cube that large cannot be placed by the engine' : 'it cannot be aimed with this range';
    return 'none';
  }
  // Who the first step speaks of.
  subject(t) {
    if (!t || this.aim === 'none') return 'each creature affected';
    if (t.self) return isObj(this.def.hit) ? 'the creature that was hit' : 'the caster';          // a hit spell is aimed at its caster, but its steps work on the creature hit (on-hit.md)
    if (t.object && !t.creature) return `the object ${typeof this.def.range === 'number' ? `within ${this.def.range} feet` : 'in range'} that the cast names`;
    if (t.wall) return 'the wall at the point the cast names';
    if (t.area) return `each creature in ${AREA_WORDS[t.area.shape](t.area)}`;
    const c = t.creature, n = isInt(c.count) ? c.count : 1;
    const where = this.def.range === 'touch' ? 'the caster touches' : typeof this.def.range === 'number' ? `within ${this.def.range} feet` : 'in range';
    if (c.repeat === true) return n > 1 ? `each of up to ${n} targets (rays, darts or beams) ${where === 'the caster touches' ? 'the caster touches' : where}` : `one target ${where}`;
    return n > 1 ? `each of up to ${n} creatures ${where}` : `one creature ${where}`;
  }

  // How it is aimed, said after the steps.
  aiming(t, aim) {
    const d = this.def;
    if (!t) return;
    if (t.creature && !this.mon) {
      const c = t.creature;
      if (c.count !== undefined) { if (isInt(c.count)) this.num('target.creature.count', c.count, 'creatures'); else this.bad('`target.creature.count` is not a whole number.'); }
      if (c.within !== undefined) { if (isInt(c.within)) this.num('target.creature.within', c.within, 'feet'); else this.bad('`target.creature.within` is not feet.'); }
      if (c.types !== undefined) {
        const ts = Array.isArray(c.types) ? c.types.filter((x) => CREATURE_TYPES.includes(x)) : [];
        if (!ts.length || ts.length !== c.types.length) this.bad('`target.creature.types` is not a list of creature types.');
        else this.line(`The entry limits it to ${list(ts.map(cap1), 'or')}: aimed at a creature of another type, the cast and its slot are spent and nothing happens to that creature (it looks like a made save where a made save would mean no effect).`);
      }
      if (c.dead !== undefined) {
        if (c.dead !== true) this.bad('`target.creature.dead` is true or left out.');
        else this.line('The entry is aimed at a creature that is dead, and at no other: the engine refuses a creature that is up, a body that is gone (hidden for good by the DM) and one nothing is left of (dust, a frozen statue), and a body that another creature stands over, and changes nothing. Every other spell still refuses a dead creature.');
      }
      if (c.see !== undefined) {
        if (c.see !== true) this.bad('`target.creature.see` is true or left out.');
        else this.line('Every creature the cast names must be one the caster can see when it is cast: one that is Invisible, in Heavily Obscured or magical Darkness it has no sight into, or out of its line of sight is refused (unless the caster has See Invisibility, Truesight, Blindsight or Devil\'s Sight as the case needs), and nothing is spent or changed. A player is told only of the caster and that creature.');
      }
      this.odd(c, ['count', 'repeat', 'within', 'types', 'dead', 'see'], 'The creature target');
      const harmful = this.harmful();
      const bits = [];
      bits.push(c.repeat === true ? 'The caster picks a creature for each one, and may pick one creature more than once' : 'The caster picks the creatures, each one only once');
      if (harmful) bits.push('none of them can be the caster, since the spell does harm');
      if (isInt(c.within)) bits.push(`every target after the first must be within ${c.within} feet of the first`);
      bits.push('a wall between the caster and a creature keeps it from being picked');
      this.line(`${bits.join('; ')}.`);
      if (this.damageOutside() && ((isInt(c.count) && c.count > 1) || this.def.higher?.slot?.targets || this.def.higher?.targets) && c.repeat !== true) this.line('Damage that is not behind an attack roll is rolled once, and every target takes the same roll.');
      if (c.repeat === true && this.damageOutside()) this.line('Each ray, dart or beam rolls its own damage.');
    }
    if (t.area && aim !== 'none') {
      const a = t.area;
      this.num(`${this.pre}target.area.size`, a.size, 'feet');
      if (a.height !== undefined) { if ((a.shape === 'cylinder' || (a.shape === 'line' && a.placed === true)) && typeof a.height === 'number') this.num(`${this.pre}target.area.height`, a.height, 'feet'); else this.bad('`height` is for a cylinder or a placed line, in feet.'); }
      if (a.placed !== undefined && !(a.placed === true && a.shape === 'line')) this.bad('`placed` is true, on a line.');
      if (a.path !== undefined && !(a.path === true && a.shape === 'line' && a.placed === true)) this.bad('`path` is true, on a placed line.');
      if (a.ring !== undefined) {
        const r = a.ring;
        if (!(a.shape === 'line' && a.placed === true) || a.path !== undefined) this.bad('`ring` is for a placed line with no `path`.');
        if (!isObj(r) || !isInt(r.size)) this.bad('`ring` has no size in feet.');
        else { this.num(`${this.pre}target.area.ring.size`, r.size, 'feet'); if (isInt(r.height)) this.num(`${this.pre}target.area.ring.height`, r.height, 'feet'); else if (r.height !== undefined) this.bad('`ring.height` is not feet.'); }
      }
      if (a.count !== undefined) { if (isInt(a.count) && a.count > 1) this.num(`${this.pre}target.area.count`, a.count, 'shapes'); else this.bad('`count` is a whole number above 1.'); }
      if (a.width !== undefined) { if (isInt(a.width)) this.num(`${this.pre}target.area.width`, a.width, 'feet'); else this.bad('`width` is not feet.'); }
      if (a.space !== undefined && !(a.shape === 'sphere' && ['large', 'huge', 'gargantuan'].includes(a.space))) this.bad('`space` is large, huge or gargantuan, on a sphere.');
      const range = typeof d.range === 'number' ? d.range : d.range === 'touch' ? 5 : 0;      // touch is 5 feet (Hallow's point)
      const bits = [`The ${a.shape} ${a.placed === true && a.shape === 'line' ? `is put down within ${range} feet` : AREA_PLACE[a.shape](range)}`];
      if (a.placed === true && a.shape === 'line') bits.push(`it is a wall centred on the space the caster picks, running toward a second space the caster may name (otherwise across the line from the caster to the first), ${a.width ?? 5} feet thick and ${isInt(a.height) ? a.height : 5} feet high`);
      if (a.path === true && a.shape === 'line' && a.placed === true) bits.push(`the caster may instead name the wall's cells in order, up to ${isInt(a.size) ? a.size / 5 : '?'} of them, each beside the one before, none twice, all with ground under them, the first within ${range} feet; the wall is then those cells, one cell thick`);
      if (isObj(a.ring) && isInt(a.ring.size) && a.shape === 'line' && a.placed === true) bits.push(`the caster may instead ask for a ring: the cells ${a.ring.size / 2} feet from the space picked, a circle ${a.ring.size} feet across, ${isInt(a.ring.height) ? a.ring.height : isInt(a.height) ? a.height : 5} feet high`);
      if (isInt(a.count) && a.count > 1 && a.shape === 'cube') bits.push(`the caster names up to ${a.count} cubes, each by the space it starts from within ${range} feet (each is laid out as a cube with a range is); every cube must touch at least one other (a single cube is fine), and the area is all of them together: a creature in it is caught once`);
      bits.push(a.exceptCaster === true || (d.zone !== undefined && a.shape === 'emanation') ? 'it catches every creature in it except the caster' : 'it catches every creature in it, the caster too if the caster is in it');
      if (typeof a.space === 'string') bits.push(`it is not a point's sphere: it is laid out from a ${a.space} space (the footprint of a ${a.space} creature, anchored on the space picked), and is that space and every space within ${a.size} feet of it (on hexes, the hexes within ${isInt(a.size) ? a.size / 5 : '?'} of any of its hexes; on squares, the table rule for areas rounds the squares out from the space's box)`);
      bits.push('a wall between the area\'s origin and a creature keeps that creature out');
      this.line(`${bits.join('; ')}.`);
      if (isInt(a.choose) && this.mon) {
        // engine/world.js `aimAction`: up to `choose` of those caught are picked (`targets`), as for a spell; with more caught and no pick the action is refused.
        this.num(`${this.pre}target.area.choose`, a.choose, 'creatures');
        this.line(`Of those caught, the creature picks up to ${a.choose}; only they are affected. With more caught and no pick the engine refuses the action and asks for one; the monster AI picks the nearest foes, then the most hurt, and never an ally.`);
      } else if (isInt(a.choose)) { this.num(`${this.pre}target.area.choose`, a.choose, 'creatures'); this.line(`Of those caught, the caster picks up to ${a.choose} creatures; only they are affected.`); }
      if (a.types !== undefined) {
        const ts = Array.isArray(a.types) ? a.types.filter((x) => CREATURE_TYPES.includes(x)) : [];
        const only = ts.length ? list(ts.map(cap1), 'or') : 'some creature types';
        if (d.zone === undefined) this.line(`The entry limits the area to ${only}: of the creatures caught, only those are affected.`);
        else {
          this.line(`The entry limits the area to ${only}: of the creatures caught when it is cast, only those are affected, and a creature of another type that enters the area later, or starts or ends its turn there, is left alone.`);
        }
      }
      if (d.zone === undefined && this.damageOutside()) this.line('Damage that is not behind an attack roll is rolled once, and every creature caught takes the same roll.');
    }
    if (t.area && aim === 'none') {
      const a = t.area;
      if (isObj(a)) {
        if (typeof a.size === 'number') this.num(`${this.pre}target.area.size`, a.size, 'feet');
        if (typeof a.height === 'number') this.num(`${this.pre}target.area.height`, a.height, 'feet');
        if (isInt(a.width)) this.num(`${this.pre}target.area.width`, a.width, 'feet');
        if (isInt(a.count)) this.num(`${this.pre}target.area.count`, a.count, 'shapes');
        if (isInt(a.choose)) this.num(`${this.pre}target.area.choose`, a.choose, 'creatures');
        if (AREA_SHAPES.includes(a.shape) && a.size > 0) this.line(`The area is ${isInt(a.count) && a.count > 1 ? `${a.count} of ${AREA_WORDS[a.shape](a)}, arranged by the caster` : AREA_WORDS[a.shape](a)}; the DM decides who is caught.`);
      }
    }
    if (this.mon) return;
    if (t.object && t.creature && this.def.effects?.some?.((st) => st && st.objects?.disintegrate === true)) this.line(`Instead of a creature the cast may name (\`object\`) a map object within ${typeof d.range === 'number' ? `${d.range} feet` : 'range'} in a clear line, the caster not Blinded: then only the object is worked on (the save and the damage are for a creature). A player cannot name an object the party does not know of: the refusal is the same as for an object that is not there.`);
    else if (t.object && t.creature) this.line(`Instead of a creature the cast may name (\`object\`) a glyph the party has found (Glyph of Warding, Symbol) within ${typeof d.range === 'number' ? `${d.range} feet` : 'range'} in a clear line, the caster not Blinded: the spell the glyph holds ends by the same rule, by the level it was cast at, and the glyph comes off the map. A glyph the party does not know of is refused as an object that is not there, and a glyph that has gone off is the DM's.`);
    if (t.object && t.creature && !this.def.effects?.some?.((st) => st && st.objects?.disintegrate === true)) this.line(`Or it may name (\`hex\`) a place within ${typeof d.range === 'number' ? `${d.range} feet` : 'range'} with a clear line to it: then every lasting spell whose zone, or whose changed ground, covers that place meets the same rule, one at a time (a spell with no area on the ground is not found that way). A place the party has not seen is refused, as one that is not there.`);
    else if (t.object && !t.creature) this.line(`It is aimed at one map object that the cast names (\`object\`): the caster must not be Blinded, some part of the object must be within ${typeof d.range === 'number' ? `${d.range} feet` : 'range'} in a clear line, and it must be a thing that can be locked (an object with an unlock use). A player cannot name an object the party does not know of: the refusal is the same as for an object that is not there. Nothing is spent if the cast is refused.`);
    if (t.wall) this.line(`It is aimed at a point on a wall of the map that the cast names (\`wall\`: level, x, y in feet): the caster must not be Blinded, the point must be within the caster's reach (${d.range === 'touch' ? 'touch, 5 feet' : `${d.range} feet`}) and on a wall, not a window, a rail or a curtain. A player cannot name a wall the party does not know of: the refusal is the same as for a point on no wall. Nothing is spent if the cast is refused.`);
    if (t.self && !isObj(d.hit) && d.zone === undefined && !this.def.effects?.some?.((st) => isObj(st) && 'summon' in st)) this.line('It is aimed at the caster alone.');
    if (this.anySave(true)) this.line('Saving throws are against the caster\'s spell save DC.');
    if (this.anyAttack()) this.line('Spell attack rolls use the caster\'s spell attack bonus; a ranged one reaches as far as the spell\'s range, a melee one 5 feet. A Critical Hit doubles the damage dice behind it.');
  }
  harmful() {
    let h = false;
    this.walk((st) => {
      const k = STEPS.find((x) => x in st);
      // As effects.js `spellProfile`: a save asked only of a creature on another side (`when: ['target.enemy']`) is not harm by itself.
      if (k === 'attack' || (k === 'save' && !(Array.isArray(st.when) && st.when.includes('target.enemy'))) || k === 'damage' || k === 'fall' || (k === 'condition' && !BENEFICIAL_CONDITIONS.includes(st.condition))) h = true;
      if (k === 'modifier' && isObj(st.modifier) && st.modifier.against) h = true;
    });
    return h;
  }
  // The spell's own list where the zone has steps of its own and no `atCast`: only the steps done once for the cast happen (effects.js `begin`: a note for the DM, the water, the ground,
  // objects, a wall, the caster's light), and the rest do nothing. (No later action runs this list: beside a zone the linter allows only one that moves the area, or one with steps of its own.)
  idleSteps(steps, who) {
    const once = steps.filter((st) => isObj(st) && (['manual', 'water', 'overgrow', 'objects', 'wall'].some((k) => k in st) || st.once === true || ('light' in st && st.to === 'caster') || ('dispel' in st && st.zones !== undefined)));
    if (once.length < steps.length) this.line(`The spell's own list of effects ${once.length ? 'mostly ' : ''}does nothing: the area affects nobody as it appears, and afterwards it runs only the zone's own steps.`);
    if (once.length) { this.line('Of the spell\'s own list, only what is below happens, once, as it is cast:'); this.steps(once, 'effects', 0, who, { top: true }); }
  }

  damageOutside() {
    let found = false;
    const go = (steps, inAttack, depth) => {
      if (!Array.isArray(steps) || depth > READER_LIMITS.depth) return;
      for (const st of steps) { if (!isObj(st)) continue; if ('damage' in st && !inAttack) found = true; for (const b of BRANCHES) go(st[b], inAttack || 'attack' in st, depth + 1); }
    };
    const z = this.def.zone;      // the steps that run later: the zone's own where the spell's list never runs
    go(isObj(z) && Array.isArray(z.effects) && z.effects.length && z.atCast !== true ? z.effects : this.def.effects, false, 0);
    return found;
  }
  anySave(noDc) { let f = false; this.walk((st) => { if ('save' in st && (!noDc || st.dc === undefined)) f = true; if (isObj(st.ends) && st.ends.on === 'save' && noDc) f = true; }); return f; }
  anyAttack() { let f = false; this.walk((st) => { if ('attack' in st && st.kind === 'spell') f = true; }); return f; }

  choice() {
    const c = this.def.choice;
    if (c === undefined) return;
    let ifs = false; this.walk((st) => { if (st.ifChoice !== undefined) ifs = true; });
    if (!isObj(c) || !Object.hasOwn(CHOICES, c.of)) return this.bad('The choice is not of a skill, an ability, a damage type, a condition, a command or a curse.');
    this.odd(c, ['of', 'from'], 'The choice');
    if (c.of === 'damageType' && isObj(this.def.reaction) && Array.isArray(this.def.reaction.of)) return this.line('The damage type is not chosen by hand: it is the type of the damage that set the Reaction off, and each step below that says "chosen" uses it.');
    const from = Array.isArray(c.from) ? c.from.filter((x) => CHOICES[c.of].includes(x)) : null;
    const word = (x) => (c.of === 'ability' ? ABILITY_WORDS[x] : c.of === 'condition' ? cond(x) : c.of === 'skill' ? x.replace(/-/g, ' ') : c.of === 'curse' ? (ABILITIES.includes(x) ? `${ABILITY_WORDS[x]} checks and saves` : CURSE_WORDS[x]) : c.of === 'affliction' ? AFFLICTION_WORDS[x] : c.of === 'shape' ? SHAPE_WORDS[x] : c.of === 'resize' ? RESIZE_WORDS[x] : c.of === 'water' ? WATER_WORDS[x] : c.of === 'calm' ? CALM_WORDS[x] : x);
    const opts = from ? ` (${list(from.map(word), 'or')})` : c.of === 'shape' ? ` (${list(STONE_SHAPES.map((x) => SHAPE_WORDS[x]), 'or')})` : c.of === 'resize' ? ` (${list(RESIZES.map(word), 'or')})` : c.of === 'water' ? ` (${list(WATERS.map(word), 'or')})` : c.of === 'curse' ? ` (${list(CURSES.map(word), 'or')})` : c.of === 'affliction' ? ` (${list(AFFLICTIONS.map(word), 'or')})` : c.of === 'ward' ? ` (${list((from ?? WARDS).map(word), 'and')})` : c.of === 'beast' && !from ? ' (any Beast the game has)' : c.of === 'symbol' ? ` (${list(CHOICES.symbol, 'or')})` : c.of === 'calm' ? ` (${list(CHOICES.calm.map(word), 'or')})` : c.of === 'side' ? ' (left or right of a straight wall, looking along it from the space aimed at toward the space it runs toward; inside or outside of a ring)' : c.of === 'colour' ? ` (${list(from ?? CHOICES.colour, 'or')}; a cast that names none keeps the caster's own colour, or blue)` : '';
    this.line(`When casting it, the caster chooses ${CHOICE_WORDS[c.of]}${opts}; ${c.of === 'curse' ? 'a step below that names a curse is part of the cast only for the one chosen, and each that says "chosen" uses it' : c.of === 'affliction' ? 'a step below that names an affliction is part of the cast only for the one chosen' : c.of === 'shape' ? 'a step below that names a shape is part of the cast only for the one chosen' : c.of === 'resize' || c.of === 'water' || c.of === 'calm' ? 'a step below that is for one of them is part of the cast only for the one chosen' : c.of === 'condition' && ifs ? 'a step below that is for one of them is part of the cast only for the one chosen' : c.of === 'ward' ? (this.def.zone?.ward === 'bar' ? 'the kinds are the types of creature the ward works against; it cannot be reversed' : 'the kinds are the types of creature the circle works against, and the caster also says whether to reverse it') : c.of === 'beast' ? 'a step below that says "chosen" uses that Beast' : c.of === 'symbol' ? 'the symbol bears it, and does that when it goes off' : c.of === 'side' ? 'the area keeps that side for as long as it lasts' : 'each step below that says "chosen" uses that choice'}.`);
  }

  zone(aim) {
    const z = this.def.zone;
    if (!isObj(z) || (z.ward !== true && z.ward !== 'bar' && !Array.isArray(z.on))) return this.bad('The zone is not an object with a list `on`.');
    this.odd(z, ['on', 'once', 'atCast', 'spare', 'budget', 'effects', 'move', 'seen', 'foes', 'hold', 'with', 'beside', 'ward', 'caster', 'still', 'drift', 'wane', 'phases', 'anchor', 'touch', 'light', 'side', 'wind', 'lights', 'fissures'], 'The zone');
    if (z.anchor !== undefined && z.anchor !== 'caster') this.bad('The zone\'s `anchor` is not "caster".');
    if (z.move !== undefined && !isInt(z.move)) this.bad('The zone\'s `move` is not a whole number of feet.');
    if (z.budget !== undefined && !isInt(z.budget)) this.bad('The zone\'s `budget` is not a whole number.');
    const a = this.def.target?.area;
    if (aim !== 'area' || !isObj(a)) {
      this.line('The entry asks for an area that stays, but the engine cannot lay this area out, so no zone is made: the DM runs it.');
      return this.dm('The lasting area: the engine cannot lay it out.');
    }
    // A circle (Magic Circle, `ward`): a barrier that goes off on nobody (docs/specs/rules-expansion.md, "Build notes: wave 5 part 3").
    if (z.ward === 'bar') {
      this.line(`${cap1(AREA_WORDS[a.shape](a))} stays where it was laid out for as long as the spell lasts. It is a barrier, not something that goes off: it affects nobody as it appears, and the steps below are the DM's.`);
      this.line('Of the kinds of creature the caster chose, a creature cannot willingly walk, fly or climb into it (the move is refused; forced movement still takes it in), cannot teleport into it (the teleportation does not happen, and no saving throw is allowed), and cannot give a target inside the Charmed or Frightened condition. It gives no Disadvantage on attack rolls, and it cannot be reversed. A creature whose type the engine cannot tell is not held by it. For a creature of the party, a ward whose caster the party does not know of holds nobody, as a refusal would tell the players something is there; the DM judges it.');
      return;
    }
    if (z.ward === true) {
      this.line(`${cap1(AREA_WORDS[a.shape](a))} stays where it was laid out for as long as the spell lasts. It is a barrier, not something that goes off: it affects nobody as it appears, and the steps below are the DM's.`);
      this.line('Of the kinds of creature the caster chose, a creature cannot willingly walk, fly or climb into it (the move is refused; forced movement still takes it in), must succeed on a Charisma saving throw against the caster\'s spell save DC to teleport into it (on a failure it stays where it is, and what was spent on the casting stays spent), has Disadvantage on attack rolls against targets inside, and cannot give a target inside the Charmed or Frightened condition. If the caster reversed it, all of that holds the other way: such a creature cannot willingly leave, the save is for teleporting out, and targets outside are the ones protected. A creature whose type the engine cannot tell is not held by it. For a creature of the party, a circle whose caster the party does not know of holds nobody, as a refusal would tell the players something is there; the DM judges it.');
      return;
    }
    const when = z.on.filter((x) => Object.hasOwn(ZONE_ON_WORDS, x)).map((x) => ZONE_ON_WORDS[x]);
    const carry = isObj(z.drift) && z.drift.carry === true;
    const moves = z.anchor === 'caster' ? 'It goes with its caster: whenever the caster\'s place changes (a step, a push, a teleport, the DM placing it) it is laid out again from where the caster stands, in the direction it was given, so what is in it is always the Line from the caster now. A caster the party does not know of keeps it where it was cast as far as the players are sent, and the DM is told to lay it out by hand.' : carry ? 'It does not stay where it was laid out: it moves, as said below.' : a.shape === 'emanation' ? 'It moves with the caster and never affects the caster.' : isInt(this.def.again?.move) ? 'It stays where it was laid out until its caster moves it with the later action below.' : 'It stays where it was laid out.';
    this.line(`${cap1(AREA_WORDS[a.shape](a))} stays for as long as the spell lasts. ${moves}`);
    const own = Array.isArray(z.effects) && z.effects.length > 0;
    this.line(z.atCast === true ? `As it appears, the steps ${own ? 'listed after the zone\'s own' : 'below'} run on each creature in it.` : 'As it appears it affects nobody.');
    // A zone with steps of its own that affects nobody as it appears: the spell's own list has nobody to run on (engine/casting.js), so it is not printed as if it did (#2201).
    this.idle = own && z.atCast !== true;
    if (carry) this.line(`From then on, ${own ? 'the zone\'s own steps, listed next,' : 'the steps below'} run on a creature only when the area moves (below), at most once a round for each creature.${this.damageOutside() ? ' Each creature rolls its own damage.' : ''}`);
    else if (z.on.some((x) => x === 'casterTurnStart' || x === 'casterTurnEnd')) {
      const at = [z.on.includes('casterTurnStart') ? 'start' : null, z.on.includes('casterTurnEnd') ? 'end' : null].filter(Boolean);
      const phased = Array.isArray(z.phases) && z.phases.length > 0;
      this.line(`In a fight, at the ${list(at, 'and')} of each of the caster's turns ${phased ? 'the zone runs the steps of the phase that holds that turn (below)' : `${own ? 'the zone\'s own steps, listed next,' : 'the steps below'} run`} on every creature in the area at once, whoever's turn it is, the dice rolled once for all${phased ? '' : ' (the turn it is cast on counts: the opening run is as it appears)'}. Out of a fight there are no turns, so it goes off on nobody.`);
    } else if (z.wind === true) {
      this.line('From then on nothing goes off: the wall is a barrier of moving air. An ordinary projectile launched across it below its top automatically misses: a ranged attack made with a weapon that has the Ammunition property or the Thrown property, when the straight line from the attacker\'s space to the target\'s passes through a space of the wall (not one the attacker stands in) lower than the wall\'s height above the ground of that space. No roll can hit, a natural 20 included. A spell attack, a melee attack and a ranged attack the engine cannot tell the weapon of (a monster\'s own) are not changed; of the last the DM is told once, and it is rolled as usual.');
      this.line('A Small or smaller creature that has a Fly Speed (awake and not Prone, even while it walks on the ground), and a creature under the Gaseous Form spell, cannot enter a space of the wall (the move is refused, and a monster does not try it); one already inside may move on. Being pushed or pulled in is the DM\'s. The wall binds every one of its spaces whoever cast it and whatever the party can see; what is said of a deflected shot or a refused step names the wall and never its caster.');
    } else this.line(`From then on, ${own ? 'the zone\'s own steps, listed next,' : 'the steps below'} run on a creature each time it ${list(when, 'or')}${z.once === 'turn' ? ', at most once a turn for each creature' : z.once === 'enter' ? ', entering at most once a turn for each creature (the end of a turn is its own)' : ''}.${this.damageOutside() ? ' Each creature rolls its own damage.' : ''}`);
    if (own) this.steps(z.effects, 'zone.effects', 0, 'that creature', { top: true });
    if (Array.isArray(z.caster) && z.caster.length) { this.line('As it appears, the caster gets the steps listed next, and they last with the zone: they end when it does, and the caster is never made to take the zone\'s own steps.'); this.steps(z.caster, 'zone.caster', 0, 'the caster', { top: true }); }
    if (z.spare === true) this.line('When casting it, the caster may name creatures the area leaves alone.');
    if (z.foes === true) this.line('It never goes off on a creature on the caster\'s side (the caster would not force it), whether it was there when the spell was cast or came later; a creature that is not on the caster\'s side, newcomers included, is made to save unless the caster named it as spared.');
    if (z.still === true) this.line('A creature counts as having entered it only if the creature itself moves (or is moved) into it. One the area comes to hold, because the area moves with its caster onto it, is not entered into it: the steps wait for the creature\'s own turn there, or its own next move.');
    if (z.seen === true) this.line('It goes off only on a creature the caster can see: not one that is Invisible to the caster, hiding from it, out of its sight, or one the DM has hidden. Nothing is rolled, said or sent of a creature it leaves alone.');
    // `lights` (#1395): the caster's choice between the steps for its own side and the steps for another, creature by creature.
    if (z.lights === true) this.line('For each creature it goes off on, the caster chooses which light shines on it: Healing Light (the steps below that are for a creature on the caster\'s side), Searing Light (the steps below that are for a creature on another side) or neither, whichever side the creature is on. The caster names the lights as it casts, and a creature it does not name gets the light of its side. Afterwards the player who runs the caster is asked each time; a caster no player runs is not asked, and each creature gets the light of its side.');
    // `fissures` (#1403): the fissures the caster names across the area, opened at the end of the turn of the cast.
    if (z.fissures === true) this.line('As it casts, the caster may name up to 6 fissures, each from one space on the edge of the area to another. At the end of the turn of the cast (at once, outside a fight) 1d6 is rolled and the first that many of the named ones open: the ground in a band 10 feet wide between the two spaces drops by 1d10 x 10 feet, rolled for each fissure, and stays so after the spell ends. A creature standing on ground that drops makes a Dexterity save against the spell\'s DC: on a failure it falls in (falling damage by the depth, and Prone), on a success it stands at the nearest free space beside the fissure. A cast that names none opens none. What stands over a fissure (an object, a wall) is the DM\'s to judge.');
    if (z.hold === true) this.line('While a creature is Restrained by the spell it goes off on no one else: the steps wait until that creature is let go (or dies). A creature it Restrained and let go is the zone\'s no more, and the zone may take another.');
    if (isInt(z.move) && z.with === 'move') { this.num('zone.move', z.move, 'feet'); this.line(`The area is not rolled with an action: when the caster has moved at least 5 feet on its own turn, it may move the area up to ${z.move} feet, once that turn, to an unoccupied space it can see (outside a fight there is no turn: only the distance limits it). The area goes there at once. A creature newly inside it as it moves is made to save as one that entered it; one already inside is not made to save again by the move.`); }
    else if (isInt(z.move)) { this.num('zone.move', z.move, 'feet'); this.line(`As a Bonus Action the caster may roll the area up to ${z.move} feet along the ground. It stops in the first space a creature stands in, and the steps run on that creature at once.`); }
    if (z.touch !== undefined) { if (!isObj(z.touch) || !isObj(z.touch.objects) || z.touch.objects.ignite !== true) this.bad('The zone\'s `touch` is not { objects: { ignite: true } }.'); else this.line('When the area appears, and after each roll, a flammable map object in its spaces or in the spaces it rolled over, not worn or carried, is set alight as a fire spell sets one; one the party has not found is left alone and the DM alone is told.'); }
    if (z.light !== undefined) { if (!isObj(z.light) || ![z.light.bright ?? 0, z.light.dim ?? 0].every(isInt)) this.bad('The zone\'s `light` is not { bright, dim } in feet.'); else { this.num('zone.light.bright', z.light.bright ?? 0, 'feet'); this.num('zone.light.dim', z.light.dim ?? 0, 'feet'); this.line(`The area sheds Bright Light in a ${z.light.bright ?? 0}-foot radius and Dim Light ${z.light.dim ?? 0} feet more, from where it is now.`); } }
    if (z.drift !== undefined) {
      const d = isObj(z.drift) ? z.drift : {};
      if (!isInt(d.feet)) this.bad('The zone\'s `drift` has no whole number of feet.');
      else {
        this.num('zone.drift.feet', d.feet, 'feet');
        if (d.carry === true) this.line(`In a fight, at the start of each of the caster's turns after it appears the whole area moves ${d.feet} feet away from the caster, one 5-foot step at a time, each to the space farthest from the caster; every cell moves by the same step, so its shape is kept (a cell that would go off the map is dropped). Every creature in it goes along, to the space the same step lands it on (the nearest free space where that one is taken). Each creature inside the area after the move, or whose space it enters as it moves, is made to take the zone's steps, once a round (a Gargantuan creature is left alone, and the DM is told: the engine's wave is for Huge or smaller creatures). Out of a fight there are no turns, so it does not move. Nothing else sets it off.`);
        else this.line(d.choose === true
          ? `In a fight, at the start of each of the caster's turns the area is marked due to move ${d.feet} feet: the caster may make that move during the turn, once, to a space exactly ${d.feet} feet from where the area is and no nearer the caster (it costs no action), or, if it is still due when the caster's turn ends, the engine moves it ${d.feet} feet straight away from the caster and tells the DM. A creature newly inside as it moves is made to save as one that entered it. Out of a fight there are no turns, so it does not move.`
          : `In a fight, at the start of each of the caster's turns the area moves ${d.feet} feet away from the caster, one 5-foot step at a time, each to the space farthest from the caster. A creature newly inside as it moves is made to save as one that entered it. Out of a fight there are no turns, so it does not move.`);
      }
    }
    if (isInt(z.side)) { this.num('zone.side', z.side, 'feet'); this.line(`A creature that ends its turn within ${z.side} feet of the side of the wall the caster chose, and not in the wall itself, gets the same steps as one that ends its turn in the wall. Entering that strip does nothing, and the other side does nothing.`); }
    else if (z.side !== undefined) this.bad('`zone.side` is a number of feet.');
    if (z.wane !== undefined) {
      const w = isObj(z.wane) ? z.wane : {};
      if (!isInt(w.height) || !isInt(w.dice)) this.bad('The zone\'s `wane` has no whole number of feet and dice.');
      else { this.num('zone.wane.height', w.height, 'feet'); this.num('zone.wane.dice', w.dice, 'dice'); this.line(`At the end of the caster's turn on which the area moved, its height drops by ${w.height} feet and the damage dice of the zone's own steps by ${w.dice} (a plain "NdS" loses ${w.dice} from N; with none left the area deals no damage); when its height reaches 0 the spell ends.`); }
    }
    if (z.phases !== undefined) {
      if (!Array.isArray(z.phases) || !z.phases.length) this.bad('The zone\'s `phases` is not a list of phases.');
      else {
        this.line('The caster\'s turns are counted from the turn it was cast on, which is turn 1: the first start of the caster\'s turn after it is turn 2. A turn that no phase holds does nothing. Ground a phase lays stays until the spell ends.');
        z.phases.forEach((p, i) => {
          if (!isObj(p) || !isInt(p.from)) return this.bad(`Phase ${i + 1} of the zone has no turn \`from\`.`);
          this.odd(p, ['from', 'to', 'effects', 'bolts', 'terrain', 'manual'], `Phase ${i + 1} of the zone`);
          const to = p.to === undefined ? p.from : p.to;
          if (!isInt(to)) return this.bad(`Phase ${i + 1} of the zone has a \`to\` that is not a whole number.`);
          this.num(`zone.phases.${i}.from`, p.from, 'turn'); if (p.to !== undefined) this.num(`zone.phases.${i}.to`, p.to, 'turn');
          this.line(`At the start of the caster's ${to === p.from ? `turn ${p.from}` : `turns ${p.from} to ${to}`}:`);
          if (Array.isArray(p.effects) && p.effects.length) this.steps(p.effects, `zone.phases.${i}.effects`, 0, 'each creature in the area', { top: true });
          if (p.bolts !== undefined) {
            const b = isObj(p.bolts) ? p.bolts : {};
            this.odd(b, ['count', 'effects'], `The bolts of phase ${i + 1}`);
            if (!isInt(b.count) || !Array.isArray(b.effects) || !b.effects.length) this.bad(`The bolts of phase ${i + 1} have no whole \`count\` and no steps.`);
            else {
              this.num(`zone.phases.${i}.bolts.count`, b.count, 'bolts');
              this.line(`On that turn the caster may call ${b.count === 1 ? 'one bolt' : `up to ${b.count} bolts`}, once, from the start of the turn to its end (an again action naming ${b.count === 1 ? 'a creature' : 'different creatures'} under the area, none twice, none outside it, none that is dead; a player names only creatures the party knows of). It is no action and spends nothing. Each creature it names:`);
              this.steps(b.effects, `zone.phases.${i}.bolts.effects`, 0, 'each creature a bolt strikes', { top: true });
              this.line('The damage is rolled once for all the creatures struck. Objects are not struck by the engine: the DM deals with them.');
            }
          }
          if (isObj(p.terrain) && p.terrain.noRanged === true) this.line('From then on until the spell ends a ranged attack with a weapon (a thrown weapon too, and a creature\'s weapon attack of the ranged kind; a spell attack is not one) is refused when the attacker or its target stands in the area. The engine does not pick such an attack for a monster.');
          if (isObj(p.terrain)) this.line(`From then on until the spell ends the whole area is ${[p.terrain.difficult === true ? 'Difficult Terrain' : null, p.terrain.obscured === 'heavy' ? 'Heavily Obscured' : p.terrain.obscured === 'light' ? 'Lightly Obscured' : null].filter(Boolean).join(' and ')}.`);
          if (typeof p.manual === 'string' && p.manual) this.dm(`At the start of the caster's ${to === p.from ? `turn ${p.from}` : `turns ${p.from} to ${to}`}, the engine tells the DM: ${p.manual}`);
        });
      }
    }
    if (z.beside !== undefined && isObj(z.beside)) {
      const b = z.beside, m = isObj(b.modifier) ? b.modifier : {};
      if (isInt(b.feet)) this.num('zone.beside.feet', b.feet, 'feet');
      this.line(`While the caster is within ${isInt(b.feet) ? b.feet : '?'} feet of the area\'s own space it has ${Object.hasOwn(OP_WORDS, m.op) && Object.hasOwn(HOOK_WORDS, m.on) ? OP_WORDS[m.op]('', HOOK_WORDS[m.on]) : 'a modifier the reader has no words for'}.`);
    }
    if (isInt(z.budget)) { this.num('zone.budget', z.budget, 'damage'); this.line(`The area goes when the damage it has dealt (what the creatures lose, after a save halves it or a Resistance cuts it) adds up to ${z.budget}. The spell ends then, whatever time it has left.`); }
  }

  terrain(aim) {
    const t = this.def.terrain;
    if (t === undefined) return;
    if (!isObj(t)) return this.bad('`terrain` is not an object.');
    this.odd(t, ['difficult', 'obscured', 'gas', 'lasts', 'silence', 'light', 'bright', 'dark', 'globe', 'shell', 'size', 'cost', 'toward', 'disperses', 'onObject'], 'The terrain');
    if (t.onObject === true) this.line('The cast may name a map object that nobody wears or carries instead of a point: the area is then an Emanation from that object and goes where it is moved. The engine has no cover for an object, so covering it is the DM\'s to judge.', 1);
    if (t.difficult === 'foes' || t.difficult === 'others') {
      if (!isInt(t.size)) return this.bad(`\`terrain.difficult: "${t.difficult}"\` needs its \`size\`, the Emanation in feet.`);
      this.num('terrain.size', t.size, 'feet');
      this.line(t.difficult === 'others'
        ? `A ${t.size}-foot Emanation moves with the caster for as long as the spell lasts, and the ground in it is Difficult Terrain for every creature except the caster, allies of the caster included (each foot of movement there costs 1 extra foot, as in any Difficult Terrain). A caster the party does not know of is left to the DM.`
        : `A ${t.size}-foot Emanation moves with the caster for as long as the spell lasts, and the ground in it is Difficult Terrain for creatures hostile to the caster (each foot of movement there costs 1 extra foot, as in any Difficult Terrain; an ally of the caster pays nothing extra). A creature the engine cannot tell is hostile, or a caster the party does not know of, is left to the DM.`);
      return;
    }
    if (t.globe === true || t.shell === true) {
      if (t.globe === true) this.line('The Emanation stays where it went off, as a barrier for as long as the spell lasts: a spell cast from outside it, of a level below the slot the spell was cast with, cannot affect anything within it (a spell cast with a higher slot counts at that higher level). Such a spell may be aimed at a creature inside, and has no effect on it; the inside is left out of the area of one aimed at an area. A spell cast from inside it is not stopped.');
      else this.line('The Emanation moves with the caster as a barrier for as long as the spell lasts: a creature other than a Construct or an Undead cannot move into it from outside, or make a melee attack of 5 feet reach from outside at one inside it (or from inside at one outside). A creature already inside is not pushed out. Spells, ranged attacks and attacks with more than 5 feet of reach are not stopped. If the caster moves so that a Huge or smaller creature it holds back would be forced through it, the spell ends.');
      return;
    }
    if (aim !== 'area') {
      this.line('The entry changes the ground in its area, but the engine cannot lay the area out: the DM marks it.');
      return this.dm('The changed ground: the engine cannot lay out the area.');
    }
    const what = [t.difficult === true ? 'Difficult Terrain' : null, t.obscured === 'heavy' ? 'Heavily Obscured' : t.obscured === 'light' ? 'Lightly Obscured' : null].filter(Boolean);
    // `disperses: "gas"`: the area is a strong wind that ends a cloud of gas it overlaps (the SRD's Gust of Wind: "The gust disperses gas or vapor").
    if (t.disperses !== undefined) {
      if (t.disperses !== 'gas') return this.bad('`terrain.disperses` is not "gas".');
      this.line('The area is a strong wind that disperses gas: a cloud of gas, fog or smoke (Fog Cloud, Stinking Cloud, Cloudkill, Incendiary Cloud) whose area shares a space with it ends, whole, as if its time had run out, and its caster concentrates on it no longer. That is judged when this spell is cast, whenever its area is laid out again or the cloud moves, and when a cloud is cast onto it. While its caster is one the party does not know of and has moved, the area stays where the players were last shown it and is judged there; the DM ends a cloud the wind really reaches.');
    }
    if (t.silence === true) {
      this.line('The area is a Sphere of Silence for as long as the spell lasts: a creature in it cannot cast a spell with a Verbal component (the cast is refused), and a creature entirely inside takes no Thunder damage.');
      if (!what.length) return;
    }
    if (t.dark === true) {
      this.line('Magical Darkness fills the area for as long as the spell lasts: it is Heavily Obscured, a creature with Darkvision cannot see into it (one with Blindsight or Truesight in range can), and nonmagical light does not light it (the engine cannot tell a magical light from another, so it puts all light out there).');
      return;
    }
    if (t.bright === true) {
      this.line('The area is Bright Light for as long as the spell lasts, with no Dim Light beyond it, and the light goes with the area when it moves. A caster the DM keeps hidden lights nothing the players are sent.');
      if (!what.length) return;
    }
    if (t.light !== undefined) {
      this.num('terrain.light', t.light, 'feet');
      this.line(`The area is lit as if by a light held at its centre for as long as the spell lasts: Bright Light throughout, and Dim Light ${t.light} feet beyond it. A caster the DM keeps hidden lights nothing the players are sent.`);
      if (!what.length) return;
    }
    if (t.cost !== undefined) {
      if (!isInt(t.cost)) return this.bad('`terrain.cost` is the feet of movement a foot costs.');
      // Not `this.num`: the reader's numbers are every number the entry holds, and `cost` is a key the number test of the SRD entries (reader.test.js) leaves out as the market's price.
      this.line(t.toward === true
        ? `For as long as the spell lasts, a creature in the area spends ${t.cost} feet of movement for every 1 foot it moves when the step brings it closer to the caster (measured from where the caster stands now, by the grid's distance; a step sideways or away costs what it would anyway). It holds for walking, climbing, swimming and flying, and the caster is not slowed by its own spell. It does not add to Difficult Terrain: the dearer of the two holds. A caster the party does not know of is left to the DM.`
        : `For as long as the spell lasts, a creature that moves through the area spends ${t.cost} feet of movement for every 1 foot, walking, climbing, swimming or flying. It does not add to Difficult Terrain or overgrown ground: the dearest cost holds, and Freedom of Movement does not remove it.`);
      if (!what.length) return;
    }
    if (!what.length) return this.bad('`terrain` makes the area neither difficult, obscured, silent nor lit.');
    this.line(`The area is ${list(what)} ${t.lasts === 'nextTurnEnd' ? 'until the end of the caster\'s next turn' : 'for as long as the spell lasts'}.`);
    // `gas: true`: the area is a cloud of gas, fog or smoke, and a Wind Wall keeps it at bay (the SRD's Wind Wall: "keeps fog, smoke, and other gases at bay").
    if (t.gas === true) this.line('The area is a cloud of gas, fog or smoke: a Wind Wall keeps it at bay, so in a space of the wall the cloud hides nothing and has no effect on a creature standing there (whichever came first; the cloud is back in those spaces when the wall ends).');
  }

  // A later action (`again`, engine/casting.js): the caster runs the spell's own steps again while its effect lasts.
  laterAction(aim) {
    const g = this.def.again;
    if (g === undefined) return;
    if (!isObj(g)) return this.bad('`again` is not an object.');
    this.odd(g, ['time', 'aim', 'open', 'move', 'moves', 'unsaved', 'bolts', 'target', 'range', 'effects', 'higher', 'ends', 'other', 'turn', 'shift', 'direct', 'lights'], '`again`');
    // `bolts` (engine/casting.js `againBolts`): what a zone phase's `bolts` opens; read under the phase.
    if (g.bolts !== undefined) return g.bolts === true && g.time === undefined ? this.line('Some turns of the zone let the caster call bolts (read under the zone\'s phases): an again action with `targets`, which is no action and spends nothing.') : this.bad('`again.bolts` is true and stands alone.');
    if (g.time !== 'action' && g.time !== 'bonus') return this.bad('`again.time` is not "action" or "bonus".');
    // `shift` (engine/casting.js `againShift`): the height of the creature a Levitate spell holds is changed.
    if (g.lights !== undefined) {
      if (!isInt(g.lights) || g.time !== 'bonus') return this.bad('`again.lights` is feet, a Bonus Action.');
      this.num('again.lights', g.lights, 'feet');
      return this.line(`While the spell lasts, as a Bonus Action, the caster can move its lights (\`points\`), each up to ${g.lights} feet to a place within the spell's range, each still within the lights' spacing of another. It is not a new casting: no slot, no components, no Counterspell, and Concentration is not made again.`);
    }
    if (g.shift !== undefined) return g.shift === true && g.time === 'action' ? this.line('On the caster\'s own turn, while the spell lasts, the caster can change the height of the creature it holds by up to 20 feet up or down (`feet`). If the caster is that creature this costs that much of its movement; otherwise it is a Magic action, and the creature must stay within the spell\'s range. The creature cannot be raised past a ceiling or lowered past the surface under it. It is not a new casting: no slot, no components, no Counterspell, and Concentration is not made again.') : this.bad('`again.shift` is true, a Magic action.');
    // `direct` (engine/casting.js `againDirect`, engine/movement.js `compelled`): a direction named for the creatures the spell holds.
    if (g.direct !== undefined) return g.direct === true && g.time === 'bonus' ? this.line('While the spell lasts, as a Bonus Action (on the turn of the cast too, if it is left), the caster can name a horizontal direction (`hex`, any space but its own: the way from the caster to it). On its next turn each creature the spell holds uses as much of its movement as it can to move that way, by the safest route the engine finds (round ground it may not stand on and the traps it knows of, and out of an area that would harm it where it can; a walk is the ordinary one, with Opportunity Attacks, and the engine tells the DM of a creature it cannot walk: one that is ridden or riding, held aloft or with no Speed). If it moved, it then repeats its save, and a success ends the spell on it alone. A direction not yet taken is replaced by a new one; with none named, a creature moves as it pleases and makes no save. It is not a new casting: no slot, no components, no Counterspell, and Concentration is not made again.') : this.bad('`again.direct` is true, a Bonus Action.');
    if (['target', 'range', 'effects', 'higher'].some((k) => g[k] !== undefined)) {
      if (g.ends !== undefined && g.ends !== true) return this.bad('`again.ends` is not true.');
      if (g.other !== undefined && !isObj(g.other)) return this.bad('`again.other` is not an object.');
      this.laterOwn(g);
      // The second function (`again.other`, engine/casting.js: the action's `other: true`), read as the first is, under its own heading.
      if (isObj(g.other)) { this.odd(g.other, ['target', 'range', 'effects', 'higher'], '`again.other`'); this.laterOwn({ time: g.time, ...g.other }, 'again.other'); }
      if (g.ends === true) this.line(`${isObj(g.other) ? 'Doing either of the two later actions' : 'The later action'} ends the spell: once it is done the spell is over (its Concentration with it, and everything it put on a creature).`);
      return;
    }
    if (g.ends !== undefined || g.other !== undefined) return this.bad('`again.ends` and `again.other` are for a later action with steps and an aim of its own.');
    if (g.aim !== undefined && g.aim !== 'new' && g.aim !== 'same') return this.bad('`again.aim` is not "new" or "same".');
    if (g.open !== undefined && g.open !== true) return this.bad('`again.open` is not true.');
    const as = g.time === 'action' ? 'an action' : 'a Bonus Action', where = g.aim === 'same' ? 'to the creatures it first caught' : aim === 'area' ? 'at a new point' : 'at a new aim of the same kind';
    const not = `It is not a new casting: no slot, no components, no Counterspell, and Concentration is not made again. In a fight it spends ${as === 'an action' ? 'the Magic action' : 'the Bonus Action'}.`;
    // `turn` (engine/casting.js `againTurn`): a Line that goes with its caster is turned.
    if (g.turn !== undefined) {
      if (g.turn !== true || g.time !== 'bonus' || this.def.zone?.anchor !== 'caster') return this.bad('`again.turn` is true, a Bonus Action, on a zone anchored to its caster.');
      return this.line('On a later turn than the cast, as a Bonus Action, while the spell lasts and the caster is its source, the caster can name a new direction (`hex`, any space but its own) and the Line is laid out again from where the caster stands, pointing that way. It is not a new casting: no slot, no components, no Counterspell, and Concentration is not made again. A caster the party does not know of turns it for the DM alone: the players are sent nothing, and the DM is told to lay it out by hand.');
    }
    // A zone's later action (`move`, engine/casting.js `againMove`): the area is put somewhere else and the zone's own steps go off on what it moves onto.
    if (g.move !== undefined || this.def.zone !== undefined) {
      if (!isInt(g.move)) return this.bad('`again` on a spell with a zone is { time, move: feet }.');
      if (this.def.zone === undefined) return this.bad('`again.move` is for a spell with a zone.');
      this.num('again.move', g.move, 'feet');
      return this.line(`On a later turn, as ${as}, the caster can move the area up to ${g.move} feet (from where its point is, to a point it names where the party has seen; no range from the caster and no line of sight is asked), while the spell lasts and the caster is its source. A creature the area moves onto has entered it${Array.isArray(this.def.zone?.on) && this.def.zone.on.includes('enter') ? ': the zone goes off on it as on one that walks in' : ', and this zone does nothing to a creature for entering'}; one that stays inside as it moves is not caught again by the move. Outside a fight, a harmful area moved onto a creature the caster's side knows of starts the fight instead, and is not moved. ${not}`);
    }
    // `open` (engine/casting.js): the cast runs none of the steps; they are the later action's alone.
    if (g.open === true) {
      if (g.aim === 'same') return this.bad('`again.open` is not for `aim: "same"`.');
      return this.line(`Casting it does none of this: the cast only starts the spell, names no target and catches nobody. While the spell lasts and the caster is its source, as ${as} (on the turn of the cast too, if that time is left), the caster can do it ${aim === 'area' ? 'at a point' : aim === 'self' ? 'to itself' : 'at an aim of this kind'}, at the level it was cast at. ${not}`);
    }
    if (g.moves !== undefined) {
      if (g.moves !== true) return this.bad('`again.moves` is not true.');
      return this.line('If the creature it is on drops to 0 Hit Points (or dies or is gone) before the spell ends, the caster can, as a Bonus Action and while the spell lasts, move it to a new creature it can see within range: what it put on the old creature ends, and the same is put on the new one (with the ability chosen at the cast), without a new slot, a new casting or a new Concentration check.');
    }
    if (g.unsaved !== undefined && g.unsaved !== true) return this.bad('`again.unsaved` is not true.');
    // `unsaved` (engine/casting.js `againSpell`, effects.js `keepSaved`): the creatures that succeeded on a save against this casting are remembered and not aimed at again.
    const again = isObj(this.def.choice) ? ' The choice the cast makes is made again each time.' : '';
    const memory = again + (g.unsaved === true ? ' It cannot be aimed at a creature that succeeded on a saving throw against this casting (the spell remembers each one), nor at one this casting still holds.' : '');
    this.line(`On a later turn, as ${as}, the caster can do this again ${where}, at the level it was cast at, while the spell lasts and the caster is its source.${memory} ${not}`);
  }

  // A later action with steps and an aim of its own (`again: { time, target, range, effects, higher? }`, #1021; engine/casting.js `againSpell`, effects.js `laterOf`): read as a spell of its own is
  // (its steps, its aim, what grows), under one heading, with the numbers at `again.…`. What is the cast's (the save DC, the attack bonus, the level, the effect) is said after it.
  laterOwn(g, key = 'again') {
    for (const k of ['aim', 'open', 'move']) if (g[k] !== undefined) return this.bad(`\`${key}.${k}\` is not for a later action with steps and an aim of its own.`);
    const t = isObj(g.target) ? g.target : null, steps = Array.isArray(g.effects) && g.effects.length ? g.effects : null;
    if (!t || !steps || !(g.range === 'self' || g.range === 'touch' || (typeof g.range === 'number' && g.range > 0))) return this.bad(`\`${key}\` with steps or an aim of its own needs \`target\`, \`range\` and \`effects\`, all three.`);
    if (t.object !== undefined || t.wall !== undefined || (isObj(t.creature) && t.creature.dead !== undefined) || (isObj(t.area) && ['placed', 'space', 'count', 'path', 'ring'].some((k) => t.area[k] !== undefined))) return this.bad(`\`${key}.target\` is the caster, creatures or one area the engine lays out: nothing else is built for a later action.`);
    const as = g.time === 'action' ? 'an action' : 'a Bonus Action', d = this.def;
    const saved = { def: this.def, aim: this.aim, fx: this.fx, lasting: this.lasting, pre: this.pre, base: this.base, noneWhy: this.noneWhy };
    this.line(key === 'again' ? `While the spell lasts and the caster is its source, as ${as}, the caster can do something else than the cast did: the steps below, at an aim of their own. The cast's own steps above are not run again.` : `Or, as the spell's second function, as ${as}, with the same rules: the steps below, at an aim of their own.`);
    if (typeof g.range === 'number') this.num(`${key}.range`, g.range, 'feet');
    this.def = { id: d.id, name: d.name, level: d.level, time: g.time, range: g.range, target: t, effects: steps, ...(g.higher !== undefined ? { higher: g.higher } : {}), duration: d.duration, concentration: d.concentration, tier: d.tier };
    this.pre = `${key}.`; this.base = saved.base + 1;
    const mark = this.numbers.length;
    try {
      const aim = this.aimOf(t);
      this.aim = aim;
      if (aim === 'none') { this.bad(`\`${key}.target\` is an area the engine cannot lay out (${this.noneWhy ?? 'it is unreadable'}).`); return; }
      let who = this.subject(t);
      const first = steps[0], silent = isObj(first) && (['manual', 'set', 'resource'].some((x) => x in first) || ('reveal' in first && first.reveal !== 'target') || ('modifier' in first && first.to === 'caster'));
      if (who !== 'the caster' && silent) { this.line(`It is aimed at ${who}.`); who = who.startsWith('each ') ? 'each of them' : 'the target'; }
      this.steps(steps, `${key}.effects`, 0, who, { top: true });
      this.aiming(t, aim);
      this.higher();
      if (aim === 'area' && ['sphere', 'cylinder'].includes(t.area.shape) || (aim === 'area' && t.area.shape === 'cube' && typeof g.range === 'number')) this.line('A player may name a point only where the party has seen: the point and every cell of the area there must be explored. The DM is not held to that.');
    } finally {
      Object.assign(this, saved);
      // The sentences shared with a spell name their numbers from the spell's root (`higher.slot.damage`, `target.creature.count`): here they are the later action's.
      for (const n of this.numbers.slice(mark)) if (!n.at.startsWith(`${key}.`)) n.at = `${key}.${n.at}`;
    }
    this.line(`The spell's save DC, attack bonus and level are the cast's: the later action is done at the level the spell was cast at${isObj(g.higher) ? ', and what grows above is its own' : ''}. What its steps put on a creature is part of the spell and ends with it. It is not a new casting: no slot, no components, no Counterspell, and Concentration is not made again. In a fight it spends ${g.time === 'action' ? 'the Magic action' : 'the Bonus Action'}; outside a fight, one that does harm and is aimed at others starts the fight instead and is not taken.`);
  }

  // What grows with the slot or the caster's level (effects.js scaleSteps, targetCount).
  higher() {
    const h = this.def.higher;
    if (h === undefined) return;
    if (!isObj(h)) return this.bad('`higher` is not an object.');
    this.odd(h, ['level', 'targets', 'slot', 'range', 'duration'], '`higher`');
    // In a spell with a burst around its target (a save step with `around`), the damage that grows with the slot is the burst's (effects.js `scaleSteps`).
    const firstOf = (key) => {
      let f = null;
      if (key === 'damage') { let b = null; this.walk((st, at) => { if (!b && isObj(st) && 'save' in st && st.around !== undefined) b = { st, at }; }); if (b && Array.isArray(b.st.onFail)) { const x = b.st.onFail.findIndex((y) => isObj(y) && 'damage' in y); if (x >= 0) return { st: b.st.onFail[x], at: `${b.at}.onFail.${x}` }; } }
      this.walk((st, at) => { if (!f && key in st) f = { st, at }; }); return f;
    };
    const lvl = this.def.level;
    if (isObj(h.level)) {
      const dmg = firstOf('damage'), keys = Object.keys(h.level).filter((x) => /^\d+$/.test(x)).sort((a, b) => a - b);
      const parts = [];
      for (const l of keys) {
        this.num(`higher.level.${l}:key`, +l, 'character level');
        const v = h.level[l];
        if (isDice(v)) { this.num(`higher.level.${l}`, v, 'dice'); parts.push(`${v} at character level ${l}`); } else this.bad(`\`higher.level.${l}\` is not dice${diceWhy(v)}.`);
      }
      if (parts.length) this.line(dmg ? `As the caster gains levels, the first damage step (${dmg.st.damage}) becomes ${list(parts)}.` : `The entry grows damage by character level (${list(parts)}), but it has no damage step: nothing grows.`);
    }
    if (isObj(h.targets)) {
      const keys = Object.keys(h.targets).filter((x) => /^\d+$/.test(x)).sort((a, b) => a - b), parts = [];
      for (const l of keys) {
        this.num(`higher.targets.${l}:key`, +l, 'character level');
        const v = h.targets[l];
        if (isInt(v)) { this.num(`higher.targets.${l}`, v, 'targets'); parts.push(`${v} at character level ${l}`); } else this.bad(`\`higher.targets.${l}\` is not a whole number.`);
      }
      if (parts.length) this.line(`As the caster gains levels, the number of targets becomes ${list(parts)}.`);
    }
    if (isObj(h.range)) {
      const keys = Object.keys(h.range).filter((x) => /^\d+$/.test(x)).sort((a, b) => a - b), parts = [];
      for (const l of keys) {
        this.num(`higher.range.${l}:key`, +l, 'character level');
        const v = h.range[l];
        if (isInt(v)) { this.num(`higher.range.${l}`, v, 'feet'); parts.push(`${v} feet at character level ${l}`); } else this.bad(`\`higher.range.${l}\` is not a whole number of feet.`);
      }
      if (parts.length) this.line(`As the caster gains levels, the range becomes ${list(parts)}.`);
    } else if (h.range !== undefined) this.bad('`higher.range` is not a table by level.');
    // `duration` (Hunter's Mark): the duration by slot level, the entry at the highest level no higher than the slot (effects.js `durationAt`).
    if (h.duration !== undefined) {
      if (!isObj(h.duration)) this.bad('`higher.duration` is not a table by slot level.');
      else {
        const keys = Object.keys(h.duration).filter((x) => /^\d+$/.test(x)).sort((a, b) => a - b), parts = [];
        for (const l of keys) {
          this.num(`higher.duration.${l}:key`, +l, 'slot level');
          const v = h.duration[l];
          if (isDuration(v) && v !== 'instant') { this.num(`higher.duration.${l}`, v, 'duration'); parts.push(`${v} from a slot of level ${l}`); } else this.bad(`\`higher.duration.${l}\` is not a duration.`);
        }
        if (parts.length) this.line(`Cast with a higher slot, it lasts longer: ${list(parts)} (the longest entry at or below the slot cast; a lower slot lasts as written). The engine times it so.`);
      }
    }
    if (h.slot !== undefined) {
      const s = h.slot;
      if (!isObj(s)) return this.bad('`higher.slot` is not an object.');
      this.odd(s, ['damage', 'heal', 'tempHp', 'times', 'targets', 'value', 'hours', 'size', 'allDamage'], '`higher.slot`');
      const above = isInt(lvl) ? (lvl === 0 ? 'above 0' : `above ${ordinal(lvl)}`) : 'above its own';
      const per = `for each level ${above}`;
      for (const key of ['damage', 'heal', 'tempHp']) {
        if (s[key] === undefined) continue;
        if (!isDice(s[key])) { this.bad(`\`higher.slot.${key}\` is not dice${diceWhy(s[key])}.`); continue; }
        this.num(`higher.slot.${key}`, s[key], 'dice');
        let f = firstOf(key);
        // No damage step, but a `damage.dealt` modifier of plain dice (Conjure Minor Elementals): those are the dice that grow (effects.js scaleSteps).
        if (!f && key === 'damage') { let m = null; this.walk((st, at) => { if (!m && isObj(st.modifier) && st.modifier.on === 'damage.dealt' && typeof st.modifier.value === 'string' && /^\d+d\d+$/.test(st.modifier.value)) m = { st: { damage: st.modifier.value, type: st.modifier.types?.[0] }, at }; }); f = m; }
        const word = { damage: 'damage', heal: 'healing', tempHp: 'Temporary Hit Points' }[key];
        if (!f) { this.line(`The entry adds ${s[key]} ${word} per slot level, but it has no ${key} step: nothing grows.`); continue; }
        const sides = (x) => (/d(\d+)/.exec(x)?.[1] ?? null);
        const ok = !sides(f.st[key]) || !sides(s[key]) || sides(f.st[key]) === sides(s[key]);
        // What an `eachTurn` does at the start of a turn grows with the slot as well (effects.js `scaleSteps`): it is not one of the steps left as written.
        let steps = 0, turns = 0; this.walk((st, at) => { if (key in st) { if (key === 'damage' && String(at).includes('eachTurn')) turns++; else steps++; } });
        // `allDamage` (Flame Strike): every damage step outside an `eachTurn` grows (effects.js `scaleSteps`), so the others do not stay as written.
        const every = key === 'damage' && s.allDamage === true;
        let all = []; if (every) this.walk((st, at) => { if ('damage' in st && !String(at).includes('eachTurn')) all.push(st); });
        const allOk = every && all.length >= 2 && all.every((st) => typeof st.damage === 'string' && sides(st.damage) === sides(s.damage));
        const only = allOk ? '' : steps > 1 ? ` It grows only the first ${key === 'damage' ? 'damage' : key === 'heal' ? 'healing' : 'Temporary Hit Points'} step (${f.st[key]}${key === 'damage' && DAMAGE_TYPES.includes(f.st.type) ? ` ${f.st.type}` : ''}); the other ${steps - 1} stay${steps === 2 ? 's' : ''} as written.` : '';
        const turn = turns && ok ? ' The damage it does at the start of a turn grows by the same dice.' : '';
        if (ok && allOk) this.line(`Cast with a higher slot, ${signed(s[key])} damage ${per}, to every damage step, not only the first (${list(all.map((st) => `${st.damage}${DAMAGE_TYPES.includes(st.type) ? ` ${st.type}` : ''}`))}).${turn}`);
        else if (ok) this.line(`Cast with a higher slot, ${signed(s[key])}${key === 'heal' ? ' healing' : key === 'tempHp' ? ' Temporary Hit Points' : ''} ${per}.${only}${turn}${every ? ' `allDamage` is set, but the entry has no two damage steps of plain dice of this size: only the first grows.' : ''}`);
        else { this.line(`Cast with a higher slot, the entry adds ${s[key]} per slot level to ${f.st[key]}, but those are different dice: the engine does not add them, the DM does.`); this.dm(`The extra ${s[key]} per slot level: different dice from ${f.st[key]}.`); }
      }
      if (s.allDamage !== undefined && (s.allDamage !== true || s.damage === undefined)) this.bad('`higher.slot.allDamage` is true, and goes with `higher.slot.damage`.');
      if (s.size !== undefined) {
        if (!isInt(s.size)) this.bad('`higher.slot.size` is not a whole number.');
        else {
          this.num('higher.slot.size', s.size, 'feet');
          const a = this.def.target?.area;
          if (isObj(a) && isInt(a.size)) this.line(`Cast with a higher slot, the area's size (${a.size} feet) grows by ${s.size} feet ${per}${this.def.zone || this.def.terrain ? ', and so does what it leaves behind where it lies' : ''}.`);
          else this.line(`The entry grows an area by ${s.size} feet per slot level, but it has no sized area: nothing grows.`);
        }
      }
      if (s.times !== undefined) { if (isInt(s.times)) { this.num('higher.slot.times', s.times, 'rolls'); this.line(`Cast with a higher slot, the first damage step is rolled ${s.times} more time${s.times > 1 ? 's' : ''} ${per}.`); } else this.bad('`higher.slot.times` is not a whole number.'); }
      if (s.hours !== undefined) { if (isInt(s.hours)) { this.num('higher.slot.hours', s.hours, 'hours'); this.line(`Cast with a higher slot, it lasts ${s.hours} more hour${s.hours > 1 ? 's' : ''} ${per}.`); } else this.bad('`higher.slot.hours` is not a whole number.'); }
      if (s.targets !== undefined) { if (isInt(s.targets)) { this.num('higher.slot.targets', s.targets, 'targets'); this.line(`Cast with a higher slot, ${s.targets} more target${s.targets > 1 ? 's' : ''} ${per}.`); } else this.bad('`higher.slot.targets` is not a whole number.'); }
      if (s.value !== undefined) {
        if (!isInt(s.value)) this.bad('`higher.slot.value` is not a whole number.');
        else {
          this.num('higher.slot.value', s.value, 'modifier');
          let f = null; this.walk((st) => { if (!f && 'modifier' in st) f = st; });
          if (f && isObj(f.modifier) && typeof f.modifier.value === 'number') this.line(`Cast with a higher slot, the first modifier (${signed(f.modifier.value)}) grows by ${s.value} ${per}.`);
          else this.line(`The entry grows a modifier's number by ${s.value} per slot level, but its first modifier has no plain number: nothing grows.`);
        }
      }
    }
  }

  duration() {
    const d = this.def;
    if (!isDuration(d.duration)) return;
    if (d.duration === 'instant') {
      if (this.fx === 'bound') this.line('It is instant, but what its steps put on creatures stays until its own ending, as said above; a step that names no ending is the DM\'s to end.');
      else this.line('It is instant: nothing it does is kept as a lasting effect.');
    } else if (/^\d/.test(d.duration)) this.line(`It lasts up to ${d.duration}. The engine times it, and when it ends, so does everything it put on creatures.`);
    else { this.line(`It lasts ${d.duration === 'special' ? 'for a special time' : 'until dispelled'}. The engine cannot time that; the DM ends it.`); this.dm(`Ending the spell: it lasts ${d.duration === 'special' ? 'for a special time' : 'until dispelled'}.`); }
    if (d.concentration === true && d.duration !== 'instant') this.line('It needs Concentration: it also ends if the caster loses Concentration or begins concentrating on another spell.');
    if (d.concentration === true && d.duration === 'instant') this.line('It is marked Concentration, but it is instant, so there is nothing to concentrate on.');
  }

  tierLine() {
    const d = this.def;
    if (!TIERS.includes(d.tier)) return this.bad('The tier is not auto, assist or manual.');
    this.tierSentence(d.tier, TIER_WORDS);
    if (d.tier !== 'auto') {
      this.line('When it is cast, the DM is shown the author\'s description (unless a step has already handed something to the DM) to apply what the steps do not.');
      this.dm('Whatever the description says beyond the steps above.');
    }
  }

  // ----- steps -----
  steps(steps, path, depth, who, o = {}) {
    if (!Array.isArray(steps)) { this.bad(`${path} is not a list of steps.`); return; }
    if (depth > READER_LIMITS.depth) { this.bad(`${path} is nested too deeply.`); return; }
    if (!steps.length) this.bad(`${path} is an empty list of steps.`);
    steps.forEach((st, i) => {
      const at = `${path}.${i}`;
      const prev = i > 0 && isObj(steps[i - 1]) ? STEPS.find((k) => k in steps[i - 1]) : null;
      this.step(st, at, depth, i === 0 ? who : this.again(who), { ...o, afterDamage: prev === 'damage', afterKill: steps.slice(0, i).some((x) => isObj(x) && 'kill' in x), damageBefore: steps.slice(0, i).some((x) => isObj(x) && 'damage' in x), damageTypes: (() => { const d = (x) => isObj(x) && 'damage' in x, last = steps.slice(0, i).findLastIndex(d), first = steps.slice(0, last + 1).findLastIndex((x) => !d(x)) + 1; return steps.slice(first, last + 1).map((x) => x.type); })() });
    });
  }
  // The subject of a step after the first in its list.
  again(who) {
    if (who === 'the caster' || who === 'it' || who === 'that creature' || who === 'the target') return who;
    return who.startsWith('each ') ? 'each of them' : 'it';
  }

  step(st, at, depth, who, o) {
    if (!isObj(st)) { this.bad(`${at} is not a step.`); this.line('(A step the reader cannot read.)', depth); return; }
    const kinds = STEPS.filter((k) => k in st);
    if (kinds.length !== 1) { this.bad(`${at} names ${kinds.length ? 'several steps' : 'no step'}; each step names exactly one.`); this.line('(A step the reader cannot read.)', depth); return; }
    const kind = kinds[0];
    this.odd(st, [kind, 'when', 'ifChoice', 'failedBy', 'failedByLess', ...STEP_KEYS[kind], ...BRANCHES], `Step ${at}`);
    for (const b of BRANCHES) if (st[b] !== undefined && !this.branchOk(kind, b)) this.bad(`Step ${at} has \`${b}\`, which a ${kind} step does not run.`);
    const Who = cap1(who);
    const when = this.whenOf(st.when, at) + this.choiceOf(st.ifChoice, at) + this.marginOf(st, at, o);
    const say = (text) => this.line(`${text}${when}`, depth);
    const S = STEP_SENTENCES[kind];
    S.call(this, { st, at, depth, who, Who, say, o });
  }
  branchOk(kind, b) {
    return (b === 'onHit' || b === 'onMiss') ? kind === 'attack' : (b === 'onFail' || b === 'onSuccess') ? kind === 'save' : b === 'blocked' ? kind === 'teleport' : b === 'eachTurn' ? kind === 'eachTurn' : kind === 'damage';
  }
  // A step's `failedBy` and `failedByLess` (effects.js `exec`, #1605): under a save's failure, the step runs by how far the save missed its DC (the DC less the save's total, once any reroll, rescue die or Legendary Resistance has had its word).
  marginOf(st, at, o) {
    if (st.failedBy === undefined && st.failedByLess === undefined) return '';
    const ok = (v) => isInt(v) && v >= 1 && v <= 10;
    if ((st.failedBy !== undefined && !ok(st.failedBy)) || (st.failedByLess !== undefined && !ok(st.failedByLess)) || o?.inFail !== true || (st.failedBy !== undefined && st.failedByLess !== undefined && st.failedBy >= st.failedByLess)) {
      this.bad(`Step ${at}: \`failedBy\` and \`failedByLess\` are whole numbers of 1 to 10, on a step directly in a save's failure steps.`);
      return ' (with an unreadable margin)';
    }
    if (st.failedBy !== undefined) this.num(`${at}.failedBy`, st.failedBy, 'points');
    if (st.failedByLess !== undefined) this.num(`${at}.failedByLess`, st.failedByLess, 'points');
    const by = st.failedBy !== undefined ? `by ${st.failedBy} or more` : `by less than ${st.failedByLess}`, both = st.failedBy !== undefined && st.failedByLess !== undefined ? `, and by less than ${st.failedByLess}` : '';
    const auto = st.failedByLess !== undefined ? `a save failed with no roll at all (an automatic failure) is never failed by less than ${st.failedByLess}` : 'a save failed with no roll at all (an automatic failure) counts as failed by any amount';
    return ` This happens only if the save was failed ${by}${both} (the save's DC less its total, after any reroll or die added; ${auto}; a failure turned into a success by Legendary Resistance is no failure).`;
  }
  // A step's `ifChoice` (engine/casting.js `chooseIn`; for a `calm` choice effects.js `exec`): the step is part of the cast only for the curse the caster chose.
  choiceOf(v, at) {
    if (v === undefined) return '';
    const c = this.def?.choice;
    const words = isObj(c) && c.of === 'condition' ? Object.fromEntries(CONDITIONS.map((x) => [x, cond(x)])) : isObj(c) && c.of === 'affliction' ? AFFLICTION_WORDS : isObj(c) && c.of === 'shape' ? SHAPE_WORDS : isObj(c) && c.of === 'resize' ? RESIZE_WORDS : isObj(c) && c.of === 'water' ? WATER_WORDS : isObj(c) && c.of === 'calm' ? CALM_WORDS : CURSE_WORDS;
    if (!Array.isArray(v) || !v.length || v.some((x) => typeof x !== 'string' || !Object.hasOwn(words, x)) || new Set(v).size !== v.length || !isObj(c) || (c.of !== 'curse' && c.of !== 'affliction' && c.of !== 'shape' && c.of !== 'resize' && c.of !== 'water' && c.of !== 'condition' && c.of !== 'calm')) { this.bad(`Step ${at}: \`ifChoice\` lists values of a curse, affliction, shape, resize, water, condition or calm choice, in a spell that has one.`); return ' (with an unreadable choice)'; }
    return ` This is part of the cast only if the caster chose ${list(v.map((x) => words[x]), 'or')}.`;
  }
  // A step's `when` (effects.js exec): every tag must hold, or the step is skipped; one the engine cannot judge hands the step to the DM.
  // What a step can judge is JUDGED_STEP, and below an attack's `onHit` or `onMiss` also Advantage and Disadvantage (a test plays each).
  whenOf(when, at) {
    if (when === undefined) return '';
    if (!Array.isArray(when)) { this.bad(`Step ${at}: \`when\` is not a list of tags.`); return ' (with an unreadable condition)'; }
    const tags = when.filter((t) => typeof t === 'string' && (Object.hasOwn(TAG_WORDS, t) || hpTagWords(t) !== null || withinTagWords(t) !== null));
    when.forEach((t, i) => { if (withinTagWords(t) !== null) this.num(`${at}.when.${i}`, +WITHIN_TAG.exec(t)[1], 'feet'); if (hpTagWords(t) !== null) this.num(`${at}.when.${i}`, +HP_TAG.exec(t)[2], 'hit points'); });
    if (tags.length !== when.length) this.bad(`Step ${at}: \`when\` names a situation the engine does not know.`);
    const judged = this.afterAtk > 0 ? JUDGED_STEP_AFTER_ATTACK : JUDGED_STEP;
    const un = tags.filter((t) => !judged.includes(t) && hpTagWords(t) === null && withinTagWords(t) === null);       // a Hit Points tag is always judged: the step has a target
    let text = ` This happens only if ${list(tags.map((t) => hpTagWords(t) ?? withinTagWords(t) ?? TAG_WORDS[t]))}.`;
    if (un.length) {
      this.dm(`Deciding whether ${list(un.map((t) => TAG_WORDS[t]))}, each time step ${at} runs.`);
      const how = un.some((t) => t === 'attack.advantage' || t === 'attack.disadvantage') ? ' (the engine knows how an attack roll went only for the steps under that attack\'s hit or miss)' : '';
      text += ` The engine cannot tell whether ${list(un.map((t) => TAG_WORDS[t]))}${how}, so it does not run this step itself: unless an earlier condition already fails, it tells the DM, who applies the step if it holds.`;
    }
    return text;
  }
  // How a condition or modifier put on a creature ends (rolls.js condition and modifier, durations.js boundary and damaged).
  // `ends.after` (an instant spell's condition that times out, a map object's, a creature's action's: rolls.js `timedKid`): said after the rest of the ending, or alone.
  ending(st, at, what) {
    const e = st.ends, after = isObj(e) && e.after !== undefined ? e.after : null;
    if (after !== null && !(isDuration(after) && /^\d/.test(after))) this.bad(`Step ${at}: \`ends.after\` is not a timed duration.`);
    else if (after !== null) this.num(`${at}.ends.after`, after, 'duration');
    if (after === null || !isDuration(after)) return this.ending0(st, at, what);
    if (e.on === undefined) { this.odd(e, ['after'], `Step ${at}: \`ends\``); return `It ends after ${after}, by the clock (or when the DM ${this.obj || this.mon ? 'ends' : 'or a spell such as Dispel Magic ends'} it).`; }
    const text = this.ending0(st, at, what);
    return typeof text === 'string' ? `${text.replace(/\.$/, '')}; failing that, it ends after ${after}.` : text;
  }
  // `ends.second` (#1615, durations.js `boundaryRun`, `repeatSave`; engine/resolve.js `ON.tallyFail` lays `onFails`): the ending at a turn's end is a save repeated once. The condition ends then whatever the save says; on a failure the
  // condition steps of `onFails` are put on the creature (each with the ending it names: Sleep's Unconscious ends on damage and on a shake, Sleep Breath's after a minute too). The DC is the spell's save DC, or the entry's own for a creature's action.
  secondOf(e, at, whose) {
    const ab = ABILITY_WORDS[e.save];
    if (!ab) this.bad(`Step ${at}: the second save names no ability.`);
    let dc;
    if (this.mon) {
      if (isInt(e.dc)) dc = `DC ${e.dc}`;
      else { dc = null; this.dm(`Ending what step ${at} puts on a creature: its second save has no DC in the entry, so the engine does not roll it.`); }
    } else dc = 'the caster\'s spell save DC';
    const fails = Array.isArray(e.onFails) ? e.onFails : [];
    const laid = fails.map((x, i) => {
      if (!isObj(x) || typeof x.condition !== 'string') { this.bad(`Step ${at}: a failure of the second save lays something the reader cannot read.`); return 'something unreadable'; }
      const how = this.ending(x, `${at}.ends.onFails.${i}`, 'condition');
      return `the ${cond(x.condition)} condition${typeof how === 'string' ? `, which ${how.replace(/^It /, '')}` : '.'}`;
    });
    const early = [e.orDamaged === true ? 'any damage it takes' : null, e.shake === true ? 'another creature within 5 feet taking an action to shake it awake' : null].filter(Boolean);
    const sooner = early.length ? ` ${cap1(list(early, 'or'))} before then ends it with no second save.` : '';
    const an = /^[AEIOU]/.test(ab ?? '') ? 'an' : 'a';
    const text = dc === null
      ? `It ends at the end of ${whose} next turn, or when the fight ends. At that point it would repeat ${an} ${ab} saving throw, but the entry has no DC for it: the engine tells the DM when the condition is put on, and the DM rolls it.${sooner}`
      : `It ends at the end of ${whose} next turn, when it repeats ${an} ${ab} saving throw against ${dc}, once. On a success nothing more happens. On a failure it has ${list(laid)}${sooner} If the fight ends first the DM makes the save${this.fx === 'spell' ? '; if the spell\'s time runs out first, it ends with it and no save is made' : ''}.`;
    return text;
  }
  ending0(st, at, what) {
    const e = st.ends;
    if (e !== undefined && !isObj(e)) this.bad(`Step ${at}: \`ends\` is not an object.`);
    const ends = isObj(e) && ENDS_ON.includes(e.on) ? e : null;
    if (isObj(e)) this.odd(e, ['on', 'after', 'of', 'save', 'at', 'by', 'orDamaged', 'damaged', 'keeps', 'whole', 'tally', 'onFails', 'stays', 'shake', 'second', ...(this.mon || this.itm ? ['dc'] : [])], `Step ${at}: \`ends\``);
    if (isObj(e) && (this.mon || this.itm) && e.dc !== undefined) { if (isInt(e.dc)) this.num(`${at}.ends.dc`, e.dc, 'DC'); else this.bad(`Step ${at}: the ending's DC is not a whole number.`); }
    if (!this.fx) {
      if (what === 'modifier') return null;
      return `Nothing in the engine ends it${ends ? (this.obj ? ' (its ending is not kept: a thing on the map keeps no lasting effect)' : ' (its ending is not kept, since the spell does not last)') : ''}: the DM removes it.`;
    }
    const whose = ends?.of === 'source' || ends?.of === 'caster' ? 'the caster\'s' : 'its';
    if (this.fx && ends?.of === 'current') return 'It ends at the end of the current turn.';
    let text;
    if (!ends && this.fx === 'bound') {
      // rolls.js: an instant spell's effect holds only what ends by itself; a condition or a modifier that names no ending is
      // kept off it, and the engine says so to the DM as it is put on (a modifier used up by use, `uses`, does end).
      if (what === 'modifier' && Number.isInteger(st.modifier?.uses)) return 'It ends when it is used up.';
      if (what === 'modifier') { this.dm(`The modifier of step ${at}: nothing in the spell ends it.`); return 'Nothing in the spell ends it, so the engine does not keep it: the DM applies it and ends it.'; }
      this.dm(`Ending what step ${at} puts on a creature: nothing ends it on its own.`);
      return 'Nothing in the engine ends it: the DM removes it.';
    }
    if (!ends) text = this.fx === 'spell' ? 'It lasts as long as the spell.' : 'Nothing ends it on its own: the DM ends it.';
    else if (ends.on === 'turnEnd' && ends.second === true) text = this.secondOf(e, at, whose);
    else if (ends.on === 'turnStart' || ends.on === 'turnEnd') text = `It ends at the ${ends.on === 'turnStart' ? 'start' : 'end'} of ${whose} next turn, or when the fight ends${this.inAfter ? '' : this.fx === 'spell' ? ', even if the spell\'s time runs out first; ending the spell early ends it too' : ''}.${ends.keeps === true && this.fx === 'spell' ? ' The spell itself goes on after it ends.' : ''}`;
    else if (ends.on === 'save') {
      const ab = ABILITY_WORDS[ends.save] ?? 'unreadable';
      const atw = ends.at === 'turnStart' ? 'at the start of each of its turns' : ends.at === 'turnEnd' ? 'at the end of each of its turns' : ends.at === 'damaged' ? 'each time it takes damage' : ends.at === 'moved' ? 'after it has moved the way the caster directed' : 'at an unreadable time';
      if (this.itm) {
        // engine/rolls.js `endingDc`: the ending's own `dc`, else the step's own; an item's steps have no spell save DC to fall back on.
        const own = isInt(e.dc) ? e.dc : null, base = `It makes ${/^[AEIOU]/.test(ab) ? 'an' : 'a'} ${ab} saving throw ${atw}`, more = ends.orDamaged === true ? '; any damage it takes would also end it' : '';
        if (own === null) { this.dm(`Ending what step ${at} puts on a creature: its repeated save has no DC, so only the DM can end it.`); return `${base}, and a success would end it${more}. But no DC is entered for that save: the engine tells the DM when the condition is put on, and the DM ends it. The engine does not roll that save.`; }
        return `${base}, against DC ${own}; a success ends it${more}.`;
      }
      if (this.mon) {
        // engine/resolve.js `runAction` and rolls.js `endingDc`: the repeated save is against the ending's own DC (`ends.dc`), else the DC of the
        // innermost save above it that has one; with neither, the engine tells the DM and does not roll it.
        const own = isInt(e.dc) ? e.dc : null, above = [...this.saveDcs].reverse().find((x) => x !== null) ?? null, dc = own ?? above;
        const base = `It makes ${/^[AEIOU]/.test(ab) ? 'an' : 'a'} ${ab} saving throw ${atw}`, more = ends.orDamaged === true ? '; any damage it takes would also end it' : '';
        if (dc === null) {
          this.dm(`Ending what step ${at} puts on a creature: its repeated save has no DC anywhere (neither \`ends.dc\` nor a save above it), so only the DM can end it.`);
          return `${base}, and a success would end it${more}. But no DC is entered for that save: the engine tells the DM when the condition is put on, and the DM ends it. The engine does not roll that save.`;
        }
        return `${base}, against DC ${dc} (${own !== null ? 'the entry\'s own DC for it' : 'the DC of the save that put it on'}); a success ends it${more}.`;
      }
      if (e.tally !== undefined) {
        // durations.js `tallied`: successes and failures are counted on the part; engine/resolve.js `ON.tallyFail` runs `onFails`.
        const n = e.tally, fails = (Array.isArray(e.onFails) ? e.onFails : []).map((x) => (isObj(x) && typeof x.condition === 'string' ? `the ${cap1(x.condition)} condition` : 'something unreadable'));
        if (!isInt(n) || n < 2 || n > 5) this.bad(`Step ${at}: the tally of an ending is a whole number from 2 to 5.`); else this.num(`${at}.ends.tally`, n, 'tally');
        return `It makes ${/^[AEIOU]/.test(ab) ? 'an' : 'a'} ${ab} saving throw ${atw}, against the caster's spell save DC, and the engine counts the successes and the failures (they need not be in a row). ${n} successes end it, and everything the spell put on that creature with it. ${n} failures stop the saves${fails.length ? ` and put ${list(fails)} on it, with the spell` : ''}${e.stays === true ? '; what they put on it stays after the spell if it ran its whole time under Concentration, until magic like Greater Restoration ends it' : ''}${fails.length ? '' : ', and what it holds goes on until the spell ends'}. Players are shown the count only for a creature of their own.`;
      }
      text = `It makes ${/^[AEIOU]/.test(ab) ? 'an' : 'a'} ${ab} saving throw ${atw}, against the caster's spell save DC; a success ends it${ends.whole === true ? ', and everything the spell put on that creature with it' : ''}${ends.orDamaged === true ? '. Any damage it takes also ends it' : ''}${ends.damaged === 'advantage' ? '. It makes that save again, with Advantage, each time it takes damage' : ''}${this.fx === 'spell' ? '. It also ends with the spell' : ''}.`;
    } else if (ends.on === 'acts') {
      // durations.js `endActs`: its creature's own attack roll, damage dealt or spell cast ends this part only, and the spell with it if nothing else of it is left.
      text = `It ends early, for that creature only, right after it makes an attack roll, deals damage or casts a spell${this.fx === 'spell' ? ', or with the spell' : ''}.`;
    } else if (ends.on === 'armour') {
      // engine/sheets.js `donned`: made again wearing armour, the effect it is part of ends.
      text = `It ends early if its creature dons armor${this.fx === 'spell' ? ', or with the spell' : ''}.`;
      if (this.fx === 'bound') text += ' Nothing else ends it: it stays through the end of a fight and a rest until then, or until the DM ends it.';
    } else {
      text = `It ends when it takes damage${ends.by === 'source' ? ' from the caster or the caster\'s side' : ''}${this.fx === 'spell' ? ', or with the spell' : ''}.${ends.whole === true ? ' When it ends, the whole spell ends, on every creature it holds.' : ''}${ends.keeps === true && this.fx === 'spell' ? ' The spell itself goes on after it ends.' : ''}`;
      if (this.fx === 'bound' && ends.after === undefined) text += ' Nothing else ends it: it stays through the end of a fight and a rest until then, or until the DM ends it.';
    }
    // `shake` (#1612, engine/features.js `shakeAwake`): another creature within 5 feet may take an action to shake its creature awake, and that ends this part as damage would.
    if (ends?.shake === true && ends.second !== true && typeof text === 'string') text += ' It also ends if another creature within 5 feet of it takes an action to shake it awake.';
    return text;
  }
}

function saveSentence({ st, at, depth, Who, say }) {
  const ab = ABILITY_WORDS[st.save];
  if (!ab) this.bad(`Step ${at}: the save names no ability.`);
  let dc = '';
  if (st.dc !== undefined) { if (isInt(st.dc)) { this.num(`${at}.dc`, st.dc, 'DC'); dc = ` against DC ${st.dc}`; } else if (this.sub && typeof st.dc === 'string' && Object.hasOwn(ABILITY_WORDS, st.dc)) dc = ` against the holder's own DC for this class: 8 plus the Proficiency Bonus plus the ${ABILITY_WORDS[st.dc]} modifier`; else this.bad(`Step ${at}: the save's DC is not a whole number.`); }
  say(`${Who} makes ${ab ? `${/^[AEIOU]/.test(ab) ? 'an' : 'a'} ${ab} saving throw` : 'a saving throw of an unreadable ability'}${dc}.`);
  // `around` (Ice Knife): the target and every creature within that many feet of it make the save.
  if (st.around !== undefined) {
    if (isInt(st.around)) { this.num(`${at}.around`, st.around, 'feet'); this.line(`The save is made by the target and by each creature within ${st.around} feet of it (the caster too, if close enough), not only by the target. The damage is rolled once for all of them.`, depth); }
    else this.bad(`Step ${at}: \`around\` is feet.`);
  }
  if (this.obj && st.dc === undefined) this.line(`No DC is written in for this save, so the engine uses the thing's own save DC: the one the DM set where it was placed, else ${isInt(this.objDc) ? `its entry's ${this.objDc}` : 'its entry has none, so 10'}.`, depth);
  if (this.itm && st.dc === undefined) { this.line('No DC is written in for this save, and an item\'s own steps have no spell save DC: the engine does not roll it, it tells the DM, who applies it.', depth); this.dm(`The save of step ${at}: it has no DC.`); }
  if (st.advantageIf !== undefined) {
    const tags = Array.isArray(st.advantageIf) ? st.advantageIf.filter((t) => typeof t === 'string' && Object.hasOwn(TAG_WORDS, t)) : [];
    const un = tags.filter((t) => !JUDGED_ADVANTAGE_IF.includes(t));
    this.line(`It has Advantage on this save if ${list(tags.map((t) => TAG_WORDS[t]))}${un.length ? `. The engine cannot tell whether ${list(un.map((t) => TAG_WORDS[t]))}: it rolls the save without that Advantage and tells the DM, who decides` : ''}.`, depth);
    if (un.length) this.dm(`Deciding Advantage on the save of step ${at}.`);
  }
  // `succeedIf` (#2295, Enthrall): no die is rolled where every tag holds.
  if (Array.isArray(st.succeedIf)) this.line(`It succeeds without rolling if ${list(st.succeedIf.filter((t) => typeof t === 'string' && Object.hasOwn(TAG_WORDS, t)).map((t) => TAG_WORDS[t]))}${st.succeedIf.includes('target.fought') ? ', and a spell with such a save starts no fight' : ''}.`, depth);
  // `types`: what the target's creature type does to this save (engine: effects.js, the save step).
  if (st.types && typeof st.types === 'object' && !Array.isArray(st.types)) {
    const BY = { advantage: 'has Advantage on the save', disadvantage: 'has Disadvantage on the save', fail: 'automatically fails the save', succeed: 'automatically succeeds on the save' };
    for (const [ty, how] of Object.entries(st.types)) if (CREATURE_TYPES.includes(ty) && Object.hasOwn(BY, how)) this.line(`A ${ty[0].toUpperCase()}${ty.slice(1)} ${BY[how]}.`, depth);
  }
  // `sleep` (#1617): the save is against magic that puts a creature to sleep (engine: effects.js, the save step; modifiers.js).
  if (st.sleep !== undefined) {
    if (!SLEEPS.includes(st.sleep)) this.bad(`Step ${at}: \`sleep\` on a save is "magic" or "spell".`);
    else this.line(`This is magic that puts a creature to sleep: a creature whose own trait says magic cannot put it to sleep (an elf's Trance) succeeds on the save without rolling${st.sleep === 'spell' ? ', and so does a creature with Immunity to the Exhaustion condition' : ''}.`, depth);
  }
  const fail = Array.isArray(st.onFail) ? st.onFail : null, succ = st.onSuccess;
  const half = st.half === true && fail;
  // The plain case: a failure deals damage, a success half of it.
  const simple = half && succ === undefined && fail.length > 0 && fail.every((x) => isObj(x) && STEPS.filter((k) => k in x).length === 1 && 'damage' in x && isDice(x.damage)
    && (DAMAGE_TYPES.includes(x.type) || x.type === 'chosen') && x.when === undefined && x.times === undefined && BRANCHES.every((b) => x[b] === undefined)
    && Object.keys(x).every((k) => ['damage', 'type'].includes(k)));
  if (simple) {
    fail.forEach((x, i) => this.num(`${at}.onFail.${i}.damage`, x.damage, 'dice'));
    this.line(`On a failure it takes ${list(fail.map((x) => `${x.damage} ${x.type === 'chosen' ? 'damage of the chosen type' : `${x.type} damage`}`))}; on a success, half.`, depth);
    if (st.save === 'dex') this.line('A creature with Evasion (and not Incapacitated) takes none on a success and half on a failure.', depth);
    return;
  }
  if (half && st.save === 'dex') this.line('A creature with Evasion (and not Incapacitated) takes none of that damage on a success and half of it on a failure; whatever else a failure does still happens.', depth);
  if (st.onFail !== undefined) { this.line('On a failure:', depth); this.steps(st.onFail, `${at}.onFail`, depth + 1, this.it(), { inFail: true }); }
  if (half) this.line('On a success, the failure steps run at half: their damage is halved, a roll among them is still made, and nothing else in them happens.', depth);
  else if (st.half === true) this.line('It says half on a success, but it has no failure steps to halve: a success runs the success steps.', depth);
  if (succ !== undefined) {
    if (half) { this.line('The entry also lists steps for a success, but the engine never runs them: a success already runs the failure steps at half.', depth); this.bad(`Step ${at}: success steps beside half are never run.`); }
    else { this.line('On a success:', depth); const was = this.saveWin; this.saveWin = !!this.fx && !this.mon && (this.def?.hit !== undefined || (this.def?.target?.creature !== undefined && (this.def.target.creature.count ?? 1) === 1)); try { this.steps(succ, `${at}.onSuccess`, depth + 1, this.it()); } finally { this.saveWin = was; } }
  }
  if (st.onFail === undefined && succ === undefined) this.bad(`Step ${at}: a save with nothing on a failure or a success.`);
}

// One sentence maker per step kind (STEPS). `this` is the Reading. A test holds the keys equal to STEPS.
export const STEP_SENTENCES = {
  attack({ st, at, depth, who, say }) {
    const kind = st.kind === 'weapon' ? 'weapon' : st.kind === 'spell' ? 'spell' : null;
    if (!['melee', 'ranged'].includes(st.attack) || !kind) this.bad(`Step ${at}: the attack is not melee or ranged, spell or weapon.`);
    let bonus = '';
    if (kind === 'weapon') { if (isInt(st.bonus)) { this.num(`${at}.bonus`, st.bonus, 'to hit'); bonus = ` with ${signed(st.bonus)} to hit`; } else this.bad(`Step ${at}: a weapon attack has no whole-number bonus.`); }
    say(`The caster makes a ${st.attack === 'melee' ? 'melee' : 'ranged'} ${kind ?? ''} attack roll${bonus} against ${who}.`.replace('  ', ' '));
    if ((this.itm || this.obj) && kind === 'spell') {
      // effects.js: a spell attack takes its bonus from the spell's caster (`src.attack`); an item's own steps have none (a spell the item casts does).
      this.line(`The engine has no spell attack bonus for ${this.obj ? 'a thing on the map' : 'an item\'s own steps'}, so it makes no roll: it tells the DM, who rolls it and says whether it hits, and it counts as a miss meanwhile. A weapon attack with a bonus written in would be rolled.`, depth);
      this.dm(`The attack of step ${at}: it is a spell attack, which has no bonus ${this.obj ? 'on a thing on the map' : 'in an item\'s own steps'}: rolling it and saying whether it hits.`);
    }
    if (this.mon && kind === 'spell') {
      // effects.js: a spell attack takes its bonus from the spell's caster (`src.attack`); a creature's action has none.
      this.bad(`Step ${at}: a creature's action has no spell attack bonus for the engine to use.`);
      this.line('The engine has no spell attack bonus for a creature\'s action, so it makes no roll: it tells the DM, who rolls it and says whether it hits, and it counts as a miss meanwhile. The entry should be a weapon attack with a bonus.', depth);
      this.dm(`The attack of step ${at}: it is a spell attack, which has no bonus in a creature's action: rolling it and saying whether it hits.`);
    }
    if (st.leap !== undefined) {
      if (!isInt(st.leap) || kind !== 'spell' || this.mon || this.itm || this.obj) this.bad(`Step ${at}: \`leap\` is a number of feet, on a spell attack of a spell.`);
      else this.num(`${at}.leap`, st.leap, 'feet');
      if (isInt(st.leap)) this.line(`If two or more of the damage dice show the same number, it leaps: the caster chooses another creature within ${st.leap} feet of the target, with a new attack roll and new damage. It leaps at most as many times as the slot's level, and to no creature twice.`, depth);
    }
    // `advantageIf` (a creature's action): Advantage on the roll when every tag holds, judged as a save's is (engine/resolve.js `rollToHit`).
    if (st.advantageIf !== undefined) {
      const tags = Array.isArray(st.advantageIf) ? st.advantageIf.filter((t) => typeof t === 'string' && Object.hasOwn(TAG_WORDS, t)) : [];
      const un = tags.filter((t) => !JUDGED_ADVANTAGE_IF.includes(t));
      if (!this.mon) this.bad(`Step ${at}: \`advantageIf\` on an attack is for a creature's action.`);
      this.line(`The attack roll has Advantage if ${list(tags.map((t) => TAG_WORDS[t]))}${un.length ? `. The engine cannot tell whether ${list(un.map((t) => TAG_WORDS[t]))}: it rolls without that Advantage and tells the DM, who decides` : ''}.`, depth);
      if (un.length) this.dm(`Deciding Advantage on the attack roll of step ${at}.`);
    }
    // effects.js `exec`: the branch of an attack carries how the roll went (`mode`) into every step below it, so a `when` on Advantage or Disadvantage can be judged there.
    this.afterAtk++;
    try {
      if (st.onHit !== undefined) { this.line('On a hit:', depth); this.steps(st.onHit, `${at}.onHit`, depth + 1, this.it()); }
      if (st.onMiss !== undefined) { this.line('On a miss:', depth); this.steps(st.onMiss, `${at}.onMiss`, depth + 1, this.it()); }
    } finally { this.afterAtk--; }
    if (st.onHit === undefined && st.onMiss === undefined) this.bad(`Step ${at}: an attack with nothing on a hit or a miss.`);
  },
  // A save's DC is kept while its branches are read, for an ending that repeats it (`ending`, above).
  save(o) { this.saveDcs.push(isInt(o.st.dc) ? o.st.dc : null); try { return saveSentence.call(this, o); } finally { this.saveDcs.pop(); } },
  damage({ st, at, depth, Who, say, o }) {
    const dmg = this.amt(st.damage, `${at}.damage`);
    if (dmg === null) this.bad(`Step ${at}: the damage is not dice like 2d6+3${diceWhy(st.damage)}.`); else if (isDice(st.damage)) this.num(`${at}.damage`, st.damage, 'dice');
    const type = st.type === 'chosen' ? 'damage of the chosen type' : DAMAGE_TYPES.includes(st.type) ? `${st.type} damage` : 'damage of an unreadable type';
    if (st.type !== 'chosen' && !DAMAGE_TYPES.includes(st.type)) this.bad(`Step ${at}: the damage type is not one the engine knows.`);
    let times = '';
    if (st.times !== undefined) {
      if (isInt(st.times) && st.times > 0) { this.num(`${at}.times`, st.times, 'rolls'); if (st.times > 1) times = `, rolled ${st.times} times and added up`; }
      else if (this.obj && typeof st.times === 'string' && /^[1-9]\d*d[1-9]\d*$/.test(st.times)) { this.num(`${at}.times`, st.times, 'dice'); times = `, rolled as many times as the dice ${st.times} show (the dice are rolled for each creature the damage reaches, when its damage is rolled: after its save, so a creature that saves rolls none; each roll is its own, and they are added up)`; }
      else this.bad(`Step ${at}: \`times\` is not a positive whole number${this.obj ? ' or plain dice like 1d3' : ''}.`);
    }
    if (st.explode !== undefined && st.explode !== true) this.bad(`Step ${at}: \`explode\` is true.`);
    const boom = st.explode === true ? ' Each die that shows its highest number adds one more die of the same size, which may do the same, up to as many extra dice as the caster\'s spellcasting ability modifier (none if it is 0 or less).' : '';
    say(`${Who} takes ${dmg ?? '(unreadable dice)'}${this.plusMod(st)} ${type}${times}.${boom}${o.afterDamage ? ' It lands together with the damage before it, as one instance of damage.' : ''}${st.withHit === true ? ' It is rolled with the damage of the attack that was hit, as one more part of it, and its dice are doubled on a Critical Hit.' : ''}`);
    if (st.onZero !== undefined) { this.line('If this damage drops it to 0 Hit Points:', depth); this.steps(st.onZero, `${at}.onZero`, depth + 1, this.it()); }
    if (st.onKill !== undefined) { this.line('If this damage kills it:', depth); this.steps(st.onKill, `${at}.onKill`, depth + 1, this.it()); }
  },
  heal({ st, at, Who, say, o }) {
    // `heal: { drain }` (effects.js): no dice, a part of the damage the damage step before it dealt, regained by whoever dealt it.
    if (isObj(st.heal) && 'drain' in st.heal) {      // a heal amount written as an object (a die by level: Monk) is read as any heal
      if (!Object.keys(st.heal).every((k) => ['drain', 'of'].includes(k)) || ![0.5, 1].includes(st.heal.drain)) this.bad(`Step ${at}: a drain heal is \`{ drain: 0.5 }\` or \`{ drain: 1 }\`, with an optional damage type \`of\`.`);
      else { this.num(`${at}.heal.drain`, st.heal.drain, 'of the damage dealt'); if (!o.damageBefore) this.bad(`Step ${at}: a drain heal comes after a damage step in the same list.`); this.drainOf(st.heal.of, at, o); }
      for (const k of ['addMod', 'atLeast']) if (st[k] !== undefined) this.bad(`Step ${at}: a drain heal has no \`${k}\`.`);
      const ofT = DAMAGE_TYPES.includes(st.heal.of) ? `${cap1(st.heal.of)} ` : '';
      return say(`The attacker regains Hit Points equal to ${st.heal.drain === 1 ? '' : 'half '}the ${ofT}damage dealt (drain ${st.heal.drain}), rounded down.`);
    }
    const hl = this.amt(st.heal, `${at}.heal`);
    if (hl === null) this.bad(`Step ${at}: the healing is not dice${diceWhy(st.heal)}.`); else if (isDice(st.heal)) this.num(`${at}.heal`, st.heal, 'dice');
    const least = isInt(st.atLeast) ? (this.num(`${at}.atLeast`, st.atLeast, 'Hit Points'), `, and at least ${st.atLeast}`) : '';
    say(`${Who} regains ${hl ?? '(unreadable dice)'}${this.plusMod(st)}${st.addLevel === true && this.sub ? ' plus the class level' : ''}${st.addMod === true && !this.mon && !this.itm && !this.obj ? ' plus the caster\'s spellcasting ability modifier' : ''}${st.addMod === true && this.obj ? ', plus a modifier a thing on the map does not have' : ''} Hit Points${least}${st.addMod === true && this.mon ? ', plus a modifier the engine does not have here' : ''}${st.addMod === true && this.itm ? ', plus 0: an item\'s own steps have no spellcasting modifier to add' : ''}.`);
    if (st.rest === 'short') say('It also gains the benefits of a Short Rest, and the spell does not affect it again until it finishes a Long Rest.');
    if (this.mon && st.addMod === true) this.noMod(at);
    if (this.obj && st.addMod === true) this.noObjMod(at, 'healing');
  },
  tempHp({ st, at, Who, say }) {
    const th = this.amt(st.tempHp, `${at}.tempHp`);
    if (th === null) this.bad(`Step ${at}: the Temporary Hit Points are not dice${diceWhy(st.tempHp)}.`); else if (isDice(st.tempHp)) this.num(`${at}.tempHp`, st.tempHp, 'dice');
    const least = isInt(st.atLeast) ? (this.num(`${at}.atLeast`, st.atLeast, 'Temporary Hit Points'), `, at least ${st.atLeast}`) : '';
    if (st.tempHp === '+0' && st.addMod === true && !this.mon && !this.itm && !this.obj) {
      // Heroism: equal to the modifier, with no dice of its own.
      say(`${Who} gains Temporary Hit Points equal to the caster's spellcasting ability modifier (the step has no dice and adds +0 of its own)${least}; they replace what it has only if they are more${this.fx && !this.inTurn ? ', and they vanish when the spell ends' : ''}.`);
      return;
    }
    say(`${Who} gains ${th ?? '(unreadable dice)'}${this.plusMod(st)}${st.addLevel === true && this.sub ? ' plus the class level' : ''}${st.addMod === true && !this.mon && !this.itm && !this.obj ? ' plus the caster\'s spellcasting ability modifier' : ''}${st.addMod === true && this.obj ? ', plus a modifier a thing on the map does not have' : ''} Temporary Hit Points${least}${st.addMod === true && this.mon ? ', plus a modifier the engine does not have here' : ''}${st.addMod === true && this.itm ? ', plus 0: an item\'s own steps have no spellcasting modifier to add' : ''}; they replace what it has only if they are more${this.fx && !this.inTurn ? ', and they vanish when the spell ends' : ''}.`);
    if (this.mon && st.addMod === true) this.noMod(at);
    if (this.obj && st.addMod === true) this.noObjMod(at, 'Temporary Hit Points');
  },
  condition({ st, at, depth, Who, say }) {
    if (!CONDITIONS.includes(st.condition)) { this.bad(`Step ${at}: the condition is not one the engine knows.`); say(`${Who} gets a condition the engine does not know.`); return; }
    const sizes = ['tiny', 'small', 'medium', 'large', 'huge', 'gargantuan'];
    // `largest` on a condition that is not a hold (#495): "if the target is a Large or smaller creature, it has the Prone condition".
    if (st.condition !== 'grappled' && st.largest !== undefined && !sizes.includes(st.largest)) this.bad(`Step ${at}: \`largest\` is a size.`);
    const limit = st.condition !== 'grappled' && sizes.includes(st.largest) ? ` Only a creature that is ${cap1(st.largest)} or smaller gets it; a bigger one does not, and the table is told.` : '';
    say(`${Who} has the ${cond(st.condition)} condition.${limit} (The engine does nothing for a creature that already has it, is at 0 Hit Points, or is immune to it.)`);
    const prone = st.condition === 'prone' && !this.fx;
    // A creature's hold (docs/specs/grapple-shove.md, Decision 7): the engine keeps it, so the DM has nothing to remove by hand.
    const hold = this.mon && ((st.condition === 'grappled' && isInt(st.escape)) || (st.condition !== 'grappled' && st.whileHeld === true));
    if (st.condition === 'grappled' && st.escape !== undefined) {
      if (!this.mon || !isInt(st.escape)) this.bad(`Step ${at}: a hold's escape DC is a whole number, in a creature's action.`);
      else {
        this.num(`${at}.escape`, st.escape, 'escape DC');
        if (isInt(st.holds)) this.num(`${at}.holds`, st.holds, 'creatures');
        const big = typeof st.largest === 'string' && ['tiny', 'small', 'medium', 'large', 'huge', 'gargantuan'].includes(st.largest) ? ` Only a creature that is ${cap1(st.largest)} or smaller is held; a bigger one is not, and nothing is said.` : '';
        const many = isInt(st.holds) && st.holds > 1 ? ` That action can hold ${st.holds} creatures at once; while it holds that many it cannot be used on another.` : ' That action holds one creature at a time, and cannot be used on another until it lets go.';
        this.line(`It is a hold the engine keeps: escape DC ${st.escape}.${big}${many}${st.escapeDis === true ? ' Ability checks to escape have Disadvantage.' : ''} It ends when the creature escapes (an action and a Strength (Athletics) or Dexterity (Acrobatics) check), when the one holding it lets go, is Incapacitated, or is farther away than the action reaches.`, depth + 1);
      }
    } else if (st.condition !== 'grappled' && st.whileHeld !== undefined) {
      if (!this.mon || st.whileHeld !== true) this.bad(`Step ${at}: \`whileHeld\` is true, in a creature's action.`);
      else this.line('It goes on only if the creature using the action is holding the target, and it ends when that hold does.', depth + 1);
    }
    if (st.whileIn !== undefined) {
      if (st.whileIn !== true || !this.fx || this.mon) this.bad(`Step ${at}: \`whileIn\` is true, in a spell's zone.`);
      else this.line('The creature keeps it only while it is in the area: it is freed as soon as it is no longer in it (pushed, teleported or pulled out, or the area moves away from it), and it has it again if it is caught afresh.', depth + 1);
    }
    if (st.whileCond !== undefined) {
      if (!CONDITIONS.includes(st.whileCond) || st.whileCond === st.condition || !this.fx) this.bad(`Step ${at}: \`whileCond\` is another condition, on a condition step of a spell that lasts or of a creature's action whose earlier step has an ending.`);
      else this.line(`It goes on only if the creature has the ${cond(st.whileCond)} condition (not when that was refused), and ends when that does, however it ends.`, depth + 1);
      // `ends: { on: "damaged" }` beside it, in a creature's action (#1605): it also ends early, for that creature only, when it takes any damage.
      if (st.ends !== undefined) {
        if (!this.mon || !isObj(st.ends) || !Object.keys(st.ends).every((k) => k === 'on' || k === 'shake') || st.ends.on !== 'damaged') this.bad(`Step ${at}: a \`whileCond\` step in a creature's action may have \`ends: { on: "damaged" }\` (with \`shake: true\` if it has one) and no other ending.`);
        else this.line(`It also ends early, as soon as the creature takes any damage${st.ends.shake === true ? ', or another creature within 5 feet of it takes an action to shake it awake' : ''} (it keeps the ${cond(st.whileCond)} condition if that is all that ends).`, depth + 1);
      }
    }
    if (st.noStand === true) this.line('It cannot end the Prone condition on itself while this lasts.', depth);
    if (st.noActions !== undefined) {
      if (st.noActions !== true || !this.fx || this.mon || st.ends?.of !== 'current') this.bad(`Step ${at}: \`noActions\` is true, on a condition step of a spell that lasts which ends with the current turn.`);
      else this.line('While it has the condition this way, the creature can\'t take an action or a Bonus Action.', depth + 1);
    }
    if (st.cureSave !== undefined) {
      if (!ABILITIES.includes(st.cureSave) || !this.fx || this.mon) this.bad(`Step ${at}: \`cureSave\` is an ability, on a condition step of a spell that lasts.`);
      else this.line(`An effect that would end it (a cure) first needs the creature to succeed on a ${{ str: 'Strength', dex: 'Dexterity', con: 'Constitution', int: 'Intelligence', wis: 'Wisdom', cha: 'Charisma' }[st.cureSave]} saving throw against the spell's save DC as cast; on a failure the condition stays. The DM taking it off is not an effect and needs no save.`, depth + 1);
    }
    if (st.dominate !== undefined) {
      if (st.dominate !== true || st.condition !== 'charmed' || !this.fx || this.mon) this.bad(`Step ${at}: \`dominate\` is true, on the Charmed step of a spell that lasts.`);
      else this.line('The creature that fails is bonded to the caster for as long as the charm lasts. The caster, on its own turn, commands it for nothing (no action); with no command the DM plays it as it likes, to protect itself. The caster may spend its own Reaction to have it take a Reaction (the DM plays that). A creature that is a player\'s character, or already someone\'s companion, is not bonded: the DM runs its orders. The bond ends with the charm (a save on damage, the spell ending), and the creature is then free of it.', depth + 1);
    }
    const end = hold || st.whileCond !== undefined ? null : prone ? 'It ends when the creature stands up, as Prone always does.' : this.ending(st, at, 'condition');
    if (end) this.line(end, depth + 1);
    if (st.condition === 'prone' && this.fx && st.noStand !== true) this.line('The creature can also stand up out of it, as from any Prone.', depth + 1);
    // A map object's or a creature's action's condition that times out (`ends.after`, #1577, #1610) is ended by the engine, by the clock: nothing is left to the DM.
    if (!this.fx && !prone && !hold && !((this.obj || this.mon) && isObj(st.ends) && st.ends.after !== undefined)) this.dm(`Removing the ${cond(st.condition)} condition that step ${at} puts on.`);
    if (CONTENT.conditions[st.condition]?.also) this.line(`The engine applies part of what ${cond(st.condition)} does; the DM applies the rest.`, depth + 1);
  },
  modifier({ st, at, depth, Who, say }) {
    const m = st.modifier;
    if (!isObj(m)) { this.bad(`Step ${at}: the modifier is not an object.`); say(`${Who} gets a modifier the reader cannot read.`); return; }
    this.odd(m, MOD_KEYS, `Step ${at}: the modifier`);
    const holder = isInt(st.allies) ? `The caster and every creature on its side within ${st.allies} feet of it` : st.to === 'caster' ? 'The caster' : Who;
    if (isInt(st.allies)) this.num(`${at}.allies`, st.allies, 'feet');
    say(`${holder} get${isInt(st.allies) ? '' : 's'} ${modPhrase.call(this, m, `${at}.modifier`)}.`);
    if (m.op === 'baseAc') this.dm(`Step ${at}: the Armor Class of a creature that is not a built character, or that wears armor.`);
    const extra = modExtras.call(this, m, `${at}.modifier`, st.to === 'caster');
    if (extra) this.line(extra, depth + 1);
    if (isInt(st.allies)) this.line('It is judged where everyone stands each time it is needed: an ally that walks into the aura is covered from then on, one that walks out is not, and the caster walking away takes it with it. It ends with the spell.', depth + 1);
    if (!this.fx) {
      this.line(this.obj ? 'A thing on the map keeps no lasting effect, so the engine has nothing to hang this on: the DM applies it.' : 'The spell does not last, so the engine has nothing to hang this on: the DM applies it.', depth + 1);
      return this.dm(`The modifier of step ${at}: ${this.obj ? 'a thing on the map keeps no lasting effect' : 'the spell does not last'}.`);
    }
    if (st.whileCond !== undefined) {
      if (!CONDITIONS.includes(st.whileCond)) this.bad(`Step ${at}: \`whileCond\` is not a condition.`);
      else this.line(`It holds only while the creature has the ${cond(st.whileCond)} condition, and goes when that ends, however it ends.`, depth + 1);
    }
    const end = this.ending(st, at, 'modifier');
    if (end) this.line(end, depth + 1);
  },
  move({ st, at, Who, say }) {
    if (st.move === 'speed' || st.reaction !== undefined) {
      if (!(st.move === 'speed' && st.reaction === true && st.dir === 'away')) return this.bad(`Step ${at}: a run on a Reaction is \`move: "speed"\`, \`dir: "away"\` and \`reaction: true\`.`);
      return say(`${Who} must use its Reaction, if it has one, to run as far from the caster as it can (up to its Speed, by the safest way the engine can find: farthest from the caster over ground it may stand on; it does not Dash, and the run provokes Opportunity Attacks). A creature with no Reaction available, or that is down, does not move; one the engine cannot walk (it is ridden or riding, held aloft, has no Speed) is left to the DM, who is told.`);
    }
    if (!(isInt(st.move) && st.move > 0)) this.bad(`Step ${at}: \`move\` is not feet.`); else this.num(`${at}.move`, st.move, 'feet');
    if (!['away', 'toward', 'chosen'].includes(st.dir)) this.bad(`Step ${at}: \`dir\` is not away, toward or chosen.`);
    const size = typeof st.largest === 'string' && ['tiny', 'small', 'medium', 'large', 'huge', 'gargantuan'].includes(st.largest) ? `If it is ${cap1(st.largest)} or smaller, it` : null;
    if (st.dir === 'chosen') return say(`${size ?? Who} is moved up to ${st.move} feet to a space the caster chooses, on the ground, within the spell's range and unoccupied as far as the caster's side knows; it goes straight there, with no Opportunity Attacks.`);
    say(`${size ?? Who} is ${st.dir === 'toward' ? 'pulled' : 'pushed'} ${st.move} feet straight ${st.dir === 'toward' ? 'toward' : 'away from'} the caster; it stops at a wall, a drop or anything in the way.`);
  },
  fall({ st, at, Who, say }) {
    if (st.fall === 'surface') {
      say(`${Who} falls to the surface below it, taking 1d6 bludgeoning damage for each 10 feet of the drop (up to 20d6), and lands Prone if that hurt it. One already standing on a surface does not fall; one that is riding or being ridden, or has no surface under it, is left to the DM, who is told.`);
      return;
    }
    if (!(isInt(st.fall) && st.fall > 0)) { this.bad(`Step ${at}: \`fall\` is not feet or "surface".`); return say(`${Who} falls an unreadable distance.`); }
    this.num(`${at}.fall`, st.fall, 'feet');
    const dice = Math.min(20, Math.floor(st.fall / 10));
    say(dice ? `${Who} falls ${st.fall} feet, taking ${dice}d6 bludgeoning damage, and lands Prone if that hurt it.` : `${Who} falls ${st.fall} feet, too short a fall to hurt it.`);
  },
  set({ st, at, say }) {
    if (this.obj) return objectSet.call(this, st, at, say);
    if (this.aim === 'object') return say(st.from !== undefined ? `If the object is ${shown(st.from)}, it is set to ${shown(st.set)}; in any other state it is left as it is and the table is told nothing is held shut.` : `The object is set to ${shown(st.set)}.`);
    say(`This step would set a map object to the state ${shown(st.set)}; a spell has no object for it to work on, so the DM applies it.`);
    this.dm(`Step ${at}: setting a map object's state.`);
  },
  reveal({ st, at, Who, say }) {
    if (st.reveal === 'target') return say(`${Who} is revealed: it is no longer hidden.`);
    if (this.obj) return objectReveal.call(this, st, at, say);
    say('This step would reveal a map object; a spell has no object for it to work on, so the DM applies it.');
    this.dm(`Step ${at}: revealing a map object.`);
  },
  resource({ at, say }) {
    say('This step would spend or give a resource; the engine cannot do that in a spell, so the DM applies it.');
    this.dm(`Step ${at}: a resource.`);
  },
  counter({ at, say }) {
    if (this.def.reaction?.on === 'cast') return say('The spell whose casting set off this reaction fails.');
    say('This step would stop a spell, but no spell is being cast for the engine to stop: the DM applies it.');
    this.dm(`Step ${at}: stopping a spell.`);
  },
  teleport({ st, at, depth, Who, say }) {
    if (st.teleport === 'sanctuary') {
      const w = st.bring;
      if (w !== undefined && (!isObj(w) || !isInt(w.count) || !isInt(w.within))) return void this.bad(`Step ${at}: \`bring\` is { count, within, size? }.`);
      if (w) { this.num(`${at}.bring.count`, w.count, 'creatures'); this.num(`${at}.bring.within`, w.within, 'feet'); }
      say(`At a table with a world, ${Who === 'The caster' ? 'the caster' : Who.toLowerCase()} goes to its sanctuary, wherever in the world that is${w ? `, with up to ${w.count} creatures of the party's side within ${w.within} feet of it, named when casting` : ''}: each arrives in the nearest free space to the spot. The sanctuary is the place an earlier casting of the spell made one (the cast says \`designate\`), or one the DM set. With none the spell does nothing, and its slot is spent.`);
      return this.dm(`Step ${at}: a table with no world, where the DM moves them.`);
    }
    if (!(isInt(st.teleport) && st.teleport > 0)) this.bad(`Step ${at}: \`teleport\` is not feet.`); else this.num(`${at}.teleport`, st.teleport, 'feet');
    if (this.obj) { say(`${Who} would be teleported up to ${st.teleport} feet, but a thing on the map names no space: the engine cannot do this, tells the DM, and the DM moves it.`); this.dm(`Step ${at}: moving a creature up to ${st.teleport} feet.`); }
    else say(`${Who} teleports up to ${st.teleport} feet to a space the caster names when casting${st.see === true ? ', one the caster can see' : ''}. With no space named, the DM moves it.`);
    if (st.bring !== undefined) {
      const w = st.bring;
      if (!isObj(w) || !isInt(w.count) || !isInt(w.within) || (w.size !== undefined && w.size !== 'caster' && !SIZES.includes(w.size))) this.bad(`Step ${at}: \`with\` is { count, within, size? }.`);
      else if (!this.obj) {
        this.num(`${at}.bring.count`, w.count, 'creatures'); this.num(`${at}.bring.within`, w.within, 'feet');
        say(`The caster may bring ${w.count === 1 ? 'one willing creature' : `up to ${w.count} willing creatures`} within ${w.within} feet of it, named when casting${w.size === undefined ? '' : w.size === 'caster' ? ' and no larger than the caster' : ` and of ${w.size} size or smaller`}. A willing creature is one on the caster's side, or one the casting player controls. Each arrives in the nearest space that fits it within ${w.within} feet of where the caster arrives${st.blocked !== undefined ? ', and takes the steps for a taken space if it would arrive in one (nobody goes then)' : ''}.${st.familiarity === 'chosen' ? ' They share the caster\'s Teleportation Outcome: each takes a Mishap\'s damage, rolled for each, and on Similar Area or Off Target the DM places them with the caster.' : ''}`);
      }
    }
    if (st.familiarity !== undefined && st.familiarity !== 'chosen') this.bad(`Step ${at}: \`familiarity\` is "chosen".`);
    else if (st.familiarity === 'chosen' && !this.obj) { say('The engine rolls 1d100 on the Teleportation Outcome table for the familiarity the caster chose: on a Mishap the traveller takes 3d10 Force damage and it rolls again; on Similar Area or Off Target (2d12 miles away, a direction rolled) it tells the DM, who places the traveller; on On Target the traveller goes to the space named.'); if (st.node === true) this.line('Or the cast names a place of the world instead of a space: how well the caster knows it is then what the table has kept (or the DM says), the travellers arrive there on On Target, and the DM is told where they come out on anything else.', depth); this.dm(`Step ${at}: placing the travellers after a Similar Area or Off Target outcome, and moving the others.`); }
    if (st.blocked !== undefined && this.obj) this.line('The steps for a taken space are never run: the engine has no space to try.', depth);
    else if (st.blocked !== undefined) { this.line('If that space turns out to be taken:', depth); this.steps(st.blocked, `${at}.blocked`, depth + 1, this.it()); }
  },
  cure({ st, at, Who, say }) {
    const ids = Array.isArray(st.cure) ? st.cure : [];
    const names = ids.map((c) => (c === 'chosen' ? 'the condition chosen when casting' : c === 'exhaustionLevel' ? 'one level of Exhaustion' : c === 'curse' ? 'one of the lasting curses the engine keeps, the oldest (a curse the engine does not keep is the DM\'s)' : c === 'curses' ? 'all the lasting curses the engine keeps (a curse the engine does not keep is the DM\'s)' : c === 'noCast' ? 'any lasting bar on casting spells (Befuddlement)' : c === 'abilityScore' ? 'the reduction to an ability score (given back whole when it is to one ability only; with several the DM picks)' : c === 'maxLost' ? 'the reduction to the Hit Point maximum that drains made (given back whole when one drain made it; with several the DM splits it)' : c === 'outsiderEnchantments' ? 'the Charmed and Frightened conditions that a Celestial, an Elemental, a Fey, a Fiend or an Undead gave it (one from any other creature stays; possession is the DM\'s)' : CONDITIONS.includes(c) ? `the ${cond(c)} condition` : null));
    if (!ids.length || names.includes(null)) this.bad(`Step ${at}: \`cure\` is not a list of conditions.`);
    say(`${Who} is rid of ${list(names.filter(Boolean)) || 'no condition the reader can read'}.`);
  },
  kill({ Who, say }) { say(`${Who} dies, even a character at 0 Hit Points.`); },
  remains({ st, at, say, o }) {
    if (!REMAINS.includes(st.remains)) this.bad(`Step ${at}: \`remains\` is not one the engine knows.`);
    const left = REMAINS_WORDS[st.remains] ?? 'something unreadable';
    // effects.js: a body that is not dead has no remains: the DM is told. Certainly dead under `onKill`, or after a `kill` step in the same list.
    if (/\.onKill\.\d+$/.test(at) || o.afterKill) return say(`What is left of its body is ${left}.`);
    say(`If it is dead, what is left of its body is ${left}. If it is not dead (a character at 0 Hit Points is not), the engine leaves it as it is and tells the DM, who applies the rest.`);
    this.dm(`Step ${at}: what is left of a body that is not dead.`);
  },
  // engine/resolve.js `grantItems`: items put among a character's gear for as long as the lasting effect runs; each goes when it ends, wherever it has been taken.
  grant({ st, at, depth, Who, say }) {
    const g = isObj(st.grant) ? st.grant : {};
    if (isInt(g.count)) this.num(`${at}.grant.count`, g.count, 'items'); else this.bad(`Step ${at}: the grant has no whole number of items.`);
    if (typeof g.item !== 'string') this.bad(`Step ${at}: the grant names no item.`);
    say(`${Who} is given ${isInt(g.count) ? g.count : 'some'} ${typeof g.item === 'string' ? g.item : 'item'} to carry, for as long as the spell lasts.`);
    if (!this.fx || this.fx === 'bound' || this.obj) {
      this.line(this.obj ? 'A thing on the map keeps no lasting effect, so the engine has nothing to hang this on: the DM applies it.' : 'The spell does not last, so the engine has nothing to hang this on: the DM hands the items out and takes them back.', depth + 1);
      return this.dm(`The items of step ${at}: ${this.obj ? 'a thing on the map keeps no lasting effect' : 'the spell does not last'}.`);
    }
    this.line('Each one is marked as the spell\'s own. When the spell ends, every one that is left vanishes, whoever has it now or wherever it lies. A creature with no character sheet cannot carry the mark, so the engine leaves the items to the DM.', depth + 1);
  },
  // `nextHit` (docs/specs/on-hit.md, Decision 7; engine/resolve.js `nextHits`): armed for the next hit with the item, in an item's use with a `duration`.
  nextHit({ st, at, depth, say }) {
    const n = st.nextHit;
    if (!isObj(n) || !Array.isArray(n.effects) || !n.effects.length) return this.bad(`Step ${at}: a nextHit step is { effects: a list of steps }.`);
    if (!this.itm) { this.bad(`Step ${at}: a nextHit step is for an item's use with a duration.`); return this.dm(`Step ${at}: it is armed for the next hit, which the engine only does for an item's use.`); }
    say('The use arms the item: the next time the user hits with an attack made with this item before the use\'s duration ends, the engine runs these steps on the creature that was hit, once the hit\'s own damage is dealt, whether or not that creature is still standing. Nothing is asked, and the use is then over (so is it when the duration is):');
    this.steps(n.effects, `${at}.nextHit.effects`, depth + 1, 'the creature hit');
  },
  // `imbue` (docs/specs/on-hit.md, Decision 8): one of the creature's weapons changes while the effect lasts.
  imbue({ st, at, Who, say }) {
    const i = st.imbue;
    if (!isObj(i)) return this.bad(`Step ${at}: \`imbue\` is not a set of changes to a weapon.`);
    const bits = [];
    if (i.weapons !== undefined) bits.push(`only a ${[].concat(i.weapons).map(shown).join(' or ')}`);
    if (i.melee === true) bits.push('a Melee weapon');
    if (i.nonmagical === true) bits.push('a weapon that is not magic (the cast is refused on a magic one)');
    const does = [];
    if (i.abil === 'spell') does.push("it uses the caster's spellcasting ability for the attack and damage rolls when that is better");
    if (i.die !== undefined) { does.push(typeof i.die === 'string' ? `its damage die is ${i.die}` : `its damage die grows with the caster's level (${Object.entries(i.die.byLevel ?? {}).map(([l, d]) => `${d} from level ${l}`).join(', ')})`); if (isObj(i.die)) deepNums(this, i.die, `${at}.imbue.die`, 'level'); }
    if (i.plus !== undefined) { does.push(typeof i.plus === 'number' ? `it gets +${i.plus} to attack and damage rolls and counts as magic` : `it gets a bonus to attack and damage rolls that grows with the spell slot (${Object.entries(i.plus.bySlot ?? {}).map(([l, n]) => `+${n} from a level ${l} slot`).join(', ')}), and counts as magic`); if (isObj(i.plus)) deepNums(this, i.plus, `${at}.imbue.plus`, 'amount'); }
    if (i.attackAdd !== undefined) { does.push(isObj(i.attackAdd) ? `its attack rolls add the holder's ${shown(i.attackAdd.mod)} modifier${isInt(i.attackAdd.min) ? ` (at least ${i.attackAdd.min})` : ''}` : `its attack rolls add ${i.attackAdd}`); if (isObj(i.attackAdd)) deepNums(this, i.attackAdd, `${at}.imbue.attackAdd`, 'amount'); }
    if (i.extra !== undefined) {
      const dice = (d) => (typeof d === 'string' && MOD_DICE.test(d) ? d : 'unreadable dice'), type = i.extraType === 'chosen' ? 'damage of a type the caster chooses' : DAMAGE_TYPES.includes(i.extraType) ? `${i.extraType} damage` : 'damage of an unreadable type';
      does.push(typeof i.extra === 'string' ? `each hit with it deals ${dice(i.extra)} more ${type}` : `each hit with it deals extra ${type}, in dice that grow with the spell slot (${Object.entries(isObj(i.extra) && isObj(i.extra.bySlot) ? i.extra.bySlot : {}).map(([l, d]) => `${dice(d)} from a level ${l} slot`).join(', ')})`);
      deepNums(this, i.extra, `${at}.imbue.extra`, 'slot');
      if (i.uses !== undefined) { this.num(`${at}.imbue.uses`, i.uses, i.per === 'attack' ? 'attacks' : 'hits'); does.push(`the extra dice last for ${i.uses} ${i.per === 'attack' ? 'attacks, hit or miss' : 'hits'}, and the change ends with the last`); }
    }
    if (Array.isArray(i.types)) does.push(`its damage may be ${i.types.map(shown).join(' or ')} instead of its own type (the engine takes the one that hurts the target most)`);
    say(`${Who} changes ${bits.length ? bits.join(', ') : 'a weapon it holds'}, named when it is cast or used, for as long as the effect lasts: ${does.join('; ') || 'nothing the engine reads'}. The change ends if it is cast or used again, or the weapon is no longer held.`);
  },
  // `weaponAttack` (docs/specs/on-hit.md, Decision 8; stage O5, True Strike): one attack with the weapon the cast names, in the spellcasting ability, at the creature the cast names.
  weaponAttack({ st, at, say }) {
    const w = st.weaponAttack;
    if (!isObj(w) || w.abil !== 'spell') return this.bad(`Step ${at}: \`weaponAttack\` is { abil: "spell", types?, extra? }.`);
    const bits = ["it uses the caster's spellcasting ability instead of Strength or Dexterity for the attack and damage rolls"];
    if (Array.isArray(w.types) && w.types.length) bits.push(`its damage may be ${w.types.map(shown).join(' or ')} instead of the weapon's own type (the caster chooses)`);
    if (isObj(w.extra)) {
      const type = DAMAGE_TYPES.includes(w.extra.type) ? `${w.extra.type} damage` : 'damage of an unreadable type', by = isObj(w.extra.dice) && isObj(w.extra.dice.byLevel) ? w.extra.dice.byLevel : {};
      bits.push(`a hit also deals extra ${type}, in dice that grow with the caster's character level (${Object.entries(by).map(([l, d]) => `${typeof d === 'string' && MOD_DICE.test(d) ? d : 'unreadable dice'} from level ${l}`).join(', ')})`);
      deepNums(this, w.extra.dice ?? {}, `${at}.weaponAttack.extra.dice`, 'level');
    }
    say(`The caster makes one attack with a weapon they name when casting it (one they are proficient with), at the one creature the cast names, within that weapon's reach or range: ${bits.join('; ')}. It is a weapon attack, not a spell attack and not the Attack action: Sneak Attack and the choices after a hit apply, Extra Attack does not.`);
  },
  // `maxHp: { drain: 1, of? }` (effects.js): the target's Hit Point maximum goes down by the damage the damage step before it dealt (of that type, with `of`).
  maxHp({ st, at, say, o }) {
    const m = st.maxHp;
    if (!isObj(m) || !Object.keys(m).every((k) => ['drain', 'of'].includes(k)) || m.drain !== 1) return this.bad(`Step ${at}: \`maxHp\` is \`{ drain: 1 }\` or \`{ drain: 1, of: <damage type> }\`.`);
    this.num(`${at}.maxHp.drain`, m.drain, 'of the damage taken');
    if (!o.damageBefore) this.bad(`Step ${at}: a \`maxHp\` step comes after a damage step in the same list.`);
    this.drainOf(m.of, at, o);
    say(`The target's Hit Point maximum decreases by the ${DAMAGE_TYPES.includes(m.of) ? `${cap1(m.of)} ` : ''}damage taken. After a save for half damage it is lowered on a success too, by the halved damage taken (the one step after the damage that a success does not skip). At a maximum of 0 the creature dies.`);
  },
  // `abilityDrop: { ability, dice }` (effects.js, engine/rolls.js `abilityDrop`).
  abilityDrop({ st, at, Who, say }) {
    const a = st.abilityDrop;
    if (!isObj(a) || !Object.keys(a).every((k) => ['ability', 'dice'].includes(k)) || !ABILITIES.includes(a.ability) || typeof a.dice !== 'string' || !/^[1-9]\d*d[1-9]\d*$/.test(a.dice)) return this.bad(`Step ${at}: \`abilityDrop\` is \`{ ability, dice }\`.`);
    this.num(`${at}.abilityDrop.dice`, a.dice, 'taken off the score');
    say(`${Who}'s ${ABILITY_WORDS[a.ability]} score decreases by ${a.dice}, to no less than 0 (the engine keeps the reduction); at 0 the creature dies.`);
  },
  endConcentration({ Who, say }) { say(`${Who} loses Concentration on whatever it is concentrating on.`); },
  // engine/rolls.js `stabilise`.
  // engine/rolls.js `dispel`.
  dispel({ st, at, depth, who, say }) {
    if (isInt(st.dispel)) this.num(`${at}.dispel`, st.dispel, 'spell level'); else this.bad(`Step ${at}: the dispel step has no whole spell level.`);
    if (st.zones !== undefined) {
      if (!Array.isArray(st.zones) || !st.zones.length) this.bad(`Step ${at}: the dispel step's zones are not a list of spell ids.`);
      const named = (Array.isArray(st.zones) ? st.zones : []).map((z) => String(z)).join(', ');
      say(`Ends every lasting spell with one of these ids (${named}) that was cast at level ${st.dispel} or lower and whose area overlaps this spell's area, with no check. A higher one stands.`);
      this.line('The engine finds the area of a zone, or of ground a spell changed, where it keeps one; a spell whose steps the DM applies keeps none, and the DM is told to end it if it overlaps. What the party does not know of is ended without a word to the players.', depth + 1);
      return this.dm(`Step ${at}: ending spells that keep no area, and magic that is no spell cast through the engine.`);
    }
    if (isInt(st.dc)) this.num(`${at}.dc`, st.dc, 'DC'); else this.bad(`Step ${at}: the dispel step has no whole DC.`);
    say(`Every ongoing spell on ${who} ends if it was cast at level ${st.dispel} or lower, or no higher than the slot this was cast with. For each higher one the caster makes an ability check with its spellcasting ability against DC ${st.dc} plus the level of that spell, and on a success that spell ends.`);
    this.line('Each spell ends whole, on every creature it is on. It is on the creature if it put a condition, a changed number, a light, Temporary Hit Points or a form on it, or made it, or if it was aimed at the creature and is one the DM applies. What is no spell (a feature, a creature\'s own action) is left, and so are spells on no creature (a zone, changed ground) unless the cast names the place they cover: the DM ends those. Where the engine does not know the spellcasting ability of the one dispelling, it hands that check to the DM.', depth + 1);
    return this.dm(`Step ${at}: ending spells on an object other than a glyph, spells that keep no area, and magic that is no spell cast through the engine.`);
  },
  // engine/rolls.js `eachTurn`, effects.js `turnSteps`.
  eachTurn({ st, at, depth, who, say }) {
    if (!Array.isArray(st.eachTurn) || !st.eachTurn.length || st.eachTurn.some((x) => !isObj(x) || !['heal', 'tempHp', 'damage', 'save', 'endSpell', 'manual'].includes(STEPS.find((k) => k in x)))) this.bad(`Step ${at}: an eachTurn step lists heal, tempHp, damage, save, endSpell or manual steps.`);
    say(`At the start of each of its turns in a fight, for as long as the spell lasts, the engine runs these steps on ${isInt(st.allies) ? `the caster and every creature on its side within ${st.allies} feet of it (judged where everyone stands then, so an ally that walks in later is covered)` : who}${st.atZero === true ? ', but only if it has 0 Hit Points then and is not dead (a creature that is up, or out of the aura a step names, gets nothing)' : ''}, with the numbers of this casting:`);
    if (isInt(st.allies)) this.num(`${at}.allies`, st.allies, 'feet');
    if (st.whileCond !== undefined) {
      if (!CONDITIONS.includes(st.whileCond)) this.bad(`Step ${at}: \`whileCond\` is not a condition.`);
      else this.line(`They go on only while the creature has the ${cond(st.whileCond)} condition (nothing is laid when that was refused), and stop when it ends, however it ends.`, depth + 1);
    }
    const was = this.inTurn;
    this.inTurn = true;
    try { this.steps(st.eachTurn, `${at}.eachTurn`, depth + 1, this.it()); } finally { this.inTurn = was; }
    if (!this.fx || this.fx === 'bound' || this.obj || this.itm || this.mon) {
      this.line('The spell does not last, so the engine has nothing to hang this on: the DM applies it on each turn.', depth + 1);
      return this.dm(`Step ${at}: what it does at the start of each turn, since the spell does not last.`);
    }
    this.line('A creature that is down or dying gets them before its Death Saving Throw. Temporary Hit Points they give belong to the creature, and stay after the spell ends. Outside a fight there are no turns, so the engine runs nothing then.', depth + 1);
  },
  // effects.js `extraAction`, engine/shared.js `extraLeft` and `payAction` (Haste's extra action).
  extraAction({ st, at, depth, who, say }) {
    const ks = Array.isArray(st.extraAction) ? st.extraAction : [];
    if (!ks.length || ks.some((k) => !['attack', 'dash', 'disengage', 'hide', 'utilize'].includes(k))) this.bad(`Step ${at}: an extraAction step lists attack, dash, disengage, hide or utilize.`);
    say(`${cap1(who)} gets one extra action on each of its turns for as long as the effect lasts, to take only ${list(ks.map((k) => (k === 'attack' ? 'the Attack action (one attack only, with no Extra Attack or Multiattack)' : `the ${cap1(k)} action`)))}. It is worked out, not added to the turn's action: Dash, Disengage, Hide and Utilize use it first, the Attack action uses the turn's own action first; an unused one is lost when the turn ends, and one given during its own turn can be used at once. A Magic action, Dodge, Search, Help, Ready and the rest cannot use it, and a creature that loses its action (Command's Halt, Confusion) loses it too.`);
    if (!this.fx || this.fx === 'bound' || this.obj || this.itm || this.mon) {
      this.line('The spell does not last, so the engine has nothing to hang this on: the DM allows it.', depth + 1);
      return this.dm(`Step ${at}: the extra action, since the spell does not last.`);
    }
  },
  // effects.js `noCast`, durations.js `castBar` and `tick`, engine/casting.js (Befuddlement: a creature that can't cast spells, and repeats a save by the world's clock).
  noCast({ st, at, depth, Who, say }) {
    const n = isObj(st.noCast) ? st.noCast : {};
    if (!ABILITIES.includes(n.save) || !isInt(n.every) || n.every < 1 || n.every > 365) this.bad(`Step ${at}: a noCast step names an ability for the save and 1 to 365 days between saves.`);
    if (isInt(n.every)) this.num(`${at}.noCast.every`, n.every, 'days');
    say(`${Who} can't cast spells, and so can't take the Magic action to cast one. At the end of every ${n.every === 1 ? 'day' : `${n.every} days`} of the world's clock it repeats the ${String(n.save).toUpperCase()} save against the spell's save DC; a success ends it. A cast it tries is refused and nothing is spent.`);
    this.line('It also ends when Greater Restoration or Heal is cast on the creature; a Wish that ends it is the DM\'s to apply (`endEffect`). A Magic action that is not a cast (using a magic item, a master\'s command) is not stopped by the engine: the DM judges it.', depth + 1);
  },
  // effects.js `bonusAct`, engine/shared.js `bonusActsOf` (Conjure Woodland Beings: a Bonus Action a spell lends).
  bonusAct({ st, at, depth, who, say }) {
    const ks = Array.isArray(st.bonusAct) ? st.bonusAct : [];
    if (!ks.length || ks.some((k) => !BONUS_ACTS.includes(k))) this.bad(`Step ${at}: a bonusAct step lists dash, disengage or hide.`);
    say(`${cap1(who)} may take ${list(ks.map((k) => `the ${cap1(k)} action`), 'or')} as a Bonus Action for as long as the effect lasts. It is worked out when asked, not kept on the creature, and ends with the effect, however that ends.`);
    if (!this.fx || this.fx === 'bound' || this.obj || this.itm || this.mon) {
      this.line('The spell does not last, so the engine has nothing to hang this on: the DM allows it.', depth + 1);
      return this.dm(`Step ${at}: the Bonus Action, since the spell does not last.`);
    }
  },
  // engine/rolls.js `afterEnd`, durations.js `endEffect`, engine/resolve.js `ON.after` (Haste's lethargy).
  afterEnd({ st, at, depth, who, say }) {
    if (!Array.isArray(st.afterEnd) || !st.afterEnd.length || st.afterEnd.some((x) => !isObj(x) || !['condition', 'modifier'].includes(STEPS.find((k) => k in x)) || x.ends?.on !== 'turnEnd')) this.bad(`Step ${at}: an afterEnd step lists condition or modifier steps that end at the end of the turn.`);
    say(`When the spell ends, however it ends (its time runs out, Concentration is lost, it is dispelled), the engine runs these steps on ${who}, if it is still standing, as an effect of the spell's name:`);
    const was = this.inAfter;
    this.inAfter = true;      // these steps are an effect of their own: the spell's ending does not end them
    try { this.steps(Array.isArray(st.afterEnd) ? st.afterEnd : [], `${at}.afterEnd`, depth + 1, this.it()); } finally { this.inAfter = was; }
    if (!this.fx || this.fx === 'bound' || this.obj || this.itm || this.mon) {
      this.line('The spell does not last, so the engine has nothing to hang this on: the DM applies it.', depth + 1);
      return this.dm(`Step ${at}: what it does when it ends, since the spell does not last.`);
    }
    this.line('The end of its next turn is the end of the turn it starts as the spell runs out, if that is its own turn. Outside a fight there are no turns, so they last 6 seconds of the game clock instead.', depth + 1);
  },
  // engine/rolls.js `endSpell`, inside an `eachTurn`.
  endSpell({ st, at, say }) {
    if (st.endSpell !== true) this.bad(`Step ${at}: \`endSpell\` is true.`);
    if (!this.inTurn && !this.saveWin) this.bad(`Step ${at}: an endSpell step goes inside an eachTurn, or in the onSuccess of a save in a spell that lasts and has one target or a weapon hit (a success would otherwise end it for everyone).`);
    say('The spell ends, and with it everything it put on any creature.');
  },
  // durations.js `release`, inside an `eachTurn` (Conjure Elemental).
  release({ st, at, say, who }) {
    if (st.release !== true) this.bad(`Step ${at}: \`release\` is true.`);
    if (!this.inTurn) this.bad(`Step ${at}: a release step goes inside an eachTurn.`);
    say(`The spell lets go of ${who}: what it put on ${who} (a condition, the steps it runs at the start of each turn) ends, and the spell goes on. A zone that holds one creature may then take another.`);
  },
  // engine/rolls.js `command` (Command): what the creature does on its next turn, and the part of it the engine does.
  command({ st, at, Who, say, depth }) {
    const c = st.command;
    if (!(c === 'chosen' || COMMANDS.includes(c))) return this.bad(`Step ${at}: \`command\` is one of ${COMMANDS.join(', ')} or "chosen".`);
    const word = c === 'chosen' ? 'the chosen command' : c;
    say(`${Who} follows ${word} on its next turn, at the start of which the engine carries out what it can: Halt, Grovel and Drop leave it no movement, no action and no Bonus Action (its Reaction is its own), and Grovel also makes it Prone; the part is gone when that turn ends. Approach and Flee are movement the engine cannot steer, and what a Drop lets go of is not kept: the DM does those, and is told at the start of the turn.`);
    this.line('Given outside a fight, it waits for the creature\'s first turn of the next one. Whether a creature that cannot be told understands the word is for the DM to decide: the spell says nothing of it.', depth + 1);
    return this.dm(`Step ${at}: moving the creature toward or away from the caster, what it drops, and whether it understands the word.`);
  },
  // engine/rolls.js `confuse`, resolve.js `confusedOn` (Confusion).
  confuse({ st, at, Who, say, depth }) {
    if (st.confuse !== true) return this.bad(`Step ${at}: \`confuse\` is true.`);
    say(`${Who} is Confused: it can take no Bonus Action and no Reaction, and at the start of each of its turns the engine rolls 1d10 for its behavior. 1: it takes no action and uses all its movement to move in a direction rolled on 1d4 (north, east, south or west): the engine takes the movement and the action, and the DM walks it. 2 to 6: it does not move and takes no action. 7 or 8: it does not move, and takes the Attack action to make one melee attack against a random creature within its reach: the engine picks the creature from those within reach that the party knows of and allows that one attack at it only. 9 or 10: it chooses its own behavior.`);
    if (!this.fx || this.fx === 'bound' || this.obj || this.itm || this.mon) { this.line('The spell does not last, so the engine has nothing to hang it on: the DM runs it.', depth + 1); return this.dm(`Step ${at}: what the creature does on each turn.`); }
    const end = this.ending(st, at, 'condition');
    if (end) this.line(end, depth + 1);
    this.line('Everything about the roll is told to the DM alone. A creature that is Confused when a fight begins or when it joins one has no Reaction until its first turn. Spells and other actions on a 7 or 8, a creature the party does not know of in its reach, and the walking on a 1 are the DM\'s.', depth + 1);
    return this.dm(`Step ${at}: walking a creature that rolled 1, creatures the party does not know of that a 7 or 8 could pick, and what a 7 or 8 may not do besides the attack.`);
  },
  // engine/rolls.js `ward`, resolve.js `wardCheck` (Sanctuary).
  ward({ st, at, Who, say, depth }) {
    if (!ABILITIES.includes(st.ward)) return this.bad(`Step ${at}: \`ward\` is an ability.`);
    say(`${Who} is warded. A creature that targets it with an attack roll, or with a spell that makes an attack roll or deals damage, first makes a ${ABILITY_WORDS[st.ward]} saving throw against the caster's spell save DC; on a failure the attack or spell is lost against it. Area effects are not stopped.`);
    if (!this.fx || this.fx === 'bound' || this.obj || this.itm || this.mon) this.line('The spell does not last, so the engine has nothing to hang the ward on: the DM runs it.', depth + 1);
    this.line('The rules let the creature choose a new target instead of losing the attack; the engine takes the loss and tells the DM, who may allow a new target. The ward ends when the warded creature makes an attack roll, casts a spell or deals damage.', depth + 1);
    return this.dm(`Step ${at}: letting an attacker that failed choose a new target, and a spell with several targets.`);
  },
  // engine/rolls.js `arm`: an attack the spell gives its caster while it lasts (Flame Blade).
  arm({ st, at, Who, say }) {
    const a = st.arm;
    if (!isObj(a)) return this.bad(`Step ${at}: \`arm\` is not an attack.`);
    const dice = isDice(a.damage) ? a.damage : null;
    if (dice) this.num(`${at}.arm.damage`, dice, 'dice'); else this.bad(`Step ${at}: the arm step has no readable damage dice.`);
    if (a.range !== undefined) { if (isInt(a.range)) this.num(`${at}.arm.range`, a.range, 'feet'); else this.bad(`Step ${at}: the arm step has no readable range.`); }
    say(`${Who} gets one more action to take for as long as the spell lasts: ${isInt(a.range) ? `a ranged spell attack at a creature within ${a.range} feet` : 'a melee spell attack (reach 5 feet)'} with the caster's spell attack bonus, dealing ${dice ?? '(unreadable dice)'}${a.addMod === true ? ' plus the spellcasting ability modifier' : ''} ${a.type ?? '(unreadable type)'} damage on a hit. It takes ${a.time === 'bonus' ? 'a Bonus Action' : 'the Action'}, and goes when the spell ends.`);
    if (!this.fx || this.fx === 'bound' || this.obj || this.itm || this.mon) { this.line('The spell does not last, so the engine has nothing to hang the attack on: the DM resolves it.', 1); return this.dm(`Step ${at}: the attack the spell gives.`); }
  },
  // engine/rolls.js `revive`.
  revive({ st, at, depth, Who, say }) {
    const unit = st.unit ?? 'minute';
    if (isInt(st.revive)) this.num(`${at}.revive`, st.revive, 'Hit Point'); else if (st.revive !== 'max') this.bad(`Step ${at}: the revive step has no whole number of Hit Points, nor "max".`);
    if (isInt(st.within)) this.num(`${at}.within`, st.within, unit); else this.bad(`Step ${at}: the revive step has no whole number of ${unit}s.`);
    say(`${Who} comes back to life with ${st.revive === 'max' ? 'all its Hit Points' : `${st.revive} Hit Point${st.revive === 1 ? '' : 's'}`} if it died no more than ${st.within === 1 ? `a ${unit}` : `${st.within} ${unit}s`} ago by the game clock (a round of a fight is a tenth of a minute${unit === 'year' ? '; a year is 365 days' : ''}); a creature that died longer ago is an invalid target: the slot is spent and nothing happens.`);
    this.line('A body whose time of death the engine did not keep (it died in a game saved before the engine kept it) is not revived: the DM is told and judges. A revived creature is told to the DM with a note that the engine cannot tell whether it died of old age or lacks body parts, which the spell does not undo, nor the diamond the spell consumes.', depth + 1);
    return this.dm('Step ' + at + ': whether the creature died of old age or lacks body parts, and the consumed diamond.');
  },
  // engine/world.js `cutWall`: a map edit, the DM's own path; the DM alone is told.
  cut({ st, at, say }) {
    if (isInt(st.cut)) this.num(`${at}.cut`, st.cut, 'feet'); else this.bad(`Step ${at}: the cut step has no whole number of feet.`);
    say(`${st.cut} feet of the wall the cast aimed at are taken out, centred on the point named (moved to lie inside the wall when the point is near its end; a wall of that length or less goes whole), as the DM's own map edit does: the views, what the party remembers and the patches update as for a DM edit. Anything standing along the same line in those feet (another wall, an undiscovered secret door) goes with it. A creature now seen through the gap is seen by the ordinary rules.`);
    return this.dm(`Step ${at}: whether the wall is stone (the engine does not know what a wall is made of: if it is not, undo the cut), and a secret door cut away with it.`);
  },
  // tides.js `controlWater`, `endWater`: the water of the cube's cells, once for the cast; put back when the effect ends.
  water({ st, at, say }) {
    const w = st.water;
    if (!isObj(w) || (w.mode !== 'flood' && w.mode !== 'part')) return this.bad(`Step ${at}: \`water\` is { mode: "flood", by?, size } or { mode: "part", size }.`);
    this.odd(w, ['mode', 'by', 'size'], `Step ${at} (water)`);
    if (w.mode === 'flood') {
      const by = w.by ?? 20;
      this.num(`${at}.water.by`, by, 'feet');
      this.num(`${at}.water.size`, w.size, 'feet');
      say(`Once for the cast, the surface of every cell of standing water in the area (the cube, ${w.size} feet a side: its cells on the level it lies on, whose water lies within its height) rises by ${by} feet, as the DM's own water change does, keeping what each cell was; a creature in the water or on its surface rises with it, with no fall damage. Where the rise would make the water deeper than the deepest there is, the cast does nothing there and the DM is told.`);
    } else {
      this.num(`${at}.water.size`, w.size, 'feet');
      say('Once for the cast, the water of every cell in the area (the cube, ${w.size} feet a side) is lowered to its bed and the cells become the bed (a trench), as the DM\'s own water change does, keeping what each cell was; a creature that was in the water comes down to the bed with no fall damage.');
    }
    if (!this.fx || this.fx === 'bound' || this.obj) {
      this.line('The spell does not last, so the engine has nothing to hang the change on: the DM puts the water back.');
      return this.dm(`The water of step ${at}: the spell does not last.`);
    }
    this.line(w.mode === 'flood' ? 'When the spell ends the water comes down by what it rose (a cell a tide has changed since keeps the tide\'s change; one the water has left is not touched).' : 'When the spell ends the trench fills in: at the start of the next round in a fight, at once outside one.');
    return this.dm(`Step ${at}: a large body of water (the wave instead of a flood), flowing water, and a big creature the water could not carry (it stays where it was).`);
  },
  // engine/world.js `meld`, resolve.js `meldInto`: a lasting state held on the creature (`melded`), a part of the cast's effect.
  meld({ st, at, say }) {
    if (st.meld !== true) this.bad(`Step ${at}: the meld step is not true.`);
    say('The caster steps into the wall the cast aimed at and is held there for as long as the spell lasts (the effect it makes; no Concentration). While it is: it fills no space (others may stand where it stood) and is not seen by any creature, so it cannot be targeted, attacked, pushed, caught in an area or found by a Search, and to a player who does not run it the table is exactly as if it were not there. It sees nothing: the party gets no sight from it. It may cast spells aimed at itself; everything else it would do (move, attack, any other action, a spell aimed at another) is refused with one message, except leaving: `unmeld`, which costs 5 feet of movement in a fight, ends the spell and puts it back where it entered, or in the nearest unoccupied space if that is taken. When the spell ends by time it comes out the same way. A Stone Shape cut whose removed stretch is within 2.5 feet of where it entered expels it: 6d6 Force damage, the nearest unoccupied space, and the Prone condition, and the spell ends.');
    return this.dm(`Step ${at}: whether the wall is stone, large enough to hold the caster and its gear (the engine does not know), Truesight and any other sense that could find the caster, and any damage or destruction of the stone other than a Stone Shape cut (partial damage expels it with 6d6 Force damage, destruction with 50 Force damage).`);
  },
  // resolve.js `overgrowTiles`, map.js `overgrow`: a change of the map once for the cast, as a tide is; engine/world.js prices a step into it.
  overgrow({ st, at, say }) {
    if (st.overgrow !== true) this.bad(`Step ${at}: the overgrow step is not true.`);
    say('Once for the cast, every grass and forest tile of the area (the sphere, on any level whose ground lies within 100 feet above or below the point aimed at) becomes overgrown, but for the cells the caster names as left out when casting; players are told only that the plants become thick and overgrown, the DM how many tiles changed. A creature on foot (walking or climbing) then spends 4 feet of movement for every 1 foot in an overgrown tile; this does not add to Difficult Terrain (the dearer of the two holds), a flying or swimming creature is not slowed, and Freedom of Movement does not remove it. The change is of the map, not a lasting effect: nothing ends it but the DM\'s map edit.');
    return this.dm(`Step ${at}: a plant that is not a grass or forest tile (a crop, a hedge, a tree held as an object), the caster\'s exclusions when the cast named no cells, and putting the ground back.`);
  },
  // resolve.js `igniteObjects`, world.js `areaObjects`: map objects once for the cast, as the plants are.
  objects({ st, at, say }) {
    if (isObj(st.objects) && st.objects.damage === true && Object.keys(st.objects).length === 1) {
      say('Once for the cast, each unworn, uncarried, nonmagical object on the map in the area (on any level, within the heights the shape reaches, with no wall between it and where the area starts) takes the spell\'s damage total, the same for each, with no save. An object with Hit Points loses them, and at 0 goes to the state it breaks into. An object the party has not found yet is left as it was, and the DM is told.');
      return this.dm(`Step ${at}: any object in the area with no Hit Points or nothing to break into, one whose breaking would block a way or shut a creature in, and an object not found yet.`);
    }
    if (isObj(st.objects) && isObj(st.objects.outline) && Object.keys(st.objects).length === 1) {
      this.num(`${at}.objects.outline.dim`, st.objects.outline.dim, 'feet');
      this.odd(st.objects.outline, ['dim', 'colour'], `Step ${at}: the outline`);
      const picked = st.objects.outline.colour !== undefined;      // #1358: `colour: "chosen"` takes the cast's choice of a colour
      if (picked && !(st.objects.outline.colour === 'chosen' && isObj(this.def.choice) && this.def.choice.of === 'colour')) this.bad(`Step ${at}: an outline's \`colour\` is "chosen", in a spell with \`choice: { of: "colour" }\`.`);
      say(`Once for the cast, each map object in the area that the party knows of and that is not worn or carried (on any level, within the heights the shape reaches, with no wall between it and where the area starts) is outlined in light, ${picked ? 'in the colour the caster chose (a cast that names none: the caster\'s own colour, or blue)' : 'in the caster\'s colour'}, for as long as the spell lasts. An outlined object sheds Dim Light in a ${st.objects.outline.dim}-foot radius. The outline comes off when the spell ends, however it ends (Concentration broken, dismissed, its time run out). Players are not sent the outline itself; they see the light as they see any other.`);
      return this.dm(`Step ${at}: an object worn or carried, one the party has not found yet, and the Advantage on attack rolls against an outlined object (no action attacks an object).`);
    }
    if (isObj(st.objects) && st.objects.disintegrate === true && Object.keys(st.objects).length === 1) {
      say('When the cast names a map object, it is disintegrated outright if it is nonmagical, not worn or carried, and Large or smaller (an object with no size of its own counts as one cell, Medium): it leaves the map, and the players are shown it go only if they could see it. Nothing else is done to it.');
      return this.dm(`Step ${at}: a magical object or a glyph, one worn or carried, one that is Huge or bigger (a 10-foot cube of it goes: the DM says which), one linked to others or a pile, one not found yet (the DM alone may name it), and a creation of force such as a wall.`);
    }
    if (isObj(st.objects) && Number.isInteger(st.objects.push) && Object.keys(st.objects).length === 1) {
      this.num(`${at}.objects.push`, st.objects.push, 'feet');
      say(`Once for the cast, each loose object on the map (marked loose, and not worn or carried) that the area holds entirely (its cell in the area, within the heights the shape reaches, with no wall between it and where the area starts) is pushed ${st.objects.push} feet (${st.objects.push / 5} cells) straight away from the caster, the far ones first. It stops short at the last good cell: the edge of the map, water or a rise, a wall, a thing that fills the cell, or a creature the party knows of. Players are told each move they see: where it went from and to, only the end they can see when it crosses out of or into view. An object the party has not found yet is left as it was, and the DM is told.`);
      return this.dm(`Step ${at}: an object not marked loose (the engine cannot tell what is unsecured: the DM is named it and decides), one that stopped short, one the party has not found, one in the caster's own cell, and one that landed with something the party has not found.`);
    }
    if (!isObj(st.objects) || st.objects.ignite !== true) this.bad(`Step ${at}: the objects step is not { ignite: true }.`);
    say('Once for the cast, flammable objects in the area that are not worn or carried start burning: each object on the map in the area (on any level, within the heights the shape reaches, with no wall between it and where the area starts) that has a burning state is put in it, and sheds the light that state gives. An object the party has not found yet is left as it was, and the DM is told. Nothing is said when none is there.');
    return this.dm(`Step ${at}: any object in the area without a burning state (the engine cannot tell whether a door, a chest or a crate is flammable: the DM is named them and decides), an object not found yet or linked to one, and anything worn or carried.`);
  },
  // engine/world.js `raisePanels`, durations.js `endWall`: map walls once for the cast; they go with the lasting effect unless it ran its whole time.
  wall({ st, at, say }) {
    const w = st.wall;
    if (isObj(w) && isInt(w.panels)) this.num(`${at}.wall.panels`, w.panels, 'panels'); else this.bad(`Step ${at}: the wall step has no whole number of panels.`);
    if (isObj(w)) this.odd(w, ['panels'], `Step ${at} (wall)`);
    if (!this.fx || this.fx === 'bound' || this.obj) this.bad(`Step ${at}: a wall step is for a spell that lasts.`);
    say(`Once for the cast, up to ${isObj(w) && isInt(w.panels) ? w.panels : 'a few'} straight, upright panels the caster names (or a straight run of them, as long as the area says${isInt(this.def.target?.area?.size) ? `: ${this.def.target.area.size} feet for the thick panels` : ''}, laid end to end through a space toward another) are put on the map as walls that block movement and sight: 10 feet long and 6 inches thick (180 Hit Points, AC 15), or 20 feet long and 3 inches thick (90 Hit Points, AC 15). A panel must lie within the spell's range, touch an earlier one, and stand on the ground of one level; a cast whose panel crosses a door or lies in a solid object is refused and changes nothing. A creature a panel cuts through is pushed to the side the caster chooses, with no damage and no save. The panels are sent to players as ordinary walls.`);
    this.line('When the spell ends (Concentration broken, ended by the DM or dispelled) every panel still standing is taken off the map. If the caster holds Concentration for the whole time they stay as ordinary walls, which the DM breaks down (a panel the DM removed is not put back).');
    return this.dm(`Step ${at}: a panel that is not upright, a wall that must merge with existing stone (bridges and ramps), a creature the wall would enclose (its Dexterity save and Reaction to move out), a creature with no free space on either side, damage to a panel and the panels that fall when one is destroyed.`);
  },
  // engine/glyphs.js `inscribe`, `goOff`: map objects of the `glyph` definition and a lasting effect that holds the rune; once for the cast.
  glyph({ st, at, say }) {
    if (st.glyph !== 'rune' && st.glyph !== 'symbol') this.bad(`Step ${at}: the glyph step is not "rune" or "symbol".`);
    if (!this.fx || this.fx === 'bound' || this.obj) this.bad(`Step ${at}: a glyph step is for a spell that lasts.`);
    say('Once for the cast, up to seven cells of the ground (a cell and the cells touching it, no larger than 10 feet across), or the cell of a closable container the caster names, are marked with a glyph the lasting effect holds. A glyph a creature of the party inscribes is known to the whole party; one the DM or a monster inscribes is hidden, and a search or a passing look finds it against the spell save DC.');
    if (st.glyph === 'symbol') {
      this.line('It goes off when a creature steps onto it, comes within the distance the caster named (5 to 30 feet), or opens the container it is in, as the caster chose; the caster may limit it to some creature types, or to foes. Then the spell does not end: a 60-foot-radius Sphere centred on the glyph lasts 10 minutes from that moment, and each creature in it, each that enters it and each that ends a turn in it makes the save for the effect the caster chose, once a turn: Death (a Constitution save, 10d10 Necrotic damage, half on a success), Discord (a Wisdom save or Disadvantage on attack rolls and ability checks for 1 minute), Fear (a Wisdom save or Frightened for 1 minute), Pain (a Constitution save or Incapacitated for 1 minute), Sleep (a Wisdom save or Unconscious for 10 minutes), Stunning (a Wisdom save or Stunned for 1 minute). What a failed save gives a creature lasts its own length, whatever is left of the Sphere. It also ends when the caster\'s surface or container is moved more than 10 feet by the DM\'s map edit, when the DM marks the glyph spent, or when it is dispelled (Dispel Magic aimed at the glyph, once it is found).');
      return this.dm(`Step ${at}: the diamond (1,000 gp, consumed), the Sphere\'s Dim Light, Fear\'s flight from the symbol, Discord\'s arguing, Sleep\'s waking on damage or a shake, a glyph seen or opened by a password, one covered by another object, a surface moved or destroyed other than by the DM\'s map edit, a creature that flies near it, a creature moved onto it by force, a book or carried chest.`);
    }
    this.line('It goes off when a creature steps onto it, comes within the distance the caster named (5 to 30 feet), or opens the container it is in, as the caster chose; the caster may limit it to some creature types, or to foes. Then every creature in a 20-foot-radius Sphere centred on it makes a Dexterity save against the caster\'s spell save DC, taking the chosen kind of damage on a failure, half on a success (the dice grow with the slot), and the spell ends. It also ends when the caster\'s surface or container is moved more than 10 feet by the DM\'s map edit, when the DM marks the glyph spent, or when it is dispelled.');
    return this.dm(`Step ${at}: a Spell Glyph\'s stored spell (its slot is spent at the cast; what it does is the DM\'s), the diamond dust, a glyph seen or opened by a password, one covered by another object, a surface moved or destroyed other than by the DM\'s map edit, a creature that flies near it, a creature moved onto it by force, a book or carried chest.`);
  },

  // engine/crossing.js `planPortal`, `layPortal`, `crossOver`: map objects of the `portal` definition and a lasting effect that holds the way through; once for the cast.
  portal({ st, at, say }) {
    if (st.portal !== true) this.bad(`Step ${at}: the portal step is not true.`);
    if (!this.fx || this.fx === 'bound' || this.obj) this.bad(`Step ${at}: a portal step is for a spell that lasts.`);
    say('Once for the cast (it takes a minute, and so cannot be cast in a fight), up to seven cells of the ground within 10 feet (a cell and the cells touching it: a circle of 5 feet radius) become a portal to the permanent circle whose sigil the caster names; the caster must know that sigil, and the circle must be at another place of the world. The cast moves the clock on by a minute.');
    this.line('A creature that walks into the portal is set down within 5 feet of the far circle, or in the nearest unoccupied space, with the companions and riders that go with it; nothing comes back through it. Outside a fight the portal closes at the caster\'s next action that is not a move into it, when the clock moves, when a fight begins, when it is dispelled, or when the DM ends it.');
    return this.dm(`Step ${at}: the 50 gp of inks (consumed), the 365 days of casting in one place that make a circle permanent, a creature that is pushed, teleported or flies onto the portal, a destination on another plane, and a place of the world the engine cannot build.`);
  },
  // engine/lamps.js: the cast names the places, the lasting effect keeps the lights.
  lights({ st, at, say }) {
    const l = st.lights;
    if (!isObj(l) || !isInt(l.count) || !isInt(l.dim) || !isInt(l.apart)) return this.bad(`Step ${at}: \`lights\` is { count, dim, apart }.`);
    this.num(`${at}.lights.count`, l.count, 'lights');
    this.num(`${at}.lights.dim`, l.dim, 'feet');
    this.num(`${at}.lights.apart`, l.apart, 'feet');
    say(`Once for the cast, up to ${l.count} lights hang over places the caster names (\`points\`), within the spell's range and with a clear line from the caster, each shedding Dim Light in a ${l.dim}-foot radius. With two or more, each is within ${l.apart} feet of another. A light farther than the range from the caster vanishes. With \`choice\` "form" there is one glowing Medium form instead, in one place.`);
  },
  // resolve.js `upfall`: each creature of the area, and each that comes in, is carried up; the lasting effect holds it there (a `held` part).
  upfall({ st, at, say }) {
    if (st.upfall !== true) this.bad(`Step ${at}: the upfall step is not true.`);
    say('Each creature in the area when the spell is cast, and each that enters it later, that is not anchored falls upward: a wall or a map object within reach lets it make the caster\'s Dexterity saving throw to grab it and stay where it is (with nothing in reach there is no save). One that falls rises to the top of the cylinder, or to the first ceiling above it, and takes falling damage if it strikes a ceiling; it then hovers there, held by the spell, and cannot move by its own power. A creature that is flying is carried too. When the spell ends every held creature falls down as in any fall; one that can fly does not.');
    return this.dm(`Step ${at}: loose objects and items, a fixed thing the map does not show (a tree, a ledge) that a creature might grab, an anchored object met on the way up, a creature that rides or is ridden, and a flyer that should hold its place.`);
  },
  // resolve.js `levitate`, `ON.levitateEnd`: the creature rises and is held by the lasting effect (a `held` part), as `upfall` holds one.
  levitate({ st, at, say }) {
    if (st.levitate !== true) this.bad(`Step ${at}: the levitate step is not true.`);
    say('The creature it works on rises straight up 20 feet, or to just under a ceiling if that is lower, and stays suspended there, held by the spell, for as long as it lasts: it takes no damage and does not fall. It cannot walk or fly up or down by its own power; the caster can change its height by up to 20 feet either way on the caster\'s turn (the later action). When the spell ends it floats gently down to the surface under it, unhurt.');
    return this.dm(`Step ${at}: a loose object (up to 500 pounds), the creature pushing or pulling against a wall or a ceiling to move as if climbing, and a creature that rides or is ridden.`);
  },
  // resolve.js `banishFrom`, `ON.banishEnd`: a lasting state held on the creature (`melded`, with `banish: true`), a part of the cast's effect.
  banish({ st, at, Who, say }) {
    if (st.banish !== true) this.bad(`Step ${at}: the banish step is not true.`);
    const home = Array.isArray(st.home) ? st.home : [];
    if (st.home !== undefined && !home.length) this.bad(`Step ${at}: the banish step's home lists no creature type.`);
    if (st.forever !== undefined && st.forever !== true) this.bad(`Step ${at}: the banish step's forever is not true.`);
    // engine/resolve.js `banishFrom` with `forever`: no lasting effect, no return; the removal is the one a creature that did not return from Banishment goes by (`melded.gone`, `settleBonds`).
    if (st.forever === true) {
      if (!home.length) this.bad(`Step ${at}: a banish step with forever lists no creature type.`);
      say(`If ${Who} is of the type ${list(home.map((x) => x[0].toUpperCase() + x.slice(1)), 'or')}, it is sent home for good: the engine removes it from the game, whatever Hit Points it has left (it is gone as a creature that vanishes is: out of the fight's order, its own effects ended, and a foe that was the last one ends the fight). Any other creature is not affected. The players are told only what they saw happen. The engine does not keep the plane it is sent to, or when, if ever, it may come back: the DM is told.`);
      return this.dm(`Step ${at}: the plane the creature is sent to, and whether it may come back (the rules leave that to the DM).`);
    }
    say(`${Who} is sent to a harmless demiplane for as long as the spell lasts (the effect it makes). While it is there it is off the map and fills no space (others may stand where it stood), is not seen by any creature, so it cannot be targeted, attacked, caught in an area or found, and sees nothing. It takes no action, move or reaction: it keeps its place in the fight's order, and its turn passes. The players are told only what they saw happen. When the spell ends, by whatever means (Concentration broken, dispelled, time out), it reappears in the space it left, or the nearest unoccupied space.${home.length ? ` A creature of type ${home.join(', ')} does not return if the spell lasts its full time: the engine removes it from the game, as any creature that vanishes goes, and tells the DM.` : ''}`);
    return home.length ? this.dm(`Step ${at}: the plane a creature of that type is sent to (the rules leave it to the DM: a random location on a plane of its type).`) : undefined;
  },
  // engine/world.js `sense` (traps: the DM alone is told) and `magicCheck` (magic, #1568: the caster's runner is told what the party may know of).
  sense({ st, at, say }) {
    if (isInt(st.feet)) this.num(`${at}.feet`, st.feet, 'feet'); else this.bad(`Step ${at}: the sense step has no whole number of feet.`);
    if (st.sense === 'traps') say(`The engine works out which traps (map objects made to cause danger) lie within ${st.feet} feet in the caster's line of sight and what kind of danger each is, without where, and tells the DM alone to pass on.`);
    else if (st.sense === 'magic') say(`The engine reads the magic it keeps track of within ${st.feet} feet and not behind total cover (magic items carried or lying in a pile, spells and lasting effects on creatures, a glyph or a lit object, a lasting area): at the cast, at the start of each of the caster's turns in a fight while the spell lasts, and at each Magic action (a search with mode "aura"). Whoever runs the caster is told only whether it senses magic, from what the party may know of, and with the Magic action the faint aura on each creature or object it can see that bears magic and the school of a spell's magic; the DM is told the whole reading, and of magic the party does not know of.`);
    else this.bad(`Step ${at}: the sense step names nothing the engine can sense.`);
    if (st.sense === 'magic') return this.dm(`Step ${at}: what the caster senses of magic in a monster's stat block or on a creature or thing the party does not know of, and what a wall is made of.`);
    return this.dm(`Step ${at}: telling the player, and anything the engine does not keep track of.`);
  },
  // engine/world.js `resize`: the size category of the creature the step works on changes for as long as the lasting effect runs.
  resize({ st, at, Who, say }) {
    if (st.resize !== 'larger' && st.resize !== 'smaller') return this.bad(`Step ${at}: \`resize\` is "larger" or "smaller".`);
    say(st.resize === 'larger'
      ? `${Who} is one size category larger (Medium becomes Large). Only as far as there is room: if there is none the creature stays as big as it was, and the table is told. A creature the caster's side does not know is there is not counted: the engine tells the DM alone if one is in the way.`
      : `${Who} is one size category smaller (Medium becomes Small). A Tiny creature cannot go smaller, and the table is told.`);
    if (!this.fx || this.fx === 'bound' || this.obj) {
      this.line(this.obj ? 'A thing on the map keeps no lasting effect, so the engine has nothing to hang this on: the DM applies it.' : 'The spell does not last, so the engine has nothing to hang this on: the DM changes the size and puts it back.');
      return this.dm(`The size change of step ${at}: ${this.obj ? 'a thing on the map keeps no lasting effect' : 'the spell does not last'}.`);
    }
    this.line('The size goes back when the spell ends (a creature that is bigger again with no room where it stands is left there, and the engine tells the DM). Only one change of size at a time: a creature already changed is left as it is, and the DM is told.');
  },
  // engine/resolve.js `polymorph`: the creature the step works on takes the Beast the caster chose, for as long as the lasting effect runs.
  polymorph({ st, at, Who, say }) {
    if (st.polymorph !== 'chosen') return this.bad(`Step ${at}: \`polymorph\` is "chosen".`);
    if (!this.def.choice || this.def.choice.of !== (Array.isArray(st.not) ? 'form' : 'beast')) return this.bad(`Step ${at}: \`polymorph\` needs a spell with \`choice: { of: "${Array.isArray(st.not) ? 'form' : 'beast'}" }\`.`);
    const wide = ['cr', 'types', 'not', 'size', 'keep', 'early'].some((k) => st[k] !== undefined);
    if (wide) {
      // A form wider than Polymorph's: what it may be, and what it keeps (engine/resolve.js `formWhy`; docs/specs/rules-expansion.md, "Build notes: manual spells B4").
      if (typeof st.cr === 'number') this.num(`${at}.cr`, st.cr, 'Challenge Rating');
      const kind = Array.isArray(st.types) ? `a creature of type ${st.types.join(' or ')}` : Array.isArray(st.not) ? `a creature that is not a ${st.not.join(' or ')}` : 'a Beast';
      const keeps = (Array.isArray(st.keep) ? st.keep : []).map((k) => (k === 'mental' ? 'Intelligence, Wisdom and Charisma' : k === 'spellcasting' ? 'its Spellcasting feature (the engine does not yet let it cast in the form)' : 'its proficiencies')).join(' and ');
      say(`${Who} takes the form of ${kind} the caster chose${typeof st.cr === 'number' ? `, of Challenge Rating ${st.cr === 0.125 ? '1/8' : st.cr === 0.25 ? '1/4' : st.cr === 0.5 ? '1/2' : st.cr} or lower` : ', of a Challenge Rating no higher than its own (or its level, if it has none)'}${typeof st.size === 'string' ? `, ${st.size} or smaller` : ''}. A form the rules forbid is refused. The stat block replaces its game statistics${keeps ? `, but it keeps ${keeps}` : ''}; it keeps its Hit Points and Hit Point Dice, and gains the form's Hit Points as Temporary Hit Points${st.early === false ? ', which do not end the form when they are gone' : ' (the form ends when they are gone)'}.`);
    } else say(`${Who} takes the form of the Beast the caster chose, if that Beast's Challenge Rating is no higher than its own (or its level, if it has none; one that is too high does nothing, and a player's cast is refused when the target is on the caster's side). The Beast's stat block replaces its game statistics, its Intelligence, Wisdom, Charisma, saves and skills too; it keeps its alignment, personality, creature type, Hit Points and Hit Point Dice. It gains Temporary Hit Points equal to the Beast's Hit Points, in place of any it had, and the form ends on it as soon as it has none left (what is left of the damage goes on to its real Hit Points). It cannot speak or cast spells, and its gear gives it nothing.`);
    if (!this.fx || this.fx === 'bound' || this.obj) {
      this.line('The spell does not last, so the engine has nothing to hang the form on: the DM applies it and puts it back.');
      return this.dm(`The form of step ${at}: the spell does not last.`);
    }
    this.line('The form goes when the spell ends (the caster\'s Concentration breaking, or the effect ended), and the creature has its own statistics and the Hit Points it has. A room that is too small for the Beast gives it the largest size that fits, as far as the caster\'s side knows: the engine tells the DM alone if a creature the party does not know of is in its space.');
  },
  stabilize({ Who, say }) { say(`${Who} becomes Stable if it has 0 Hit Points and is not dead (its Death Saving Throw counts start again). Any other creature is left as it is, and the table is told.`); },
  // engine/rolls.js `shine`: the light is carried by the creature the step works on, for as long as the lasting effect runs.
  light({ st, at, depth, Who, say }) {
    const l = isObj(st.light) ? st.light : {};
    if (isInt(l.bright)) this.num(`${at}.light.bright`, l.bright, 'feet'); else this.bad(`Step ${at}: the light has no whole number of feet of Bright Light.`);
    if (isInt(l.dim)) this.num(`${at}.light.dim`, l.dim, 'feet'); else this.bad(`Step ${at}: the light has no whole number of feet of Dim Light.`);
    // engine/effects.js (`to: "caster"`, #1688): the caster carries it, once for the cast, whoever the spell works on.
    const who = st.to === 'caster' ? 'The caster' : Who;
    if (st.to !== undefined && st.to !== 'caster') this.bad(`Step ${at}: a light step's \`to\` is "caster" or left out.`);
    say(`${who} carries a light: ${l.bright > 0 ? `Bright Light in a ${l.bright}-foot radius and ` : ''}Dim Light ${l.bright > 0 ? `for ${l.dim} feet more` : `in a ${l.dim}-foot radius`}.`);
    // A light with an ending of its own (`ends`, #1688: Starry Wisp) is held by the effect an instant spell makes for its endings (`bound`), so the spell need not last.
    const own = st.ends !== undefined && !this.obj && this.fx !== null;
    if (!own && (!this.fx || this.fx === 'bound' || this.obj)) {
      this.line(this.obj ? 'A thing on the map keeps no lasting effect, so the engine has nothing to hang this on: the DM applies it.' : 'The spell does not last, so the engine has nothing to hang this on: the DM hands out the light and puts it out.', depth + 1);
      return this.dm(`The light of step ${at}: ${this.obj ? 'a thing on the map keeps no lasting effect' : 'the spell does not last'}.`);
    }
    if (own) {
      const end = this.ending(st, at, 'modifier');
      if (end) this.line(end, depth + 1);
      this.line('A creature carries one light for the engine: a light the same spell and caster gave it earlier is put out and this one takes its place, and one it carries from elsewhere is not replaced (the engine tells the DM).', depth + 1);
    } else this.line(`It goes out when the spell ends${st.replaces === true ? ', or when the caster casts the spell again: that earlier light goes out and this one takes its place' : ''}. A creature carries one light for the engine: one it already carries is not replaced, and the engine tells the DM.`, depth + 1);
    // engine/objectsteps.js `lightObject` (#1536): the cast may name a map object, which then sheds the light in the caster's place.
    if (st.object !== undefined && st.object !== true) this.bad(`Step ${at}: \`object\` on a light step is not true.`);
    if (st.object === true && st.anyObject === true) this.line('The cast may name a map object within 5 feet that the caster sees instead, of any size. That object then sheds the light from its place, and the light moves with it. An object marked worn or carried, a pile, a glyph, a portal and one not found yet are left as they are, and the engine tells the DM.', depth + 1);
    else if (st.object === true) this.line('The cast may name a map object within 5 feet that the caster sees instead: a Large or smaller one that nobody wears or carries. That object then sheds the light from its place, and the light moves with it. An object marked worn or carried, a Huge or larger one, a pile, a glyph, a portal and one not found yet are left as they are, and the engine tells the DM.', depth + 1);
  },
  summon({ st, at, depth, say }) {
    if (this.obj) { say('This step would make a creature, but a thing on the map names no space for it: the engine tells the DM, who adds the creature.'); return this.dm(`Step ${at}: adding the creature it makes.`); }
    summonLines.call(this, st, at, depth, say);
  },
  manual({ st, at, say }) {
    this.hasManual = true; this.manualSteps++;
    const text = typeof st.manual === 'string' && st.manual.trim() ? plain(st.manual, READER_LIMITS.quote) : null;
    if (!text) this.bad(`Step ${at}: a manual step with no text.`);
    if (st.named !== undefined && st.named !== true) this.bad(`Step ${at}: \`named\` is true.`);
    // `named` (effects.js `exec`): said for each creature the step runs on, with its name, to the DM alone.
    say(`The engine does not do this; the DM does this${st.named === true ? ' (the DM alone is told, once for each creature this reaches, by name)' : ''}: "${text ?? '(no text)'}"`);
    this.dm(`"${text ?? '(no text)'}"`);
  },
};

// A modifier in words: what it changes and how.
function modPhrase(m, at) {
  const hook = HOOKS.includes(m.on) ? m.on : null, op = OPS.includes(m.op) ? m.op : null;
  if (!hook) this.bad(`${at}: the modifier's hook is not one the engine knows.`);
  if (!op) this.bad(`${at}: the modifier's op is not one the engine knows.`);
  if (!hook || !op) return 'a change the reader cannot read';
  if (hook === 'opportunity' && op === 'autoFail') return 'no Opportunity Attacks (it cannot make them)';
  // Death Ward (engine/resolve.js `warded0`, engine/rolls.js `kill`).
  if (hook === 'hp.zero' && !(op === 'min' && m.value === 1)) { this.bad(`${at}: a modifier on hp.zero is { on: "hp.zero", op: "min", value: 1, uses: 1 }.`); return 'a change at 0 Hit Points the reader cannot read'; }
  if (hook === 'hp.zero') this.num(`${at}.value`, 1, 'Hit Point');
  if (hook === 'hp.zero') return 'to keep 1 Hit Point the first time damage would take it to 0 Hit Points, however large the damage (and a `kill` step does nothing to it instead)';
  // Heroism (modifiers.js `immuneTo`, `sources`): immunity to one condition for as long as the effect lasts.
  if (hook === 'condition' && !(op === 'immune' && isObj(m.scope) && Object.keys(m.scope).length === 1 && CONDITIONS.includes(m.scope.condition))) { this.bad(`${at}: a modifier on condition is { on: "condition", op: "immune", scope: { condition } }.`); return 'an immunity the reader cannot read'; }
  // Aura of Life (durations.js `lowerMaxHp`, modifiers.js `maxHpHeld`): no reduction of the Hit Point maximum by an effect.
  if (hook === 'hp.max' && op === 'immune') { if (Object.keys(m).length !== 2) { this.bad(`${at}: a modifier that holds up a Hit Point maximum is { on: "hp.max", op: "immune" }.`); return 'an immunity the reader cannot read'; } return 'a Hit Point maximum that no effect can reduce: a drain (a step that lowers the maximum) does nothing to it, and the log says why. Giving a maximum back when an effect that raised it ends is not a reduction'; }
  // Mind Blank (#1556; engine/casting.js, modifiers.js `pryBarred`): spells with a `pry` key do nothing to it.
  if (hook === 'pry' && !(op === 'immune' && Object.keys(m).length === 2)) { this.bad(`${at}: a modifier on pry is { on: "pry", op: "immune" }.`); return 'a shield the reader cannot read'; }
  if (hook === 'pry') return 'a shield from spells that read its thoughts, sense or find it, gather information about it, watch it from afar or control its mind (a spell entered with `pry`): aimed at it, such a spell seems to fail and rolls no die; one aimed at its caster that the DM runs tells the DM alone to leave it out';
  // Freedom of Movement (world.js `moveOptions`, modifiers.js `speedOf`).
  if (hook === 'terrain' && !(op === 'immune' && Object.keys(m).length === 2)) { this.bad(`${at}: a modifier on terrain is { on: "terrain", op: "immune" }.`); return 'an immunity the reader cannot read'; }
  // See Invisibility (sight.js `sees`).
  // Faerie Fire, Starry Wisp, Shining Smite (modifiers.js `denied`, sight.js `sees`, engine/world.js `rollInit`): the condition stays, its benefits do not.
  if (hook === 'invisible' && op === 'deny') { if (Object.keys(m).length !== 2) { this.bad(`${at}: a modifier on invisible that denies is { on: "invisible", op: "deny" }.`); return 'a denial the reader cannot read'; } return 'no benefit from the Invisible condition while this lasts: the creature keeps the condition, but is seen as if it were not Invisible, and Advantage on its attacks, Disadvantage on attacks against it, Advantage on its Initiative and hiding from it (Invisible against its enemies) give it nothing'; }
  if (hook === 'invisible' && !(op === 'immune' && Object.keys(m).length === 2)) { this.bad(`${at}: a modifier on invisible is { on: "invisible", op: "immune" }.`); return 'an immunity the reader cannot read'; }
  if (hook === 'invisible') return 'sight that sees creatures and objects with the Invisible condition as if they were visible';
  // True Seeing (modifiers.js `sensesOf`): a sense lent for as long as the effect lasts.
  if (hook === 'senses' && !(op === 'set' && isObj(m.scope) && typeof m.scope.sense === 'string' && Number.isInteger(m.value))) { this.bad(`${at}: a modifier on senses is { on: "senses", op: "set", value: <feet>, scope: { sense } }.`); return 'a sense the reader cannot read'; }
  if (hook === 'senses') { this.num(`${at}.value`, m.value, 'foot'); return `${m.scope.sense} out to ${m.value} feet (the longer of this and its own)`; }
  // Water Walk (engine/world.js `moveOptions`, modifiers.js `walksOn`).
  if (hook === 'surface' && !(op === 'immune' && isObj(m.scope) && m.scope.surface === 'water' && Object.keys(m.scope).length === 1 && Object.keys(m).length === 3)) { this.bad(`${at}: a modifier on surface is { on: "surface", op: "immune", scope: { surface: "water" } }.`); return 'a surface the reader cannot read'; }
  if (hook === 'surface') return 'the ability to walk across water as if it were solid ground, and to stop on it';
  // Water Breathing (engine/rolls.js `breathe`, modifiers.js `breathOf`).
  if (hook === 'breath' && !(op === 'immune' && Object.keys(m).length === 2)) { this.bad(`${at}: a modifier on breath is { on: "breath", op: "immune" }.`); return 'an immunity the reader cannot read'; }
  if (hook === 'breath') return 'the ability to breathe water as well as its own way of breathing: under water it does not run out of breath';
  // Jump (engine/movement.js `leap`, modifiers.js `leapOf`).
  if (hook === 'leap' && !(op === 'set' && Number.isInteger(m.value) && Object.keys(m).length === 3)) { this.bad(`${at}: a modifier on leap is { on: "leap", op: "set", value: <feet> }.`); return 'a leap the reader cannot read'; }
  if (hook === 'leap') { this.num(`${at}.value`, m.value, 'foot'); return `once on each of its turns, a leap of up to ${m.value} feet for 10 feet of movement, with or without a running start`; }
  // Beacon of Hope (#1367; engine/rolls.js `heal`, modifiers.js `healsMax`).
  if (hook === 'healing' && !((op === 'max' || op === 'deny') && Object.keys(m).length === 2)) { this.bad(`${at}: a modifier on healing is { on: "healing", op: "max" } or { on: "healing", op: "deny" }.`); return 'a change to healing the reader cannot read'; }
  if (hook === 'healing' && op === 'deny') return 'no healing: it cannot regain Hit Points while this lasts, whatever the healing is (Temporary Hit Points are not healing)';
  if (hook === 'healing') return 'healing at its highest: whenever it regains Hit Points from rolled healing (a spell, a potion, a feature, a Hit Point Die), each die counts as its highest number, and the bonus is added as usual; Temporary Hit Points are not healing and are rolled as usual';
  if (hook === 'carry' && op === 'add' && isInt(m.value)) {
    this.num(`${at}.value`, m.value, 'size');
    return `it counts as ${m.value} size${m.value === 1 ? '' : 's'} larger for what it can carry (counted only where the table uses Encumbrance)`;
  }
  if (hook === 'terrain') return 'movement unaffected by Difficult Terrain: a step into it costs what it would on open ground';
  if (hook === 'speed' && op === 'immune') { if (m.magic !== true) { this.bad(`${at}: an immune modifier on speed is { on: "speed", op: "immune", magic: true }.`); return 'an immunity the reader cannot read'; } return 'a Speed that the lasting effect of a spell cannot reduce (a reduction from anything else, a condition included, still counts)'; }
  if (hook === 'condition') return `immunity to the ${cond(m.scope.condition)} condition: it cannot be given the condition, and one it has has no effect while this lasts (it is not taken off)`;
  if (op === 'crit') return `${OP_WORDS.crit('', HOOK_WORDS[hook])}`;
  // Mage Armor: a base Armor Class of so much plus an ability modifier (engine/rolls.js `acOf`, `modifier`).
  if (op === 'baseAc') {
    const v = m.value;
    if (hook !== 'ac' || !isObj(v) || !isInt(v.base) || !ABILITIES.includes(v.ability)) { this.bad(`${at}: \`baseAc\` is on ac and gives { base, ability }.`); return 'a base Armor Class the reader cannot read'; }
    this.num(`${at}.value.base`, v.base, 'base Armor Class');
    return OP_WORDS.baseAc(`${v.base} plus its ${ABILITY_WORDS[v.ability]} modifier`, HOOK_WORDS.ac);
  }
  // Addition C of docs/specs/homebrew-subclasses.md: proficiency with one skill or tool, for as long as the effect lasts.
  if (op === 'proficient') {
    const sc = isObj(m.scope) ? m.scope : {}, skill = typeof sc.skill === 'string' && (sc.skill === 'chosen' || Object.hasOwn(SKILLS, sc.skill)) ? sc.skill : null, tool = typeof sc.tool === 'string' && /^(chosen|[a-z0-9]+(-[a-z0-9]+)*)$/.test(sc.tool) ? sc.tool : null;
    if (hook !== 'check' || (skill === null) === (tool === null) || Object.keys(sc).length !== 1) { this.bad(`${at}: \`proficient\` is on check and names one skill or one tool.`); return 'proficiency the reader cannot read'; }
    return skill !== null ? `proficiency in ${skill === 'chosen' ? 'the chosen skill' : `the ${skill.replace(/-/g, ' ')} skill`}` : `proficiency with ${tool === 'chosen' ? 'the chosen tool' : `the tool ${tool.replace(/-/g, ' ')}`}`;
  }
  let noun = hook === 'd20' && m.onFail !== true ? 'every D20 Test it makes (an attack roll, an ability check, a saving throw, Initiative)' : HOOK_WORDS[hook];
  // What a check or save is scoped to.
  if (isObj(m.scope)) {
    const sc = m.scope;
    if (sc.tool !== undefined) noun = sc.tool === 'chosen' ? 'checks made with the chosen tool' : typeof sc.tool === 'string' && /^[a-z0-9]+(-[a-z0-9]+)*$/.test(sc.tool) ? `checks made with the tool ${sc.tool.replace(/-/g, ' ')}` : 'checks made with an unreadable tool';
    if (sc.skill !== undefined) noun = `${sc.skill === 'chosen' ? 'checks with the chosen skill' : typeof sc.skill === 'string' && Object.hasOwn(SKILLS, sc.skill) ? `${cap1(sc.skill.replace(/-/g, ' '))} checks` : 'checks with an unreadable skill'}`;
    else if (sc.ability !== undefined) noun = `${sc.ability === 'chosen' ? 'the chosen ability\'s' : ABILITY_WORDS[sc.ability] ?? 'an unreadable ability\'s'} ${hook === 'check' ? 'checks' : 'saving throws'}`;
    if (sc.condition !== undefined) noun = `${noun} to avoid or end the ${cond(sc.condition)} condition`;
    if (sc.sleep !== undefined) { if (sc.sleep === true && hook.startsWith('save')) noun = `${noun}, when the save is against magic that puts a creature to sleep`; else this.bad(`${at}: \`scope.sleep\` is true, alone, on a save.`); }
    // #1358 (Hunter's Mark): a check made to find a creature, which is the Search action's (engine/features.js `search`, rolls.js `abilityCheck`).
    if (sc.find !== undefined) {
      if (!(sc.find === true && hook === 'check' && op === 'advantage' && sc.skill === 'perception' && m.against === 'target')) this.bad(`${at}: \`scope.find\` is true, on { on: "check", op: "advantage", scope: { skill: "perception", find: true }, against: "target" }.`);
      noun = 'the Wisdom (Perception) check of its Search action, where that check is made to find one creature (the Search is still one roll against everything hidden: its first d20 counts for the rest, and for that creature the higher of its two d20s, or the first alone if the check has Disadvantage or the creature is seen only dimly); a Survival check to track it, and any check the DM calls for by hand, are the DM\'s';
    }
  } else if (m.scope !== undefined) this.bad(`${at}: \`scope\` is not an object.`);
  if (['resist', 'vulnerable', 'immune'].includes(op) || (hook.startsWith('damage') && Array.isArray(m.types))) {
    const types = Array.isArray(m.types) ? m.types.map((t) => (t === 'chosen' ? 'the chosen type' : DAMAGE_TYPES.includes(t) ? t : 'an unreadable type')) : null;
    if (types && ['resist', 'vulnerable', 'immune'].includes(op)) noun = types.every((t) => t === 'the chosen type') ? 'damage of the chosen type' : `${list(types, 'or')} damage`;
    else if (!types && ['resist', 'vulnerable', 'immune'].includes(op)) noun = 'all damage';
  }
  let v = '';
  if (['add', 'set', 'min', 'max', 'floor'].includes(op)) {
    const val = m.value;
    if (typeof val === 'number') { this.num(`${at}.value`, val, 'modifier'); v = op === 'add' ? signed(val) : `${val}${SPEEDS.includes(hook) ? ' feet' : ''}`; if (op === 'add' && SPEEDS.includes(hook)) v += ' feet'; }
    else if (isObj(val) && typeof val.perLevel === 'number') { this.num(`${at}.value.perLevel`, val.perLevel, 'per level'); v = `${signed(val.perLevel)} for each level of it`; }
    else if (op === 'add' && typeof val === 'string' && MOD_DICE.test(val)) { this.num(`${at}.value`, val, 'dice'); v = signed(val); }
    // A feature's value may be an amount that grows with the class or the character (derive.js `amount`, put in when the feature is made).
    else if (isObj(val) && val.prof === 0.5) v = 'half the Proficiency Bonus, rounded down';
    else if (isObj(val) && isInt(val.prof)) { this.num(`${at}.value.prof`, val.prof, 'times the Proficiency Bonus'); v = val.prof === 1 ? 'the Proficiency Bonus' : `${val.prof} times the Proficiency Bonus`; }
    else if (isObj(val) && typeof val.mod === 'string' && ABILITIES.includes(val.mod)) { if (isInt(val.min)) this.num(`${at}.value.min`, val.min, 'least'); v = `the ${ABILITY_WORDS[val.mod]} modifier${isInt(val.min) ? ` (at least ${val.min})` : ''}`; }
    else if (isObj(val) && isObj(val.byLevel)) { for (const [l, x] of Object.entries(val.byLevel)) if (typeof x === 'number' || isDice(x)) this.num(`${at}.value.byLevel.${l}`, x, 'by class level'); v = `an amount that grows with the class level (${list(Object.entries(val.byLevel).slice(0, 20).map(([l, x]) => `${x} from level ${l}`))})`; }
    else if (isObj(val) && typeof val.column === 'string') v = 'an amount from the class table';
    // `{ speed: 1 }` (docs/specs/species.md, S8; derive.js `ownSpeed`): the creature's own Speed, put in when its record is made.
    else if (isObj(val) && val.speed === 1 && SPEEDS.includes(hook) && hook !== 'speed' && op === 'set') { this.num(`${at}.value.speed`, 1, 'times its Speed'); v = 'the holder\'s own Speed (a species\' feature has it as its sheet gives it when the character is made; a spell\'s is read as it is asked, from the Speed the creature has before anything changes it)'; }
    // Addition F: the number the damage step just before it rolled (effects.js: the same roll, not another).
    else if (isObj(val) && val.rolled === true && op === 'add') return `an addition to ${noun} equal to the number the damage step just before it rolled (the same roll, not a new one)`;
    else { this.bad(`${at}: the modifier's value is not a number${op === 'add' ? ' or dice' : ''}.`); v = '(an unreadable amount)'; }
  }
  if (op === 'mul') {      // Haste: a Speed doubled
    if (hook !== 'speed' || m.value !== 2) { this.bad(`${at}: \`mul\` is on speed and doubles it (value 2).`); return 'a Speed the reader cannot read'; }
    this.num(`${at}.value`, 2, 'times the Speed');
    return 'every Speed doubled (after anything added to it)';
  }
  if (op === 'retort') {      // #1132: Fire Shield, damage to the attacker of a hit
    const ty = Array.isArray(m.types) && m.types.length === 1 ? m.types[0] : null;
    if (hook !== 'attack.received' || typeof m.value !== 'string' || !MOD_DICE.test(m.value) || !(ty === 'chosen' || DAMAGE_TYPES.includes(ty)) || (m.opposite !== undefined && m.opposite !== true)) { this.bad(`${at}: retort is on attack.received, with dice and one damage type (or "chosen"), and \`opposite\` true or left out.`); return 'a retaliation the reader cannot read'; }
    this.num(`${at}.value`, m.value, 'dice');
    const kind = ty === 'chosen' ? 'the chosen type' : ty;
    return `${m.value} damage dealt to a creature whose attack roll hits it, of ${m.opposite === true ? `the type that answers ${kind} (Cold is answered with Fire, Fire with Cold)` : kind}, with no Reaction, save or attack roll`;
  }
  if (op === 'duplicates') {      // #1336: Mirror Image, duplicates that take a hit in the creature's place
    if (hook !== 'attack.received' || !isInt(m.value) || m.value < 1 || m.value > 9) { this.bad(`${at}: duplicates is on attack.received, with \`value\` 1 to 9 (how many).`); return 'duplicates the reader cannot read'; }
    this.num(`${at}.value`, m.value, 'duplicates');
    return `${m.value} illusory duplicates: each time a creature hits it with an attack roll, a d6 is rolled for each duplicate left, and on any 3 or higher one duplicate is hit instead (the attack does nothing else) and destroyed; the effect ends when none is left. A Blinded attacker, or one with Blindsight or Truesight, is not fooled`;
  }
  if (op === 'mirror') {      // #1148: Warding Bond, the damage shared with the caster
    if (hook !== 'damage.taken' || !isInt(m.within) || m.within < 5 || m.within > 120) { this.bad(`${at}: mirror is on damage.taken, with \`within\` feet (5 to 120).`); return 'a shared damage the reader cannot read'; }
    this.num(`${at}.within`, m.within, 'feet');
    return `a share in the damage it takes: each time it takes damage (after its own Resistance and the rest), the spell's caster takes the same amount, of the same type and through its own defences; the spell ends when the two are more than ${m.within} feet apart or the caster is at 0 Hit Points`;
  }
  if (op === 'critDie') {      // #1042: more of the weapon's own die on a Critical Hit
    const n = m.value;
    if (!isInt(n) || n < 1 || n > 3) { this.bad(`${at}: critDie is 1 to 3 more dice.`); return 'an unreadable number of extra weapon dice'; }
    this.num(`${at}.value`, n, 'extra weapon dice');
    return `on a Critical Hit with a weapon, ${n === 1 ? 'one more of the weapon\'s damage dice' : `${n} more of the weapon's damage dice`} rolled once (not doubled) and added to the damage it deals`;
  }
  if (op === 'add' && hook.startsWith('damage') && Array.isArray(m.types) && hook === 'damage.dealt') return `${v} ${list(m.types.map((t) => (t === 'chosen' ? 'damage of the chosen type' : `${t} damage`)), 'or')} added to the damage it deals`;
  // Magic Resistance (engine/rolls.js `savingThrow`): only a save against a spell or another magical effect.
  if (m.magic === true && op === 'advantage' && (hook === 'save' || hook.startsWith('save.'))) { if (Object.keys(m).length !== 3) this.bad(`${at}: a magic modifier on a saving throw is { on: "save", op: "advantage", magic: true }.`); return `${OP_WORDS[op](v, noun)} against spells and other magical effects`; }
  return OP_WORDS[op](v, noun);
}
// The rest of a modifier's fields, in one sentence.
function modExtras(m, at, toCaster) {
  const bits = [];
  if (m.against === 'source') bits.push('it holds only against attack rolls aimed at the spell\'s caster');
  if (m.against === 'target') bits.push(toCaster ? 'it holds only against the spell\'s target' : 'it holds only against the spell\'s target');
  if (m.uses === 1) { this.num(`${at}.uses`, 1, 'use'); bits.push(this.inTrait ? 'a trait has no use to spend, so it applies every time' : m.on === 'hp.zero' ? 'that one time uses it up: this part of the effect ends, and the whole effect with it if nothing else is left of it' : 'the first roll it applies to uses it up'); }
  if (m.once === 'turn') bits.push('it applies at most once a turn');
  if (m.op === 'proficient') bits.push('while the effect lasts, a check with that skill or tool adds the Proficiency Bonus, once, if the creature is not proficient in it already (Expertise included, which is not doubled again), and counts as a check that uses a proficiency; the creature\'s sheet is not changed');
  if (m.fades === 'longRest') bits.push('the number moves 1 toward 0 each time the creature finishes a Long Rest, and the modifier is gone at 0');
  if (m.onFail === true) bits.push('the dice are added only to a roll that failed, where they could turn it');
  if (m.after === true) bits.push('the dice may be added once the roll is seen, whether or not it failed');
  if (typeof m.cost === 'string') bits.push(`it spends a use of ${shown(m.cost)} when it turns a roll`);
  if (m.except === 'source') bits.push('it does not hold for rolls the caster makes');
  if (m.from !== undefined) {
    const types = Array.isArray(m.from) ? m.from.filter((t) => CREATURE_TYPES.includes(t)) : [];
    if (!Array.isArray(m.from) || !types.length || types.length !== m.from.length) this.bad(`${at}: \`from\` lists creature types.`);
    const hook = typeof m.on === 'string' ? m.on : '';
    bits.push(hook === 'attack.received' ? `it holds only against attack rolls made by ${list(types.map((t) => `${t}s`), 'or')}`
      : hook === 'condition' ? `it holds only against a condition given by a ${list(types, 'or')} (a condition given by anyone else, or by no one the engine can name, is not stopped)`
      : `it holds only when the condition it is about was given to the creature by a ${list(types, 'or')} (the engine names the giver of a condition it put on)`);
  }
  if (m.magic !== undefined && m.on === 'condition') bits.push('it holds only against a condition that a spell gives (a condition from anything else, or from the DM, is not stopped)');
  if (m.unsensed === true) bits.push('an attacker that perceives the creature with Blindsight or Truesight is not affected');
  if (m.hover === true) bits.push('the creature can hover: while the effect lasts it stays aloft even when Prone or Incapacitated (it is not written to the creature, so it goes with the effect)');
  if (m.stack === false) bits.push('several of the same name do not add up');
  if (m.inZone === true) bits.push('it holds only while the creature is inside the spell\'s Emanation, which moves with the caster (the engine asks where both stand each time it is needed, so walking out, or the caster walking away, ends it, and coming back brings it back); the caster is always inside it');
  if (m.atLeast === 1) this.num(`${at}.atLeast`, 1, 'least damage');
  if (m.atLeast === 1) bits.push('it never takes a part of the damage below 1 (a part that was 0 stays 0)');
  if (typeof m.spell === 'string') bits.push(`it holds only for the damage of ${nameOf('spells', m.spell)}`);
  if (m.when !== undefined) {
    const hook = typeof m.on === 'string' ? m.on : '';
    // `target.within:N` (#916) is read on a `damage.dealt` modifier only, as the lint has it; it is judged there whenever the attacker and the target are known.
    const near = (t) => hook === 'damage.dealt' && withinTagWords(t) !== null;
    const tags = Array.isArray(m.when) ? m.when.filter((t) => typeof t === 'string' && (Object.hasOwn(TAG_WORDS, t) || near(t))) : [];
    if (!Array.isArray(m.when) || tags.length !== m.when.length) this.bad(`${at}: \`when\` names a situation the engine does not know.`);
    if (Array.isArray(m.when)) m.when.forEach((t, i) => { if (near(t)) this.num(`${at}.when.${i}`, +WITHIN_TAG.exec(t)[1], 'feet'); });
    const own = HOLDER_HOOKS.includes(hook);                       // the creature itself is the "target" there: its own state is what is asked
    const word = (t) => (own && SELF_TAG_WORDS[t]) || withinTagWords(t) || TAG_WORDS[t];
    bits.push(`it holds only when ${list(tags.map(word))}`);
    if (hook === 'hp.max') {
      // rolls.js `modifier`: the Hit Point maximum changes when the modifier is put on, and nothing asks its `when`.
      if (!this.inTrait && tags.length && m.op === 'add') bits.push('the engine does not ask that when it changes the Hit Point maximum: it changes it whatever the situation is');
    } else if (hook === 'carry') {
      if (!this.inTrait && tags.length) { this.never++; bits.push('the engine never applies this, since it judges no situation for carrying capacity'); }
    } else if (Object.hasOwn(JUDGED_ON, hook)) {
      const judged = m.onFail === true ? JUDGED_ON[hook].filter((t) => ON_FAIL_JUDGED.includes(t)) : JUDGED_ON[hook];
      // `attack.str`: known only when the attack says which ability it uses (a character's) or is a spell's. A creature's own attack never does.
      const sometimes = (JUDGED_SOMETIMES[hook] ?? []).filter((t) => tags.includes(t));
      const dead = tags.filter((t) => (NEVER_TRUE[hook] ?? []).includes(t));
      const never = tags.filter((t) => !near(t) && !judged.includes(t) && !(sometimes.includes(t) && !this.mon));      // a tag judged for a character's own attack (melee at damage.dealt) holds in a trait of a character (#1042) and in a spell's lasting effect on one (#1054, T128 (1)); not in a creature's action
      if (dead.length) {
        this.never++;
        bits.push(`the engine never applies this: a creature making a Death Saving Throw is at 0 Hit Points, so ${list(dead.map(word))} cannot hold`);
      }
      if (never.length) {
        this.never++;
        bits.push(`the engine never applies this: at ${HOOK_WORDS[hook]} it cannot tell whether ${list(never.map(word))}, and it skips a modifier it cannot be sure of, without telling anyone`);
      } else if (sometimes.length && !this.mon) {
        bits.push(hook === 'damage.dealt'
          ? `the engine can tell whether ${list(sometimes.map(word))} only for the damage of an attack a character makes from its own sheet; for the damage of a spell or of a creature's action it cannot, and there it skips the modifier without telling anyone`
          : `the engine can tell whether ${list(sometimes.map(word))} only for a character's attack (which names its ability) and a spell's attack roll; for a creature's own action it cannot, and there it skips the modifier without telling anyone`);
      }
    }
  }
  if (m.on === 'hp.max' && m.op === 'add' && !this.inTrait) bits.push('current Hit Points move with the maximum, and back when it ends');
  return bits.length ? bits.map((b) => `${cap1(b)}.`).join(' ') : null;
}
// A summon step (docs/specs/companions.md): who is made, how many, and the bond.
function summonLines(st, at, depth, say) {
  const what = st.forms !== undefined
    ? (Array.isArray(st.forms) ? `one form the caster picks from ${list(st.forms.slice(0, 40).map((x) => nameOf('monsters', x)), 'or')}`
      : isObj(st.forms) ? `a ${CREATURE_TYPES.includes(st.forms.type) ? cap1(st.forms.type) : 'creature of an unknown type'} of challenge rating exactly ${typeof st.forms.cr === 'number' ? st.forms.cr : '?'}, which the caster picks` : 'an unreadable form')
    : Object.hasOwn(CONTENT.summons, st.summon) ? nameOf('summons', st.summon) : nameOf('monsters', st.summon);
  if (isObj(st.forms) && typeof st.forms.cr === 'number') this.num(`${at}.forms.cr`, st.forms.cr, 'challenge rating');
  const amount = (c, field) => {
    if (c === undefined) return null;
    if (isInt(c)) { this.num(`${at}.${field}`, c, 'creatures'); return `${c}`; }
    if (isObj(c) && isInt(c.slot)) {
      this.num(`${at}.${field}.slot`, c.slot, 'creatures per slot level');
      if (isInt(c.base)) this.num(`${at}.${field}.base`, c.base, 'creatures');
      if (isInt(c.above)) this.num(`${at}.${field}.above`, c.above, 'slot level');
      return `${c.base ? `${c.base} plus ` : ''}${c.slot} for each slot level${c.above ? ` above ${c.above}` : ''}`;
    }
    this.bad(`Step ${at}: \`${field}\` is not a number of creatures.`);
    return 'an unreadable number of';
  };
  const n = amount(st.count, 'count');
  if (st.on === 'corpse') {
    say(`The caster raises corpses it names (dead Small or Medium Humanoids), as many as ${n ?? '1'}, each as ${what}, under the caster's control.`);
    const r = amount(st.reassert, 'reassert');
    this.line(`Instead, the caster may take back control of ${r ?? n ?? '1'} of its own creatures from this spell.`, depth + 1);
  } else say(`The caster makes ${n && n !== '1' ? `creatures (as many as ${n})` : 'a creature'} in unoccupied space it names within the spell's range: ${what}.`);
  if (Array.isArray(st.types)) this.line(`The caster picks its creature type from ${list(st.types.filter((x) => CREATURE_TYPES.includes(x)).map(cap1), 'or')}.`, depth + 1);
  if (Array.isArray(st.variants)) this.line(`The caster picks one of ${list(st.variants.slice(0, 20).map(shown), 'or')}.`, depth + 1);
  if (SUMMON_ONE.includes(st.one)) this.line(SUMMON_ONE_WORDS[st.one], depth + 1);
  if (isObj(st.over) && isObj(st.over.speed)) {
    const sp = Object.entries(st.over.speed).filter(([, v]) => isInt(v));
    for (const [mode, v] of sp) this.num(`${at}.over.speed.${mode}`, v, 'feet');
    this.line(`Its Speed is replaced: ${list(sp.map(([mode, v]) => `${mode} ${v} feet`))}.`, depth + 1);
  }
  const b = st.bond;
  if (!isObj(b)) { this.bad(`Step ${at}: a summon step without a bond.`); return; }
  this.odd(b, ['kind', 'turn', 'orders', 'range', 'at0', 'ends', 'leash', 'noAttack', 'mount', 'first', 'cost', 'thing', 'teleport'], `Step ${at}: the bond`);
  const bits = [];
  bits.push(`It is the caster's ${SUMMON_KIND_WORDS[b.kind] ?? 'companion of an unreadable kind'}.`);
  if (SUMMON_TURNS.includes(b.turn)) bits.push(SUMMON_TURN_WORDS[b.turn]); else this.bad(`Step ${at}: the bond's turn is not one the engine runs.`);
  if (b.orders === 'command') {
    if (isInt(b.range)) this.num(`${at}.bond.range`, b.range, 'feet');
    bits.push(`It acts on commands the caster gives within ${isInt(b.range) ? b.range : '?'} feet; when not commanded, it follows its standing order.`);
  } else bits.push('The caster\'s player runs it.');
  bits.push(b.at0 === 'dies' ? 'At 0 Hit Points it dies.' : b.at0 === 'vanish' ? 'At 0 Hit Points it vanishes.' : 'What 0 Hit Points does to it is unreadable.');
  if (Array.isArray(b.ends)) { const ws = b.ends.filter((x) => SUMMON_ENDS.includes(x)).map((x) => SUMMON_END_WORDS[x]); if (ws.length) bits.push(`The bond ends ${list(ws, 'or')}.`); }
  if (isInt(b.leash)) { this.num(`${at}.bond.leash`, b.leash, 'feet'); bits.push(`It vanishes if it ends up more than ${b.leash} feet from the caster.`); }
  if (b.noAttack === true) bits.push('It cannot attack.');
  if (b.cost === 'magic') bits.push('Each command costs the caster a Magic action.');
  if (b.thing === true) bits.push('It is not a creature: nothing can aim at it, catch it in an area or be blocked by it.');
  if (b.first === 'commanded' && b.turn === 'none') bits.push('The cast itself is its first command: it moves and handles an object at once.');
  else if (b.first === 'commanded') bits.push('Made in a fight, its first turn is already commanded: the caster\'s player plays it straight after the cast, with no Bonus Action to command it.');
  if (b.teleport !== undefined) { if (isInt(b.teleport)) this.num(`${at}.bond.teleport`, b.teleport, 'feet'); bits.push(`On a later turn a command may teleport it to an unoccupied space the caster can see within ${isInt(b.teleport) ? b.teleport : '?'} feet of the space it left (the command names the space).`); }
  if (b.mount === 'controlled') bits.push('The caster can ride it as a controlled mount.');
  if (this.fx === 'spell') bits.push('It lasts as long as the spell.');
  this.line(bits.join(' '), depth + 1);
  void SUMMON_KINDS;
}

// ====================================================================================================
// Monsters (task B13). Read from what `makeEntity` and the action code make of an entry: `legacyMonster` (content/index.js)
// is what a creature is made from, `MONSTER_ACTIONS` its actions, `modifiers.js` (`sources`) its traits' modifiers,
// `reactions.js` its trait reactions, `engine/attacks.js` (`act`, `takeAction`, Multiattack) how an action is used.
// ====================================================================================================
export const SIZE_WORDS = { tiny: 'Tiny', small: 'Small', medium: 'Medium', large: 'Large', huge: 'Huge', gargantuan: 'Gargantuan' };
export const MOVE_WORDS = { walk: 'walk', climb: 'climb', swim: 'swim', fly: 'fly', burrow: 'burrow' };
// Which of the ways to move the engine moves a creature by (engine/world.js reads walk, fly, climb and, since swimming, #836, swim; nothing reads burrow).
export const MOVE_ENGINE = { walk: true, climb: true, swim: true, fly: true, burrow: false };
// What the engine does with each special sense (sight.js reads three; ai.js reads tremorsense).
export const SENSE_WORDS = {
  darkvision: 'it sees in the dark as in dim light, out to that range',
  blindsight: 'it sees what is in that range without light or sight',
  tremorsense: 'only the monster AI uses it: it knows where a hidden creature on the ground within that range is',
  truesight: 'it sees what is in that range through the dark and through what hides it',
};
// A trait id the engine knows by name (content/index.js, LEGACY_FEATURES): it gives the creature a flag.
export const TRAIT_ID_WORDS = {
  'nimble-escape': 'The engine knows this id: it lets the creature Disengage or Hide as a Bonus Action (and the monster AI Hides with it in the first round).',
  'pack-tactics': 'The engine knows this id, but sets a flag nothing reads: only the modifiers above do anything.',
};
// Every key of a monster, in the order the reading takes them. 'skip': not part of the reading (the title, or kept apart); 'header': in the title line.
export const MONSTER_FIELDS = {
  id: 'skip', name: 'skip', source: 'skip', size: 'header', type: 'header', cr: 'header', xp: 'header', ac: 'fAc', hp: 'fHp', pb: 'fPb', speed: 'fSpeed', hover: 'fHover',
  abilities: 'fAbilities', initiative: 'fInitiative', saves: 'fSaves', skills: 'fSkills', senses: 'fSenses', resist: 'fResist', vulnerable: 'fVulnerable', immune: 'fImmune',
  conditionImmune: 'fConditionImmune', languages: 'fLanguages', mount: 'fMount', traits: 'fTraits', actions: 'fActions', legendary: 'fLegendary', tier: 'fTier', checked: 'fChecked', text: 'skip',
};
export const TRAIT_FIELDS = { id: 'skip', name: 'skip', text: 'skip', modifiers: 'modifiers', reaction: 'reaction', dragFree: 'dragFree', flyby: 'flyby', cast: 'cast' };
export const ACTION_FIELDS = { id: 'skip', name: 'skip', text: 'skip', time: 'head', target: 'aim', effects: 'steps', uses: 'limits', recharge: 'limits', multiattack: 'multi' };
export const CREATURE_FIELDS = ['count', 'repeat', 'within', 'reach', 'range', 'types', 'dead', 'held', 'see'];
export const AREA_FIELDS = ['shape', 'size', 'range', 'width', 'height', 'exceptCaster', 'types', 'choose', 'count', 'placed', 'space', 'path', 'ring'];
export const MONSTER_TIER_WORDS = {
  auto: 'Tier: auto. The engine runs every trait and action of this creature as listed above.',
  assist: 'Tier: assist. The engine runs what is listed above as run by the engine; the DM runs the rest.',
  manual: 'Tier: manual. The entry says the DM runs most of this creature; the engine runs only what is listed above as run by the engine.',
};
// Traits the engine does not read the hook of when a creature has it from a trait (modifiers.js `sources` yields a trait's modifiers to
// `modifiers()`, which no code calls for these: a Hit Point maximum is changed only by a step, and nothing reads carrying capacity).
export const TRAIT_DEAD_HOOKS = ['hp.max', 'carry'];
// Except a `carry` `add`: sizes it counts as larger for what it can carry, read where the table uses Encumbrance (modifiers.js `burdenOf`).
const sizesCarried = (m) => m.on === 'carry' && m.op === 'add' && Number.isInteger(m.value);
const HEADER = ['size', 'type', 'cr', 'xp'];
// A trait that is legendary, lair or mythic text. Until the window of legendary actions lands (docs/specs/legendary.md, L1b) the seven SRD monsters that
// carry a `legendary` block keep their two traits as well, and the reading still hands those to the DM; L1b narrows this to a trait that is not backed by a block.
const LEGENDARY = /legendary[ -]actions?|lair|mythic/i;
const LEGENDARY_SPEED_WORDS = { half: 'half ', full: '' };
const crText = (cr) => ({ 0.125: '1/8', 0.25: '1/4', 0.5: '1/2' }[cr] ?? String(cr));
const abilMod = (n) => Math.floor((n - 10) / 2);
const diceAvg = (d) => {
  const m = /^(?:(\d+)d(\d+))?([+-]\d+)?$/.exec(d);
  return m ? (m[1] ? (+m[1] * (+m[2] + 1)) / 2 : 0) + (m[3] ? +m[3] : 0) : 0;
};
const fmt = (x) => (Number.isInteger(x) ? String(x) : x.toFixed(1));
// The damage a list of steps deals outright: each plain damage step, times its `times`. A step behind a `when` is left out.
const damageOf = (steps) => (Array.isArray(steps) ? steps.reduce((n, st) => n + (isObj(st) && isDice(st.damage) && st.when === undefined ? diceAvg(st.damage) * (isInt(st.times) && st.times > 0 ? st.times : 1) : 0), 0) : 0);
function averageOf(a) {
  const first = Array.isArray(a?.effects) && isObj(a.effects[0]) ? a.effects[0] : null;
  if (!first) return null;
  if ('attack' in first) return { avg: damageOf(first.onHit), on: 'it hits' };
  if ('save' in first) return { avg: damageOf(first.onFail), on: 'the save fails' };
  if ('damage' in first) return { avg: damageOf(a.effects), on: 'it takes effect' };
  return null;
}

class MonsterReading extends Reading {
  constructor(def, problems) {
    super(def, problems);
    this.kind = 'monster'; this.mon = true; this.actor = 'the creature'; this.words = { who: 'the creature', spell: 'the action', aSpell: 'an action' };
    this.later = [];            // lines that follow the title line
    this.textOnly = 0;
    this.id = def.id;
  }

  monster() {
    const d = this.def;
    this.odd(d, Object.keys(MONSTER_FIELDS), 'The monster');
    const bits = HEADER.map((f) => this[{ size: 'fSize', type: 'fType', cr: 'fCr', xp: 'fXp' }[f]]()).filter(Boolean);
    this.line(`${this.titleQ()} (${bits.join(', ')}).`);
    for (const l of this.later) this.line(l);
    for (const [f, how] of Object.entries(MONSTER_FIELDS)) if (how !== 'skip' && how !== 'header') this[how]();
  }

  // ----- the title line -----
  fSize() {
    const w = SIZE_WORDS[this.def.size];
    if (!w) { this.bad('The monster\'s size is not one the engine knows.'); return 'of an unreadable size'; }
    return w;
  }
  fType() {
    const t = this.def.type;
    if (typeof t !== 'string' || !t.trim()) { this.bad('The monster has no creature type.'); return 'of no type'; }
    const lower = t.trim().toLowerCase();
    if (!CREATURE_TYPES.includes(lower)) this.later.push(`Its creature type is not one the engine knows (${shown(t)}): a limit to a creature type (an area, a summoning spell) never matches it.`);
    return CREATURE_TYPES.includes(lower) ? lower : qt(t, 40).toLowerCase();
  }
  fCr() {
    const c = this.def.cr;
    if (typeof c !== 'number' || !(c >= 0)) { this.bad('The monster\'s challenge rating is not a number from 0 up.'); return 'an unreadable challenge rating'; }
    this.num('cr', c, 'challenge rating');
    this.later.push('The engine uses the challenge rating only to match a summoning spell that names an exact rating; it does not set any number from it.');
    return `challenge rating ${crText(c)}`;
  }
  fXp() {
    const x = this.def.xp;
    if (!isInt(x) || x < 0) { this.bad('The monster\'s Experience Points are not a whole number.'); return 'unreadable XP'; }
    this.num('xp', x, 'XP');
    return `${x} XP when defeated`;
  }

  // ----- the sheet -----
  fAc() {
    const v = this.def.ac;
    if (!isInt(v) || v < 1) return this.bad('The monster\'s Armor Class is not a positive whole number.');
    this.num('ac', v, 'Armor Class');
    this.line(`Armor Class ${v}: one fixed number. Modifiers from its traits and from effects on it change it for an attack.`);
  }
  fHp() {
    const v = this.def.hp;
    if (!isInt(v) || v < 1) return this.bad('The monster\'s Hit Points are not a positive whole number.');
    this.num('hp', v, 'Hit Points');
    this.line(`Hit Points ${v}: one fixed number. The entry holds no Hit Dice, so the engine never rolls its Hit Points.`);
  }
  fPb() {
    const v = this.def.pb;
    if (!isInt(v) || v < 1) return this.bad('The monster\'s Proficiency Bonus is not a positive whole number.');
    this.num('pb', v, 'Proficiency Bonus');
    this.line(`Proficiency Bonus +${v}. The saves and skills below carry their own bonuses, so the engine uses this one only where a rule asks for it.`);
  }
  fSpeed() {
    const s = this.def.speed;
    if (!isObj(s) || !Object.keys(s).length) return this.bad('The monster has no speeds the reader can read.');
    this.odd(s, Object.keys(MOVE_WORDS), 'Its speeds');
    const ok = Object.entries(s).filter(([m, v]) => Object.hasOwn(MOVE_WORDS, m) && typeof v === 'number' && v >= 0);
    if (ok.length !== Object.keys(s).length) this.bad('A speed is not feet for walk, climb, swim, fly or burrow.');
    for (const [m, v] of ok) this.num(`speed.${m}`, v, 'feet');
    this.line(`Speed: ${list(ok.map(([m, v]) => `${MOVE_WORDS[m]} ${v} feet`)) || 'none the reader can read'}.`);
    for (const [m, v] of ok) if (!MOVE_ENGINE[m] && v > 0) {
      this.line(`The engine does not move a creature by a ${m} speed: it stays on the sheet, and the DM lets it ${m} by hand.`);
      this.dm(`Moving it by its ${m} speed.`);
    }
    if (ok.some(([m, v]) => m === 'climb' && v > 0)) this.line('It climbs by its climb speed.');
    if (ok.some(([m, v]) => m === 'swim' && v > 0)) this.line('It swims by its swim speed, 5 feet of it for each 5 feet through water, between the bed and the surface of water that has a depth.');
    if (!(s.walk > 0) && !(s.fly > 0)) this.line(s.swim > 0 ? 'It has no walking or flying speed, so the engine moves it only through water.' : 'It has no walking or flying speed, so the engine will not let it move.');
  }
  fHover() {
    const h = this.def.hover;
    if (h === undefined) return;
    if (!h) return this.line('It does not hover.');
    if (this.def.speed?.fly > 0) this.line('It hovers: it stays aloft even when Prone or Incapacitated.');
    else this.line('It is marked as hovering, but it has no fly speed, so that does nothing.');
  }
  fAbilities() {
    const a = this.def.abilities;
    if (!isObj(a)) return this.bad('The monster has no ability scores the reader can read.');
    this.odd(a, ABILITIES, 'Its ability scores');
    const parts = ABILITIES.map((k) => {
      if (!isInt(a[k])) { this.bad(`The ${ABILITY_WORDS[k]} score is not a whole number.`); return `${ABILITY_WORDS[k]} unreadable`; }
      this.num(`abilities.${k}`, a[k], 'score');
      return `${ABILITY_WORDS[k]} ${a[k]} (${signed(abilMod(a[k]))})`;
    });
    this.line(`Ability scores: ${parts.join(', ')}.`);
  }
  mod(k) { const v = this.def.abilities?.[k]; return isInt(v) ? abilMod(v) : 0; }
  fInitiative() {
    const v = this.def.initiative;
    if (v === undefined) return this.line(`Initiative uses its Dexterity modifier (${signed(this.mod('dex'))}).`);
    if (!isInt(v)) return this.bad('The monster\'s Initiative is not a whole number.');
    this.num('initiative', v, 'Initiative');
    this.line(`Initiative ${signed(v)}: the entry's own number, used in place of its Dexterity modifier.`);
  }
  fSaves() {
    const s = this.def.saves;
    if (s === undefined) return this.line('Saving throws: each is its plain ability modifier.');
    if (!isObj(s)) return this.bad('The monster\'s saves are not a list of bonuses.');
    this.odd(s, ABILITIES, 'Its saves');
    const ok = ABILITIES.filter((k) => Object.hasOwn(s, k) && isInt(s[k]));
    if (ok.length !== Object.keys(s).length) this.bad('A save is not a whole-number bonus for one of the six abilities.');
    for (const k of ok) this.num(`saves.${k}`, s[k], 'save bonus');
    this.line(`Saving throws: ${list(ok.map((k) => `${ABILITY_WORDS[k]} ${signed(s[k])}`)) || 'none the reader can read'}. The engine uses each as the whole bonus for that save, in place of the ability modifier; every other save is the plain modifier.`);
  }
  fSkills() {
    const s = this.def.skills;
    if (s !== undefined && !isObj(s)) return this.bad('The monster\'s skills are not a list of bonuses.');
    const names = Object.keys(s ?? {});
    const ok = names.filter((k) => Object.hasOwn(SKILLS, k) && isInt(s[k]));
    if (ok.length !== names.length) this.bad('A skill is not a whole-number bonus for one of the eighteen skills.');
    for (const k of ok) this.num(`skills.${k}`, s[k], 'skill bonus');
    this.line(ok.length ? `Skills: ${list(ok.map((k) => `${cap1(k.replace(/-/g, ' '))} ${signed(s[k])}`))}. The engine uses each as the whole bonus for that skill's checks, in place of the ability modifier; any other skill is the plain modifier.` : 'Skills: none listed; each check is the plain ability modifier.');
  }
  // The passive Perception the engine works out (engine/rolls.js `passive`): 10, plus the skill bonus (else the Wisdom modifier), plus what its traits add to
  // Perception checks, 5 more with Advantage and 5 less with Disadvantage (dice are not rolled for a passive score). A modifier with a `when` holds only
  // sometimes, so it is left out of the number and said.
  passivePerception() {
    const sk = this.def.skills;
    let score = 10 + (isObj(sk) && isInt(sk.perception) ? sk.perception : this.mod('wis')), adv = false, dis = false, maybe = false;
    for (const t of Array.isArray(this.def.traits) ? this.def.traits : []) for (const m of isObj(t) && Array.isArray(t.modifiers) ? t.modifiers : []) {
      if (!isObj(m) || m.on !== 'check' || m.onFail === true || m.after === true || m.spell !== undefined) continue;
      const sc = isObj(m.scope) ? m.scope : {};
      if ((sc.skill !== undefined && sc.skill !== 'perception') || (sc.ability !== undefined && sc.ability !== 'wis') || sc.condition !== undefined) continue;
      if (Array.isArray(m.when) && m.when.length) { maybe = true; continue; }
      if (m.op === 'add') { const v = typeof m.value === 'number' ? m.value : isObj(m.value) && typeof m.value.perLevel === 'number' ? m.value.perLevel : 0; score += v; }
      else if (m.op === 'advantage') adv = true;
      else if (m.op === 'disadvantage') dis = true;
    }
    if (adv && !dis) score += 5; else if (dis && !adv) score -= 5;
    return { score, adv, dis, maybe };
  }
  fSenses() {
    const s = this.def.senses;
    if (s !== undefined && !isObj(s)) { this.bad('The monster\'s senses are not a list of ranges.'); return; }
    const names = Object.keys(s ?? {});
    if (s) this.odd(s, Object.keys(SENSE_WORDS), 'Its senses');
    const ok = names.filter((k) => Object.hasOwn(SENSE_WORDS, k) && isInt(s[k]) && s[k] >= 0);
    if (ok.length !== names.length) this.bad('A sense is not a range in feet for darkvision, blindsight, tremorsense or truesight.');
    for (const k of ok) this.num(`senses.${k}`, s[k], 'feet');
    const pp = this.passivePerception();
    this.line(`Senses: ${list([...ok.map((k) => `${k} ${s[k]} feet`), `passive Perception ${pp.score}`])}.`);
    if (pp.adv || pp.dis) this.line(`The passive Perception counts ${pp.adv && !pp.dis ? 'the Advantage a trait gives on Perception checks as 5 more' : pp.dis && !pp.adv ? 'the Disadvantage a trait gives on Perception checks as 5 less' : 'Advantage and Disadvantage on Perception checks from its traits as cancelling out'}, as the engine does.`);
    if (pp.maybe) this.line('A trait that changes its Perception checks only in some situations is not counted in that number; it changes the number only while the situation holds.');
    for (const k of ok) if (s[k] > 0) this.line(`Its ${k}: ${SENSE_WORDS[k]}.`);
  }
  types(key, label, what) {
    const v = this.def[key];
    if (v === undefined) return false;
    if (!Array.isArray(v) || !v.every((x) => DAMAGE_TYPES.includes(x))) { this.bad(`\`${key}\` is not a list of damage types.`); return true; }
    if (v.length) this.line(`${label} ${list(v)}: ${what}.`);
    return v.length > 0;
  }
  fResist() {
    const any = [this.types('resist', 'Resistant to', 'damage of these types is halved'), Array.isArray(this.def.vulnerable) && this.def.vulnerable.length, Array.isArray(this.def.immune) && this.def.immune.length].some(Boolean);
    if (!any) this.line('No damage resistances, vulnerabilities or immunities.');
  }
  fVulnerable() { this.types('vulnerable', 'Vulnerable to', 'damage of these types is doubled'); }
  fImmune() { this.types('immune', 'Immune to', 'damage of these types does nothing to it'); }
  fConditionImmune() {
    const v = this.def.conditionImmune;
    if (v === undefined) return;
    if (!Array.isArray(v) || !v.length || !v.every((x) => CONDITIONS.includes(x))) return this.bad('`conditionImmune` is not a list of conditions.');
    this.line(`Immune to the ${list(v.map(cond))} condition${v.length > 1 ? 's' : ''}: the engine never gives it ${v.length > 1 ? 'any of them' : 'that condition'}.`);
  }
  fLanguages() {
    const v = this.def.languages;
    if (v === undefined) return;
    if (!Array.isArray(v) || !v.every((x) => typeof x === 'string')) return this.bad('`languages` is not a list of text.');
    this.line(v.length ? `Languages (shown to the DM only; the engine does nothing with them): ${v.slice(0, 12).map((x) => qt(x, 120)).join(', ')}.` : 'Languages: none.');
  }
  fMount() {
    const v = this.def.mount;
    if (v === undefined) return;
    if (v !== 'trained') return this.bad('`mount` is "trained" or left out.');
    this.line('It is trained to carry a rider: a rider on its side controls it as a mount.');
  }

  // ----- traits -----
  fTraits() {
    const ts = this.def.traits;
    if (ts === undefined) return;
    if (!Array.isArray(ts)) return this.bad('The monster\'s traits are not a list.');
    ts.forEach((t, i) => this.trait(t, i));
  }
  trait(t, i) {
    const at = `traits.${i}`;
    if (!isObj(t)) { this.bad(`${at} is not a trait.`); return this.line('(A trait the reader cannot read.)'); }
    this.odd(t, Object.keys(TRAIT_FIELDS), `Trait ${i + 1}`);
    if (t.dragFree !== undefined && t.dragFree !== true) this.bad(`${at}: dragFree is true or left out.`);
    if (t.flyby !== undefined && t.flyby !== true) this.bad(`${at}: flyby is true or left out.`);
    const name = typeof t.name === 'string' && t.name.trim() ? qt(t.name, 60) : '(no name)';
    const mods = Array.isArray(t.modifiers) ? t.modifiers : null;
    if (!mods) this.bad(`${at} has no list of modifiers (it may be empty).`);
    const runs = (mods?.length ?? 0) > 0 || t.reaction !== undefined || t.cast !== undefined || t.dragFree === true || t.flyby === true || Object.hasOwn(TRAIT_ID_WORDS, t.id);
    this.line(`Trait ${name}: ${runs ? 'the engine runs this.' : 'text only. The engine does nothing with it; the DM runs it.'}`);
    if (!runs) { this.textOnly++; this.dm(`The trait ${name}: text only.`); }
    (mods ?? []).forEach((m, j) => this.traitMod(m, `${at}.modifiers.${j}`));
    if (t.reaction !== undefined) this.traitReaction(t.reaction, `${at}.reaction`);
    if (t.cast !== undefined) this.traitCast(t.cast, `${at}.cast`);
    if (Object.hasOwn(TRAIT_ID_WORDS, t.id)) this.line(TRAIT_ID_WORDS[t.id], 1);
    if (t.dragFree === true) this.line('Moving a creature it is grappling costs it no extra movement: the engine adds no extra feet when it drags what it holds.', 1);
    if (t.flyby === true) this.line('It provokes no Opportunity Attack when it flies out of an enemy\'s reach: the engine offers none for a move through the air, and the same creature walking provokes as anyone does.', 1);
    if (LEGENDARY.test(`${t.id} ${t.name}`)) {
      this.line('The engine has no legendary, lair or mythic actions. Whatever this trait describes, the DM runs.', 1);
      this.dm(`Legendary, lair or mythic actions of the trait ${name}.`);
    }
  }
  traitMod(m, at) {
    if (!isObj(m)) { this.bad(`${at} is not a modifier.`); return this.line('(A modifier the reader cannot read.)', 1); }
    this.odd(m, MOD_KEYS, `The modifier at ${at}`);
    this.inTrait = true;
    try {
      const phrase = modPhrase.call(this, m, at);
      this.line(`${cap1(phrase)}.`, 1);
      const extra = modExtras.call(this, m, at, false);
      if (extra) this.line(extra, 2);
    } finally { this.inTrait = false; }
    if (TRAIT_DEAD_HOOKS.includes(m.on) && !sizesCarried(m)) {
      this.line(`The engine never reads ${HOOK_WORDS[m.on]} from a trait, so this changes nothing.`, 2);
      this.dm(`The modifier at ${at}: the engine does not read this hook from a trait.`);
    }
  }
  // `cast` (DEBT M6, stage 1): the spells the trait casts, each group a feature with `freeCast` on the creature (engine/sheets.js, `blockCasts`).
  traitCast(c, at) {
    if (!isObj(c)) return this.bad(`${at} is not a spellcasting.`);
    this.odd(c, MONSTER_CAST_KEYS, 'The spellcasting');
    const ab = ABILITY_WORDS[c.ability];
    if (!ab) this.bad(`${at}.ability is not an ability.`);
    if (isInt(c.dc)) this.num(`${at}.dc`, c.dc, 'save DC');
    if (isInt(c.attack)) this.num(`${at}.attack`, c.attack, 'to hit');
    const nums = [isInt(c.dc) ? `spell save DC ${c.dc}` : null, isInt(c.attack) ? `spell attack bonus +${c.attack}` : null].filter(Boolean);
    this.line(`It casts spells, with no spell slots, using ${ab ?? 'an unreadable ability'} as its spellcasting ability${nums.length ? ` (${nums.join(', ')})` : ''}. The engine works its DC and attack bonus out from that ability and its Proficiency Bonus, and the checker holds them equal to the numbers given. A cast by the DM need name only what is cast: the engine finds the group below that lists it.`, 1);
    const gs = Array.isArray(c.groups) ? c.groups : [];
    if (!gs.length) this.bad(`${at}.groups is not a list of groups.`);
    gs.forEach((g, i) => {
      const gat = `${at}.groups.${i}`;
      if (!isObj(g)) return this.bad(`${gat} is not a group of spells.`);
      this.odd(g, MONSTER_CAST_GROUP_KEYS, 'The group');
      const names = list((Array.isArray(g.spells) ? g.spells : []).slice(0, 12).map((x) => nameOf('spells', x)), 'and');
      if (isInt(g.day)) this.num(`${gat}.day`, g.day, 'uses a day');
      if (isInt(g.level)) this.num(`${gat}.level`, g.level, 'spell level');
      const how = g.atWill === true ? 'At will (nothing is spent)' : isInt(g.day) ? `${g.day} a day${Array.isArray(g.spells) && g.spells.length > 1 ? ' between them' : ''}, back on a Long Rest` : 'Neither at will nor so many a day';
      this.line(`${how}: ${names || '(no spells)'}${isInt(g.level) ? `, cast at level ${g.level} (as from a slot of that level)` : ', at its own level and never higher'}${g.self === true ? ', on itself only' : ''}.`, 2);
    });
    this.line('A spell that takes longer than a turn to cast cannot be cast in a fight, and a Reaction spell (Counterspell, Shield) is cast only by the creature\'s standing instruction for it, which starts at "never".', 2);
    // `inAc` (#1536): the spells of these groups the block's Armor Class already counts (engine/rolls.js `modifier`).
    if (c.inAc !== undefined) {
      if (!Array.isArray(c.inAc) || !c.inAc.length || !c.inAc.every((x) => typeof x === 'string')) this.bad(`${at}.inAc is not a list of spell ids.`);
      else this.line(`Its Armor Class already counts ${list(c.inAc.slice(0, 4).map((x) => nameOf('spells', x)), 'and')}: casting that on it changes nothing about its Armor Class, and the DM is told so. The engine holds no Armor Class for it without that magic: if it is dispelled or suppressed, the DM sets the number.`, 2);
    }
  }
  traitReaction(r, at) {
    if (!isObj(r)) return this.bad(`${at} is not a reaction.`);
    this.odd(r, ['on', 'ac', 'attack', 'manual'], 'The reaction');
    if (r.on !== 'hit') this.bad(`${at}: a trait's reaction is set off by a hit.`);
    if (!isInt(r.ac) || r.ac < 1 || r.ac > 10) this.bad(`${at}: \`ac\` is not a whole number from 1 to 10.`); else this.num(`${at}.ac`, r.ac, 'Armor Class');
    if (r.attack !== undefined && !['melee', 'ranged'].includes(r.attack)) this.bad(`${at}: \`attack\` is melee or ranged.`);
    const kind = r.attack === 'melee' || r.attack === 'ranged' ? ` ${r.attack}` : '';
    this.line(`Reaction, taken by a standing instruction (never, only when it turns a hit into a miss, always, or ask; the default is "only when it turns a hit into a miss"): when a${kind} attack roll hits it, it adds ${isInt(r.ac) ? r.ac : '(unreadable)'} to its Armor Class against that attack. It spends the creature's Reaction.`, 1);
    if (r.manual !== undefined) {
      const m = typeof r.manual === 'string' && r.manual.trim() ? plain(r.manual, READER_LIMITS.quote) : null;
      if (!m) this.bad(`${at}: \`manual\` is not text.`);
      this.line(`The rest of it is the DM's: "${m ?? '(no text)'}"`, 1);
      this.dm(`"${m ?? '(no text)'}"`);
    }
  }

  // ----- legendary actions and Legendary Resistance (docs/specs/legendary.md, Decisions 1 and 2) -----
  fLegendary() {
    const L = this.def.legendary;
    if (L === undefined) return;
    if (!isObj(L) || !Object.keys(L).length) return this.bad('`legendary` is { actions?, resistance?, lair? }.');
    this.odd(L, ['actions', 'resistance', 'lair'], 'The legendary block');
    const A = L.actions, R = L.resistance, Z = L.lair;
    if (A !== undefined) this.legActions(A);
    if (R !== undefined) {
      if (isObj(R) && isInt(R.day) && R.day >= 1) {
        this.odd(R, ['day'], 'Legendary Resistance');
        this.num('legendary.resistance.day', R.day, 'uses');
        this.line(`Legendary Resistance, ${R.day} a day: when it fails a saving throw it can choose to succeed instead. The uses it has spent come back when the DM gives it a Long Rest.`);
        this.line('The engine does not offer the choice yet: the DM decides and counts the uses.', 1);
        this.dm('Legendary Resistance: the choice to succeed on a failed save, and counting the uses.');
      } else this.bad('`legendary.resistance` is { day }, a whole number of uses.');
    }
    if (Z !== undefined) this.legLair(Z, A, R);
  }
  legActions(A) {
    if (!isObj(A) || !isInt(A.uses) || A.uses < 1 || !Array.isArray(A.options) || !A.options.length) return this.bad('`legendary.actions` is { uses, options }: a whole number of uses and a list of options.');
    this.odd(A, ['uses', 'options'], 'The legendary actions');
    this.num('legendary.actions.uses', A.uses, 'uses');
    const names = A.options.map((o) => (isObj(o) && typeof o.name === 'string' && o.name.trim() ? qt(o.name, 60) : '(no name)'));
    this.line(`Legendary actions, ${A.uses} use${A.uses > 1 ? 's' : ''} a round: ${list(names)}. Immediately after another creature's turn it may spend a use on one of them, one at a time; it regains all the uses it spent at the start of each of its turns.`);
    this.line('The engine does not offer them yet: the DM runs them from the options below, and counts the uses.', 1);
    this.dm('Its legendary actions, after other creatures\' turns, and counting the uses.');
    A.options.forEach((o, i) => this.legOption(o, i, A));
  }
  legOption(o, i, A) {
    const at = `legendary.actions.options.${i}`;
    if (!isObj(o)) { this.bad(`${at} is not an option.`); return this.line('(A legendary action the reader cannot read.)', 1); }
    this.odd(o, ['id', 'name', 'text', 'cost', 'move', 'use', 'target', 'effects', 'again', 'manual'], `Legendary action ${i + 1}`);
    const name = typeof o.name === 'string' && o.name.trim() ? qt(o.name, 60) : '(no name)';
    const cost = o.cost === undefined ? 1 : o.cost;
    if (!isInt(cost) || cost < 1) this.bad(`${at}: \`cost\` is a whole number of uses.`);
    else if (o.cost !== undefined) this.num(`${at}.cost`, o.cost, 'uses');
    this.line(`Legendary action ${name}: costs ${isInt(cost) && cost > 0 ? cost : '(an unreadable number of)'} use${cost === 1 ? '' : 's'}.`, 1);
    const sub = this.base;
    this.base = sub + 2;
    try {
      if (o.move !== undefined) this.legMove(o.move, at);
      if (o.use !== undefined) {
        const ids = Array.isArray(o.use) ? o.use : null;
        if (!ids || !ids.length || !ids.every((id) => typeof id === 'string')) this.bad(`${at}: \`use\` is a list of ids of the creature's own actions.`);
        else {
          const names2 = ids.map((id) => this.nameOfAction(id));
          for (const id of ids) { const a = this.byId?.get(id); if (!a) this.bad(`${at}: \`use\` names ${shown(id)}, which is not one of its actions.`); else if (a.multiattack !== undefined) this.bad(`${at}: \`use\` names a Multiattack, which an option never uses.`); }
          this.line(`${o.move !== undefined ? 'Then it' : 'It'} makes one use of ${ids.length > 1 ? `one of its actions: ${list(names2)}` : `its action ${names2[0]}`}, as that action is written, with its own limits (a spent recharge or daily use cannot be used here).`);
        }
        if (o.target !== undefined || o.effects !== undefined) this.bad(`${at}: an option that uses an action has no target or steps of its own.`);
      } else if (o.target !== undefined || o.effects !== undefined) {
        this.single(o, at);
      }
      if (o.again !== undefined) {
        if (o.again === 'nextTurn') this.line('It cannot take this one again until the start of its next turn.');
        else this.bad(`${at}: \`again\` is "nextTurn".`);
      }
      if (o.manual !== undefined) {
        const m = typeof o.manual === 'string' && o.manual.trim() ? plain(o.manual, READER_LIMITS.quote) : null;
        if (!m) this.bad(`${at}: \`manual\` is not text.`);
        this.line(`${o.use !== undefined || o.effects !== undefined || o.move !== undefined ? 'The rest of it' : 'All of it'} is the DM's: "${m ?? '(no text)'}"`);
        this.dm(`"${m ?? '(no text)'}"`);
      }
      if (o.use === undefined && o.effects === undefined && o.manual === undefined) this.bad(`${at}: the option does nothing: it needs \`use\`, \`effects\` or \`manual\`.`);
    } finally { this.base = sub; }
  }
  legMove(m, at) {
    if (!isObj(m) || !Object.hasOwn(LEGENDARY_SPEED_WORDS, m.speed)) return this.bad(`${at}: \`move\` is { speed: "half" or "full", mode?, provokes?, after? }.`);
    this.odd(m, ['speed', 'mode', 'provokes', 'after'], 'The move');
    if (m.mode !== undefined && !(typeof m.mode === 'string' && Object.hasOwn(MOVE_WORDS, m.mode) && this.def.speed?.[m.mode] > 0)) this.bad(`${at}: \`move.mode\` is a way of moving the creature has.`);
    if (m.provokes !== undefined && m.provokes !== false) this.bad(`${at}: \`move.provokes\` is false or left out.`);
    if (m.after !== undefined && m.after !== true) this.bad(`${at}: \`move.after\` is true or left out.`);
    const by = typeof m.mode === 'string' && Object.hasOwn(MOVE_WORDS, m.mode) ? `its ${MOVE_WORDS[m.mode]} Speed` : 'its Speed';
    this.line(`${m.after === true ? 'After the rest, it' : 'It first'} moves up to ${LEGENDARY_SPEED_WORDS[m.speed]}${by}${m.provokes === false ? ', without provoking Opportunity Attacks' : ''}.`);
  }
  legLair(Z, A, R) {
    if (!isObj(Z) || !Object.keys(Z).length) return this.bad('`legendary.lair` is { uses?, resistance?, xp? }.');
    this.odd(Z, ['uses', 'resistance', 'xp'], 'The lair numbers');
    const bits = [];
    if (Z.uses !== undefined) { if (isInt(Z.uses) && Z.uses >= 1) { this.num('legendary.lair.uses', Z.uses, 'uses'); bits.push(`${Z.uses} legendary action uses`); } else this.bad('`legendary.lair.uses` is a whole number.'); }
    if (Z.resistance !== undefined) { if (isInt(Z.resistance) && Z.resistance >= 1) { this.num('legendary.lair.resistance', Z.resistance, 'uses'); bits.push(`Legendary Resistance ${Z.resistance} a day`); } else this.bad('`legendary.lair.resistance` is a whole number.'); }
    if (Z.xp !== undefined) { if (isInt(Z.xp) && Z.xp >= 0) { this.num('legendary.lair.xp', Z.xp, 'XP'); bits.push(`${Z.xp} XP when defeated`); } else this.bad('`legendary.lair.xp` is a whole number.'); }
    if (Z.uses !== undefined && !isObj(A)) this.bad('`legendary.lair.uses` needs `legendary.actions`.');
    if (Z.resistance !== undefined && !isObj(R)) this.bad('`legendary.lair.resistance` needs `legendary.resistance`.');
    this.line(`In its lair the numbers are: ${bits.join(', ') || 'none the reader can read'}. The DM marks a creature as in its lair; the engine does not do anything with these yet.`);
  }

  // ----- actions -----
  fActions() {
    const as = this.def.actions;
    if (!Array.isArray(as) || !as.length) return this.bad('The monster has no list of actions the reader can read.');
    this.byId = new Map();
    as.forEach((a, i) => { if (isObj(a) && typeof a.id === 'string' && !this.byId.has(a.id)) this.byId.set(a.id, a); });
    as.forEach((a, i) => this.action(a, i));
  }
  nameOfAction(id) {
    const a = typeof id === 'string' ? this.byId.get(id) : null;
    return a && typeof a.name === 'string' && a.name.trim() ? qt(a.name, 60) : shown(id);
  }
  action(a, i) {
    const at = `actions.${i}`;
    if (!isObj(a)) { this.bad(`${at} is not an action.`); return this.line('(An action the reader cannot read.)'); }
    this.odd(a, Object.keys(ACTION_FIELDS), `Action ${i + 1}`);
    const name = typeof a.name === 'string' && a.name.trim() ? qt(a.name, 60) : '(no name)';
    const time = a.time === undefined || a.time === 'action' ? 'an action' : a.time === 'bonus' ? 'a Bonus Action' : null;
    if (!time) this.bad(`${at}: \`time\` is "action" or "bonus".`);
    this.line(`Action ${name}: ${time ?? 'of an unreadable kind'}. In a fight it spends the creature's ${a.time === 'bonus' ? 'Bonus Action' : 'action'}.`);
    this.base = 1;
    try {
      this.limits(a, at);
      if (a.multiattack !== undefined) this.multi(a, at);
      else this.single(a, at);
      this.aiLine(a);
    } finally { this.base = 0; }
  }
  // Recharge and daily uses (engine/attacks.js `actionSpent`, `takeAction`; rolls.js `recharge`; rests.js).
  limits(a, at) {
    if (a.recharge !== undefined) {
      const r = a.recharge;
      if (Array.isArray(r) && r.length === 2 && isInt(r[0]) && r[0] >= 2 && r[0] <= 6 && r[1] === 6) {
        this.num(`${at}.recharge.0`, r[0], 'recharge'); this.num(`${at}.recharge.1`, r[1], 'recharge');
        this.line(`Recharge ${r[0]}-6: once used it is spent. At the start of each of its turns the engine rolls a d6, and on ${r[0]} or more it is ready again. The DM readies it too by giving it a Long Rest.`);
      } else this.bad(`${at}: \`recharge\` is [from 2 to 6, 6].`);
    }
    if (a.uses !== undefined) {
      const u = a.uses;
      if (isObj(u) && u.per === 'day' && isInt(u.n) && u.n > 0) {
        this.num(`${at}.uses.n`, u.n, 'uses');
        this.odd(u, ['per', 'n'], 'The uses');
        this.line(`Limited to ${u.n} use${u.n > 1 ? 's' : ''} a day: the engine counts them and refuses it when none are left. They come back when the DM gives it a Long Rest.`);
      } else this.bad(`${at}: \`uses\` is { per: "day", n }.`);
    }
    if (a.recharge !== undefined && a.uses !== undefined) this.bad(`${at}: an action has recharge or uses, not both.`);
  }
  // One action that is not a Multiattack: its target, then its steps (the same sentences as a spell's), then what the dice come to.
  single(a, at) {
    const t = isObj(a.target) ? a.target : null;
    if (!t) this.bad(`${at} has no target the reader can read.`);
    const saved = { def: this.def, aim: this.aim, fx: this.fx, lasting: this.lasting, pre: this.pre };
    const area = isObj(t?.area) ? t.area : null;
    this.pre = `${at}.`;
    this.def = { effects: Array.isArray(a.effects) ? a.effects : [], range: typeof area?.range === 'number' ? area.range : 0, duration: 'instant', tier: saved.def.tier };
    try {
      this.aim = this.aimOf(t);
      this.lasting = this.bound(); this.fx = this.lasting ? 'bound' : null;
      let who = this.whoOf(t, a, at);
      if (area && area.range !== undefined) { if (isInt(area.range)) this.num(`${at}.target.area.range`, area.range, 'feet'); else this.bad(`${at}: the area's \`range\` is not feet.`); }
      const steps = Array.isArray(a.effects) && a.effects.length ? a.effects : null;
      if (!steps) { this.bad(`${at} has no list of steps the reader can read.`); this.line('(No steps the reader can read.)'); }
      if (this.aim === 'none') {
        this.line(`The engine cannot lay out this area (${this.noneWhy ?? 'it is unreadable'}), so it has nobody to apply the steps to: it hands each step below to the DM.`);
        this.dm(`Every step of the action ${this.nameOfAction(a.id)}: the engine cannot lay out its area.`);
        who = 'each creature affected';
      }
      if (t?.self) this.line('It affects the creature itself.');
      if (isObj(t?.creature)) this.creatureAim(t.creature, at, steps);
      if (steps) this.steps(steps, `${at}.effects`, 0, who, { top: true });
      if (!isObj(t?.creature)) this.aiming(t, this.aim);
      for (const st of steps ?? []) if (isObj(st) && ('summon' in st || 'counter' in st)) this.bad(`${at}: a creature's action cannot hold a ${'summon' in st ? 'summon' : 'counter'} step.`);
      const av = averageOf(a);
      if (av && av.avg > 0) this.line(`Worked out from the dice, not a promise: the damage averages ${fmt(av.avg)} when ${av.on}.`);
    } finally { Object.assign(this, saved); }
  }
  // Who the first step speaks of.
  whoOf(t, a, at) {
    if (!t) return 'it';
    if (t.self) return 'the creature';
    if (t.area && this.aim === 'area') return `each creature in ${AREA_WORDS[t.area.shape](t.area)}`;
    if (t.creature) return isObj(t.creature) && isInt(t.creature.count) && t.creature.count > 1 ? 'each target' : 'the target';
    return 'each creature affected';
  }
  // A creature target: how many, how far (engine/world.js `aimAction`, `creatures`; effects.js `actionProfile`).
  creatureAim(c, at, steps) {
    this.odd(c, CREATURE_FIELDS, 'The creature target');
    const n = isInt(c.count) && c.count > 0 ? c.count : 1;
    if (c.count !== undefined) { if (isInt(c.count) && c.count > 0) this.num(`${at}.target.creature.count`, c.count, 'creatures'); else this.bad(`${at}: \`count\` is not a whole number.`); }
    if (c.within !== undefined) { if (isInt(c.within)) this.num(`${at}.target.creature.within`, c.within, 'feet'); else this.bad(`${at}: \`within\` is not feet.`); }
    const reach = typeof c.reach === 'number' && c.reach > 0 ? c.reach : null;
    const band = Array.isArray(c.range) && c.range.length === 2 && c.range.every((x) => typeof x === 'number' && x > 0) ? c.range : null;
    if (c.reach !== undefined) { if (reach) this.num(`${at}.target.creature.reach`, reach, 'feet'); else this.bad(`${at}: \`reach\` is not feet.`); }
    if (c.range !== undefined) { if (band) { this.num(`${at}.target.creature.range.0`, band[0], 'feet'); this.num(`${at}.target.creature.range.1`, band[1], 'feet'); } else this.bad(`${at}: \`range\` is not [normal, long] in feet.`); }
    // A creature-type limit is a spell's (`target.creature.types`, #727): `actionProfile` does not carry it, so a creature's action works on any creature.
    if (c.types !== undefined) this.bad(`${at}: \`types\` on a creature target is for a spell; the engine does not apply it to a creature's action, which works on a creature of any type.`);
    // Aimed at the dead is a spell's too (`target.creature.dead`, Revivify): a creature's action is never aimed at a dead creature.
    if (c.dead !== undefined) this.bad(`${at}: \`dead\` on a creature target is for a spell; the engine does not aim a creature's action at a dead creature.`);
    if (c.held !== undefined && c.held !== true) this.bad(`${at}: \`held\` is true or left out.`);
    if (c.see !== undefined) this.bad(`${at}: \`see\` on a creature target is for a spell ("a creature you can see"); the engine does not ask it of a creature's action.`);
    const first = Array.isArray(steps) && isObj(steps[0]) ? steps[0] : null;
    const bits = [`It is aimed at ${n > 1 ? `up to ${n} creatures` : 'one creature'}`];
    if (reach) bits.push(`within ${reach} feet`);
    else if (band) bits.push(`within ${band[1]} feet`);
    else {
      bits.push('with no reach or range given');
      this.bad(`${at}: a creature target has neither \`reach\` nor \`range\`, which the engine needs to aim it.`);
    }
    this.line(`${bits.join(' ')}. The target cannot be the creature itself, and a wall between them keeps it from being picked${c.repeat === true ? '; the same creature may be picked more than once' : ''}${isInt(c.within) ? `; every target after the first must be within ${c.within} feet of the first` : ''}.`);
    if (c.held === true) this.line('It can be aimed only at a creature the user holds Grappled (the Grappled condition lists the user among its holders): aimed at another, it is refused and nothing is spent, and the monster AI does not choose it.');
    if (!reach && !band) {
      this.line('The engine cannot aim this action: using it is refused with a sentence, and the monster AI skips it. This entry should not be approved.');
      this.dm(`The action at ${at}: it has neither a reach nor a range.`);
    }
    if (first && 'attack' in first) {
      if (first.attack === 'melee') this.line(`Its melee attack reaches ${reach ?? 5} feet.`);
      else if (band) this.line(`Its ranged attack is at normal range up to ${band[0]} feet and long range up to ${band[1]}; at long range the roll has Disadvantage.`);
      else if (reach) this.line(`Its ranged attack reaches ${reach} feet, with no long range.`);
    }
    if (n > 1 && this.damageOutside()) this.line('Damage that is not behind an attack roll is rolled once, and every target takes the same roll.');
  }
  // A Multiattack, as engine/attacks.js `act` runs it.
  multi(a, at) {
    if (a.effects !== undefined || a.target !== undefined) this.bad(`${at}: a Multiattack has no target and no steps of its own.`);
    if (a.recharge !== undefined || a.uses !== undefined) this.bad(`${at}: a Multiattack has no recharge or uses.`);
    const ma = a.multiattack;
    const lists = Array.isArray(ma) ? [ma] : isObj(ma) && Array.isArray(ma.or) && Object.keys(ma).length === 1 ? ma.or : null;
    if (!lists || !lists.length || (!Array.isArray(ma) && lists.length < 2)) return this.bad(`${at}: the Multiattack is not a list of { action, times } or { or: [list, list, ...] }.`);
    this.line('It is made only in a fight. It gives the attacks below, made one at a time, each at a target chosen when it is made; attacks not made by the end of the turn are lost. Each is a use of the action it names and costs no further action.');
    let most = 0, avg = 0;
    lists.forEach((l, li) => {
      const here = Array.isArray(ma) ? `${at}.multiattack` : `${at}.multiattack.or.${li}`;
      if (!Array.isArray(l) || !l.length) return this.bad(`${here} is not a list of attacks.`);
      if (!Array.isArray(ma)) this.line(`Alternative ${li + 1} of ${lists.length}: the attacks of this list only.`);
      let n = 0, sum = 0;
      l.forEach((x, j) => {
        const p = `${here}.${j}`;
        if (!isObj(x)) return this.bad(`${p} is not an attack entry.`);
        this.odd(x, ['action', 'times'], 'A Multiattack entry');
        const times = isInt(x.times) && x.times > 0 && x.times <= 10 ? x.times : null;
        if (times === null) this.bad(`${p}: \`times\` is a whole number from 1 to 10.`); else { this.num(`${p}.times`, times, 'attacks'); n += times; }
        const ids = Array.isArray(x.action) ? x.action : [x.action];
        if (!ids.length || !ids.every((id) => typeof id === 'string')) return this.bad(`${p}: \`action\` is an action id or a list of ids.`);
        let best = 0;
        for (const id of ids) {
          const o = this.byId.get(id);
          if (!o) this.bad(`${p}: names ${typeof id === 'string' ? qt(id, 40) : '?'}, which is not one of this creature's actions.`);
          else if (o === a || o.multiattack !== undefined) this.bad(`${p}: a Multiattack cannot name another Multiattack.`);
          else if (o.time === 'bonus' || o.recharge !== undefined || o.uses !== undefined) this.bad(`${p}: names ${this.nameOfAction(id)}, which is a Bonus Action or has a recharge or uses.`);
          const v = o ? averageOf(o)?.avg ?? 0 : 0;
          if (v > best) best = v;
        }
        this.line(`${times ?? '?'} attack${times === 1 ? '' : 's'} with ${ids.length > 1 ? `any of ${list(ids.map((id) => this.nameOfAction(id)), 'or')}` : this.nameOfAction(ids[0])}.`, Array.isArray(ma) ? 0 : 1);
        sum += (times ?? 0) * best;
      });
      if (n > WORK.attacks) this.line(`That is ${n} attacks; the engine allows at most ${WORK.attacks} from one Multiattack, and refuses it.`, 1);
      most = Math.max(most, n); avg = Math.max(avg, sum);
    });
    if (avg > 0) this.line(`Worked out from the dice, not a promise: if every attack hits, the damage averages ${fmt(avg)}${lists.length > 1 ? ' for the biggest alternative' : ''}.`);
  }
  // Will the monster AI use it, and when? (ai.js `withActions`: it considers only harmful actions that are not spent, and picks in this order: a Bonus Action
  // area that would catch two or more foes; an action area that would catch two or more; a Multiattack whose attacks reach a foe; a weapon attack, the nearest foe
  // it can reach, melee before ranged; an area that would catch one; any other action aimed at one creature. A Bonus Action aimed at creatures is never picked.
  // An area without `choose` is not aimed where an ally would be caught. A test plays each of these.)
  aiLine(a) {
    let p = null;
    try { p = actionProfile(structuredClone(a)); } catch { p = null; }
    if (!p || !p.harmful || !['creature', 'area', 'multi'].includes(p.aim)) return this.line('The monster AI never picks this action by itself: the DM sends it.');
    const bonus = p.time === 'bonus';
    if (p.aim === 'multi') return this.line('The monster AI uses this Multiattack on its own turn when one of its attacks can reach a foe (it walks up first if none can).');
    if (p.aim === 'creature') {
      if (bonus) return this.line('The monster AI never uses a Bonus Action that is aimed at creatures: it uses a Bonus Action only for an area that would catch two or more foes. The DM sends this one.');
      return this.line(p.roll === 'melee' || p.roll === 'ranged'
        ? 'The monster AI uses this action on its own turns: it makes the attack at the nearest foe it can reach (a melee attack before a ranged one).'
        : 'The monster AI uses this action on its own turns, but only when it has no weapon attack that reaches a foe: then it aims it at the nearest foe it can reach.');
    }
    const choose = isObj(a.target?.area) && isInt(a.target.area.choose);
    const side = choose ? 'it picks the foes (up to that many) and never an ally' : 'it never aims it where one of its own side would be caught';
    return this.line(bonus
      ? `The monster AI uses this Bonus Action on its own turn only when the area would catch two or more foes; ${side}. Otherwise it does not use it, and the DM sends it.`
      : `The monster AI uses this action on its own turn when the area would catch two or more foes (or, when nothing else reaches a foe, one); ${side}.`);
  }

  // ----- the end -----
  fTier() {
    const t = this.def.tier;
    if (!TIERS.includes(t)) return this.bad('The tier is not auto, assist or manual.');
    const n = this.doesNot.length;
    this.tierSentence(t, MONSTER_TIER_WORDS);
    if (t !== 'auto') {
      this.line(n ? `Why: ${this.textOnly ? `${this.textOnly} trait${this.textOnly > 1 ? 's' : ''} only the DM runs; ` : ''}${n} thing${n > 1 ? 's' : ''} the DM does by hand, listed below.` : 'Why: the reader finds nothing the DM must do by hand in the entry itself; the entry\'s tier says its description holds more.');
      this.line('The author\'s description is shown beside this reading; whatever it says beyond the lines above, the DM runs.');
      this.dm('Whatever the description says beyond the lines above.');
    }
  }
  fChecked() { this.line(this.def.checked === true ? 'Marked as checked against the rules text.' : 'Not checked against any rulebook.'); }
}

// ====================================================================================================
// Items and feats (task B13, second part). Read from what the engine does with them: `derive.js` (`itemFeature`, `featFeature`: a
// worn or attuned item's `grants`, and a chosen feat's, become features of the character, whose modifiers `modifiers.js` reads;
// `validate`/`checkFeats`: where an item is worn, attunement, a feat's prerequisites), `engine/features.js` (`use`, `planItem`,
// `useItem`: a use of an item), `engine/rests.js` (attuning on a Short Rest, charges at dawn), `engine/casting.js` (a spell cast
// from an item; a spell cast through a feature's `freeCast`) and `effects.js` (what a step does with no spell behind it).
// ====================================================================================================
export const ITEM_FIELDS = {
  id: 'skip', name: 'skip', source: 'skip', text: 'skip', category: 'header', rarity: 'header', wear: 'fWear', attune: 'fAttune', base: 'fBase', bonus: 'fBonus', damageType: 'fDamageType',
  properties: 'fProperties', trained: 'fTrained', mithral: 'fMithral', variant: 'fVariant', grants: 'fGrants', charges: 'fCharges', activate: 'fActivate', tier: 'fTier', checked: 'fChecked',
};
export const FEAT_FIELDS = {
  id: 'skip', name: 'skip', source: 'skip', text: 'skip', category: 'header', prerequisite: 'fPrerequisite', repeatable: 'fRepeatable', increase: 'fIncrease', proficiencies: 'fProficiencies',
  spellPick: 'fSpellPick', grants: 'fGrants', tier: 'fTier', checked: 'fChecked',
};
// What a feature's action with `hit` goes with, as words (schema.js ACTION_HIT_WITH).
const HIT_WITH_WORDS = { melee: 'a Melee weapon or an Unarmed Strike', weapon: 'a weapon (not an Unarmed Strike)', monk: 'a Monk weapon or an Unarmed Strike', flurry: 'an attack that Flurry of Blows gave', pact: 'the pact weapon' };
export const ACTIVATE_FIELDS = { name: 'head', time: 'head', cost: 'charges', consumed: 'gone', spell: 'spell', level: 'spell', upTo: 'spell', self: 'spell', dc: 'spell', effects: 'steps', hit: 'hit', duration: 'steps', switch: 'switch' };
export const SWITCH_FIELDS = ['on', 'off', 'why', 'light'];
export const ATTUNE_FIELDS = ['by', 'spellcaster'];
export const BASE_FIELDS = ['armour', 'weapon'];
export const CHARGES_FIELDS = ['max', 'regain'];
export const PREREQUISITE_FIELDS = ['abilities', 'feature', 'level'];
export const ANY_ABILITY_FIELDS = ['any', 'min'];
export const INCREASE_FIELDS = ['from', 'max', 'points'];
export const PROFICIENCIES_FIELDS = ['n'];
export const SPELLPICK_FIELDS = ['abilities', 'cantrips', 'level1', 'lists'];
export const AURA_FIELDS = ['immune', 'modifiers', 'range'];
export const FREECAST_COST_FIELDS = ['slot', 'uses'];
export const ITEM_CATEGORY_WORDS = { armor: 'armor', potion: 'potion', ring: 'ring', rod: 'rod', scroll: 'scroll', staff: 'staff', wand: 'wand', weapon: 'weapon', wondrous: 'wondrous item' };
export const RARITY_WORDS = { common: 'common', uncommon: 'uncommon', rare: 'rare', 'very-rare': 'very rare', legendary: 'legendary', artifact: 'artifact', varies: 'of varying rarity,' };
export const WEAR_WORDS = {
  feet: 'worn on the feet', hands: 'worn on the hands', wrists: 'worn on the wrists', armour: 'worn as armor', head: 'worn on the head', cloak: 'worn as a cloak', shield: 'held as a Shield',
  weapon: 'held as a weapon', ring: 'worn on a finger', neck: 'worn on the neck', waist: 'worn at the waist', body: 'worn on the body', eyes: 'worn over the eyes', orbit: 'orbiting the head',
  carried: 'carried',
};
export const ITEM_VARIANT_WORDS = {
  damageType: 'The sheet that holds it picks a damage type; each "chosen" damage type in its changes below is that type.',
  spell: 'It is a scroll of one spell, which the sheet that holds it names. Only a creature whose class spell list has that spell can read it; a spell above the level it can cast takes an ability check against DC 10 plus the spell\'s level, and on a failure the spell is lost with the scroll. Reading it needs a use below.',
};
export const FEAT_CATEGORY_WORDS = { origin: 'an Origin feat', general: 'a General feat', 'fighting-style': 'a Fighting Style feat', 'epic-boon': 'an Epic Boon feat' };
export const FEAT_FEATURE_WORDS = { 'fighting-style': 'a Fighting Style feature', spellcasting: 'a Spellcasting feature' };
export const ACTION_TIME_WORDS = { action: 'an action', bonus: 'a Bonus Action', reaction: 'a Reaction', free: 'no action' };
export const ITEM_TIER_WORDS = {
  auto: 'Tier: auto. The engine applies everything above.',
  assist: 'Tier: assist. The engine applies what is listed above as applied by the engine; the DM applies the rest of the description.',
  manual: 'Tier: manual. The DM applies this item; the engine only shows the description.',
};
export const FEAT_TIER_WORDS = {
  auto: 'Tier: auto. The engine applies everything above.',
  assist: 'Tier: assist. The engine applies what is listed above as applied by the engine; the DM applies the rest of the description.',
  manual: 'Tier: manual. The DM applies this feat; the engine only shows the description.',
};
// The keys the item linter refuses in an item's `grants` (a class's own: lintItem). A test holds this equal to the linter's refusals.
export const ITEM_NO_GRANTS = ['action', 'reaction', 'extraAttack', 'sneak', 'martialArts', 'freeCast', 'metamagic', 'metamagicMax', 'exchange', 'swap', 'restore', 'recover', 'cure', 'skills', 'expertise', 'cantrips',
  'spellLists', 'spells', 'proficiency', 'hp', 'formOf', 'triggers', 'innate'];
// Where the engine looks for a grant, apart from what a feature does for a class: features of a class only (derive.js reads them through `classFeatures`, or by the class a feature belongs to,
// and a feat's or an item's feature belongs to none), so a feat or an item that holds the key changes nothing. A test runs derive to hold this to the engine.
export const GRANTS_CLASS_ONLY = ['attune', 'spells', 'spellLists', 'cantrips'];

// What the freeCast keys say, one sentence for each. `v` is the value, `fc` the freeCast. A test holds the keys equal to HOMEBREW_TYPES.freeCast.
export const FREECAST_WORDS = {
  list: (v, fc) => `Any spell on the ${CONTENT.classes?.[v]?.name ?? shown(v)} spell list${isInt(fc?.maxLevel) ? `, of level ${fc.maxLevel} or lower` : ''}, prepared or not, with no slot; it is cast as a Magic action.`,
  maxLevel: (v) => `The highest spell level is ${v}.`,
  spells: (v, fc) => `Only ${list((Array.isArray(v) ? v : []).slice(0, 30).map((x) => nameOf('spells', x)), 'or')}, each at ${isInt(fc?.level) ? `level ${fc.level}` : 'its own level'} and its own casting time, with no slot.`,
  level: (v) => `The spell is cast as if from a slot of level ${isInt(v) ? v : '?'} (#1042): whatever grows with the slot's level (damage dice, targets, duration) is that level's, and no slot is spent. It is never lower than the spell's own level.`,
  atWill: () => 'Nothing is spent: it can be cast as often as the holder likes.',
  cost: (v) => `Each cast spends either a spell slot, as an ordinary cast would (the caster says which), or one use of the holder's feature ${shown(v?.uses)}. With none of those uses left, only the slot is left.`,
  self: () => 'It can be cast on the holder alone.',
  dark: () => 'It works only while the holder stands in Dim Light or Darkness.',
  sureSave: () => 'The holder succeeds on every saving throw the spell asks of it.',
  maxTemp: () => 'Temporary Hit Point dice the spell rolls count at their highest.',
  time: () => 'It is cast as a Magic action, whatever its own casting time.',
  forms: (v) => `The holder may also choose ${list((Array.isArray(v) ? v : []).slice(0, 20).map((x) => nameOf('monsters', x)), 'or')} as a form for a creature the spell makes.`,
  types: (v) => `A creature the spell makes may be only of the type ${list((Array.isArray(v) ? v : []).map((x) => (CREATURE_TYPES.includes(x) ? cap1(x) : 'an unreadable type')), 'or')}.`,
  ends: (v) => `The bond with a creature the spell makes also ends ${list((Array.isArray(v) ? v : []).map((x) => SUMMON_END_WORDS[x] ?? 'at an unreadable time'), 'or')}.`,
  components: () => 'The spell\'s Material component is left out: a costly one hides nothing and gives nothing to see.',
};

// What a Spell Scroll gives its spell: up to this level, the save DC and the attack bonus (engine/features.js, SCROLL_STATS). A test holds it to the engine's.
export const SCROLL_STATS = [[2, 13, 5], [4, 15, 7], [6, 17, 9], [8, 18, 10], [9, 19, 11]];
const abilList = (xs, and = 'or') => list((Array.isArray(xs) ? xs : []).slice(0, 6).map((x) => ABILITY_WORDS[x] ?? 'an unreadable ability'), and);
const conds = (xs) => list((Array.isArray(xs) ? xs : []).slice(0, 15).map((c) => (CONDITIONS.includes(c) ? `the ${cond(c)} condition` : 'a condition the reader cannot read')));
const featureNote = (id) => `Only a holder who has the feature ${shown(id)} gets anything from this.`;
const feetWord = (v) => (isInt(v) ? `${v} feet` : 'an unreadable number of feet');
const amountWord = (v) => (typeof v === 'number' ? String(v) : isObj(v) && isInt(v.perLevel) ? `${v.perLevel} for each level of the class` : isObj(v) && v.prof === 0.5 ? 'half the Proficiency Bonus, rounded down' : isObj(v) && v.prof !== undefined ? `${v.prof} times the Proficiency Bonus` : isObj(v) && isObj(v.byLevel) ? 'a number that grows with the class level' : isObj(v) && typeof v.column === 'string' ? 'a number from the class table' : isObj(v) && typeof v.mod === 'string' ? `the ${ABILITY_WORDS[v.mod] ?? 'unreadable'} modifier${isInt(v.min) ? ` (at least ${v.min})` : ''}` : 'an unreadable amount');
// Every number in an amount ({ perLevel }, { prof }, { byLevel }, { min }, a plain number), found where the entry holds it.
function amountNums(R, v, at, unit) {
  if (typeof v === 'number') return R.num(at, v, unit);
  if (!isObj(v)) return;
  for (const k of ['perLevel', 'prof', 'min']) if (typeof v[k] === 'number' && !(k === 'prof' && v[k] === 0.5)) R.num(`${at}.${k}`, v[k], unit);
  if (isObj(v.byLevel)) for (const [l, x] of Object.entries(v.byLevel)) { if (typeof x === 'number' || isDice(x)) R.num(`${at}.byLevel.${l}`, x, unit); }
}
// Every number and dice string under a value, as the test finds them (not ids, names or text).
const NOT_NUMBERS_HERE = ['id', 'name', 'source', 'text', 'manual', 'action', 'when', 'advantageIf', 'set', 'resource', 'spell', 'checked', 'spells', 'of', 'while', 'after', 'regain', 'list'];
function deepNums(R, v, at, unit, depth = 0) {
  if (depth > READER_LIMITS.depth) return;
  if (typeof v === 'number') R.num(at, v, unit);
  else if (typeof v === 'string') { if (/\d/.test(v) && isDice(v)) R.num(at, v, 'dice'); }
  else if (Array.isArray(v)) v.forEach((x, i) => deepNums(R, x, `${at}.${i}`, unit, depth + 1));
  else if (isObj(v)) for (const [k, x] of Object.entries(v)) if (!NOT_NUMBERS_HERE.includes(k)) deepNums(R, x, `${at}.${k}`, unit, depth + 1);
}

// One sentence maker per key of `grants` (GRANTS; a test holds the keys equal). `this` is the reading. `v` is the value, `at` its place in the entry.
export const GRANT_WORDS = {
  modifiers(v, at) {
    if (!Array.isArray(v) || !v.length) return this.bad(`${at} is not a list of modifiers.`);
    this.line('Changes to rolls and numbers:', 1);
    v.forEach((m, j) => this.grantMod(m, `${at}.${j}`));
  },
  aura(v, at) {
    if (!isObj(v)) return this.bad(`${at} is not an aura.`);
    this.odd(v, AURA_FIELDS, 'The aura');
    const r = v.range;
    if (isInt(r)) this.num(`${at}.range`, r, 'feet'); else if (isObj(r) && isObj(r.byLevel)) for (const [l, x] of Object.entries(r.byLevel)) { if (isInt(x)) this.num(`${at}.range.byLevel.${l}`, x, 'feet'); } else this.bad(`${at}.range is not feet.`);
    this.line(`An aura ${isInt(r) ? `${r} feet` : 'of a range that grows with the class level'} out from the holder. The holder, and every creature on the holder's side in range with no Total Cover between, get what is listed below, for as long as the holder is up and not Incapacitated. Two of the same aura do not add up.`, 1);
    if (Array.isArray(v.modifiers)) v.modifiers.forEach((m, j) => this.grantMod(m, `${at}.modifiers.${j}`, 2));
    else if (v.modifiers !== undefined) this.bad(`${at}.modifiers is not a list.`);
    if (v.immune !== undefined) { if (Array.isArray(v.immune) && v.immune.length && v.immune.every((c) => CONDITIONS.includes(c))) this.line(`Immunity to ${conds(v.immune)}: a creature in the aura is not given ${v.immune.length > 1 ? 'any of them' : 'it'}.`, 2); else this.bad(`${at}.immune is not a list of conditions.`); }
    if (v.modifiers === undefined && v.immune === undefined) this.bad(`${at} gives neither modifiers nor immunities.`);
  },
  cure(v) {
    if (!isObj(v) || !Array.isArray(v.conditions)) return this.bad('`cure` is not { of, conditions }.');
    this.line(`Adds ${conds(v.conditions)} to what the holder's pool of healing ${shown(v.of)} can remove, at that pool's own cost. ${featureNote(v.of)}`, 1);
  },
  freeCast(v, at) { this.freeCastLines(v, at); },
  // `innate` (docs/specs/species.md, S2; derive.js, `innateOf`): spells known outside every class's count, cast with the ability the sheet chose for the species
  // (or the one a class's feature names); `pick` leaves a choice to the sheet.
  innate(v, at) {
    if (!isObj(v)) return this.bad(`${at} is not { spells, pick, ability }.`);
    this.odd(v, ['spells', 'pick', 'ability'], 'The innate spells');
    const ids = Array.isArray(v.spells) && v.spells.every((x) => typeof x === 'string') ? v.spells.slice(0, 10) : null;
    if (v.spells !== undefined && !ids) this.bad(`${at}.spells is not a list of spell ids.`);
    const how = this.kind === 'species' ? 'the ability the sheet chose for the species' : Object.hasOwn(ABILITY_WORDS, v.ability) ? ABILITY_WORDS[v.ability] : null;
    if (!how) { this.bad(`${at}.ability is not an ability.`); this.dm('Saying which ability these spells are cast with: the engine cannot tell, and gives none of them.'); }
    const p = v.pick;
    if (p !== undefined && !(isObj(p) && typeof p.list === 'string' && isInt(p.level) && isInt(p.n))) return this.bad(`${at}.pick is not { list, level, n }.`);
    if (p) { this.num(`${at}.pick.level`, p.level, 'spell level'); this.num(`${at}.pick.n`, p.n, 'spells'); }
    const what = p ? `${p.n} ${p.level === 0 ? `cantrip${p.n === 1 ? '' : 's'}` : `level ${p.level} spell${p.n === 1 ? '' : 's'}`} of the ${nameOf('classes', p.list)} list` : null;
    if (ids?.length) this.line(`The holder knows ${list(ids.map((x) => nameOf('spells', x)), 'and')} and always has ${ids.length === 1 ? 'it' : 'them'} ready, cast with ${how ?? 'an ability the reader cannot read'}. ${ids.length === 1 ? 'It counts' : 'They count'} against no class's cantrips or prepared spells; a spell the table does not have is left out.`, 1);
    if (p) this.line(ids?.length ? `The sheet may name ${what} in ${ids.length === 1 ? 'its' : 'their'} place; until it does, the spell${ids.length === 1 ? '' : 's'} above stand${ids.length === 1 ? 's' : ''}. The engine does not change the pick in play: the DM sets it on the sheet.`
      : `The sheet names ${what}, known and always ready, cast with ${how ?? 'an ability the reader cannot read'}; a sheet that names none is refused. The engine does not change the pick in play: the DM sets it on the sheet.`, 1);
    if (!ids?.length && !p) this.bad(`${at} names no spells and no pick.`);
  },
  conditionImmune(v) {
    if (!Array.isArray(v) || !v.length || !v.every((c) => CONDITIONS.includes(c))) return this.bad('`conditionImmune` is not a list of conditions.');
    this.line(`Immune to ${conds(v)}: the engine never gives the holder ${v.length > 1 ? 'any of them' : 'that condition'}.`, 1);
  },
  metamagic(v, at) {
    if (!isObj(v)) return this.bad(`${at} is not { id, cost, pool }.`);
    if (isInt(v.cost)) this.num(`${at}.cost`, v.cost, 'points'); else this.bad(`${at}.cost is not a whole number.`);
    this.line(`Teaches the holder the Metamagic option ${shown(v.id)}: a spell may carry it for ${isInt(v.cost) ? v.cost : '?'} point${v.cost === 1 ? '' : 's'} of the pool ${shown(v.pool)}.`, 1);
  },
  metamagicMax(v, at) {
    if (!isObj(v) || !isInt(v.n)) return this.bad(`${at} is not { n, while }.`);
    this.num(`${at}.n`, v.n, 'options');
    this.line(`A spell may carry up to ${v.n} Metamagic options while the holder's feature ${shown(v.while)} has its effect going.`, 1);
  },
  exchange(v, at) {
    if (!isObj(v) || !isObj(v.costs) || !isObj(v.minLevel)) return this.bad(`${at} is not { costs, minLevel }.`);
    for (const [l, x] of Object.entries(v.costs)) if (isInt(x)) this.num(`${at}.costs.${l}`, x, 'points');
    for (const [l, x] of Object.entries(v.minLevel)) if (isInt(x)) this.num(`${at}.minLevel.${l}`, x, 'class level');
    this.line(`Lets the holder trade the feature's points for spell slots and the other way round. A slot of level ${list(Object.keys(v.costs).slice(0, 9))} costs ${list(Object.values(v.costs).slice(0, 9).map(String))} points, and it can be made from the class level ${list(Object.values(v.minLevel).slice(0, 9).map(String))}.`, 1);
  },
  swap(v, at) {
    if (!Array.isArray(v) || !v.length) return this.bad(`${at} is not a list of swaps.`);
    const side = (x, give) => (!isObj(x) ? 'something unreadable' : x.slot !== undefined ? (give ? 'a spell slot of its choosing' : `a level ${isInt(x.slot) ? x.slot : '?'} spell slot`) : `${isInt(x.n) ? x.n : 1} use${isInt(x.n) && x.n > 1 ? 's' : ''} of ${shown(x.resource)}`);
    for (const [i, w] of v.slice(0, 4).entries()) {
      if (!isObj(w)) { this.bad(`${at}[${i}] is not { id, give, get }.`); continue; }
      const when = [w.onlyEmpty === true ? 'only when it has none of the pool left' : '', w.per === 'turn' ? 'once on each of the holder\'s turns' : w.per === 'use' ? 'for one use of this feature' : ''].filter(Boolean);
      this.line(`With no action, the holder gives ${side(w.give, true)} for ${side(w.get, false)}${when.length ? `, ${list(when)}` : ''}.${isObj(w.give) && isObj(w.get) && (w.give.resource || w.get.resource) ? ` ${featureNote(w.give.resource ?? w.get.resource)}` : ''}`, 1);
    }
  },
  restore(v, at) {
    if (!isObj(v)) return this.bad(`${at} is not { of, max }.`);
    amountNums(this, v.max, `${at}.max`, 'points');
    this.line(`On a Short Rest, for one use of this feature, the pool ${shown(v.of)} gets back up to ${amountWord(v.max)} points. ${featureNote(v.of)}`, 1);
  },
  action(v, at) { this.actionLines(v, at); },
  reaction(v, at) {
    if (!isObj(v)) return this.bad(`${at} is not a reaction.`);
    const dm = (x) => this.dm(x);
    if (v.on === 'saveFailed') {
      if (isInt(v.range)) this.num(`${at}.range`, v.range, 'feet');
      return this.line(`A Reaction, taken by a standing instruction: when the holder or an ally within ${isInt(v.range) ? v.range : '?'} feet fails a saving throw against an effect that would apply ${conds(v.conditions)}, the save is rolled again with Advantage.`, 1);
    }
    // A Reaction to damage that spends a use of its feature (docs/specs/species.md, S10; engine/resolve.js `lessenDamage`, `strikeSource`).
    if (v.on === 'damaged' && v.cut !== undefined) {
      if (!isObj(v.cut) || !isDice(v.cut.dice)) return this.bad(`${at}.cut is not { dice, add }.`);
      this.num(`${at}.cut.dice`, v.cut.dice, 'dice');
      if (Array.isArray(v.cut.add)) v.cut.add.forEach((x, j) => amountNums(this, x, `${at}.cut.add.${j}`, 'amount'));
      const add = Array.isArray(v.cut.add) && v.cut.add.length ? ` plus ${list(v.cut.add.map((x) => (isObj(x) && typeof x.mod === 'string' && ABILITY_WORDS[x.mod] ? `the ${ABILITY_WORDS[x.mod]} modifier` : amountWord(x))), 'and')}` : '';
      return this.line(`A Reaction, taken by a standing instruction ("never" until it is set to "always" or "ask"): when the holder takes damage, of any kind and from anything, and the feature has a use left, the use and the Reaction are spent and the damage is reduced by ${v.cut.dice}${add}, before Resistance is counted.`, 1);
    }
    if (v.on === 'damaged' && v.effects !== undefined) {
      if (isInt(v.within)) this.num(`${at}.within`, v.within, 'feet'); else this.bad(`${at}.within is not a whole number of feet.`);
      this.line(`A Reaction, taken by a standing instruction ("never" until it is set to "always" or "ask"): when the holder takes damage from a creature within ${isInt(v.within) ? v.within : '?'} feet and is still up, and the feature has a use left, the use and the Reaction are spent and what follows happens to that creature. A creature of the party does not answer one the party does not know is there.`, 1);
      return this.stepsUnder(v.effects, `${at}.effects`, 'that creature', undefined, 2);
    }
    if (v.on === 'damaged' && v.resist === true) return this.line('A Reaction, taken by a standing instruction: when the holder takes damage, it gains Resistance to that type of damage to the end of the turn.', 1);
    if (v.on === 'damaged') {
      if (isInt(v.within)) this.num(`${at}.within`, v.within, 'feet');
      return this.line(`A Reaction, taken by a standing instruction: when a hostile creature within ${isInt(v.within) ? v.within : '?'} feet damages the holder, the holder makes one melee attack against it.`, 1);
    }
    if (v.on === 'attacks') {
      if (typeof v.of !== 'string') this.bad(`${at}.of is not a feature id.`);
      if (v.attack !== 'melee') this.bad(`${at}.attack is not "melee".`);
      if (this.kind !== 'subclass') dm('Making a Reaction attack when a creature under an effect attacks: the engine does not.');
      this.line(`A Reaction, taken by a standing instruction: when a hostile creature that is under the lasting effect of the feature ${shown(v.of)}, which this holder made, makes an attack with the Attack action or with one of its own actions (each attack of a Multiattack), the holder makes one melee weapon attack against it first, before that attack is rolled.`, 1);
      this.line(`The creature is under the effect when the effect holds something on it, or on the holder against it alone. The holder must sense that creature, and it must be within the reach of one of the holder's melee weapons with no wall between (an Unarmed Strike is not a weapon attack here). ${featureNote(v.of)}`, 2);
      return this.line('If that attack drops the creature, its attack is not made. It is not set off by a spell attack, an Opportunity Attack or another Reaction attack, a Grapple or a Shove, or an attack that only starts the fight.', 2);
    }
    if (v.on === 'rolled') {      // another creature's roll (docs/specs/prompts.md, stage P5): Cutting Words, Boon of Fate
      const KINDS = { attack: 'an attack roll', check: 'an ability check', save: 'a saving throw', damage: 'a damage roll' };
      const of = Array.isArray(v.of) && v.of.length && v.of.every((k) => Object.hasOwn(KINDS, k)) ? v.of : null;
      if (!of) this.bad(`${at}.of is not a list of rolls.`);
      if (v.when !== 'success' && v.when !== 'either') this.bad(`${at}.when is not "success" or "either".`);
      if (isInt(v.within)) this.num(`${at}.within`, v.within, 'feet'); else this.bad(`${at}.within is not a number of feet.`);
      const die = isDice(v.dice) ? v.dice : isObj(v.dice) && typeof v.dice.die === 'string' ? `the die of ${shown(v.dice.die)}` : null;
      if (isDice(v.dice)) this.num(`${at}.dice`, v.dice, 'dice'); else if (!die) this.bad(`${at}.dice is not dice or { die }.`);
      const d20 = (of ?? []).filter((k) => k !== 'damage'), rolls = v.when === 'either' ? `succeeds on or fails ${list(d20.map((k) => KINDS[k]), 'or')}`
        : [d20.length ? `succeeds on ${list(d20.map((k) => KINDS[k]), 'or')}` : '', (of ?? []).includes('damage') ? 'makes a damage roll' : ''].filter(Boolean).join(' or ');
      this.line(`${v.free === true ? 'No Reaction is spent' : 'A Reaction'}${typeof v.cost === 'string' ? `${v.free === true ? ', but' : ' and'} a use of ${shown(v.cost)}` : ''}: when a creature within ${isInt(v.within) ? v.within : '?'} feet${v.sees === true ? ' that the holder can see' : ''} ${rolls || 'makes a roll'}, ${die ?? '?'} is rolled and ${v.when === 'either' ? 'added to the roll or taken off it, as the holder chooses' : 'taken off the roll'}, and the outcome is worked out again.`, 1);
      if (v.once === true) this.line('Once until the holder rolls Initiative or finishes a Short or Long Rest.', 2);
      this.line(`By the holder's standing instruction (never, or ask${(of ?? []).includes('damage') ? '; damage rolls only when it is set to ask at those too' : ''}): a player is asked ${v.when === 'either' ? "at any creature's roll, the holder's own too" : "at a foe's roll"}, and only about a creature the party knows of. The DM's creatures are never asked${v.when === 'either' ? '' : "; used on an ally's roll, it is the DM's by hand"}.`, 2);
      return;
    }
    if (v.on !== 'hit') { dm(`The reaction at ${at}.`); return this.bad(`${at}: a reaction is set off by a hit, a failed save, damage or an attack by a creature under the holder's effect.`); }
    let cut = 'half';
    if (v.cut !== 'half') {
      if (isObj(v.cut) && isDice(v.cut.dice)) { this.num(`${at}.cut.dice`, v.cut.dice, 'dice'); cut = `${v.cut.dice}${Array.isArray(v.cut.add) && v.cut.add.length ? ' plus an amount that grows with the class' : ''}`; if (Array.isArray(v.cut.add)) v.cut.add.forEach((x, j) => amountNums(this, x, `${at}.cut.add.${j}`, 'amount')); } else this.bad(`${at}.cut is not "half" or { dice, add }.`);
    }
    this.line(`A Reaction, taken by a standing instruction: when an attack roll hits the holder${v.seen === true ? ' and the holder can see the attacker' : ''}${Array.isArray(v.types) && v.types.length ? `, if it deals ${list(v.types.filter((t) => DAMAGE_TYPES.includes(t)), 'or')} damage` : ''}, the damage is cut by ${cut === 'half' ? 'half' : cut}.`, 1);
  },
  ac(v, at) {
    if (!isObj(v) || !isInt(v.base)) return this.bad(`${at} is not { base, abilities, shield }.`);
    this.num(`${at}.base`, v.base, 'Armor Class');
    this.line(`While wearing no armor${v.shield === true ? '' : ' and holding no Shield'}, Armor Class is ${v.base} plus the ${abilList(v.abilities, 'and')} modifier${Array.isArray(v.abilities) && v.abilities.length > 1 ? 's' : ''}, if that is more than the plain 10 plus Dexterity.`, 1);
  },
  armouredAc(v, at) { if (!isInt(v)) return this.bad(`${at} is not a whole number.`); this.num(at, v, 'Armor Class'); this.line(`+${v} Armor Class while the holder wears armor.`, 1); },
  speed(v, at) {
    if (!isObj(v)) return this.bad(`${at} is not { add, unless }.`);
    amountNums(this, v.add, `${at}.add`, 'feet');
    this.line(`${amountWord(v.add)} feet added to the holder's Speed${v.unless === 'heavy' ? ', except in heavy armor' : v.unless === 'armour' ? ', except in any armor' : ''}.`, 1);
  },
  speeds(v, at) {
    if (Array.isArray(v)) {
      this.line(`A ${list(v.filter((m) => ['climb', 'swim'].includes(m)))} speed equal to the holder's Speed.`, 1);
      if (v.includes('swim') && !MOVE_ENGINE.swim) { this.line('The engine does not move a creature by a swim speed: it stays on the sheet, and the DM lets it swim by hand.', 2); this.dm('Moving the holder by its swim speed.'); }
      return;
    }
    if (!isObj(v)) return this.bad(`${at} is not a list or a table of speeds.`);
    const ok = Object.entries(v).filter(([m, x]) => ['climb', 'swim', 'fly'].includes(m) && isInt(x));
    for (const [m, x] of ok) this.num(`${at}.${m}`, x, 'feet');
    this.line(`Speeds: ${list(ok.map(([m, x]) => `${m} ${x} feet`))}, each at least that, never less than the holder already has.`, 1);
    if (ok.some(([m]) => m === 'swim') && !MOVE_ENGINE.swim) { this.line('The engine does not move a creature by a swim speed: it stays on the sheet, and the DM lets it swim by hand.', 2); this.dm('Moving the holder by its swim speed.'); }
  },
  senses(v, at) {
    if (!isObj(v)) return this.bad(`${at} is not a table of senses.`);
    const ok = Object.entries(v).filter(([k, x]) => Object.hasOwn(SENSE_WORDS, k) && isInt(x));
    for (const [k, x] of ok) this.num(`${at}.${k}`, x, 'feet');
    this.line(`Senses: ${list(ok.map(([k, x]) => `${k} ${x} feet`))}; a sense the holder already has at a longer range stays as it is.`, 1);
  },
  saves(v, at) {
    if (v === 'all') return this.line('Proficiency in every saving throw.', 1);
    if (!Array.isArray(v)) return this.bad(`${at} is not "all" or a list of abilities.`);
    this.line(`Proficiency in ${abilList(v, 'and')} saving throws.`, 1);
  },
  extraAttack(v, at) { if (!isInt(v)) return this.bad(`${at} is not a whole number.`); this.num(at, v, 'attacks'); this.line(`${v} more attack${v === 1 ? '' : 's'} when the holder takes the Attack action (the most of any feature, not the sum).`, 1); },
  sneak(v, at) { amountNums(this, v, at, 'dice'); this.line(`Sneak Attack damage of ${amountWord(v)}d6.`, 1); },
  rangedAttack(v, at) { if (!isInt(v)) return this.bad(`${at} is not a whole number.`); this.num(at, v, 'to hit'); this.line(`+${v} to the holder's attack rolls with ranged weapons (not thrown ones).`, 1); },
  spells(v, at) {
    if (!Array.isArray(v) || !v.every((x) => typeof x === 'string')) return this.bad(`${at} is not a list of spell ids.`);
    this.line(`Names ${list(v.slice(0, 30).map((x) => nameOf('spells', x)))} among the spells a class always has prepared.${this.kind === 'subclass' ? ' They do not count against the number the class prepares, and a spell the table does not have is left out.' : ' A feat or an item belongs to no class, so the engine adds nothing from it.'}`, 1);
    if (this.kind !== 'subclass') this.dm(`Letting the holder cast ${list(v.slice(0, 30).map((x) => nameOf('spells', x)))}: the engine does not add them.`);
  },
  martialArts(v, at) { amountNums(this, v, at, 'die'); this.line(`A martial arts die of ${amountWord(v)} for unarmed strikes while the holder wears no armor and holds no Shield.`, 1); },
  hp(v, at) { amountNums(this, v, at, 'Hit Points'); this.line(`${amountWord(v)} Hit Points added to the holder's maximum.`, 1); },
  bonusActs(v) {
    if (!Array.isArray(v) || !v.length || !v.every((x) => BONUS_ACTS.includes(x))) return this.bad('`bonusActs` is not a list of dash, disengage and hide.');
    this.line(`The holder may ${list(v, 'or')} as a Bonus Action.`, 1);
  },
  expertise(v, at) { if (!isInt(v)) return this.bad(`${at} is not a whole number.`); this.num(at, v, 'skills'); this.line(`Expertise in ${v} more skill${v === 1 ? '' : 's'} the holder is already proficient in, chosen on its sheet.`, 1); },
  skills(v, at) {
    if (!isObj(v) || !isInt(v.n)) return this.bad(`${at} is not { n, from }.`);
    this.num(`${at}.n`, v.n, 'skills');
    if (Array.isArray(v.from)) {
      // From a short list (#544): picked on the sheet's choices for this feature, and the Expertise is in the same skills.
      const names = v.from.filter((k) => typeof k === 'string' && Object.hasOwn(SKILLS, k)).slice(0, 20).map((k) => cap1(k.replace(/-/g, ' ')));
      if (!names.length) return this.bad(`${at}.from is not a list of skills.`);
      if (v.n === v.from.length) {      // as many as the list: given outright, nothing to choose (the 2014 Half-Orc's Menacing)
        this.line(`Proficiency in ${list(names)}, with nothing to choose.`, 1);
        if (v.expertise === true) this.line(`The holder has Expertise in ${v.n === 1 ? 'it' : 'them'}: the Proficiency Bonus is doubled for checks with ${v.n === 1 ? 'that skill' : 'those skills'}.`, 1);
        return;
      }
      this.line(`${v.n} skill${v.n === 1 ? '' : 's'}, chosen on the holder's sheet from ${list(names, 'or')}; ${this.kind === 'species' ? 'a sheet that lists the chosen skill among its background\'s skills too is told to take it out' : 'one the holder already has may be chosen, and gives no second proficiency'}.`, 1);
      if (v.expertise === true) this.line(`The holder has Expertise in ${v.n === 1 ? 'it' : 'them'}: the Proficiency Bonus is doubled for checks with ${v.n === 1 ? 'that skill' : 'those skills'}.`, 1);
      return;
    }
    this.line(`${v.n} more skill${v.n === 1 ? '' : 's'}, chosen on the holder's sheet from ${v.from === 'any' ? 'any skill' : 'its class\'s list'}.`, 1);
  },
  abilityBonus(v, at) {
    if (!isObj(v)) return this.bad(`${at} is not a table of ability bonuses.`);
    const ok = Object.entries(v).filter(([k, x]) => (ABILITIES.includes(k) || k === 'max') && isInt(x));
    for (const [k, x] of ok) this.num(`${at}.${k}`, x, k === 'max' ? 'score' : 'points');
    const gains = ok.filter(([k]) => k !== 'max');
    this.line(`${list(gains.map(([k, x]) => `${signed(x)} ${ABILITY_WORDS[k]}`))}, ${isInt(v.max) ? `up to a score of ${v.max}` : 'up to 30'}; a score already higher is left as it is.`, 1);
  },
  cantrips(v, at) {
    if (!isInt(v)) return this.bad(`${at} is not a whole number.`);
    this.num(at, v, 'cantrips');
    this.line(`${v} more cantrip${v === 1 ? '' : 's'} known by a class that knows cantrips.${this.kind === 'subclass' ? ' The sheet is checked against the larger number.' : ' A feat or an item belongs to no class, so the engine adds none.'}`, 1);
    if (this.kind !== 'subclass') this.dm('Giving the holder the extra cantrips: the engine does not add them.');
  },
  proficiency(v) {
    if (!isObj(v)) return this.bad('`proficiency` is not { weapons, armour }.');
    const bits = [];
    // `martial`, and (#544) weapons named by id: a weapon of the SRD or of the pack, trained by name.
    const named = Array.isArray(v.weapons) ? v.weapons.filter((w) => typeof w === 'string' && w !== 'martial').slice(0, 12) : [];
    if (Array.isArray(v.weapons) && v.weapons.length > named.length) bits.push('martial weapons');
    if (named.length) bits.push(`the ${list(named.map((w) => nameOf('weapons', w)))}, which it names`);
    if (Array.isArray(v.armour) && v.armour.length) bits.push(`${list(v.armour.filter((c) => ARMOUR_CATEGORIES.includes(c)))} armor`);
    this.line(`Training with ${list(bits) || 'nothing the reader can read'}.`, 1);
  },
  recover(v, at) {
    if (!isObj(v) || !isInt(v.max)) return this.bad(`${at} is not { levels, max }.`);
    this.num(`${at}.max`, v.max, 'levels');
    this.line(`On a Short Rest, the holder gets back spell slots whose levels add up to half its class level, rounded up, none above level ${v.max}.`, 1);
  },
  resist(v) {
    if (!Array.isArray(v) || !v.every((t) => DAMAGE_TYPES.includes(t))) return this.bad('`resist` is not a list of damage types.');
    this.line(`Resistance to ${list(v)} damage: such damage is halved.`, 1);
  },
  critOn(v, at) { if (!isInt(v)) return this.bad(`${at} is not a whole number.`); this.num(at, v, 'd20 roll'); this.line(`The holder's attack rolls are Critical Hits on a roll of ${v} or more.`, 1); },
  spellLists(v) { this.line(`Opens the spell list${Array.isArray(v) && v.length > 1 ? 's' : ''} of ${list((Array.isArray(v) ? v : []).slice(0, 20).map(shown))} to a class's spell picks.${this.kind === 'subclass' ? '' : ' A feat or an item belongs to no class, so the engine adds nothing.'}`, 1); if (this.kind !== 'subclass') this.dm('Opening those spell lists: the engine does not.'); },
  setAbility(v, at) {
    if (!isObj(v)) return this.bad(`${at} is not a table of scores.`);
    const ok = Object.entries(v).filter(([k, x]) => ABILITIES.includes(k) && isInt(x));
    for (const [k, x] of ok) this.num(`${at}.${k}`, x, 'score');
    this.line(`${list(ok.map(([k, x]) => `${ABILITY_WORDS[k]} becomes ${x}`))}, unless it is already as high.`, 1);
  },
  bareAc(v, at) { if (!isInt(v)) return this.bad(`${at} is not a whole number.`); this.num(at, v, 'Armor Class'); this.line(`+${v} Armor Class while the holder wears no armor and holds no Shield.`, 1); },
  senseRange(v, at) {
    if (!isObj(v)) return this.bad(`${at} is not a table of senses.`);
    const ok = Object.entries(v).filter(([k, x]) => Object.hasOwn(SENSE_WORDS, k) && isInt(x));
    for (const [k, x] of ok) this.num(`${at}.${k}`, x, 'feet');
    this.line(`${cap1(list(ok.map(([k, x]) => `${k}: ${x} feet`)))} added to the range of the holder's own sense of that kind, or the whole range of it for a holder who has none.`, 1);
  },
  moveWith(v) { this.line(`When the holder starts the effect of the feature ${shown(v?.of)} with its action, it also gets up to half its Speed of movement that turn. ${featureNote(v?.of)}`, 1); },
  brutal(v, at) {
    if (!isObj(v) || !Array.isArray(v.options)) return this.bad(`${at} is not { after, dice, options }.`);
    if (v.dice !== undefined) { if (isDice(v.dice)) this.num(`${at}.dice`, v.dice, 'dice'); else this.bad(`${at}.dice is not dice${diceWhy(v.dice)}.`); }
    deepNums(this, v.options, `${at}.options`, 'amount');
    const names = v.options.filter(isObj).map((o) => (typeof o.name === 'string' && o.name.trim() ? qt(o.name, 40) : 'an unnamed option'));
    this.line(`Gives a hit one more effect: ${v.after !== undefined ? `once a turn, after the feature ${shown(v.after)} was used that turn, the holder may give up Advantage on one Strength attack roll; on a hit it deals ${isDice(v.dice) ? v.dice : '(unreadable dice)'} more damage of the attack's type and` : 'the holder may add to the options of its Brutal Strike:'} one of ${list(names, 'or')} happens to the target. The engine runs it only for a holder who has that feature.`, 1);
  },
  relentless(v, at) {
    // `{ hp }` alone (docs/specs/species.md, S7; engine/resolve.js `relentless`): no effect need be going and no save is made; it spends a use of its feature.
    if (isObj(v) && Object.keys(v).length === 1 && v.hp !== undefined) {
      amountNums(this, v.hp, `${at}.hp`, 'Hit Points');
      return this.line(`When the holder drops to 0 Hit Points without being killed outright, and this feature has a use left, the use is spent and the holder is left with ${amountWord(v.hp)} Hit Point${v.hp === 1 ? '' : 's'} instead. No save is made and nobody is asked; with no use left nothing happens.`, 1);
    }
    if (!isObj(v) || !isInt(v.dc) || !isInt(v.step)) return this.bad(`${at} is not { while, dc, step, hp }.`);
    this.num(`${at}.dc`, v.dc, 'DC'); this.num(`${at}.step`, v.step, 'DC');
    amountNums(this, v.hp, `${at}.hp`, 'Hit Points');
    this.line(`When the holder would drop to 0 Hit Points without dying outright, while its feature ${shown(v.while)} has its effect going, it makes a Constitution saving throw against DC ${v.dc}, ${v.step} more for each earlier use since its last rest. On a success it is left with ${amountWord(v.hp)} Hit Points instead. ${featureNote(v.while)}`, 1);
  },
  initiative(v, at) {
    if (!isObj(v)) return this.bad(`${at} is not { regain }.`);
    if (isInt(v.upTo)) this.num(`${at}.upTo`, v.upTo, 'uses');
    if (v.heal !== undefined) amountNums(this, v.heal, `${at}.heal`, 'Hit Points');
    this.line(`When the holder rolls Initiative, the feature ${shown(v.regain)} gets back ${isInt(v.upTo) ? `uses up to ${v.upTo}` : 'all its uses'}${v.heal !== undefined ? ` and the holder regains ${amountWord(v.heal)} Hit Points${v.addLevel === true ? ' plus its class level' : ''}` : ''}. ${featureNote(v.regain)}`, 1);
  },
  formOf(v, at) {
    if (!isObj(v)) return this.bad(`${at} is not { of, maxCr, types, typesMaxCr, forms, tempHp, cost }.`);
    this.odd(v, ['of', 'maxCr', 'types', 'typesMaxCr', 'forms', 'tempHp', 'cost'], 'The form grant');
    const parts = [];
    if (v.maxCr !== undefined) {
      const crs = typeof v.maxCr === 'number' ? [[null, v.maxCr]] : isObj(v.maxCr) && isObj(v.maxCr.byLevel) ? Object.entries(v.maxCr.byLevel).filter(([, x]) => typeof x === 'number') : [];
      for (const [l, x] of crs) this.num(l === null ? `${at}.maxCr` : `${at}.maxCr.byLevel.${l}`, x, 'Challenge Rating');
      parts.push(typeof v.maxCr === 'number' ? `lets its forms be of Challenge Rating ${crText(v.maxCr)} or lower where that is higher than they already may be`
        : `lets its forms be of a Challenge Rating that grows with the class level (${list(crs.slice(0, 20).map(([l, x]) => `${crText(x)} from level ${l}`))}), where that is higher than they already may be`);
    }
    if (v.types !== undefined) parts.push(`adds ${list((Array.isArray(v.types) ? v.types : []).slice(0, 15).map((t) => (CREATURE_TYPES.includes(t) ? `${t} creatures` : 'a creature type the engine does not know')))} to the forms it may take`);
    // #525: a rating for the added types alone, and named forms.
    if (v.typesMaxCr !== undefined) {
      const crs = typeof v.typesMaxCr === 'number' ? [[null, v.typesMaxCr]] : isObj(v.typesMaxCr) && isObj(v.typesMaxCr.byLevel) ? Object.entries(v.typesMaxCr.byLevel).filter(([, x]) => typeof x === 'number') : [];
      for (const [l, x] of crs) this.num(l === null ? `${at}.typesMaxCr` : `${at}.typesMaxCr.byLevel.${l}`, x, 'Challenge Rating');
      parts.push(typeof v.typesMaxCr === 'number' ? `lets the forms of those added types alone be of Challenge Rating ${crText(v.typesMaxCr)} or lower, whatever the feature's own limit is`
        : `lets the forms of those added types alone be of a Challenge Rating that grows with the class level (${list(crs.slice(0, 20).map(([l, x]) => `${crText(x)} from level ${l}`))}), whatever the feature's own limit is, and adds none of them before the first of those levels`);
    }
    if (v.forms !== undefined) parts.push(`adds ${list((Array.isArray(v.forms) ? v.forms : []).slice(0, 20).map((m) => (typeof m === 'string' ? shown(m) : 'a form the engine cannot read')))} to the forms it may take, each by name, of any type and any Challenge Rating`);
    if (v.tempHp !== undefined) { amountNums(this, v.tempHp, `${at}.tempHp`, 'Temporary Hit Points'); parts.push(`gives ${amountWord(v.tempHp)} more Temporary Hit Points on taking a form`); }
    this.line(`Changes the form of the feature ${shown(v.of)}: it ${parts.length ? list(parts) : 'changes nothing the reader knows'}.${this.kind === 'subclass' ? '' : ' A feat or an item belongs to no class, so the engine adds nothing.'}`, 1);
    if (v.typesMaxCr !== undefined) this.line('Another grant of the same subclass that raises the limit of every form does not lift these types above this rating; another that adds the same types with no rating of its own gives them the higher of its limit and this one.', 2);
    if (isObj(v.cost)) {
      if (isInt(v.cost.n)) this.num(`${at}.cost.n`, v.cost.n, 'uses');
      this.line(`${Array.isArray(v.types) || Array.isArray(v.forms) ? `A form ${Array.isArray(v.types) && Array.isArray(v.forms) ? 'of a type it adds or one it names' : Array.isArray(v.types) ? 'of a type it adds' : 'it names'}` : 'Every form'} spends ${isInt(v.cost.n) ? v.cost.n : 1} use${v.cost.n > 1 ? 's' : ''} of the feature ${shown(v.cost.resource)} instead of a use of ${shown(v.of)}, and is refused when the holder has too few. ${featureNote(v.of)}`, 2);
    }
    if (this.kind !== 'subclass') this.dm('Changing the form of a feature: the engine does not.');
  },
  triggers(v, at) {
    if (!isObj(v)) return this.bad(`${at} is not { attackAction, opportunityHit }.`);
    this.odd(v, ['attackAction', 'opportunityHit'], 'The trigger list');
    const off = this.kind === 'subclass' ? '' : ' A feat or an item belongs to no class, so the engine adds nothing.';
    if (v.attackAction !== undefined) {
      const a = v.attackAction, mods = isObj(a) && Array.isArray(a.modifiers) ? a.modifiers.slice(0, 5) : null;
      if (!mods) this.bad(`${at}.attackAction is not { modifiers }.`);
      else {
        const said = mods.map((m, i) => (isObj(m) ? modPhrase.call(this, m, `${at}.attackAction.modifiers[${i}]`) : 'a change the reader cannot read'));
        this.line(`When the holder takes the Attack action on its own turn in a fight, it gets ${list(said)} until the end of that turn, once a turn. A second Attack action in the turn (Action Surge) adds nothing more.${mods.some((m) => isObj(m) && m.on === 'speed' && m.op === 'add') ? ' A Speed it adds is also added to the movement it has left, at once.' : ''}${off}`, 1);
      }
    }
    if (v.opportunityHit !== undefined) {
      if (!isObj(v.opportunityHit) || v.opportunityHit.move !== 'half') this.bad(`${at}.opportunityHit is not { move: "half" }.`);
      else this.line(`When the holder's Opportunity Attack hits, it may move up to half its Speed (rounded down to 5 feet), and that movement provokes no Opportunity Attacks. The engine finishes the mover's whole move first, so the holder spends this movement afterwards, with a move of its own, before that turn ends; it does not move in between the mover's steps, and it can do nothing else with it. A holder that rides or is ridden is moved by the DM.${off}`, 1);
    }
    if (this.kind !== 'subclass') this.dm('Giving the holder what these triggers give: the engine does not.');
  },
  persist(v) { this.line(`The lasting effect of the feature ${shown(v?.of)} lasts its whole time without being renewed, and ends early only when the holder is Unconscious. ${featureNote(v?.of)}`, 1); },
  reroll(v, at) {
    if (!isObj(v)) return this.bad(`${at} is not { cost }.`);
    if (v.add !== undefined) amountNums(this, v.add, `${at}.add`, 'bonus');
    if (v.on === 'd20' && v.set === 20) return this.line(`When the holder fails a D20 Test it may turn the roll into a 20, for one use of the feature ${shown(v.cost)}. ${featureNote(v.cost)}`, 1);
    if (v.on === 'spellAttack') return this.line(`When the holder misses with a spell's attack roll it may roll the d20 again, for one use of ${shown(v.cost)}, and must keep the new roll. ${featureNote(v.cost)}`, 1);
    this.line(`When the holder fails a saving throw it may roll it again${v.add !== undefined ? `, adding ${amountWord(v.add)}` : ''}, for one use of the feature ${shown(v.cost)}, and must keep the new roll. ${featureNote(v.cost)}`, 1);
  },
  missed(v) { this.line(`When the holder misses with an attack roll, it gets a modifier against that target only, until the ${isObj(v) && isObj(v.ends) && v.ends.on === 'turnStart' ? 'start' : 'end'} of its next turn: ${isObj(v) && isObj(v.modifier) && HOOKS.includes(v.modifier.on) && OPS.includes(v.modifier.op) ? modPhrase.call(this, v.modifier, 'grants.missed.modifier') : 'a change the reader cannot read'}.`, 1); },
  evasion() { this.line('A Dexterity save for half damage does no damage on a success and half on a failure, while the holder is not Incapacitated.', 1); },
  // Luck and Halfling Nimbleness (docs/specs/species.md, S11 and S12; engine/rolls.js `d20`, engine/world.js `moveOptions`).
  lucky(v, at) { if (v !== true) return this.bad(`${at} is not true.`); this.line('When a d20 the holder rolls for an attack roll, an ability check (Initiative is one) or a saving throw (a Death Saving Throw is one) shows a 1, it is rolled again, once, and the new roll is used whatever it shows. Nobody is asked: a new roll is never worse than a 1. With Advantage or Disadvantage each d20 that shows a 1 is rolled again.', 1); },
  nimble(v, at) { if (v !== true) return this.bad(`${at} is not true.`); this.line('The holder may move through the space of any creature at least one size larger than itself, whoever it is. It may not end its move there (nobody ends a move in another creature\'s space), and a hostile creature\'s space still costs twice the movement.', 1); },
  surfaces() { this.line('While the holder wears no armor and holds no Shield, it moves across water without falling in, and may not stop there. Vertical surfaces are the DM\'s.', 1); this.dm('Letting the holder run up a vertical surface.'); },
  selfCure(v) { this.line(`At the end of each of the holder's turns, one of ${conds(isObj(v) ? v.conditions : [])} it has ends (the first of the list).`, 1); },
  allTypes(v) { this.line(`The Reaction of the feature ${shown(v?.of)} is taken against an attack of any damage type. ${featureNote(v?.of)}`, 1); },
  fleet(v) { this.line(`After a Bonus Action that is not the feature ${shown(v?.of)}, the holder may use that feature without spending a Bonus Action, once a turn. ${featureNote(v?.of)}`, 1); },
  cunning(v, at) {
    if (!isObj(v)) return this.bad(`${at} is not { max, options }.`);
    if (isInt(v.max)) this.num(`${at}.max`, v.max, 'effects');
    this.line(`Changes Cunning Strike: when the holder's Sneak Attack deals damage it may give up Sneak Attack dice for effects${isInt(v.max) ? `, up to ${v.max} at once` : ''}${Array.isArray(v.options) ? `; it adds ${v.options.length} option${v.options.length === 1 ? '' : 's'} listed in the entry` : ''}. The engine runs it only for a holder who has Sneak Attack.`, 1);
    if (Array.isArray(v.options)) v.options.forEach((o, j) => { if (isObj(o)) { if (isInt(o.cost)) this.num(`${at}.options.${j}.cost`, o.cost, 'dice'); if (o.duration !== undefined && /\d/.test(String(o.duration))) this.num(`${at}.options.${j}.duration`, o.duration, 'duration'); if (Array.isArray(o.effects)) deepNums(this, o.effects, `${at}.options.${j}.effects`, 'amount'); } });
  },
  attune(v, at) {
    if (!isInt(v)) return this.bad(`${at} is not a whole number.`);
    this.num(at, v, 'items');
    this.line(`Raises the number of magic items the holder may be attuned to to ${v}.${this.kind === 'subclass' ? '' : ' Only a class feature does this in the engine: a feat or an item changes nothing.'}`, 1);
    if (this.kind !== 'subclass') this.dm(`Letting the holder attune to ${v} items.`);
  },
  empowered(v) { this.line(`A spell of the ${isObj(v) ? shown(v.school) : '?'} school on the ${isObj(v) ? shown(v.list) : '?'} list adds the holder's ${isObj(v) ? ABILITY_WORDS[v.ability] ?? 'unreadable' : '?'} modifier to one of its damage rolls, the caster's pick.`, 1); },
  overchannel(v, at) {
    if (!isObj(v)) return this.bad(`${at} is not { list, maxSlot, die }.`);
    this.num(`${at}.maxSlot`, v.maxSlot, 'slot level'); this.num(`${at}.die`, v.die, 'die');
    this.line(`A damaging spell on the ${shown(v.list)} list, cast with a slot up to level ${v.maxSlot}, may deal its dice at their highest. From the second use before a Long Rest the holder takes d${v.die}s of Necrotic damage for each slot level, one more each time.`, 1);
  },
  afterHit(v) { this.line(`A creature that hits the holder with an attack roll gets ${isObj(v) && isObj(v.modifier) && HOOKS.includes(v.modifier.on) && OPS.includes(v.modifier.op) ? modPhrase.call(this, v.modifier, 'grants.afterHit.modifier') : 'a change the reader cannot read'} against the holder, to the end of the current turn.`, 1); },
  markSpread(v, at) {
    if (!isObj(v)) return this.bad(`${at} is not { spell, range }.`);
    this.num(`${at}.range`, v.range, 'feet');
    this.line(`Once a turn, when the holder's attack damages a creature marked by ${nameOf('spells', v.spell)}, it may deal the mark's extra damage to another creature it can see within ${v.range} feet of the first.`, 1);
  },
  steadfast(v) { this.line(`Taking damage does not make the holder save to keep Concentration on ${nameOf('spells', v?.spell)}.`, 1); },
  restExhaustion() { this.line('Each Short Rest the holder finishes lowers its Exhaustion by 1.', 1); },
  spellRange(v, at) {
    if (!isObj(v)) return this.bad(`${at} is not { spell, perLevel }.`);
    this.num(`${at}.perLevel`, v.perLevel, 'feet');
    this.line(`The range of ${nameOf('spells', v.spell)} is longer by ${v.perLevel} feet for each class level.`, 1);
  },
  repel(v, at) {
    if (!isObj(v)) return this.bad(`${at} is not { spell, feet }.`);
    this.num(`${at}.feet`, v.feet, 'feet');
    this.line(`A Large or smaller creature that ${nameOf('spells', v.spell)} hits with an attack roll may be pushed up to ${v.feet} feet straight away.`, 1);
  },
  forgoAttack(v, at) {
    if (!isObj(v)) return this.bad(`${at} is not { spell }.`);
    this.line(`When the holder takes the Attack action it may give up one of its attacks so that its familiar from ${nameOf('spells', v.spell)} makes one attack with its Reaction.`, 1);
  },
  invest(v, at) {
    if (!isObj(v)) return this.bad(`${at} is not { spell, speed?, damage?, saveDc?, bonusAttack?, ward? }.`);
    const s = isObj(v.speed) ? v.speed : null, d = isObj(v.damage) ? v.damage : null;
    if (s) this.num(`${at}.speed.feet`, s.feet, 'feet');
    const list = (xs) => (Array.isArray(xs) ? xs.map(shown).join(' or ') : '?');
    const parts = [s ? `a ${list(s.of)} Speed of ${s.feet} feet (chosen at each casting)` : '', d ? `${list(d.to)} damage instead of ${list(d.from)}, if chosen at the casting` : '',
      v.saveDc ? "the holder's spell save DC for the saves it forces" : '', v.bonusAttack ? "the Attack action when the holder commands it with a Bonus Action" : '',
      v.ward ? "Resistance to damage it takes, for the holder's Reaction" : ''].filter(Boolean);
    this.line(`The familiar the holder makes with ${nameOf('spells', v.spell)} gains ${parts.length ? parts.join('; ') : 'nothing the reader can read'}.`, 1);
  },
};

class GrantReading extends Reading {
  constructor(def, problems) {
    super(def, problems);
    this.hasUse = false;
  }
  // The `grants` of an entry: each key in the order of GRANTS.
  fGrants() {
    const g = this.def.grants;
    if (g === undefined) return;
    if (!isObj(g)) return this.bad('`grants` is not an object.');
    this.odd(g, GRANTS, 'What it grants');
    const keys = GRANTS.filter((k) => Object.hasOwn(g, k));
    if (!keys.length) return this.bad('`grants` holds nothing.');
    this.line(this.kind === 'item' ? 'While it is active, the holder gets what follows (the engine makes these a feature of the holder, as for a feat).' : 'The feat gives its holder what follows (the engine makes these a feature of the holder).');
    for (const k of keys) {
      if (this.kind === 'item' && ITEM_NO_GRANTS.includes(k)) { this.bad(`An item does not grant "${k}": it is a class's own.`); this.line(`It holds "${k}", which an item cannot give. The engine does not apply it.`, 1); continue; }
      GRANT_WORDS[k].call(this, g[k], `grants.${k}`);
    }
    // derive.js `itemFeature`: a weapon's own extra damage is marked for its own hits.
    if (this.kind === 'item' && isObj(this.def.base) && this.def.base.weapon !== undefined && Array.isArray(g.modifiers) && g.modifiers.some((m) => m?.on === 'damage.dealt' && Array.isArray(m.when) && m.when.includes('attack.weapon'))) this.line('Because the item is a weapon, damage above that needs an attack made with a weapon is added to hits with this item only.', 1);
  }
  // A modifier a grant gives.
  grantMod(m, at, depth = 1) {
    if (!isObj(m)) { this.bad(`${at} is not a modifier.`); return this.line('(A modifier the reader cannot read.)', depth); }
    this.odd(m, MOD_KEYS, `The modifier at ${at}`);
    this.inTrait = true;
    try {
      const phrase = modPhrase.call(this, m, at);
      this.line(`${cap1(phrase)}.`, depth);
      const extra = modExtras.call(this, m, at, false);
      if (extra) this.line(extra, depth + 1);
    } finally { this.inTrait = false; }
    if (this.kind === 'item' && m.on === 'ac' && m.op === 'add' && typeof m.value === 'number' && m.when === undefined && m.types === undefined) this.line('A flat bonus like this is put straight into the Armor Class shown on the sheet.', depth + 1);
    if (TRAIT_DEAD_HOOKS.includes(m.on) && !sizesCarried(m)) {
      this.line(`The engine never reads ${HOOK_WORDS[m.on]} from a feature, so this changes nothing.`, depth + 1);
      this.dm(`The modifier at ${at}: the engine does not read this hook from a feature.`);
    }
  }
  // `freeCast`: cast spells through the feature (engine/casting.js, castSpell with `via`).
  freeCastLines(v, at) {
    if (!isObj(v)) return this.bad(`${at} is not a freeCast.`);
    this.odd(v, Object.keys(FREECAST_WORDS), 'The freeCast');
    const named = Array.isArray(v.spells), byList = typeof v.list === 'string';
    if (!named && !byList) return this.bad(`${at} names neither a list of spells nor a spell list with a highest level.`);
    if (named && byList) this.bad(`${at} names both a spell list and spells.`);
    if (isInt(v.maxLevel)) this.num(`${at}.maxLevel`, v.maxLevel, 'spell level'); else if (byList) this.bad(`${at}.maxLevel is not a spell level.`);
    this.line(`Lets the holder cast spells without a slot, through this ${this.kind === 'subclass' || this.kind === 'species' ? 'feature' : this.kind}, with the cast action naming it (a "via" cast). The save DC and attack bonus are the holder's own spellcasting ones; a holder with no spellcasting uses a modifier of 0.`, 1);
    const asAction = byList || v.time === 'action';
    for (const k of Object.keys(FREECAST_WORDS)) {
      if (v[k] === undefined) continue;
      if (k === 'maxLevel') continue;                                            // said with the list
      if (k === 'list') { this.line(FREECAST_WORDS.list(v.list, v), 2); continue; }
      if (k === 'spells') { this.line(FREECAST_WORDS.spells(v.spells, v), 2); continue; }
      if (k === 'level') { if (isInt(v.level)) { this.num(`${at}.level`, v.level, 'spell level'); this.line(FREECAST_WORDS.level(v.level), 2); } else this.bad(`${at}.level is not a spell level.`); continue; }
      if (k === 'cost') { if (isObj(v.cost)) { this.odd(v.cost, FREECAST_COST_FIELDS, 'The freeCast cost'); this.line(FREECAST_WORDS.cost(v.cost), 2); } else this.bad(`${at}.cost is not { slot, uses }.`); continue; }
      if (k === 'forms' || k === 'types' || k === 'ends') { if (!Array.isArray(v[k])) this.bad(`${at}.${k} is not a list.`); else this.line(FREECAST_WORDS[k](v[k]), 2); continue; }
      this.line(FREECAST_WORDS[k](v[k]), 2);
    }
    if (named && !asAction) this.line('A spell that takes longer than a turn to cast cannot be cast in a fight, and a Reaction spell is cast only by the holder\'s standing instruction for it.', 2);
    if (v.cost !== undefined && v.atWill !== undefined) this.bad(`${at}: cost and atWill are two answers to what the cast spends.`);
    if (v.cost === undefined && v.atWill === undefined) {
      if (this.kind === 'feat') {
        this.line('Each cast spends one use of the feat itself. A feat has no uses of its own, so the engine finds none left: every cast is refused ("no uses of it left"). Only the spell pick of Magic Initiate gives its feat a use.', 2);
        this.bad(`${at}: with neither atWill nor a cost, a feat's freeCast can never be cast.`);
        this.dm('Letting the holder cast through this feat: the engine refuses every cast.');
      } else this.line('Each cast spends one use of the feature itself.', 2);
    }
  }
  // `action`: a use the feature gives (engine/features.js, `feature`).
  actionLines(v, at) {
    if (!isObj(v)) return this.bad(`${at} is not an action.`);
    this.odd(v, ['time', 'target', 'effects', 'duration', 'cost', 'renew', 'noSpells', 'gain', 'pool', 'firstAttack', 'unless', 'endsWhenIncapacitated', 'cure', 'modes', 'form', 'orCost', 'acts', 'after', 'orSlot', 'zone', 'inForm', 'choice', 'withAttack', 'inAttack', 'largest', 'hit'], 'The action');
    if (v.largest !== undefined && v.after !== 'damagingHit') this.bad(`${at}.largest is only for a rider on a hit.`);
    if (!ACTION_TIMES.includes(v.time)) this.bad(`${at}.time is not one the engine knows.`);
    // A rider on a hit that deals damage (docs/specs/species.md, S9; engine/resolve.js `hitRiders`, reactions.js): never used by hand.
    if (v.after === 'damagingHit') {
      const most = v.largest;
      if (most !== undefined && !Object.hasOwn(SIZE_WORDS, most)) this.bad(`${at}.largest is not a size.`);
      this.line('Gives the holder a rider on its hits. It is not used by hand and takes no action: the holder\'s standing instruction for it decides ("never" until it is set to "always").', 1);
      this.line(`In a fight, when the holder hits a creature with an attack roll and deals damage to it, and the instruction is "always", a use is spent and what follows happens to that creature at once${most !== undefined ? `, if it is ${Object.hasOwn(SIZE_WORDS, most) ? cap1(most) : 'of a size the reader cannot read'} or smaller (a larger creature spends nothing)` : ''}: once for the hit, as often as uses last. On a critical hit its damage dice are rolled twice. Nothing happens to a creature the hit put down.`, 2);
    } else
    this.line(`Gives the holder an action to use with the feature action. It takes ${ACTION_TIME_WORDS[v.time] ?? 'an unreadable time'}${v.time === 'reaction' ? '; the engine does not take Reactions from features, so using it is refused and the DM applies it' : ''}.`, 1);
    if (isObj(v.cost)) {
      if (isInt(v.cost.n)) this.num(`${at}.cost.n`, v.cost.n, 'uses');
      if (v.cost.resource !== undefined || v.cost.slot === undefined) this.line(`It spends ${isInt(v.cost.n) ? v.cost.n : 1} use${v.cost.n > 1 ? 's' : ''} of the holder's feature ${shown(v.cost.resource)}. ${featureNote(v.cost.resource)}`, 2);
      if (v.cost.slot !== undefined) this.slotCost(v, at);
    }
    if (v.withAttack === true) this.line('It is used when the holder takes the Attack action: it is named on the attack, which it changes the weapon of.', 2);
    // `hit` (docs/specs/on-hit.md, Decision 4; engine/resolve.js `hitStage`): a choice made right after a hit.
    if (v.hit !== undefined) {
      if (isObj(v.hit) && ACTION_HIT_WITH.includes(v.hit.with) && (v.hit.once === undefined || v.hit.once === 'turn')) {
        this.line(`It is not used by hand: it is a choice made right after the holder hits with ${HIT_WITH_WORDS[v.hit.with]}, in a fight, on any turn (an Opportunity Attack's hit too)${v.hit.once === 'turn' ? ', at most once a turn' : ''}. The holder's instruction for it decides (ask, only on a Critical Hit, always, never${Array.isArray(v.modes) ? '; with modes to choose from it is ask or never' : ''}), or it is named on the attack. Its steps run on the creature hit; one whose damage is rolled with the hit's is offered before the damage, any other after it and only while that creature is up.`, 2);
        if (v.hit.with === 'pact') this.line('The pact weapon is not built, so no attack fits it yet: it is never offered.', 2);
      } else this.bad(`${at}.hit is not { with, once? } with an attack the engine knows.`);
    }
    // `inAttack` (docs/specs/species.md, S6; engine/features.js and attacks.js, `attackSeat`).
    if (v.inAttack !== undefined) {
      if (v.inAttack === true && v.time === 'action') this.line('In a fight it takes the place of one attack of the Attack action, on the holder\'s own turn: it spends one of the attacks the Attack action has left this turn, or, with none left, the action itself, as a first attack does (the Attack action\'s other attacks are then left to make). Off the holder\'s turn, or with no action and no such attack left, it is refused.', 2);
      else this.bad(`${at}.inAttack is not true on an action of time "action".`);
    }
    if (v.orSlot === true) this.line('With its uses spent, the holder may spend a spell slot instead (a Pact Magic slot for a Warlock), and the use comes back.', 2);
    if (v.duration !== undefined) { if (isDuration(v.duration)) { this.line(`What it does lasts ${v.duration === 'instant' ? 'no time' : `up to ${v.duration}`}.`, 2); if (/^\d/.test(v.duration)) this.num(`${at}.duration`, v.duration, 'duration'); } else this.bad(`${at}.duration is not a duration.`); }
    for (const k of ['form', 'gain', 'pool', 'modes', 'orCost', 'acts', 'after', 'orSlot', 'cure', 'unless', 'renew', 'noSpells', 'firstAttack', 'endsWhenIncapacitated']) if (v[k] !== undefined) deepNums(this, v[k], `${at}.${k}`, 'amount');
    if (v.form !== undefined) this.line('It lets the holder take the shape of a creature of the pack, as the entry limits it.', 2);
    if (v.gain !== undefined) this.line('It gives the holder an extra action, or extra attacks, as the entry says.', 2);
    if (v.pool === true) this.line('It spends points from a pool of healing on a creature.', 2);
    // Where a mode is aimed by a target of its own (species.md, S5), the action's own target is said too: it is what the other modes use.
    if (Array.isArray(v.modes) && v.modes.some((m) => isObj(m) && isObj(m.target) && m.target.near === undefined) && isObj(v.target)) {
      if (isObj(v.target.area)) deepNums(this, v.target.area, `${at}.target.area`, 'feet');
      this.line(`It is aimed at ${targetWords(v.target)}, unless the way picked has a target of its own.`, 2);
    }
    if (Array.isArray(v.modes)) this.line(`It does one of ${v.modes.length} things, picked when it is used.`, 2);
    // Addition G of docs/specs/homebrew-subclasses.md: a mode may have a price of its own, or none, and a second creature near the first may take the damage.
    if (Array.isArray(v.modes)) for (const m of v.modes) {
      if (!isObj(m)) continue;
      const nm = typeof m.name === 'string' && m.name.trim() ? qt(m.name, 60) : 'a mode';
      if (m.free === true) this.line(`The ${nm} way costs nothing: it spends no use of anything, whatever the action costs otherwise.`, 3);
      else if (isObj(m.cost)) this.line(`The ${nm} way spends ${isInt(m.cost.n) ? m.cost.n : 1} use${m.cost.n > 1 ? 's' : ''} of the holder's feature ${shown(m.cost.resource)} instead of what the action costs otherwise. ${featureNote(m.cost.resource)}`, 3);
      // A mode aimed by a target of its own (docs/specs/species.md, S5; engine/features.js).
      if (isObj(m.target) && m.target.near === undefined) this.line(`In the ${nm} way it is aimed by a target of its own, not the action's: ${targetWords(m.target)}.`, 2);
      if (isObj(m.target) && m.target.near !== undefined) this.nearLine(m.target.near, `${at}.modes.${v.modes.indexOf(m)}.target.near`, `In the ${nm} way, `);
    }
    if (isObj(v.target) && v.target.near !== undefined) this.nearLine(v.target.near, `${at}.target.near`, '');
    if (v.acts !== undefined) this.line('It also takes the actions named in the entry.', 2);
    if (v.after === 'hit') this.line('It follows a hit the holder made this turn, once a turn.', 2);
    // Addition F of docs/specs/homebrew-subclasses.md: the same, but only a hit made with a weapon counts.
    if (v.after === 'weaponHit') this.line('It follows a hit the holder made with a weapon this turn, on the creature it hit, once a turn. A spell attack and an Unarmed Strike are not a weapon here.', 2);
    // Addition J of docs/specs/homebrew-subclasses.md (#525): only while the holder is in a form that feature gave.
    if (v.inForm !== undefined) this.line(`It can be used only while the holder is in a form that the feature ${shown(v.inForm)} gave; otherwise it is refused and nothing is spent. ${featureNote(v.inForm)}`, 2);
    if (v.zone !== undefined) this.actionZone(v, at);
    // Addition C of docs/specs/homebrew-subclasses.md: a skill or a tool named when the feature is used.
    if (v.choice !== undefined) this.actionChoice(v.choice, at);
    const groups = Array.isArray(v.effects) ? [[v.effects, `${at}.effects`]] : Array.isArray(v.modes) ? v.modes.filter(isObj).map((m, j) => [m.effects, `${at}.modes.${j}.effects`]) : [];
    for (const [steps, path] of groups) this.stepsUnder(steps, path, isObj(v.target) && v.target.self ? 'the holder' : v.zone !== undefined ? 'that creature' : 'the target', v.duration, 2);
  }
  // `choice` on an action (addition C of docs/specs/homebrew-subclasses.md; engine/features.js): the holder names a skill or a tool in `choice` when it uses the feature.
  actionChoice(c, at) {
    if (!isObj(c) || !['skill', 'tool'].includes(c.of)) return this.bad(`${at}.choice is not { of: "skill" or "tool", from? }.`);
    this.odd(c, ['of', 'from'], 'The action\'s choice');
    const from = Array.isArray(c.from) ? c.from.filter((x) => (c.of === 'skill' ? typeof x === 'string' && Object.hasOwn(SKILLS, x) : typeof x === 'string' && /^[a-z0-9]+(-[a-z0-9]+)*$/.test(x))) : null;
    if (Array.isArray(c.from) && from.length !== c.from.length) this.bad(`${at}.choice.from names something that is not a ${c.of}.`);
    const word = (x) => x.replace(/-/g, ' ');
    this.line(`When the holder uses it, it names ${c.of === 'skill' ? 'a skill' : 'a tool'}${from?.length ? ` (${list(from.map(word), 'or')})` : ''}, in \`choice\` on the action; each step below that says "chosen" uses it. A name that is not ${from?.length ? 'one of those' : c.of === 'skill' ? 'a skill' : 'a tool id'} is refused and nothing is spent. If none is sent, the use is spent and the DM applies the rest.`, 2);
  }
  // `near` (addition G of docs/specs/homebrew-subclasses.md; engine/features.js): a second creature within so many feet of the first target takes the damage steps the action begins with.
  nearLine(feet, at, before) {
    if (!isInt(feet)) return this.bad(`${at} is not feet.`);
    this.num(at, feet, 'feet');
    this.line(`${before}${before ? 'a' : 'A'} second creature within ${feet} feet of the first target may be named as well, by the holder (a second name in \`targets\`). It must be another creature than the holder and the first target; nothing says it must be a foe, so an ally may be named. It takes the damage steps the action begins with, rolled once for the two of them (the same roll, not a new one), and nothing else: every step after those is done to the first target alone.`, 2);
  }
  // `cost.slot` on an action (addition E of docs/specs/homebrew-subclasses.md; engine/features.js): a spell slot of the level the holder picks, from the lowest
  // the action names up, spent with the action; `cost.higher` grows its first damage, healing or Temporary Hit Points step by what each level above the lowest adds.
  slotCost(v, at) {
    const c = v.cost;
    if (!isInt(c.slot)) return this.bad(`${at}.cost.slot is not a whole number.`);
    this.num(`${at}.cost.slot`, c.slot, 'slot level');
    this.line(`It also spends a spell slot of level ${c.slot} or higher (a Pact Magic slot for a Warlock): the lowest one the holder has left, unless a level is named when using it. It is refused, and nothing is spent, if no slot of that level or higher is left. A slot spent this way is not spent to cast a spell, so it is outside the rule that only one spell slot can be spent to cast a spell on a turn.`, 2);
    if (c.higher === undefined) return;
    if (!isObj(c.higher)) return this.bad(`${at}.cost.higher is not an object.`);
    this.odd(c.higher, ['damage', 'heal', 'tempHp', 'times', 'value'], 'The slot cost\'s `higher`');
    const per = `for each level of the slot above ${c.slot}`, effects = Array.isArray(v.effects) ? v.effects : [];
    const first = (key, list = effects) => { for (const st of list) { if (!isObj(st)) continue; if (key in st) return st; for (const b of BRANCHES) { const f = Array.isArray(st[b]) ? first(key, st[b]) : null; if (f) return f; } } return null; };
    for (const [key, word] of [['damage', 'damage'], ['heal', 'healing'], ['tempHp', 'Temporary Hit Points']]) {
      if (c.higher[key] === undefined) continue;
      if (!isDice(c.higher[key])) { this.bad(`${at}.cost.higher.${key} is not dice${diceWhy(c.higher[key])}.`); continue; }
      this.num(`${at}.cost.higher.${key}`, c.higher[key], 'dice');
      const f = first(key);
      if (!f) this.line(`It adds ${c.higher[key]} ${word} ${per}, but the action has no ${key} step: nothing grows.`, 2);
      else this.line(`${signed(c.higher[key])} ${word} ${per} (to the first ${word} step, ${typeof f[key] === 'string' ? f[key] : 'its amount'} at level ${c.slot}).`, 2);
    }
    if (c.higher.times !== undefined) { if (isInt(c.higher.times)) { this.num(`${at}.cost.higher.times`, c.higher.times, 'rolls'); this.line(`The first damage step is rolled ${c.higher.times} more time${c.higher.times > 1 ? 's' : ''} ${per}.`, 2); } else this.bad(`${at}.cost.higher.times is not a whole number.`); }
    if (c.higher.value !== undefined) { if (isInt(c.higher.value)) { this.num(`${at}.cost.higher.value`, c.higher.value, 'modifier'); this.line(`The number of the first modifier step grows by ${c.higher.value} ${per}.`, 2); } else this.bad(`${at}.cost.higher.value is not a whole number.`); }
  }
  // `zone` on an action (addition D of docs/specs/homebrew-subclasses.md; engine/features.js, zones.js): an area that stays for the action's
  // duration and works on a creature that enters it or starts or ends its turn there, as a spell's zone does.
  actionZone(v, at) {
    const z = v.zone, a = v.target?.area;
    if (!isObj(z) || !Array.isArray(z.on)) return this.bad(`${at}.zone is not an object with a list \`on\`.`);
    this.odd(z, ['on', 'once', 'atCast', 'spare'], 'The zone');
    if (!isObj(a) || !AREA_WORDS[a.shape] || !isDuration(v.duration) || v.duration === 'instant' || !Array.isArray(v.effects)) {
      this.line('The action asks for an area that stays, but it has no area, duration or effects to lay out, so the engine refuses to use it: the DM runs it.', 2);
      return this.dm('The lasting area: the engine cannot lay it out.');
    }
    const when = z.on.filter((x) => Object.hasOwn(ZONE_ON_WORDS, x)).map((x) => ZONE_ON_WORDS[x]);
    this.line(`${cap1(AREA_WORDS[a.shape](a))} stays for as long as the action lasts. ${a.shape === 'emanation' ? 'It moves with the holder and never affects the holder.' : 'It stays where it was laid out.'}`, 2);
    this.line(z.atCast === true ? 'As it appears, the steps below run on each creature in it.' : 'As it appears it affects nobody.', 2);
    const was = this.def; this.def = { ...was, effects: v.effects };
    const rolls = this.damageOutside();
    this.def = was;
    this.line(`From then on, the steps below run on a creature each time it ${list(when, 'or')}${z.once === 'turn' ? ', at most once a turn for each creature' : ''}.${rolls ? ' Each creature rolls its own damage.' : ''}`, 2);
    if (z.spare === true) this.line('When using it, the holder may name creatures the area leaves alone.', 2);
    this.line(`It ends when its duration does, when the holder ends it, and when the holder dies, drops to 0 Hit Points or falls Unconscious${v.endsWhenIncapacitated === true ? ', or is Incapacitated' : ''}. The holder cannot use it again while it lasts.`, 2);
  }
  // Steps read in the words of an item's use or a feature's action.
  stepsUnder(steps, path, who, duration, depth = 0) {
    if (!Array.isArray(steps)) return;
    const saved = { def: this.def, aim: this.aim, fx: this.fx, lasting: this.lasting, base: this.base, words: this.words };
    this.words = this.kind === 'item' ? { who: 'the user', spell: 'the use', aSpell: 'a use' } : { who: 'the holder', spell: 'the action', aSpell: 'an action' };
    this.def = { effects: steps, range: 0, duration: 'instant', tier: saved.def.tier };
    this.aim = who === 'the holder' ? 'self' : 'creature';
    this.lasting = this.bound(); this.fx = isDuration(duration) && duration !== 'instant' ? 'spell' : this.lasting ? 'bound' : null;
    this.base = saved.base + depth;
    try { this.steps(steps, path, 0, who, { top: true }); } finally { Object.assign(this, saved); }
  }
  fChecked() { this.line(this.def.checked === true ? 'Marked as checked against the rules text.' : 'Not checked against any rulebook.'); }
  fTier() {
    const t = this.def.tier;
    if (!TIERS.includes(t)) return this.bad('The tier is not auto, assist or manual.');
    const words = this.kind === 'item' ? ITEM_TIER_WORDS : FEAT_TIER_WORDS;
    this.tierSentence(t, words);
    if (t !== 'auto') {
      this.line(`The author's description is shown beside this reading; whatever it says beyond the lines above, the DM applies.`);
      this.dm('Whatever the description says beyond the lines above.');
    }
  }
  run() {
    const order = Object.entries(this.fields).filter(([, how]) => how !== 'skip' && how !== 'header').map(([, how]) => how);
    for (const how of order) this[how]();
  }
}

class ItemReading extends GrantReading {
  constructor(def, problems) { super(def, problems); this.kind = 'item'; this.itm = true; this.fields = ITEM_FIELDS; }
  item() {
    const d = this.def;
    this.odd(d, Object.keys(ITEM_FIELDS), 'The item');
    const cat = ITEM_CATEGORY_WORDS[d.category], rar = RARITY_WORDS[d.rarity];
    if (!cat) this.bad('The item\'s category is not one the engine knows.');
    if (!rar) this.bad('The item\'s rarity is not one the engine knows.');
    this.line(`${this.titleQ()} (${rar ?? 'unreadable rarity'} ${cat ?? 'item of an unreadable category'}).`);
    this.run();
    this.dawnText();
  }
  fWear() {
    const w = this.def.wear;
    if (!WEAR.includes(w)) return this.bad('The item\'s `wear` is not one the engine knows.');
    if (w === 'carried') return this.line('It works from the holder\'s person: it need not be put on or held.');
    this.line(`It is ${WEAR_WORDS[w]}. It works only while the holder's sheet marks it as equipped, and gives nothing before.${WEAR_ONE.includes(w) ? ' A sheet that wears two for that place is refused.' : ''}${w === 'orbit' ? ' Up to 3 can orbit a head at once.' : ''}`);
  }
  fAttune() {
    const a = this.def.attune;
    if (a === undefined) return this.line('It needs no attunement: it works as soon as it is worn, held or carried as above.');
    let who = 'any creature';
    if (isObj(a)) {
      this.odd(a, ATTUNE_FIELDS, 'The attunement');
      if (Array.isArray(a.by)) who = `only a ${list(a.by.slice(0, 20).map((c) => (typeof c === 'string' && ID.test(c) ? CONTENT.classes?.[c]?.name ?? shown(c) : 'an unreadable class')), 'or')}`;
      else if (a.spellcaster === true) who = 'only a spellcaster';
      else this.bad('The attunement is not `by` classes or `spellcaster`.');
    } else if (a !== true) this.bad('`attune` is true, { by } or { spellcaster }.');
    this.line(`It needs attunement: ${who} can attune to it. The holder asks for it, never in a fight, and it is done on its next Short Rest; ending it works the same way. A creature is attuned to three items at most, and to one copy of an item. Until the holder is attuned it works as the plain base item at most: no bonus and nothing from its grants.`);
  }
  fBase() {
    const b = this.def.base;
    if (b === undefined) return;
    if (!isObj(b)) return this.bad('`base` is not { weapon } or { armour }.');
    this.odd(b, BASE_FIELDS, 'The base');
    const what = (v, lookup) => (v === 'any' ? 'any one the sheet picks' : v === 'melee' ? 'any melee weapon the sheet picks' : Array.isArray(v) ? list(v.slice(0, 40).map((x) => nameOf(lookup, x)), 'or') : 'something unreadable');
    if (b.weapon !== undefined) this.line(`It is a weapon made from ${what(b.weapon, 'weapons')}, and the sheet says which. It attacks as that weapon does; a holder not proficient with it attacks without the Proficiency Bonus.`);
    if (b.armour !== undefined) this.line(`It is armor made from ${what(b.armour, 'armour')}, and the sheet says which. A holder who is not trained in that kind of armor may wear it, with Disadvantage on every D20 Test that uses Strength or Dexterity and no spellcasting${this.def.trained === true ? ' (this item says it is worn as if trained)' : ''}.`);
  }
  fBonus() {
    const n = this.def.bonus;
    if (n === undefined) return;
    if (!isInt(n)) return this.bad('`bonus` is not a whole number.');
    this.num('bonus', n, 'bonus');
    if (isObj(this.def.base) && this.def.base.weapon !== undefined) this.line(`+${n} to attack rolls and to damage rolls with it, while it is active.`);
    else if (isObj(this.def.base) && this.def.base.armour !== undefined || this.def.wear === 'shield') this.line(`+${n} Armor Class, while it is active, on top of what the armor or Shield gives.`);
    else this.bad('A bonus goes with a weapon, armor or a Shield.');
  }
  fDamageType() {
    const t = this.def.damageType;
    if (t === undefined) return;
    if (!DAMAGE_TYPES.includes(t)) return this.bad('The damage type is not one the engine knows.');
    this.line(`Its damage is ${t} damage, in place of the weapon's own type, while it is active.`);
  }
  fProperties() {
    const p = this.def.properties;
    if (p === undefined) return;
    if (!Array.isArray(p) || !p.every((x) => WEAPON_PROPERTIES.includes(x))) return this.bad('`properties` is not a list of weapon properties.');
    this.line(`It has the weapon properties ${list(p)}, while it is active.`);
  }
  fTrained() {
    const t = this.def.trained;
    if (t === undefined) return;
    if (Array.isArray(t) && isObj(this.def.base) && this.def.base.weapon !== undefined) return this.line(`A holder proficient with ${list(t.slice(0, 20).map((x) => nameOf('weapons', x)), 'or')} is proficient with it, while it is active.`);
    if (t !== true) return this.bad('`trained` is true (armor) or a list of weapons (a weapon), or left out.');
    this.line('Its wearer counts as trained in the category of its armor while it is worn.');
  }
  fMithral() {
    if (this.def.mithral === undefined) return;
    if (this.def.mithral !== true) return this.bad('`mithral` is true or left out.');
    this.line('It is mithral: while the suit is worn, it has no Disadvantage on Dexterity (Stealth) checks and no Strength requirement, whatever its base armor has.');
  }
  fVariant() {
    const v = this.def.variant;
    if (v === undefined) return;
    if (!ITEM_VARIANTS.includes(v)) return this.bad('The variant is not one the engine knows.');
    this.line(ITEM_VARIANT_WORDS[v]);
    if (v === 'spell' && !(Array.isArray(this.def.activate) && this.def.activate.length)) this.bad('A scroll has no use to read it with.');
  }
  fCharges() {
    const c = this.def.charges;
    if (c === undefined) return;
    if (!isObj(c) || !isInt(c.max)) return this.bad('`charges` is not { max, regain }.');
    this.odd(c, CHARGES_FIELDS, 'The charges');
    this.num('charges.max', c.max, 'charges');
    this.line(`It holds up to ${c.max} charges, and starts full.`);
    if (c.regain !== undefined) {
      if (!isDice(c.regain)) this.bad(`\`charges.regain\` is not dice${diceWhy(c.regain)}.`); else this.num('charges.regain', c.regain, 'dice');
      this.line(`At dawn (6 in the morning) the engine rolls ${isDice(c.regain) ? c.regain : '(unreadable dice)'} for each dawn that has passed and adds it back, up to ${c.max}. That happens when a rest or the DM moves the clock past dawn, to an item that has been used; the clock moving round by round in a fight is not watched.`);
    } else { this.line('No charge comes back by itself: the engine never restores them.'); this.dm('Giving charges back to it.'); }
    this.line('When a use spends its last charge the engine tells the DM; what that does (an item may crumble or not) is the DM\'s.');
    this.dm('What happens when its last charge is spent.');
  }
  // The engine reads a sentence of the author's own text here: at dawn it tells the DM of an item whose text says so (engine/rests.js, dawn).
  dawnText() {
    const t = this.def.text;
    if (typeof t === 'string' && /once a dawn|until the next dawn/i.test(t) && !this.def.charges) {
      this.line('Its description speaks of a use "once a dawn" or "until the next dawn". The engine does not count such uses: each dawn it only tells the DM to restore them.');
      this.dm('Restoring its uses each dawn.');
    }
  }
  fActivate() {
    const us = this.def.activate;
    if (us === undefined) return this.line('It has nothing to use: its magic works while it is active.');
    if (!Array.isArray(us) || !us.length) return this.bad('`activate` is not a list of uses.');
    us.forEach((u, i) => this.use(u, i));
  }
  // A switch (engine/features.js `useItem`, derive.js `switchUse`, engine/sheets.js `setSwitch`): it turns the item on and off.
  switchUse(u, i) {
    const at = `activate.${i}`, w = u.switch;
    if (!isObj(w) || typeof w.on !== 'string' || typeof w.off !== 'string') return this.bad(`${at}.switch is not { on, off }.`);
    this.odd(w, SWITCH_FIELDS, 'The switch');
    if (!['action', 'bonus', 'free'].includes(u.time)) this.bad(`${at}.time is not one a switch takes.`);
    this.line(`Use ${i + 1}: it is switched with the button ${qt(w.on, 60)}, and back with ${qt(w.off, 60)}. Each takes ${ACTION_TIME_WORDS[u.time] ?? 'an unreadable time'}; in a fight it is done on the user's own turn. The item must be worn or held (and attuned, if it needs it), and a weapon drawn where the table holds attacks to the weapons in hand.`);
    this.line('It starts off. While it is off, its bonus, damage type, weapon properties and changes below do not apply, and a weapon cannot be attacked with. It goes off when it is unequipped, stowed or dropped, or its Attunement ends.', 1);
    if (w.why !== undefined) this.line(`An attack with it while off is refused: "The ${this.def.name} ${qt(w.why, 120).slice(1, -1)}".`, 1);
    const l = w.light;
    if (l !== undefined) {
      if (!isObj(l) || !isInt(l.bright) || !isInt(l.dim)) return this.bad(`${at}.switch.light is not { bright, dim }.`);
      this.num(`${at}.switch.light.bright`, l.bright, 'feet'); this.num(`${at}.switch.light.dim`, l.dim, 'feet');
      this.line(`While on, the user sheds Bright Light for ${l.bright} feet and Dim Light for ${l.dim} feet more (not added to a light they already carry).`, 1);
    }
  }
  // One use (engine/features.js, planItem, useItem, itemSpell).
  use(u, i) {
    const at = `activate.${i}`, d = this.def;
    if (!isObj(u)) { this.bad(`${at} is not a use.`); return this.line('(A use the reader cannot read.)'); }
    this.odd(u, Object.keys(ACTIVATE_FIELDS), `Use ${i + 1}`);
    if (u.switch !== undefined) return this.switchUse(u, i);
    const label = typeof u.name === 'string' && u.name.trim() ? qt(u.name, 60) : d.variant === 'spell' ? '"Read"' : u.spell ? '"Cast"' : d.category === 'potion' ? '"Drink"' : '"Use"';
    if (!ACTION_TIMES.includes(u.time)) this.bad(`${at}.time is not one the engine knows.`);
    const sp = typeof u.spell === 'string' ? CONTENT.spells[u.spell] : null;
    const scroll = d.variant === 'spell';
    const time = sp ? sp.time : u.time;
    const inFight = time === 'free' || time === 'reaction' ? '' : ` In a fight it is done on the user's own turn and spends ${ACTION_TIME_WORDS[time] ?? 'an action'}${time === 'action' ? ' (a Magic action)' : ''}.`;
    if (scroll) this.line(`Use ${i + 1}, ${label}: reading the scroll. It takes the casting time of the spell the sheet names, not the time the entry names; in a fight that must be a spell cast in a turn, and not a Reaction. The item must be active, and the user up.`);
    else this.line(`Use ${i + 1}, ${label}: takes ${sp ? `the spell's own casting time (${CAST_TIME_WORDS[time] ?? time}), not the time the entry names` : ACTION_TIME_WORDS[time] ?? 'an unreadable time'}.${inFight} The item must be active, and the user up.`);
    if (!sp && u.time === 'reaction') { this.line('The engine does not take a Reaction from an item: using it is refused, and the DM applies it.', 1); this.dm(`Use ${i + 1}: it is a Reaction.`); }
    if (sp && sp.time === 'reaction') { this.line('That spell is cast as a Reaction, which the engine does not do from an item: using it is refused, and the DM applies it.', 1); this.dm(`Use ${i + 1}: the spell is cast as a Reaction.`); }
    // Charges.
    const max = isObj(d.charges) && isInt(d.charges.max) ? d.charges.max : null;
    if (u.cost !== undefined) {
      if (!(isInt(u.cost) && u.cost > 0)) this.bad(`${at}.cost is not a whole number of charges.`);
      else {
        this.num(`${at}.cost`, u.cost, 'charges');
        if (max === null) this.bad(`${at}: it costs charges, but the item has none.`);
        else if (u.cost > max) this.bad(`${at}: it costs ${u.cost} charges, but the item holds ${max}, so it can never be used.`);
        this.line(`It spends ${u.cost} charge${u.cost === 1 ? '' : 's'}, and is refused when fewer are left.`, 1);
      }
    } else if (max !== null) this.line('It spends no charge.', 1);
    // `hit` and `upTo` with it (docs/specs/on-hit.md, Decision 4; engine/resolve.js `hitStage`): a choice right after a hit with the item itself, never used by hand.
    if (u.hit !== undefined) {
      if (isObj(u.hit) && u.hit.with === 'this' && (u.hit.melee === undefined || u.hit.melee === true)) this.line(`It is not used by hand: it is a choice made right after the holder hits${u.hit.melee === true ? ' in melee' : ''} with an attack made with this item itself (a two-handed or thrown one too), in a fight, on any turn (an Opportunity Attack's hit too). The holder's instruction for it decides (ask, only on a Critical Hit, always, never), or it is named on the attack. A damage step of its own that is rolled with the hit's is offered before the damage and doubled on a Critical Hit; any other step after it.`, 1);
      else this.bad(`${at}.hit is not { with: "this", melee? }.`);
      if (u.upTo !== undefined && !u.spell) {
        if (isInt(u.upTo)) { this.num(`${at}.upTo`, u.upTo, 'times'); this.line(`At one hit the holder may pay for it 1 to ${u.upTo} times (as far as the charges go), and each of its damage dice is rolled that many times over.`, 1); } else this.bad(`${at}.upTo is not a number of times.`);
      }
    } else if (u.upTo !== undefined && !u.spell) this.bad(`${at}.upTo needs a spell or a \`hit\`.`);
    if (u.duration !== undefined) {
      if (isDuration(u.duration) && /^[1-9]/.test(u.duration)) { this.num(`${at}.duration`, u.duration, 'duration'); this.line(`What the use arms lasts ${u.duration}, then goes (the engine counts it in rounds in a fight, in minutes of the game clock outside one).`, 1); } else this.bad(`${at}.duration is not a timed duration.`);
    }
    if (u.consumed !== undefined) { if (u.consumed === true) this.line('The item is gone from the sheet once it is used.', 1); else this.bad(`${at}.consumed is true or left out.`); }
    // A Spell Scroll: the cast path takes the scroll's own spell; whatever else the use says is not run (engine/features.js, useItem: `if (spell) return itemSpell`).
    if (scroll) {
      this.line(`It casts the scroll's spell with no slot and no Material component; the Verbal and Somatic components stay, so a reader can be countered, and a Verbal one gives a hidden reader away. The save DC and the attack bonus come from the spell's level: ${SCROLL_STATS.map(([n, dc, atk], j) => `DC ${dc} and +${atk} ${j === SCROLL_STATS.length - 1 ? 'at level' : 'up to level'} ${n}`).join('; ')}.`, 1);
      if (u.spell !== undefined || u.level !== undefined || u.upTo !== undefined || u.self !== undefined || u.dc !== undefined || u.effects !== undefined) {
        this.line('Whatever else this use names (a spell, a level, a DC, steps) is never run: reading the scroll casts the spell on the sheet, and nothing more.', 1);
        for (const k of ['level', 'upTo', 'dc']) if (isInt(u[k])) this.num(`${at}.${k}`, u[k], 'ignored');
        if (u.effects !== undefined) deepNums(this, u.effects, `${at}.effects`, 'ignored');
      }
      return;
    }
    // A spell.
    if (u.spell !== undefined) {
      const lvl = isInt(u.level) ? u.level : sp?.level;
      const name = nameOf('spells', u.spell);
      if (isInt(u.level)) this.num(`${at}.level`, u.level, 'spell level');
      this.line(`It casts ${name}${isInt(lvl) ? ` at level ${lvl}` : ''}: no slot and no components${u.self === true ? ', on the user alone' : ''}. ${isInt(u.dc) ? `The save DC is ${u.dc}.` : 'The save DC is the user\'s own spell save DC (a user with no spellcasting: 8 plus the Proficiency Bonus).'} The attack bonus is the user's own (the Proficiency Bonus with no spellcasting). It is cast as at the lowest caster level, through the usual casting rules, so it can be countered.`, 1);
      if (isInt(u.dc)) this.num(`${at}.dc`, u.dc, 'DC');
      if (u.self !== undefined && u.self !== true) this.bad(`${at}.self is true or left out.`);
      if (u.upTo !== undefined) {
        if (isInt(u.upTo)) { this.num(`${at}.upTo`, u.upTo, 'spell level'); this.line(`Each charge more than the use's own raises the level by one, up to level ${u.upTo}.`, 1); } else this.bad(`${at}.upTo is not a spell level.`);
      }
      if (!sp) { this.line('The engine does not know that spell yet (it must come with the pack): until it does, using this is refused.', 1); }
      if (typeof u.dc !== 'number' && u.dc !== undefined) this.bad(`${at}.dc is not a whole number.`);
    }
    // Steps.
    if (u.effects !== undefined) {
      this.hasUse = true;
      if (!Array.isArray(u.effects) || !u.effects.length) return this.bad(`${at}.effects is not a list of steps.`);
      const potion = d.category === 'potion', aimedHit = isObj(u.hit);
      this.line(aimedHit ? 'Its steps run on the creature that was hit.' : isDuration(u.duration) && u.effects.every((x) => isObj(x) && 'nextHit' in x) ? 'Using it only arms the item; the steps below run later, on the creature a hit lands on.' : potion ? 'Its steps run on the user, or on a creature within 5 feet that the user gives it to (a potion may be given). Nothing else can be aimed at.' : 'Its steps run on the user alone: the engine has no way to aim an item\'s steps at anyone else.', 1);
      const saved = { def: this.def };
      const harm = !aimedHit && (() => { const o = { def: { effects: u.effects } }; let h = false; const go = (xs, depth) => { if (!Array.isArray(xs) || depth > 24) return; for (const st of xs) { if (!isObj(st)) continue; const k = STEPS.find((x) => x in st); if (k === 'attack' || k === 'save' || k === 'damage' || k === 'fall' || (k === 'condition' && !BENEFICIAL_CONDITIONS.includes(st.condition))) h = true; for (const b of BRANCHES) go(st[b], depth + 1); } }; go(o.def.effects, 0); return h; })();
      void saved;
      if (harm && !potion) { this.line('Some of these steps do harm, and they run on the user: it would hurt the user, not an enemy. The DM should not approve it unless that is meant.', 1); this.bad(`${at}: harmful steps run on the user of the item.`); }
      this.stepsUnder(u.effects, `${at}.effects`, aimedHit ? 'the creature hit' : potion ? 'the creature it is used on' : 'the user', isDuration(u.duration) ? u.duration : 'instant', 1);
    }
    if (u.spell === undefined && u.effects === undefined) this.bad(`${at} casts a spell or has steps.`);
  }
}

class FeatReading extends GrantReading {
  constructor(def, problems) { super(def, problems); this.kind = 'feat'; this.fields = FEAT_FIELDS; }
  feat() {
    const d = this.def;
    this.odd(d, Object.keys(FEAT_FIELDS), 'The feat');
    const cat = FEAT_CATEGORY_WORDS[d.category];
    if (!cat) this.bad('The feat\'s category is not one the engine knows.');
    this.line(`${this.titleQ()} (${cat ?? 'a feat of an unreadable category'}).`);
    this.line('A character takes it in a place for a feat of its kind (an Origin place takes only an Origin feat), and the engine checks that when the sheet is checked.');
    this.run();
  }
  fPrerequisite() {
    const p = this.def.prerequisite;
    if (p === undefined) return this.line('It has no prerequisite.');
    if (!isObj(p)) return this.bad('`prerequisite` is not { level, abilities, feature }.');
    this.odd(p, PREREQUISITE_FIELDS, 'The prerequisite');
    const bits = [];
    if (p.level !== undefined) { if (isInt(p.level)) { this.num('prerequisite.level', p.level, 'level'); bits.push(`a place that comes at level ${p.level} or later`); } else this.bad('`prerequisite.level` is not a whole number.'); }
    if (p.abilities !== undefined) {
      const a = p.abilities;
      if (isObj(a) && isInt(a.min) && Array.isArray(a.any)) { this.odd(a, ANY_ABILITY_FIELDS, 'The ability prerequisite'); this.num('prerequisite.abilities.min', a.min, 'score'); bits.push(`${abilList(a.any)} of ${a.min} or more, counted before this feat adds anything`); } else this.bad('`prerequisite.abilities` is not { any, min }.');
    }
    if (p.feature !== undefined) { if (Object.hasOwn(FEAT_FEATURE_WORDS, p.feature)) bits.push(`${FEAT_FEATURE_WORDS[p.feature]} the character already has`); else this.bad('`prerequisite.feature` is not one the engine knows.'); }
    this.line(`Prerequisite: ${bits.join('; ') || 'none the reader can read'}. A sheet that does not meet it is refused.`);
  }
  fRepeatable() {
    const r = this.def.repeatable;
    if (r === undefined) return this.line('It can be taken only once.');
    if (r === true) return this.line('It can be taken again, as often as the character has places for it.');
    if (r === 'list') return this.line('It can be taken again, but only with another spell list each time.');
    this.bad('`repeatable` is true or "list".');
  }
  fIncrease() {
    const n = this.def.increase;
    if (n === undefined) return;
    if (!isObj(n) || !Array.isArray(n.from) || !isInt(n.points) || !isInt(n.max)) return this.bad('`increase` is not { from, points, max }.');
    this.odd(n, INCREASE_FIELDS, 'The increase');
    this.num('increase.points', n.points, 'points'); this.num('increase.max', n.max, 'score');
    this.line(`Raises ability scores: ${n.points === 2 ? '+2 to one score or +1 to each of two' : '+1 to one score'}, from ${n.from.length === 6 ? 'any ability' : abilList(n.from)}, none above ${n.max}. The player chooses when taking it.`);
  }
  fProficiencies() {
    const p = this.def.proficiencies;
    if (p === undefined) return;
    if (!isObj(p) || !isInt(p.n)) return this.bad('`proficiencies` is not { n }.');
    this.odd(p, PROFICIENCIES_FIELDS, 'The proficiencies');
    this.num('proficiencies.n', p.n, 'proficiencies');
    this.line(`The player picks up to ${p.n} skills or tools the character is not yet proficient in, and the character gains that proficiency.`);
  }
  fSpellPick() {
    const s = this.def.spellPick;
    if (s === undefined) return;
    if (!isObj(s) || !Array.isArray(s.lists) || !isInt(s.cantrips) || !isInt(s.level1)) return this.bad('`spellPick` is not { lists, abilities, cantrips, level1 }.');
    this.odd(s, SPELLPICK_FIELDS, 'The spell pick');
    this.num('spellPick.cantrips', s.cantrips, 'cantrips'); this.num('spellPick.level1', s.level1, 'level 1 spells');
    this.line(`The player picks a spell list (${list(s.lists.slice(0, 20).map((x) => CONTENT.classes?.[x]?.name ?? shown(x)), 'or')}), one of ${abilList(s.abilities)} to cast with, and up to ${s.cantrips} cantrip${s.cantrips === 1 ? '' : 's'} and ${s.level1} level 1 spell${s.level1 === 1 ? '' : 's'} from that list. The holder knows them and casts them with that ability. Each level 1 spell can be cast once before a Long Rest with no slot.`);
    if (!Array.isArray(s.lists) || s.lists.some((x) => typeof x !== 'string')) this.bad('`spellPick.lists` is not a list of class ids.');
  }
}

// ====================================================================================================
// Subclasses (docs/specs/homebrew-subclasses.md, Decision 1 and 2, stage B3). A homebrew subclass of an SRD class holds what an SRD class's
// `subclass` holds: `spells` the class always has prepared from a class level, and `features`, in the vocabulary of a class's own features. Read
// from what `derive.js` does with a feature of a class (`classFeatures`: a feature from its level, each chosen option; the always-prepared
// spells; `validate`: choices, `pick`, an option's `requires`), `engine/features.js` (`feature`: the action, the cost, a feature that has uses
// and no action) and `engine/rests.js` (when uses come back). A feature's `grants` are read by the same sentence makers as a feat's
// (GRANT_WORDS); a test reads every SRD subclass, made homebrew, and holds the reading to what the linter and the engine do.
// ====================================================================================================
export const SUBCLASS_FIELDS = { id: 'skip', name: 'skip', class: 'header', source: 'skip', checked: 'sChecked', text: 'skip', spells: 'sSpells', features: 'sFeatures', dmNotes: 'skip' };
export const SUBCLASS_FEATURE_FIELDS = ['id', 'name', 'level', 'tier', 'checked', 'text', 'uses', 'grants', 'options', 'pick', 'dmNotes'];
export const SUBCLASS_OPTION_FIELDS = ['id', 'name', 'text', 'tier', 'grants', 'requires', 'uses', 'feat'];
export const SUBCLASS_USES_FIELDS = ['max', 'recharge', 'short'];
export const SUBCLASS_REQUIRES_FIELDS = ['level', 'option', 'spell'];
export const SUBCLASS_TIER_WORDS = {
  auto: 'the engine plays all of it',
  assist: 'the engine plays what is listed here, and the DM plays the rest',
  manual: 'the DM plays it, and the engine only shows its text',
};
export const SUBCLASS_RECHARGE_WORDS = { short: 'on a Short Rest or a Long Rest', long: 'on a Long Rest' };
const SUBCLASS_FEATURES_SHOWN = 30;
const SUBCLASS_OPTIONS_SHOWN = 30;

class SubclassReading extends GrantReading {
  constructor(def, problems) {
    super(def, problems);
    this.kind = 'subclass'; this.fields = SUBCLASS_FIELDS; this.sub = true;
    this.lvWord = 'class level';                // what a feature's level counts: a species' is the character's (SpeciesReading)
    this.tally = { auto: 0, assist: 0, manual: 0, played: 0, all: 0 };
    this.cls = null;
  }
  subclass() {
    const d = this.def;
    this.odd(d, Object.keys(SUBCLASS_FIELDS), 'The subclass');
    const id = typeof d.class === 'string' && Object.hasOwn(CONTENT.classes ?? {}, d.class) ? d.class : null;
    this.cls = id ? CONTENT.classes[id] : null;
    if (!this.cls) this.bad('The subclass\'s class is not an SRD class the engine knows.');
    this.line(`${this.titleQ()}, ${this.cls ? `${aAn(this.cls.name)} ${this.cls.name}` : 'a'} subclass${this.cls ? '' : ' of a class the engine does not know'}.`);
    if (this.cls) this.line(`It belongs to the ${this.cls.name} and to no other class: a character names it as the subclass of its ${this.cls.name} levels, and its features come in at the class levels given below.`);
    this.sSpells();
    this.sFeatures();
    this.sTiers();
    this.sChecked();
    this.sLevels();
  }
  // `spells`: always prepared, by class level (derive.js: the casters loop adds each list whose level the class has reached).
  sSpells() {
    const sp = this.def.spells;
    if (sp === undefined) return this.line('It names no spells the class always has prepared.');
    if (!isObj(sp)) return this.bad('`spells` is not lists of spell ids by class level.');
    const levels = Object.keys(sp).filter((l) => /^\d+$/.test(l)).sort((a, b) => a - b);
    for (const l of Object.keys(sp)) if (!levels.includes(l)) this.bad(`\`spells\` has a key ${shown(l)} that is not a class level.`);
    if (!levels.length) return this.line('It names no spells the class always has prepared.');
    this.line('Spells always prepared, from the class level shown. They are added to what the character prepares and do not count against the number the class prepares; a spell the table does not have is left out.');
    if (this.cls && !this.cls.casting) {
      this.line(`The ${this.cls.name} has no Spellcasting, so the engine never prepares these spells.`, 1);
      this.dm('Letting the character cast the spells this subclass names: the class has no Spellcasting, so the engine does not prepare them.');
    }
    for (const l of levels) {
      const ids = sp[l];
      if (!Array.isArray(ids) || !ids.every((x) => typeof x === 'string')) { this.bad(`\`spells\` at class level ${l} is not a list of spell ids.`); continue; }
      this.num(`spells.${l}`, +l, 'class level');
      this.line(`Class level ${l}: ${list(ids.slice(0, 30).map((x) => nameOf('spells', x)))}.`, 1);
    }
  }
  sFeatures() {
    const fs = this.def.features;
    if (!Array.isArray(fs) || !fs.length) return this.bad('`features` is not a list of features.');
    const order = fs.map((f, i) => [f, i]).slice(0, SUBCLASS_FEATURES_SHOWN).sort((a, b) => (isInt(a[0]?.level) ? a[0].level : 99) - (isInt(b[0]?.level) ? b[0].level : 99));
    this.line(`${fs.length} feature${fs.length === 1 ? '' : 's'}, in the order of the class level at which each comes in:`);
    if (fs.length > SUBCLASS_FEATURES_SHOWN) { this.bad(`The subclass has ${fs.length} features; the reader shows ${SUBCLASS_FEATURES_SHOWN}.`); this.line(`Only the first ${SUBCLASS_FEATURES_SHOWN} features are shown here.`); }
    for (const [f, i] of order) this.sFeature(f, i);
  }
  // The tier, said once the feature is read, because an auto feature that hands a part to the DM must say so.
  tierWords(tier, dm0, never0) {
    const dm = this.doesNot.length > dm0, nv = this.never > never0;
    if (tier === 'auto' && (dm || nv)) return `auto, but ${list([dm ? 'the engine hands the parts listed for the DM to the DM' : null, nv ? 'the engine never applies the parts said to never take effect, and tells nobody' : null].filter(Boolean))}`;
    return `${tier}: ${SUBCLASS_TIER_WORDS[tier]}`;
  }
  // One feature: what it is, its uses, what it grants, its options, and (assist or manual) what the DM does.
  sFeature(f, i, at = `features.${i}`) {
    if (!isObj(f)) { this.bad(`${at} is not a feature.`); return this.line('(A feature the reader cannot read.)', 1); }
    this.odd(f, this.kind === 'species' ? [...SUBCLASS_FEATURE_FIELDS, 'feat'] : SUBCLASS_FEATURE_FIELDS, `Feature ${i + 1}`);
    const lv = isInt(f.level) ? f.level : null;
    if (lv === null) this.bad(`${at}.level is not a whole number.`); else this.num(`${at}.level`, lv, this.lvWord);
    if (!TIERS.includes(f.tier)) this.bad(`${at}.tier is not auto, assist or manual.`);
    const name = typeof f.name === 'string' && f.name.trim() ? qt(f.name, 60) : '(no name)';
    const head = this.lines.length;
    this.line('');
    const dm0 = this.doesNot.length, never0 = this.never;
    if (f.checked === true) { this.bad(`${at}.checked is true: a table refuses a feature that claims to be checked.`); this.line('It claims to be checked against the rules text. A table refuses that: only the DM marks content as checked.', 1); }
    if (f.uses !== undefined) this.sUses(f.uses, `${at}.uses`, 1);
    const g = f.grants;
    if (g !== undefined) this.sGrants(g, `${at}.grants`);
    // A feature with uses and no action of its own is spent by hand (engine/features.js, `feature`): its text goes to the DM.
    // (Not one whose uses a Reaction spends, or that keeps its creature up at 0 Hit Points: the `feature` action refuses those; species.md, S7 and S10.)
    if (isObj(f.uses) && !(isObj(g) && (['action', 'freeCast', 'initiative', 'exchange', 'swap', 'reaction'].some((k) => g[k] !== undefined) || (isObj(g.relentless) && g.relentless.while === undefined)))) {
      this.line('Using it spends one use. It has no action of its own, so the engine sends its text to the DM, who applies it.', 1);
      this.dm(`Applying ${name} when it is used.`);
    }
    if (f.options !== undefined) this.sOptions(f, at);
    else if (f.pick !== undefined) this.bad(`${at}.pick is given without options.`);
    // A species' feature that is a place for an Origin feat (docs/specs/species.md, S4; derive.js, `originSlots`).
    if (this.kind === 'species' && f.feat !== undefined) {
      if (f.feat === 'origin') this.line('It is a place for an Origin feat: the sheet takes one feat of the Origin category there (the place "species"), and the engine plays that feat as any other. A species without such a trait has no such place.', 1);
      else this.bad(`${at}.feat is not "origin".`);
    } else if (g === undefined && f.options === undefined && f.uses === undefined) this.line(f.tier === 'auto' ? 'It grants nothing, so the engine has nothing to apply: it should not be auto.' : 'It is always on. The engine applies nothing for it.', 1);
    if (f.tier === 'assist' || f.tier === 'manual') {
      const text = typeof f.text === 'string' && f.text.trim() ? plain(f.text, READER_LIMITS.quote) : null;
      if (!text) this.bad(`${at}.text is missing.`);
      this.line(`${f.tier === 'manual' ? 'The engine does not do this; the DM does this' : 'Beyond the lines above, the DM does this'}: "${text ?? '(no text)'}"`, 1);
      this.dm(`${name}: "${text ?? '(no text)'}"`);
    }
    if (TIERS.includes(f.tier)) {
      this.tally[f.tier]++; this.tally.all++;
      if (f.tier === 'auto' && this.doesNot.length === dm0 && this.never === never0) this.tally.played++;
    }
    if (this.lines.length > head) this.lines[head] = `${'  '.repeat(this.base)}${lv === null ? 'Level ?' : `Level ${lv}`}: ${name} (tier ${TIERS.includes(f.tier) ? this.tierWords(f.tier, dm0, never0) : 'unreadable'}).`;
  }
  // `uses`: { max, recharge, short? } (derive.js builds the count; engine/rests.js brings it back).
  sUses(u, at, depth) {
    if (!isObj(u)) return this.bad(`${at} is not { max, recharge }.`);
    this.odd(u, SUBCLASS_USES_FIELDS, 'The uses');
    const m = u.max;
    amountNums(this, m, `${at}.max`, 'uses');
    const n = typeof m === 'number' ? `${m} use${m === 1 ? '' : 's'}` : `${amountWord(m)} uses`;
    const r = u.recharge;
    let back;
    if (typeof r === 'string' && Object.hasOwn(SUBCLASS_RECHARGE_WORDS, r)) back = SUBCLASS_RECHARGE_WORDS[r];
    else if (isObj(r) && Object.keys(r).length && Object.entries(r).every(([l, x]) => isInt(+l) && Object.hasOwn(SUBCLASS_RECHARGE_WORDS, x))) {
      back = `${list(Object.entries(r).sort((a, b) => a[0] - b[0]).map(([l, x]) => `${SUBCLASS_RECHARGE_WORDS[x]} from ${this.lvWord} ${l}`), 'and')} (the engine takes the last one the ${this.lvWord === 'class level' ? 'class' : 'character'} has reached)`;
      for (const l of Object.keys(r)) this.num(`${at}.recharge.${l}`, +l, this.lvWord);
    } else { this.bad(`${at}.recharge is not short, long or a rest for each class level.`); back = 'at a time the reader cannot read'; }
    this.line(`It has ${n}, which all come back ${back}.`, depth);
    if (u.short !== undefined) { if (isInt(u.short)) { this.num(`${at}.short`, u.short, 'uses'); this.line(r === 'short' ? `Its "short" number, ${u.short}, is not used: all of its uses come back on a Short Rest anyway.` : `Where they come back on a Long Rest, ${u.short} of them also come${u.short === 1 ? 's' : ''} back on a Short Rest.`, depth + 1); } else this.bad(`${at}.short is not a whole number.`); }
  }
  // `grants`: each key in the order of GRANTS, by the same sentence makers a feat uses.
  sGrants(g, at) {
    if (!isObj(g)) return this.bad(`${at} is not an object.`);
    this.odd(g, GRANTS, 'What it grants');
    const keys = GRANTS.filter((k) => Object.hasOwn(g, k));
    if (!keys.length) return this.bad(`${at} holds nothing.`);
    this.line('The character gets what follows (the engine makes these a feature of the character, as for a class\'s own features).', 1);
    for (const k of keys) GRANT_WORDS[k].call(this, g[k], `${at}.${k}`);
  }
  // `options` and `pick` (derive.js, `validate`).
  sOptions(f, at) {
    const os = f.options;
    if (!Array.isArray(os) || os.length < 2) return this.bad(`${at}.options is not a list of two or more options.`);
    const pk = f.pick;
    if (pk === undefined) this.line(`The player chooses one of ${os.length} options; a sheet that does not choose is refused.`, 1);
    else if (isInt(pk)) { this.num(`${at}.pick`, pk, 'options'); this.line(`The player chooses up to ${pk} different options of ${os.length}. Options left unchosen are simply not known yet.`, 1); }
    else if (isObj(pk) && typeof pk.column === 'string') this.line(`The player chooses up to as many different options of ${os.length} as the column ${shown(pk.column)} of the class table gives at the class level.`, 1);
    else this.bad(`${at}.pick is not a number or { column }.`);
    if (os.length > SUBCLASS_OPTIONS_SHOWN) this.bad(`The feature has ${os.length} options; the reader shows ${SUBCLASS_OPTIONS_SHOWN}.`);
    os.slice(0, SUBCLASS_OPTIONS_SHOWN).forEach((o, j) => this.sOption(o, `${at}.options.${j}`, pk !== undefined, os));
  }
  sOption(o, at, listed, siblings) {
    if (!isObj(o)) { this.bad(`${at} is not an option.`); return this.line('(An option the reader cannot read.)', 1); }
    this.odd(o, SUBCLASS_OPTION_FIELDS, 'The option');
    const name = typeof o.name === 'string' && o.name.trim() ? qt(o.name, 60) : '(no name)';
    if (!TIERS.includes(o.tier)) this.bad(`${at}.tier is not auto, assist or manual.`);
    const head = this.lines.length;
    this.line('', 1);
    const dm0 = this.doesNot.length, never0 = this.never, b0 = this.base;      // `b0`: a lineage option's features sit one deeper (SpeciesReading)
    this.base = b0 + 1;
    try {
      if (o.requires !== undefined) this.sRequires(o.requires, `${at}.requires`, listed, siblings);
      if (o.uses !== undefined) this.sUses(o.uses, `${at}.uses`, 1);
      if (o.feat !== undefined) {
        // A feat of the pack (#550): the pack's own entry, read apart (the gate holds that it exists and is a Fighting Style feat).
        const own = typeof this.def.source === 'string' ? /^homebrew:([a-z0-9]+(-[a-z0-9]+)*)$/.exec(this.def.source)?.[1] : undefined;
        if (typeof o.feat === 'string' && o.feat.startsWith('hb-') && own !== undefined && o.feat.startsWith(`hb-${own}-`)) this.line(`It is the Fighting Style feat ${shown(o.feat)} of the same pack, read as its own entry: the character gets what that feat grants, and nothing else of it.`, 1);
        else {
          const ft = typeof o.feat === 'string' && Object.hasOwn(CONTENT.feats ?? {}, o.feat) ? CONTENT.feats[o.feat] : null;
          if (!ft) this.bad(`${at}.feat is not an SRD feat the engine knows, nor a feat of the same pack.`);
          this.line(`It is the feat ${nameOf('feats', o.feat)}: the character gets what that feat grants.`, 1);
        }
      }
      if (o.grants !== undefined) this.sGrants(o.grants, `${at}.grants`);
      if (o.grants === undefined && o.feat === undefined && o.tier === 'auto') this.line('It grants nothing, so the engine has nothing to apply: it should not be auto.', 1);
      if (o.tier === 'assist' || o.tier === 'manual') {
        const text = typeof o.text === 'string' && o.text.trim() ? plain(o.text, READER_LIMITS.quote) : null;
        if (!text) this.bad(`${at}.text is missing.`);
        this.line(`${o.tier === 'manual' ? 'The engine does not do this; the DM does this' : 'Beyond the lines above, the DM does this'}: "${text ?? '(no text)'}"`, 1);
        this.dm(`${name}: "${text ?? '(no text)'}"`);
      }
    } finally { this.base = b0; }
    if (this.lines.length > head) this.lines[head] = `${'  '.repeat(b0)}  Option ${name} (tier ${TIERS.includes(o.tier) ? this.tierWords(o.tier, dm0, never0) : 'unreadable'}):`;
  }
  // An option's prerequisite: checked by `validate` only for a feature whose player picks a list (derive.js).
  sRequires(q, at, listed, siblings = []) {
    if (!isObj(q)) return this.bad(`${at} is not { level, option, spell }.`);
    this.odd(q, SUBCLASS_REQUIRES_FIELDS, 'The prerequisite');
    const bits = [];
    if (isInt(q.level)) { this.num(`${at}.level`, q.level, this.lvWord); bits.push(`${this.lvWord} ${q.level}`); } else if (q.level !== undefined) this.bad(`${at}.level is not a whole number.`);
    if (q.option !== undefined) { const sib = siblings.find((x) => isObj(x) && x.id === q.option); bits.push(`the option ${sib && typeof sib.name === 'string' && sib.name.trim() ? qt(sib.name, 60) : shown(q.option)} chosen with it`); }
    if (q.spell !== undefined) bits.push(`the spell ${nameOf('spells', q.spell)} among the spells the class knows`);
    if (q.spell !== undefined && this.kind === 'species') this.bad(`${at}.spell: a species option cannot require a spell.`);
    this.line(`Needs ${bits.length ? list(bits) : 'something the reader cannot read'}.${listed ? ' A sheet that picks it without that is refused.' : ' The engine checks this only for a feature whose player picks a list, so for a single choice the DM sees to it.'}`, 1);
    if (!listed) this.dm('Seeing that the option is chosen only by a character that meets its prerequisite.');
  }
  sTiers() {
    const t = this.tally;
    if (!t.all) return;
    this.line(`${t.played} of ${t.all} feature${t.all === 1 ? '' : 's'} ${t.played === 1 ? 'is' : 'are'} played entirely by the engine (${t.auto} auto, ${t.assist} assist, ${t.manual} manual).`);
  }
  sChecked() { this.fChecked(); }
  // A feature level that is not one of the class's own subclass levels: allowed, and said (question 1 of the spec).
  sLevels() {
    const fs = this.def.features;
    if (!this.cls || !Array.isArray(fs)) return;
    const usual = [...new Set((this.cls.subclass?.features ?? []).map((x) => x.level))].sort((a, b) => a - b);
    if (!usual.length) return;
    for (const f of fs.slice(0, SUBCLASS_FEATURES_SHOWN)) {
      if (!isObj(f) || !isInt(f.level) || usual.includes(f.level)) continue;
      this.line(`${typeof f.name === 'string' && f.name.trim() ? qt(f.name, 60) : '(no name)'} comes in at class level ${f.level}. The ${this.cls.name}'s own subclass features come in at class levels ${list(usual.map(String))}, so this is not a level a ${this.cls.name} subclass usually gives something at. The engine allows it.`);
    }
  }
}
const aAn = (w) => (/^[aeiou]/i.test(w) ? 'an' : 'a');
// A target in a few words, for a mode's own (the numbers are read out where the mode's are: `deepNums`).
function targetWords(t) {
  if (t.self === true) return 'the holder itself';
  const a = t.area, c = t.creature;
  if (isObj(a)) return `${AREA_SHAPES.includes(a.shape) ? `${aAn(a.shape)} ${cap1(a.shape)}` : 'an area of an unreadable shape'}${isInt(a.size) ? ` of ${a.size} feet` : ''}${isInt(a.width) ? `, ${a.width} feet wide` : ''}${isInt(a.range) ? `, placed within ${a.range} feet` : ''}`;
  if (isObj(c)) return `${isInt(c.count) && c.count > 1 ? `${c.count} creatures` : 'one creature'}${isInt(c.reach) ? ` within ${c.reach} feet` : Array.isArray(c.range) && isInt(c.range[0]) ? ` within ${c.range[0]} feet` : ''}`;
  return 'a target the reader cannot read';
}

// ====================================================================================================
// Species (docs/specs/species.md, Decisions 1, 3 and 5; stage SP7). A species holds a creature type, the sizes a sheet picks from, a Speed, the
// abilities its spells may use, features in the vocabulary of a class's own (read by the subclass reader's sentence makers, at the CHARACTER
// level) and at most one lineage, whose options bring features of their own. Read from what `derive.js` does with it (`speciesFeatures`: the
// species' features, then the chosen lineage's, each from its level, each chosen option; the Speed and the size; `checkSpecies`: the lineage,
// the ability and the choices a sheet must name) and `engine/sheets.js` (a species whose pack is not loaded).
// ====================================================================================================
export const SPECIES_FIELDS = { id: 'skip', name: 'skip', source: 'skip', checked: 'sChecked', tier: 'spTier', text: 'skip', type: 'header', sizes: 'header', speed: 'header', ability: 'spAbility', features: 'spFeatures', lineage: 'spLineage', dmNotes: 'skip' };
export const SPECIES_LINEAGE_FIELDS = ['name', 'options'];
export const SPECIES_LINEAGE_OPTION_FIELDS = ['id', 'name', 'text', 'features'];
export const SPECIES_TIER_WORDS = {
  auto: 'the engine plays every trait',
  assist: 'the engine plays what is listed here, and the DM plays the rest',
  manual: 'at least one trait is the DM\'s to play; each trait says which',
};
const LINEAGE_OPTIONS_SHOWN = 12;

class SpeciesReading extends SubclassReading {
  constructor(def, problems) {
    super(def, problems);
    this.kind = 'species'; this.fields = SPECIES_FIELDS; this.lvWord = 'character level';
  }
  // The sentence makers a species shares with a class's features speak of the class level; a species' features go by the character level (derive.js,
  // `SPECIES_CLASS`: its level is the sum of the class levels). Never inside quotes: that is the author's own text.
  voice(text) {
    return super.voice(text).split(/("[^"]*")/).map((part, i) => (i % 2 ? part : part.replace(/for each level of the class/g, 'for each character level').replace(/\bclass level/g, 'character level').replace(/own DC for this class/g, 'own DC for this trait'))).join('');
  }
  num(at, value, unit) { super.num(at, value, typeof unit === 'string' ? unit.replace(/\bclass level/g, 'character level') : unit); }
  species() {
    const d = this.def;
    this.odd(d, Object.keys(SPECIES_FIELDS), 'The species');
    const type = typeof d.type === 'string' && CREATURE_TYPES.includes(d.type) ? d.type : null;
    if (!type) this.bad('The species\' creature type is not one the engine knows.');
    const sizes = Array.isArray(d.sizes) && d.sizes.length && d.sizes.every((x) => x === 'small' || x === 'medium') ? d.sizes : null;
    if (!sizes) this.bad('`sizes` is not a list of small, medium or both.');
    const speed = isInt(d.speed) ? d.speed : null;
    if (speed === null) this.bad('`speed` is not a whole number of feet.'); else this.num('speed', speed, 'feet');
    this.line(`${this.titleQ()}, a species: ${type ? `${aAn(type)} ${cap1(type)}` : 'a creature of a type the reader cannot read'}, ${sizes ? list(sizes.map(cap1), 'or') : 'of a size the reader cannot read'}, Speed ${speed ?? '?'} feet.`);
    this.line('A character names it on its sheet. Its traits come in at the character level (its levels in every class, added up), and their numbers go by that level and by the character\'s Proficiency Bonus.');
    if (sizes && sizes.length > 1) this.line(`The sheet picks the size: ${list(sizes.map(cap1), 'or')} (${cap1(sizes[0])} when it names none).`);
    if (speed !== null) this.line(`The character's Speed is ${speed} feet from the species: a sheet that also gives a Speed of its own is refused.`);
    if (type && type !== 'humanoid') this.line(`The character is ${aAn(type)} ${cap1(type)}, not a Humanoid: a spell or an effect that takes only Humanoids does not take it.`);
    this.spAbility();
    this.spFeatures();
    this.spLineage();
    this.sTiers();
    this.spTier();
    this.sChecked();
    this.line('If the pack is not at the table, a character that names this species keeps the name and has none of its traits; the DM is told.');
  }
  spAbility() {
    const a = this.def.ability;
    if (a === undefined) return;
    if (!Array.isArray(a) || !a.length || !a.every((x) => Object.hasOwn(ABILITY_WORDS, x))) return this.bad('`ability` is not a list of abilities.');
    this.line(`The sheet picks the ability its species' spells use: ${abilList(a)}. A sheet that does not pick is refused.`);
  }
  // A list of features, in level order: the species' own, or one lineage option's.
  spList(fs, at, depth) {
    const order = fs.map((f, i) => [f, i]).slice(0, SUBCLASS_FEATURES_SHOWN).sort((a, b) => (isInt(a[0]?.level) ? a[0].level : 99) - (isInt(b[0]?.level) ? b[0].level : 99));
    if (fs.length > SUBCLASS_FEATURES_SHOWN) { this.bad(`${at} has ${fs.length} features; the reader shows ${SUBCLASS_FEATURES_SHOWN}.`); this.line(`Only the first ${SUBCLASS_FEATURES_SHOWN} are shown here.`, depth); }
    this.base = depth;
    try { for (const [f, i] of order) this.sFeature(f, i, `${at}.${i}`); } finally { this.base = 0; }
  }
  spFeatures() {
    const fs = this.def.features;
    if (!Array.isArray(fs)) return this.bad('`features` is not a list of features.');
    if (!fs.length) return this.line('It has no traits of its own beyond its type, size and Speed.');
    this.line(`${fs.length} trait${fs.length === 1 ? '' : 's'}, in the order of the character level at which each comes in:`);
    this.spList(fs, 'features', 0);
  }
  spLineage() {
    const lin = this.def.lineage;
    if (lin === undefined) return;
    if (!isObj(lin) || !Array.isArray(lin.options) || lin.options.length < 2) return this.bad('`lineage` is not { name, options } with two or more options.');
    this.odd(lin, SPECIES_LINEAGE_FIELDS, 'The lineage');
    const name = typeof lin.name === 'string' && lin.name.trim() ? qt(lin.name, 60) : '(no name)';
    this.line('');
    this.line(`${name}: the sheet picks one of ${lin.options.length}, once, and the character has that one's traits beside the species' own. A sheet that does not pick is refused.`);
    if (lin.options.length > LINEAGE_OPTIONS_SHOWN) this.bad(`The lineage has ${lin.options.length} options; the reader shows ${LINEAGE_OPTIONS_SHOWN}.`);
    lin.options.slice(0, LINEAGE_OPTIONS_SHOWN).forEach((o, j) => {
      const at = `lineage.options.${j}`;
      if (!isObj(o)) { this.bad(`${at} is not a lineage option.`); return this.line('(A lineage option the reader cannot read.)', 1); }
      this.odd(o, SPECIES_LINEAGE_OPTION_FIELDS, 'The lineage option');
      const on = typeof o.name === 'string' && o.name.trim() ? qt(o.name, 60) : '(no name)';
      this.line('');
      if (!Array.isArray(o.features)) { this.bad(`${at}.features is not a list of features.`); return this.line(`${on}: (traits the reader cannot read.)`, 1); }
      this.line(`${on}: ${o.features.length ? `${o.features.length} trait${o.features.length === 1 ? '' : 's'}` : 'no traits of its own'}.`, 1);
      this.spList(o.features, `${at}.features`, 1);
    });
  }
  // The entry's tier: no higher than its lowest trait, counting every lineage option's (the linter holds it to that).
  spTier() {
    const t = this.def.tier;
    if (!TIERS.includes(t)) return this.bad('`tier` is not auto, assist or manual.');
    this.line(`Tier: ${t} (${SPECIES_TIER_WORDS[t]}). It is the lowest tier among its traits, every lineage option's counted.`);
  }
}

// ====================================================================================================
// Weapons, armour and objects (task B13, third part; docs/specs/homebrew.md, #419). Read from what the engine does with them:
// `derive.js` (`weaponAttacks`, `weaponTrained`, Armor Class and Speed from the armour, `validate`), `engine/attacks.js` and
// `engine/rolls.js` (`checkRange`, `rollMode`: reach, range, long range), `engine/features.js` (`use` on an object, `search`),
// `engine/movement.js` (`trip`, `notice`), `engine/world.js` (`setObject`, `objectStep`, `findable`, `nearObject`), `walls.js`
// (what a state blocks) and `engine/resolve.js` (`objectEffects`: the steps of a use or a trigger run from the thing). A test
// PLAYS each sentence (reader-gear.test.js) and fails on a field of these kinds the reader has no words for.
// ====================================================================================================
export const WEAPON_FIELDS = {
  id: 'skip', name: 'skip', source: 'skip', category: 'header', kind: 'header', damage: 'fDamage', type: 'skip', range: 'fRange', versatile: 'fVersatile', properties: 'fProperties',
  ammo: 'fAmmo', mastery: 'fMastery', twoHandedUnlessMounted: 'fMounted', weight: 'fWeight', cost: 'fCost', checked: 'fChecked',
};
export const ARMOUR_FIELDS = {
  id: 'skip', name: 'skip', source: 'skip', category: 'header', ac: 'fAc', dex: 'fDex', strength: 'fStrength', stealth: 'fStealth', weight: 'fWeight', cost: 'fCost', checked: 'fChecked',
};
export const OBJECT_FIELDS = {
  id: 'skip', name: 'skip', source: 'skip', text: 'skip', kind: 'header', states: 'fStates', initial: 'fInitial', use: 'fUses', triggers: 'fTriggers', find: 'fFind', dc: 'fDc', connects: 'fConnects', magic: 'fMagic', reset: 'fReset', hp: 'fHp', breaks: 'fBreaks', size: 'fSize', loose: 'fLoose', carries: 'fCarries', deck: 'fDeck', floats: 'fFloats',
  tier: 'fTier', checked: 'fChecked',
};
export const STATE_FIELDS = ['name', 'blocks', 'hidden', 'light'];
export const LIGHT_FIELDS = ['bright', 'dim'];
export const USE_FIELDS = ['id', 'name', 'from', 'to', 'time', 'key', 'check', 'cost', 'effects', 'onFail', 'tells'];
export const COST_FIELDS = ['item', 'bundle'];
export const CHECK_FIELDS = ['ability', 'skill', 'tool', 'dc'];
export const TRIGGER_FIELDS = ['on', 'from', 'to', 'feet', 'who', 'area', 'cone', 'calm', 'effects'];
export const RESET_FIELDS = ['from', 'to', 'times'];
export const OBJECT_DC_FIELDS = ['save', 'find'];
export const FIND_FIELDS = ['to', 'action', 'skill', 'feet', 'note', 'then'];
export const FIND_THEN_FIELDS = ['to', 'action', 'skill', 'feet', 'dc', 'note'];
export const WEAPON_CATEGORY_WORDS = { simple: 'a simple', martial: 'a martial' };
export const WEAPON_KIND_WORDS = { melee: 'melee', ranged: 'ranged' };
export const ARMOUR_CATEGORY_WORDS = { light: 'light armor', medium: 'medium armor', heavy: 'heavy armor', shield: 'a Shield' };
export const OBJECT_KIND_WORDS = {
  door: 'a door: it stands on the line between two hexes (or on a line the DM draws), never inside a hex',
  thing: 'a thing: it stands inside one hex',
  pile: 'a pile: what lies on the floor of one hex',
};
export const OBJECT_BLOCK_WORDS = { move: 'movement', sight: 'sight' };
export const USE_TIME_WORDS = {
  free: 'The first thing a creature handles in a turn of a fight costs nothing; a second costs its action. Outside a fight it costs nothing.',
  action: 'In a fight it costs the creature\'s action. Outside a fight it costs nothing.',
};
export const TRIGGER_ON_WORDS = {
  enter: (t) => 'a creature standing on the ground steps into its hex from outside it',
  leave: (t) => 'a creature standing on the ground steps out of its hex',
  near: (t) => `a creature standing on the ground comes within ${isInt(t.feet) ? t.feet : '?'} feet of it, from farther away`,
  turn: (t) => 'a creature that is standing in its hex starts its turn in a fight',
};
export const OBJECT_TIER_WORDS = {
  auto: 'Tier: auto. The engine runs all of this.',
  assist: 'Tier: assist. The engine runs what is listed above as run by the engine; the DM applies the rest of the description.',
  manual: 'Tier: manual. The DM runs this object; the engine only shows the description.',
};
// What each weapon mastery property does, in plain words. The engine applies none of them.
export const MASTERY_WORDS = {
  cleave: 'a hit lets the wielder strike a second creature next to the first',
  graze: 'a miss still deals damage equal to the ability modifier',
  nick: 'the extra attack of a Light weapon is made as part of the same action',
  push: 'a hit pushes a Large or smaller target 10 feet away',
  sap: 'a hit gives the target Disadvantage on its next attack roll',
  slow: 'a hit takes 10 feet off the target\'s Speed',
  topple: 'a hit may knock the target Prone unless it passes a Constitution save',
  vex: 'a hit gives the wielder Advantage on its next attack roll against that target',
};
// The sentence for each weapon property. `w` is the weapon; `dm` is what the DM does by hand, if the engine does not apply it.
export const WEAPON_PROPERTY_WORDS = {
  ammunition: { say: (w) => `Ammunition${typeof w.ammo === 'string' ? ` (${qt(w.ammo, 30)})` : ''}: the engine neither requires nor spends ammunition: every attack is allowed, however many it makes.`, dm: 'Counting and spending its ammunition.' },
  finesse: { say: () => 'Finesse: the wielder uses the better of Strength and Dexterity (Strength on a tie) for the attack roll and the damage roll. A Sneak Attack may be made with it.' },
  heavy: { say: (w) => `Heavy: a built character has Disadvantage on attack rolls with it while ${w.kind === 'ranged' ? 'its Dexterity is under 13 (it is a Ranged weapon)' : w.kind === 'melee' ? 'its Strength is under 13 (it is a Melee weapon)' : 'the score for its kind (Strength for Melee, Dexterity for Ranged) is under 13'}. A monster's own stat-block attack is not held to it.`, dm: 'Heavy for a creature whose attacks come from a stat block, and for a property a magic item adds.' },
  light: { say: () => 'Light: for a martial weapon, a class whose training names martial weapons that have Light counts as trained in it. A Monk with Martial Arts, wearing no armor and carrying no Shield, treats a melee weapon that is simple or Light as a monk weapon: the better of Strength and Dexterity, and the Martial Arts die when that is larger.' },
  loading: { say: () => 'Loading: it fires once each time an action or Bonus Action is used for it, however many attacks Extra Attack gives; a second shot in the same action is refused with a sentence and nothing is spent, and it fires again in a new action or on the next turn. A monster\'s own stat-block attack is not held to it.', dm: 'Loading for a creature whose attacks come from a stat block (its Multiattack is as printed).' },
  reach: { say: () => 'Reach: it reaches 10 feet instead of 5.' },
  thrown: { say: (w) => w.kind === 'ranged' ? 'Thrown: it is already a ranged weapon, so the property adds nothing: the engine makes no second attack of it.' : `Thrown: the wielder may instead throw it, as a ranged attack with the same attack bonus and the same damage (not the versatile damage). It is rolled normally up to ${Array.isArray(w.range) && isInt(w.range[0]) ? w.range[0] : '?'} feet, has Disadvantage up to ${Array.isArray(w.range) && isInt(w.range[1]) ? w.range[1] : '?'} feet, and a target farther off is refused. An enemy within 5 feet who can see the thrower also gives Disadvantage.` },
  'two-handed': { say: () => 'Two-handed: a built character whose sheet carries a Shield is refused the attack, as it needs both hands. The sheet does not say what each hand holds, so another weapon in hand is not checked.', dm: 'Whether the wielder\'s other hand holds another weapon, which the sheet does not say.' },
  versatile: { say: () => 'Versatile: it has a two-handed damage, said above.' },
};
const abilityWord = (a) => ABILITY_WORDS[a] ?? 'an unreadable ability';
const priceWord = (c) => (typeof c === 'string' && /^[\d,]{1,9} ?(CP|SP|EP|GP|PP)$/.test(c.trim()) ? c.trim() : isInt(c) ? `${c} GP` : null);

class GearReading extends Reading {
  constructor(def, problems, kind, fields) {
    super(def, problems);
    this.kind = kind; this.fields = fields;
  }
  run() {
    for (const how of Object.values(this.fields)) if (how !== 'skip' && how !== 'header') this[how]();
  }
  fChecked() { this.line(this.def.checked === true ? 'Marked as checked against the rules text.' : 'Not checked against any rulebook.'); }
  fWeight() {
    const w = this.def.weight;
    if (w === undefined) return;
    if (typeof w !== 'number' || !(w >= 0)) return this.bad('`weight` is not a number.');
    this.num('weight', w, 'pounds');
    this.line(`It weighs ${w} pound${w === 1 ? '' : 's'}. The engine uses no weight for anything: carrying capacity is not counted.`);
  }
  fCost() {
    const c = this.def.cost;
    if (c === undefined) return;
    const p = priceWord(c);
    if (!p) return this.bad('`cost` is not a price.');
    this.num('cost', c, 'price');
    this.line(`Its price is ${p}. The engine sells nothing and uses no price for anything.`);
  }
}

class WeaponReading extends GearReading {
  constructor(def, problems) { super(def, problems, 'weapon', WEAPON_FIELDS); }
  weapon() {
    const d = this.def;
    this.odd(d, Object.keys(WEAPON_FIELDS), 'The weapon');
    const cat = WEAPON_CATEGORY_WORDS[d.category], kind = WEAPON_KIND_WORDS[d.kind];
    if (!cat) this.bad('The weapon\'s category is not simple or martial.');
    if (!kind) this.bad('The weapon\'s kind is not melee or ranged.');
    this.line(`${this.titleQ()} (${cat ?? 'a'} ${kind ?? 'unreadable'} weapon).`);
    const props = Array.isArray(d.properties) ? d.properties.filter((p) => WEAPON_PROPERTIES.includes(p)) : [];
    this.has = (p) => props.includes(p);
    this.run();
    this.line('A character\'s sheet names it among its weapons, and a magic item can be made from it.');
    this.line('Tier: none. A weapon has no tier: the engine rolls the attack, the damage, the reach and the range as said above, and the DM does what is listed as the DM\'s.');
  }
  fDamage() {
    const d = this.def, dm = d.damage;
    const flat = typeof dm === 'string' && /^\d{1,3}$/.test(dm);
    if (!(flat || isDice(dm))) this.bad(`The damage is not dice like 1d8${diceWhy(dm)}, or a whole number.`); else this.num('damage', dm, flat ? 'damage' : 'dice');
    if (!DAMAGE_TYPES.includes(d.type)) this.bad('The damage type is not one the engine knows.');
    const abil = this.has('finesse') ? 'the better of the holder\'s Strength and Dexterity modifiers (Strength on a tie)' : d.kind === 'ranged' ? 'the holder\'s Dexterity modifier' : 'the holder\'s Strength modifier';
    const type = DAMAGE_TYPES.includes(d.type) ? `${d.type} damage` : 'damage of an unreadable type';
    this.line(`A hit deals ${flat ? `${dm} ${type} (a fixed number: no dice are rolled)` : `${isDice(dm) ? dm : '(unreadable dice)'} ${type}`}, plus ${abil}. A critical hit doubles the dice.`);
    this.line(`The attack roll is a d20 plus the same modifier, plus the Proficiency Bonus if the holder's class is trained in ${d.category === 'martial' ? 'martial' : 'simple'} weapons${d.category === 'martial' ? ' (some classes are trained only in martial weapons that have Light, or Finesse or Light)' : ''}. A character who is not trained with it may carry it: the attack then adds no Proficiency Bonus and the weapon gives no Weapon Mastery property.`);
    this.dmNotTrained = true;
  }
  fRange() {
    const d = this.def, r = d.range;
    const ranged = d.kind === 'ranged' || this.has('thrown') || this.has('ammunition');
    if (r === undefined) {
      if (ranged) this.bad('A ranged, thrown or ammunition weapon has a range.');
      if (d.kind === 'melee') return this.line(this.has('reach') ? 'It attacks a creature up to 10 feet away.' : 'It attacks a creature up to 5 feet away, and the engine refuses a farther target.');
      return;
    }
    if (!(Array.isArray(r) && r.length === 2 && r.every(isInt))) return this.bad('`range` is not [normal, long] in feet.');
    this.num('range.0', r[0], 'feet'); this.num('range.1', r[1], 'feet');
    if (d.kind === 'melee') this.line(`It attacks a creature up to ${this.has('reach') ? 10 : 5} feet away in melee, and the engine refuses a farther target.`);
    if (d.kind === 'ranged') this.line(`As a ranged weapon: an attack up to ${r[0]} feet away is rolled normally, one from ${r[0] + 1} to ${r[1]} feet has Disadvantage (long range), and the engine refuses a target beyond ${r[1]} feet. An enemy within 5 feet who can see the attacker also gives Disadvantage.`);
    if (d.kind === 'ranged') this.line('A holder who gets a bonus to ranged weapon attacks (a fighting style) adds it.');
  }
  fVersatile() {
    const v = this.def.versatile;
    if (v === undefined) return;
    if (!isDice(v)) return this.bad(`\`versatile\` is not dice${diceWhy(v)}.`);
    this.num('versatile', v, 'dice');
    this.line(`Used in two hands it deals ${v} instead (plus the same modifier): the engine offers it as a second attack of the same name, "(two hands)", but only while the sheet carries no Shield.`);
  }
  fProperties() {
    const p = this.def.properties;
    if (!Array.isArray(p) || !p.every((x) => WEAPON_PROPERTIES.includes(x))) return this.bad('`properties` is not a list of weapon properties.');
    if (!p.length) return this.line('It has no weapon properties.');
    for (const x of p) {
      const w = WEAPON_PROPERTY_WORDS[x];
      this.line(w.say(this.def));
      if (w.dm) this.dm(w.dm);
    }
  }
  fAmmo() {
    const a = this.def.ammo;
    if (a === undefined) return;
    if (typeof a !== 'string') return this.bad('`ammo` is not text.');
    if (!this.has('ammunition')) this.line(`It names ${qt(a, 30)} as its ammunition, but it does not have the Ammunition property: the engine reads nothing from that.`);
  }
  fMastery() {
    const m = this.def.mastery;
    if (!MASTERIES.includes(m)) return this.bad('The mastery property is not one the engine knows.');
    this.line(`Its mastery property is ${cap1(m)}: ${MASTERY_WORDS[m]}. The engine applies no mastery property to any weapon: a holder with the Weapon Mastery feature uses it by hand.`);
    this.dm(`Applying its mastery property, ${cap1(m)}.`);
  }
  fMounted() {
    const v = this.def.twoHandedUnlessMounted;
    if (v === undefined) return;
    if (v !== true) return this.bad('`twoHandedUnlessMounted` is true or left out.');
    this.line('It is two-handed unless the wielder is mounted: a wielder who rides a mount may use it with a Shield, and any other wielder with a Shield is refused.');
  }
}

class ArmourReading extends GearReading {
  constructor(def, problems) { super(def, problems, 'armour', ARMOUR_FIELDS); }
  armour() {
    const d = this.def;
    this.odd(d, Object.keys(ARMOUR_FIELDS), 'The armor');
    const cat = ARMOUR_CATEGORY_WORDS[d.category];
    if (!cat) this.bad('The armor\'s category is not one the engine knows.');
    this.line(`${this.titleQ()} (${cat ?? 'armor of an unreadable category'}).`);
    this.isShield = d.category === 'shield';
    this.line(this.isShield ? 'A wearer who is not trained in Shields may still hold it, but it gives no Armor Class.' : `A wearer who is not trained in ${d.category} armor may still wear it, with Disadvantage on every D20 Test that uses Strength or Dexterity and no spellcasting.`);
    this.run();
    this.line('Tier: none. Armor has no tier: the engine works out the Armor Class and the Speed as said above, and the DM does what is listed as the DM\'s.');
  }
  fAc() {
    const a = this.def.ac;
    if (!isInt(a)) return this.bad('`ac` is not a whole number.');
    this.num('ac', a, 'Armor Class');
    if (this.isShield) {
      this.line(`It adds ${a} Armor Class to a wearer trained with Shields, when the sheet names it in its Shield field (a sheet's Shield field holds this entry's id). The plain Shield, written as true in that field, is a different entry with its own number, and the engine refuses a sheet that names a Shield as body armor.`);
      return;
    }
    this.line(`Worn, it sets the Armor Class to ${a}, in place of 10, before the Dexterity modifier below. A formula that gives Armor Class to a creature with no armor does not apply while it is worn. A Shield adds +2 to a wearer trained with Shields, and a fighting style that adds to armored Armor Class adds to this.`);
    this.line('The category also becomes the wearer\'s armor category on the table, which features that ask about heavy armor read.');
  }
  fDex() {
    const x = this.def.dex;
    if (this.isShield) return x === undefined ? undefined : this.bad('A Shield adds no Dexterity.');
    if (x === undefined) return this.line('Dexterity adds nothing to the Armor Class: the modifier is not used, whatever it is.');
    if (x === 'full') return this.line('The wearer\'s whole Dexterity modifier is added to the Armor Class, and a negative modifier lowers it.');
    if (!(isInt(x) && x >= 0)) return this.bad('`dex` is "full" or the most Dexterity adds.');
    this.num('dex', x, 'Dexterity bonus');
    this.line(`The wearer's Dexterity modifier is added to the Armor Class, but at most +${x}; a modifier below that, a negative one too, is added as it is.`);
  }
  fStrength() {
    const x = this.def.strength;
    if (x === undefined) return this.line('It asks for no Strength: a weak wearer loses nothing.');
    if (!(isInt(x) && x > 0)) return this.bad('`strength` is not a whole number.');
    this.num('strength', x, 'Strength score');
    this.line(`A wearer whose Strength score is below ${x} has 10 feet less Speed. The engine does nothing else about it.`);
  }
  fStealth() {
    const x = this.def.stealth;
    if (x === undefined) return this.line('It puts no penalty on Stealth.');
    if (x !== 'disadvantage') return this.bad('`stealth` is "disadvantage" or left out.');
    this.line('It gives Disadvantage on Dexterity (Stealth) checks. The engine applies this to a wearer built from a sheet that names it (or a magic suit made from it, worn): the Hide action, a Stealth check the DM calls and passive Stealth are made with Disadvantage. A character with no sheet whose gear lists it gets a note for the DM instead, because the engine cannot tell worn from carried.');
    this.dm('Whether a character with no sheet, whose gear lists this armor, wears it (Disadvantage on its Stealth checks).');
  }
}

// A `set` or `reveal` step from a thing on the map works on the thing itself (`of: 'self'`), or on what the DM linked it to (`of: 'link'`) where it was
// placed (effects.js, `objectStep`); with nothing to work on, the DM is told.
function objectSet(st, at, say) {
  const to = typeof st.set === 'string' && ID.test(st.set) ? st.set : null;
  if (!to) this.bad(`Step ${at}: \`set\` does not name a state.`);
  const link = st.of === 'link';
  if (st.of !== undefined && st.of !== 'self' && st.of !== 'link') this.bad(`Step ${at}: \`of\` is self or link.`);
  if (!link && to && !this.states.includes(to)) {
    this.bad(`Step ${at}: the object has no state ${shown(to)}, so nothing is set.`);
    say(`This step would put the object in the state ${shown(to)}, which it does not have: the engine finds nothing to work and tells the DM, who applies it.`);
    return this.dm(`Step ${at}: putting the object in a state it does not have.`);
  }
  if (link) return say(`Each object the DM linked to this one where it was placed is put in the state ${shown(to)}, if it has that state; with none that has it, the engine tells the DM, who applies it. If a creature stands where one of them would then block movement, the whole action is refused.`);
  say(`The object is put in the state ${shown(to)}, and so is whatever the DM linked to it, as for a use. If a creature stands where it would then block movement, the whole action is refused.`);
}
function objectReveal(st, at, say) {
  const link = st.reveal === 'link';
  if (st.reveal !== 'self' && st.reveal !== 'link') this.bad(`Step ${at}: \`reveal\` is self, link or target.`);
  const f = isObj(this.def_.find) && typeof this.def_.find.to === 'string' ? this.def_.find.to : null;
  if (link) return say('Each object the DM linked to this one where it was placed that is hidden is put in its found state; if none is hidden, the engine tells the DM, who applies it.');
  if (!f) { say('This step would reveal the object, which has no found state: the engine tells the DM, who applies it.'); return this.dm(`Step ${at}: revealing the object.`); }
  say(`If the object is hidden, it is put in its found state ${shown(f)}; if it is not hidden, the engine finds nothing to reveal and tells the DM.`);
}

// Does a list of steps hold a damage step that is not under an attack's hit or miss (effects.js `sharedRolls`: only those are rolled once for everyone)?
function plainDamage(steps, depth = 0, inAttack = false) {
  if (!Array.isArray(steps) || depth > READER_LIMITS.depth) return false;
  return steps.some((st) => isObj(st) && (('damage' in st && !inAttack) || BRANCHES.some((b) => plainDamage(st[b], depth + 1, inAttack || (('attack' in st) && (b === 'onHit' || b === 'onMiss'))))));
}
const toolWord = (t) => (t === 'thieves-tools' ? "Thieves' Tools" : typeof t === 'string' ? t.split('-').map(cap1).join(' ') : 'a tool');

class ObjectReading extends Reading {
  constructor(def, problems) {
    super(def, problems);
    this.kind = 'object'; this.obj = true; this.fields = OBJECT_FIELDS;
    this.words = { who: 'the object', spell: 'the object', aSpell: 'an object' };
    this.def_ = def;                      // the entry itself, while `def` is swapped for the steps being read
    this.states = [];
    this.objDc = isObj(def.dc) && isInt(def.dc.save) ? def.dc.save : null;
  }
  object() {
    const d = this.def;
    this.odd(d, Object.keys(OBJECT_FIELDS), 'The object');
    const kind = OBJECT_KIND_WORDS[d.kind];
    if (!kind) this.bad('The object\'s kind is not door, thing or pile.');
    this.line(`${this.titleQ()} (${kind ?? 'an object of an unreadable kind'}).`);
    if (d.kind === 'pile') this.line('The engine treats an object of this kind as things lying on the floor, which creatures pick up with the pick up action. Only the DM places one by hand; what a creature drops makes the engine\'s own pile.');
    this.line('Placed on a map, the DM can also give it a name, a key, other DCs, links to other objects (when it enters a state, they go to another) and, for a thing that joins two places, where it leads. None of that is in this entry.');
    this.run();
  }
  stateWord(k) {
    const v = isObj(this.def.states) && Object.hasOwn(this.def.states, k) ? this.def.states[k] : null;
    if (typeof k !== 'string' || !this.states.includes(k)) return typeof k === 'string' ? `${shown(k)} (which it does not have)` : 'an unreadable state';
    return `${shown(k)}${isObj(v) && typeof v.name === 'string' && v.name.trim() ? ` (called ${qt(v.name, 60)})` : ''}`;
  }
  stateList(xs) {
    if (!Array.isArray(xs) || !xs.length) return 'no state';
    return list(xs.slice(0, 20).map((x) => this.stateWord(x)), 'or');
  }
  fStates() {
    const st = this.def.states;
    if (!isObj(st)) return this.bad('`states` is not a map of states.');
    const keys = Object.keys(st);
    if (!keys.length) return this.bad('`states` holds no state.');
    this.states = keys.slice(0, 40);
    this.line(`It has ${keys.length} state${keys.length === 1 ? '' : 's'}: ${list(this.states.map(shown))}. The engine keeps which one it is in, and the DM can set it to any.`);
    if (keys.length > 40) this.bad('It has more states than the reader reads (40).');
    for (const k of this.states) this.state(k, st[k]);
  }
  state(k, v) {
    const kind = this.def.kind;
    if (!isObj(v)) { this.bad(`State ${shown(k)} is not an object.`); return this.line(`State ${shown(k)}: (a state the reader cannot read).`, 1); }
    this.odd(v, STATE_FIELDS, `State ${shown(k)}`);
    if (typeof v.name !== 'string' || !v.name.trim()) this.bad(`State ${shown(k)} has no name.`);
    const blocks = Array.isArray(v.blocks) && v.blocks.every((b) => OBJECT_BLOCKS.includes(b)) ? v.blocks : null;
    if (!blocks) this.bad(`State ${shown(k)}: \`blocks\` is not a list drawn from ${OBJECT_BLOCKS.join(' and ')}.`);
    const mv = !!blocks?.includes('move'), sg = !!blocks?.includes('sight');
    let what;
    if (kind === 'door') what = mv && sg ? 'it stops both: nothing can cross its line and nothing can be seen across it, as with a wall, so no attack or spell is aimed across it either' : mv ? 'nothing can walk across its line, but it can be seen across' : sg ? 'it can be walked across, but nothing can be seen across it' : 'it can be walked across and seen across';
    else if (mv) what = `it fills its hex: no creature can walk into it or stand in it${sg ? '. Blocking sight changes nothing for a thing in a hex: only a door on a line stops sight' : ''}`;
    else what = `it does not stand in the way of anyone${sg ? '. Blocking sight changes nothing for a thing in a hex: only a door on a line stops sight' : ''}`;
    this.line(`State ${shown(k)}${typeof v.name === 'string' && v.name.trim() ? `, called ${qt(v.name, 60)}` : ''}: ${blocks ? what : 'what it blocks is unreadable'}.`, 1);
    if (v.hidden !== undefined) {
      if (typeof v.hidden !== 'boolean') this.bad(`State ${shown(k)}: \`hidden\` is true or false.`);
      else if (v.hidden) this.line('Hidden: players are not shown it, cannot use it and are not told it is there; the DM sees it. It still acts as said above. It stays so until it is found.', 2);
    }
    if (v.light !== undefined) {
      const l = v.light;
      if (!isObj(l) || !isInt(l.bright) || !isInt(l.dim)) this.bad(`State ${shown(k)}: \`light\` is not { bright, dim } in feet.`);
      else {
        this.odd(l, LIGHT_FIELDS, `State ${shown(k)}: the light`);
        this.num(`states.${k}.light.bright`, l.bright, 'feet'); this.num(`states.${k}.light.dim`, l.dim, 'feet');
        this.line(`It gives light: Bright Light out to ${l.bright} feet and Dim Light for ${l.dim} feet beyond that. It matters where the table sees by light.`, 2);
      }
      if (kind !== 'thing') this.bad(`State ${shown(k)}: only a thing in a hex can give light.`);
    }
  }
  fInitial() {
    const i = this.def.initial;
    if (typeof i !== 'string' || !this.states.includes(i)) return this.bad('`initial` is not one of its states.');
    this.line(`Placed with no state named, it starts in ${this.stateWord(i)}.`);
  }
  // ----- uses -----
  fUses() {
    const us = this.def.use;
    if (!Array.isArray(us)) return this.bad('`use` is not a list of uses.');
    if (!us.length) return this.line('It has nothing to use.');
    this.line('To use it, a creature must be up and able to act, on its level and within reach (beside a door\'s line, or on or next to a thing\'s hex). A player can use only what the table has shown them. A use works only in the states it lists: in any other the engine refuses it and says what state it is in.');
    us.slice(0, 40).forEach((u, i) => this.use(u, i));
    if (us.length > 40) this.bad('It has more uses than the reader reads (40).');
  }
  use(u, i) {
    const at = `use.${i}`;
    if (!isObj(u)) { this.bad(`${at} is not a use.`); return this.line('(A use the reader cannot read.)'); }
    this.odd(u, USE_FIELDS, `Use ${i + 1}`);
    if (typeof u.id !== 'string' || !ID.test(u.id)) this.bad(`${at}.id is not a kebab-case name.`);
    if (typeof u.name !== 'string' || !u.name.trim()) this.bad(`${at} has no name.`);
    if (!Array.isArray(u.from) || !u.from.length) this.bad(`${at}.from is not a list of states.`);
    if (u.to !== undefined && !this.states.includes(u.to)) this.bad(`${at}.to is not one of its states.`);
    this.line(`Use ${shown(u.id)}, ${typeof u.name === 'string' ? qt(u.name, 60) : '(no name)'}: works while it is in ${this.stateList(u.from)}.`);
    if (!Object.hasOwn(USE_TIME_WORDS, u.time)) this.bad(`${at}.time is not free or action.`); else this.line(USE_TIME_WORDS[u.time], 1);
    if (u.key !== undefined) {
      if (typeof u.key !== 'boolean') this.bad(`${at}.key is true or false.`);
      else if (u.key) this.line('It needs the key: the DM names a key on the object where it is placed, and the user must carry a gear item of that name. With none named, the engine refuses it ("it has no lock").', 1);
    }
    this.failed = u.onFail !== undefined;      // `check` says what a failure does, unless the use says it (`onFail`, below)
    try { if (u.check !== undefined) this.check(u.check, at); } finally { this.failed = false; }
    if (u.cost !== undefined) this.cost(u.cost, at);
    if (u.to !== undefined && this.states.includes(u.to)) {
      const mv = this.def.kind === 'thing' && isObj(this.def.states[u.to]) && Array.isArray(this.def.states[u.to].blocks) && this.def.states[u.to].blocks.includes('move');
      this.line(`Then it goes to ${this.stateWord(u.to)}${mv ? ', and the engine refuses the whole use while a creature stands in its hex, since it would then block movement' : ''}. Whatever the DM linked it to goes to its own state too.`, 1);
    }
    if (u.effects !== undefined) {
      if (!Array.isArray(u.effects) || !u.effects.length) return this.bad(`${at}.effects is not a list of steps.`);
      this.line('Then its steps run, from the object, on the user:', 1);
      this.stepsFor(u.effects, `${at}.effects`, 'the user', 2);
    }
    // #1665: what the use tells whoever worked it.
    if (u.tells !== undefined) {
      if (typeof u.tells !== 'string' || !u.tells.trim()) this.bad(`${at}.tells is not text.`);
      else this.line(`When it works, the user's own player (and the DM) is told: ${qt(u.tells, 200)}. No other player is sent the line.`, 1);
    }
    if (u.onFail !== undefined) {
      const f = u.onFail;
      if (u.check === undefined) this.bad(`${at}.onFail is for a use with a check.`);
      if (!isObj(f)) return this.bad(`${at}.onFail is not { to?, effects? }.`);
      this.odd(f, ['to', 'effects'], `The failure of ${at}`);
      if (f.to !== undefined && !this.states.includes(f.to)) this.bad(`${at}.onFail.to is not one of its states.`);
      this.line(`If the check fails, the time is spent (and any item it costs is kept)${f.to !== undefined && this.states.includes(f.to) ? `, and it goes to ${this.stateWord(f.to)}` : ''}${f.effects !== undefined ? ', and its steps run, from the object, on the user:' : '.'}`, 1);
      if (f.effects !== undefined) {
        if (!Array.isArray(f.effects) || !f.effects.length) return this.bad(`${at}.onFail.effects is not a list of steps.`);
        this.stepsFor(f.effects, `${at}.onFail.effects`, 'the user', 2);
      }
      if (f.to === undefined && f.effects === undefined) this.bad(`${at}.onFail goes to a state or has steps.`);
    }
    if (u.to === undefined && u.effects === undefined && u.tells === undefined) this.bad(`${at} goes to a state, has steps or tells something.`);
  }
  // An item a use needs and spends (#1540). A creature's gear is names with no count, so a count is read from the name.
  cost(c, at) {
    if (!isObj(c)) return this.bad(`${at}.cost is not { item, bundle? }.`);
    this.odd(c, COST_FIELDS, `The cost of ${at}`);
    if (typeof c.item !== 'string' || !c.item.trim()) return this.bad(`${at}.cost.item is not the name of an item.`);
    if (c.bundle !== undefined && !(isInt(c.bundle) && c.bundle >= 2)) this.bad(`${at}.cost.bundle is not a whole number of 2 or more.`);
    const bundle = isInt(c.bundle) && c.bundle >= 2 ? c.bundle : null;
    if (bundle) this.num(`${at}.cost.bundle`, bundle, 'items');
    this.line(`The user must have ${/^[aeiou]/i.test(c.item) ? 'an' : 'a'} ${qt(c.item, 40)} in its gear, or the engine refuses it before anything changes, and one is spent when the use takes effect (a failed check keeps it), told as a gear event. A name with a count counts as that many ("${c.item}s (10)", "10 ${c.item}s": ten)${bundle ? `, and a bare plural name ("${c.item}s") as a bundle of ${bundle}` : ''}; a bare "${c.item}" is one. Anything the DM judges to be a similar object is the DM's: the DM sets the object's state, or gives the creature one.`, 1);
  }
  check(c, at) {
    if (!isObj(c)) return this.bad(`${at}.check is not a check.`);
    this.odd(c, CHECK_FIELDS, `The check of ${at}`);
    if (!ABILITIES.includes(c.ability)) this.bad(`${at}.check.ability is not an ability.`);
    if (c.skill !== undefined && !Object.hasOwn(SKILLS, c.skill)) this.bad(`${at}.check.skill is not a skill.`);
    if (c.tool !== undefined && !(typeof c.tool === 'string' && ID.test(c.tool))) this.bad(`${at}.check.tool is not a kebab-case name.`);
    if (!isInt(c.dc)) this.bad(`${at}.check.dc is not a whole number.`); else this.num(`${at}.check.dc`, c.dc, 'DC');
    const skill = typeof c.skill === 'string' && Object.hasOwn(SKILLS, c.skill) ? ` (${cap1(c.skill.replace(/-/g, ' '))})` : '';
    this.line(`The user first rolls ${/^[aeiou]/i.test(abilityWord(c.ability)) ? 'an' : 'a'} ${abilityWord(c.ability)}${skill} check against DC ${isInt(c.dc) ? c.dc : '?'}; the DM can set another DC for this use where the object is placed. Proficiency in the skill (twice with Expertise) or, without it, in the tool adds the Proficiency Bonus.`, 1);
    if (typeof c.tool === 'string' && ID.test(c.tool)) this.line(`The user must carry ${toolWord(c.tool)}, or the engine refuses it.`, 1);
    if (!this.failed) this.line('If the check fails, nothing else happens: no change of state and no steps. The time is spent.', 1);
  }
  // ----- triggers -----
  fTriggers() {
    const ts = this.def.triggers;
    if (ts === undefined) return;
    if (!Array.isArray(ts)) return this.bad('`triggers` is not a list.');
    if (this.def.kind !== 'thing') this.bad('Only a thing in a hex has triggers.');
    ts.slice(0, 40).forEach((t, i) => this.trigger(t, i));
    if (ts.length > 40) this.bad('It has more triggers than the reader reads (40).');
    if (ts.length > 1) this.line('If several triggers fit one step of a creature\'s walk, only the first, in the order written, goes off.');
  }
  trigger(t, i) {
    const at = `triggers.${i}`;
    if (!isObj(t)) { this.bad(`${at} is not a trigger.`); return this.line('(A trigger the reader cannot read.)'); }
    this.odd(t, TRIGGER_FIELDS, `Trigger ${i + 1}`);
    if (!Object.hasOwn(TRIGGER_ON_WORDS, t.on)) this.bad(`${at}.on is not enter, leave, near or turn.`);
    if (t.on === 'near') { if (isInt(t.feet)) this.num(`${at}.feet`, t.feet, 'feet'); else this.bad(`${at}.feet is not feet.`); }
    if (t.who !== undefined && t.who !== 'any' && t.who !== 'party') this.bad(`${at}.who is any or party.`);
    if (t.to !== undefined && !this.states.includes(t.to)) this.bad(`${at}.to is not one of its states.`);
    if (!Array.isArray(t.from) || !t.from.length) this.bad(`${at}.from is not a list of states.`);
    this.line(`Trigger ${i + 1}: when ${Object.hasOwn(TRIGGER_ON_WORDS, t.on) ? TRIGGER_ON_WORDS[t.on](t) : 'something the reader cannot read happens'}, while it is in ${this.stateList(t.from)}${t.who === 'party' ? ', and only for a creature on the party\'s side' : ', whichever side the creature is on'}.`);
    if (t.to !== undefined && this.states.includes(t.to)) this.line(`It goes to ${this.stateWord(t.to)}.`, 1);
    if (t.area !== undefined) { if (isInt(t.area)) this.num(`${at}.area`, t.area, 'feet'); else this.bad(`${at}.area is not feet.`); }
    if (t.cone !== undefined) { if (isInt(t.cone)) this.num(`${at}.cone`, t.cone, 'feet'); else this.bad(`${at}.cone is not feet.`); if (t.area !== undefined) this.bad(`${at} has an area and a cone, not both.`); }
    if (t.calm !== undefined) { if (t.calm !== true) this.bad(`${at}.calm is true or left out.`); else this.line('It only matters while no fight is on: in a fight the object is put back by its reset, at the start of the next turn. Outside a fight a creature leaving puts it back, unless it has already gone off as often as its reset allows.', 1); }
    if (t.effects !== undefined) {
      if (!Array.isArray(t.effects) || !t.effects.length) return this.bad(`${at}.effects is not a list of steps.`);
      const area = isInt(t.area), cone = isInt(t.cone), shared = plainDamage(t.effects) ? '; damage rolled by a step that is not under an attack is rolled once and shared by all of them' : '';
      const reach = area ? `every living creature within ${t.area} feet of the object, on its level (the one that set it off too, if it is that close)${shared}`
        : cone ? `the creature that set it off and every creature the party knows of in a ${t.cone}-foot Cone that starts at the object and points at the hex the placed object faces (\`aim\`, set by the DM on the map)${shared}. A creature in the Cone that the party does not know of is left out and the DM alone is told. With no \`aim\` on the placed object the Cone has no direction: the steps run on the creature that set it off alone, and the DM adds the rest`
        : 'the creature that set it off';
      this.line(`${t.on === 'turn' ? 'The table is told it was set off.' : 'The creature\'s walk ends where it stands, and the table is told it was set off.'} Its steps run, from the object, on ${reach}:`, 1);
      this.stepsFor(t.effects, `${at}.effects`, area || cone ? 'each creature in the area' : 'the creature that set it off', 2);
    } else {
      if (t.area !== undefined) this.line('It has an area but no steps: the area is not used.', 1);
      if (t.to === undefined) this.bad(`${at} goes to a state or has steps.`); else this.line('With no steps, nobody is told and the creature\'s walk goes on.', 1);
    }
  }
  stepsFor(steps, path, who, depth) {
    if (!Array.isArray(steps)) return;
    const saved = { def: this.def, aim: this.aim, fx: this.fx, lasting: this.lasting, base: this.base };
    this.def = { effects: steps, range: 0, duration: 'instant', tier: saved.def.tier };
    this.aim = 'creature'; this.lasting = false; this.fx = null; this.base = depth;
    try { this.steps(steps, path, 0, who, { top: true }); } finally { Object.assign(this, saved); }
  }
  // ----- finding, DCs, joining places -----
  fFind() {
    const f = this.def.find, hid = this.states.filter((k) => isObj(this.def.states[k]) && this.def.states[k].hidden === true);
    if (f === undefined) { if (hid.length) this.bad('It has a hidden state but says nothing of how it is found.'); return; }
    if (!isObj(f)) return this.bad('`find` is not { to }.');
    this.odd(f, FIND_FIELDS, 'The find');
    if (!hid.length) this.bad('`find` is for something with a hidden state.');
    if (typeof f.to !== 'string' || !this.states.includes(f.to)) return this.bad('`find.to` is not one of its states.');
    const extra = ['action', 'skill', 'feet', 'note', 'then'].some((k) => f[k] !== undefined);
    if (!extra) return this.line(`When it is found it goes to ${this.stateWord(f.to)}. A creature finds it with the Search action (a Perception check against the find DC, from within 15 feet, with nothing solid between) or, when the table's passive-find setting allows, in passing (its passive Perception against the find DC, within 10 feet; the setting "all" for anything hidden, "traps" only for one with a trigger that has steps). The DM can find it for them.`);
    // #1540: what it is found with.
    if (f.action !== undefined && f.action !== 'search' && f.action !== 'study') this.bad('`find.action` is search or study.');
    const study = f.action === 'study', skill = study ? 'investigation' : 'perception';
    if (f.skill !== undefined && f.skill !== skill) this.bad(`\`find.skill\` is ${skill}: the one check ${study ? 'a Study' : 'a Search'} rolls.`);
    if (f.feet !== undefined) { if (isInt(f.feet) && f.feet >= 5) this.num('find.feet', f.feet, 'feet'); else this.bad('`find.feet` is not feet.'); }
    const feet = isInt(f.feet) && f.feet >= 5 ? f.feet : study ? 5 : 15;
    this.line(`When it is found it goes to ${this.stateWord(f.to)}. A creature finds it with ${study ? `the Study action (an Intelligence (Investigation) check against the find DC, from within ${feet} feet, with nothing solid between; the Search action does not find it, and neither does a creature's passive score in passing)` : `the Search action (a Perception check against the find DC, from within ${feet} feet, with nothing solid between) or, when the table's passive-find setting allows, in passing (its passive Perception against the find DC, within ${Math.min(feet, 10)} feet; the setting "all" for anything hidden, "traps" only for one with a trigger that has steps)`}. The DM can find it for them.`);
    if (f.note !== undefined) { if (typeof f.note !== 'string' || !f.note.trim()) this.bad('`find.note` is not text.'); else { this.line('When it is found, the DM alone is told what the engine leaves to them there.', 1); this.dm(`When it is found: ${qt(f.note, 200)}`); } }
    if (f.then !== undefined) this.findThen(f);
  }
  // #1665: a second find, from the state the first leads to (the Fire-Casting Statue's glyph, Poisoned Darts' holes).
  findThen(f) {
    const t = f.then;
    if (!isObj(t)) return this.bad('`find.then` is not { to, dc, action?, skill?, feet?, note? }.');
    this.odd(t, FIND_THEN_FIELDS, 'The second find');
    if (typeof t.to !== 'string' || !this.states.includes(t.to) || t.to === f.to || this.def.states[t.to]?.hidden === true) return this.bad('`find.then.to` is not a state of its own: one of its states that is not hidden and is not `find.to`.');
    if (!isInt(t.dc) || t.dc < 1) return this.bad('`find.then.dc` is not a whole number.');
    this.num('find.then.dc', t.dc, 'DC');
    if (t.action !== undefined && t.action !== 'search' && t.action !== 'study') this.bad('`find.then.action` is search or study.');
    const study = t.action === 'study', skill = study ? 'investigation' : 'perception';
    if (t.skill !== undefined && t.skill !== skill) this.bad(`\`find.then.skill\` is ${skill}: the one check ${study ? 'a Study' : 'a Search'} rolls.`);
    if (t.feet !== undefined) { if (isInt(t.feet) && t.feet >= 5) this.num('find.then.feet', t.feet, 'feet'); else this.bad('`find.then.feet` is not feet.'); }
    const feet = isInt(t.feet) && t.feet >= 5 ? t.feet : study ? 5 : 15;
    this.line(`A second find: once it is in ${this.stateWord(f.to)}, a creature looks again with ${study ? 'the Study action (an Intelligence (Investigation) check' : 'the Search action (a Perception check'} against DC ${t.dc}, from within ${feet} feet, with nothing solid between), and on a success it goes to ${this.stateWord(t.to)}. No passive score finds it, and the DM's own find DC for the placed object is for the first find only. Until then the table is sent nothing of it: not the state, not its uses. A creature the party does not know of that looks rolls nothing and finds nothing, and the DM alone is told.`);
    if (t.note !== undefined) { if (typeof t.note !== 'string' || !t.note.trim()) this.bad('`find.then.note` is not text.'); else { this.line('When the second find is made, the DM alone is told what the engine leaves to them there.', 1); this.dm(`When the second find is made: ${qt(t.note, 200)}`); } }
  }
  fDc() {
    const dc = this.def.dc;
    if (dc === undefined) { if (this.states.some((k) => isObj(this.def.states[k]) && this.def.states[k].hidden === true)) this.bad('It has a hidden state but no find DC.'); return; }
    if (!isObj(dc)) return this.bad('`dc` is not { save, find }.');
    this.odd(dc, OBJECT_DC_FIELDS, 'The DCs');
    if (dc.save !== undefined) { if (isInt(dc.save)) { this.num('dc.save', dc.save, 'DC'); this.line(`Its save DC is ${dc.save}: a save in one of its steps that gives no DC of its own is made against it, unless the DM set another where it was placed. With none, the DC is 10.`); } else this.bad('`dc.save` is not a whole number.'); }
    if (dc.find !== undefined) { if (isInt(dc.find)) { this.num('dc.find', dc.find, 'DC'); this.line(`Its find DC is ${dc.find}, unless the DM set another where it was placed.`); } else this.bad('`dc.find` is not a whole number.'); }
  }
  fMagic() {
    const m = this.def.magic;
    if (m === undefined) return;
    if (typeof m !== 'boolean') return this.bad('`magic` is true or false.');
    if (m) this.line('It is magical: a saving throw one of its steps forces counts as against a magical effect, so a creature with Magic Resistance has Advantage on it.');
  }
  // #1523: `reset: { from, to, times? }`: a trap that comes back at the start of the next turn of a fight (engine/movement.js `plates`).
  fReset() {
    const r = this.def.reset;
    if (r === undefined) return;
    if (!isObj(r)) return this.bad('`reset` is not { from, to, times }.');
    this.odd(r, RESET_FIELDS, 'The reset');
    if (!this.states.includes(r.from) || !this.states.includes(r.to) || r.from === r.to) return this.bad('`reset.from` and `reset.to` are not two of its states.');
    let only = '';
    if (r.times !== undefined) { if (isInt(r.times) && r.times >= 1 && r.times <= 6) { this.num('reset.times', r.times, 'times'); only = `, if it has gone off fewer than ${r.times} times (the engine counts each time a trigger with steps goes off, on the placed object; one that has gone off ${r.times} times stays as it is)`; } else this.bad('`reset.times` is a whole number from 1 to 6.'); }
    this.line(`In a fight, at the start of each creature's turn, it goes from ${this.stateWord(r.from)} back to ${this.stateWord(r.to)}${only}. ${Array.isArray(this.def.triggers) && this.def.triggers.some((x) => isObj(x) && x.on === 'turn') ? 'Then a trigger `turn` goes off for a creature that starts its turn in its hex.' : ''}`.trim());
  }
  fHp() {
    const h = this.def.hp;
    if (h === undefined) return;
    if (!isInt(h) || h < 1) return this.bad('`hp` is a whole number of 1 or more.');
    this.num('hp', h, 'Hit Points');
    this.line(`It has ${h} Hit Points (unless the DM set others where it was placed): an effect that damages objects takes them off, and it is destroyed at 0.`);
  }
  fBreaks() {
    const b = this.def.breaks;
    if (b === undefined) return;
    if (typeof b !== 'string' || !this.states.includes(b)) return this.bad('`breaks` is one of its states.');
    this.line(`At 0 Hit Points it goes to its "${b}" state.`);
    if (!isInt(this.def.hp)) this.dm('It names a state to break into but has no Hit Points, so the engine never damages it.');
  }
  fSize() {
    const z = this.def.size;
    if (z === undefined) return;
    if (!['tiny', 'small', 'medium', 'large', 'huge', 'gargantuan'].includes(z)) return this.bad('`size` is tiny, small, medium, large, huge or gargantuan.');
    this.line(`It is ${z === 'tiny' ? 'a Tiny' : z === 'small' ? 'a Small' : z === 'medium' ? 'a Medium' : z === 'large' ? 'a Large' : z === 'huge' ? 'a Huge' : 'a Gargantuan'} object (Medium when this is left out).`);
  }
  fLoose() {
    const l = this.def.loose;
    if (l === undefined) return;
    if (typeof l !== 'boolean') return this.bad('`loose` is true or false.');
    if (l) this.line('It is loose: not fixed in place, so a force that pushes unsecured objects can move it.');
  }
  fCarries() {
    const c = this.def.carries;
    if (c === undefined) return;
    if (c !== true || this.def.kind !== 'thing') return this.bad('`carries` is true or left out, and only for a thing in a hex.');
    this.line('It is a vehicle: when the DM moves it, every creature wholly on its deck moves with it.');
  }
  fDeck() {
    const d = this.def.deck;
    if (d === undefined) return;
    if (this.def.carries !== true || !['tiny', 'small', 'medium', 'large', 'huge', 'gargantuan'].includes(d)) return this.bad('`deck` is the size of what carries: tiny, small, medium, large, huge or gargantuan.');
    this.line(`Its deck covers the space of a ${d} creature.`);
  }
  fFloats() {
    const f = this.def.floats;
    if (f === undefined) return;
    if (f !== true || this.def.carries !== true) return this.bad('`floats` is true or left out, and only for a thing that carries.');
    this.line('It floats: it moves only over water, and a creature on its deck is not in the water.');
  }
  fConnects() {
    const c = this.def.connects;
    if (c === undefined) return;
    if (typeof c !== 'boolean') return this.bad('`connects` is true or false.');
    if (this.def.kind !== 'thing') this.bad('Only a thing in a hex can join two places.');
    if (c) this.line('It joins its hex to another place, which the DM names where it is placed. A creature on either end can walk to the other: it costs the difference in height, at least 5 feet, and twice that unless the creature can climb.');
  }
  fTier() {
    const t = this.def.tier;
    if (!TIERS.includes(t)) return this.bad('The tier is not auto, assist or manual.');
    this.tierSentence(t, OBJECT_TIER_WORDS);
    if (t !== 'auto') {
      this.line('The author\'s description is shown beside this reading; whatever it says beyond the lines above, the DM applies.');
      this.dm('Whatever the description says beyond the lines above.');
    }
  }
  fChecked() { this.line(this.def.checked === true ? 'Marked as checked against the rules text.' : 'Not checked against any rulebook.'); }
  run() {
    for (const how of Object.values(this.fields)) if (how !== 'skip' && how !== 'header') this[how]();
  }
}
