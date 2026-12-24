# Spec: built spellcasters played by the AI cast spells

Status: draft by an agent (#483), to be reviewed by the design owner. Covers the debt line T62 (2): a built
spellcaster played by the AI never casts. Every rule below is from `reference/srd52/srd52-flow.txt`; line numbers
refer to that file. What goes beyond the SRD (the AI's choices stand in for a player's, so most of them do) is
marked **new rule**.

## Problem

1. **No spell logic for a built character.** `aiStep` (`packages/rules/src/ai.js`) plays a creature with
   `actions` (one made from a pack monster) through `withActions`, and one with flat `attacks` (a built or
   hand-typed character, a monster from an old save) through `withAttacks`. `withAttacks` reads `e.attacks` and
   nothing else: `e.spells`, `e.slots` and the creature's spellcasting are never looked at. Since #442 a caster
   with no weapon in reach punches a foe beside it with its Unarmed Strike, and otherwise ends its turn.
2. **Monsters are not the problem.** A pack monster's spell-like attacks (a Mage's Arcane Burst, a breath) are
   entries in `actions` and `withActions` already uses them. Its `Spellcasting` trait is text ("The DM casts
   these.", `monsters-h-o.js`), and stays the DM's (out of scope, below).
3. **Who is a built spellcaster today.** `addCharacter` and `setSheet` make only `kind: 'pc'`, `side: 'party'`
   creatures (`engine/characters.js`); the DM's `bond` refuses a character as a companion
   (`engine/companions.js`: "is a player's character and can't be a companion"); `spawn` makes creatures from pack
   monsters and summon blocks, which have no `spells`. So the creatures with a `spells` list are party characters:
   those with a player, and those with none (an ally the DM plays, the "built NPC" of the issue). A "sheet
   companion" cannot exist yet; if one is ever allowed it falls under the same rule through the companion brain's
   `free` mode, which calls the same functions (Decision 1).
4. **Nobody calls the AI for a character.** The DM's auto-play (`idled()` in `packages/client/app.js`) runs
   `aiStep` only when `cur.kind === 'npc'`. A character set aside with the table rule `standIn` ("the DM's screen
   plays them with the monster AI", `engine/dm.js`, `SETTING_TEXT.away.standIn`) starts its turn and waits: the
   stand-in exists in the engine (`step-away.test.js`, "standIn") but not on the DM's screen (DEBT T20 (1), "the
   stand-in run by the DM's screen").
5. **It plays on the true state.** `aiStep` reads the whole state. A party character played by it would act on
   creatures the party does not know of and on monster numbers players are never sent
   (`docs/specs/hidden-information.md`). The companion brain already solves this for a party companion
   (`knownTo` in `ai.js`); `aiStep` does not use it for an unbonded party creature.

## What the SRD says

| What | Rule (SRD 5.2.1) | Lines |
|---|---|---|
| Casting time | Most spells take the Magic action; some a Bonus Action, a Reaction, or 1 minute or more. | 23652-23656 |
| One slot a turn | "On a turn, you can expend only one spell slot to cast a spell": not a slot spell with the Magic action and another with a Bonus Action. | 23658-23664 |
| Reaction spells | Cast in response to the trigger in the spell's Casting Time entry. | 23666-23671 |
| Concentration | Starting another Concentration spell ends the first; damage calls for a Constitution save (DC 10 or half the damage); Incapacitated or dead ends it. | 32981-32998 |
| Ranged attacks in close combat | A ranged attack roll "with a weapon, a spell, or some other means" has Disadvantage within 5 feet of an enemy who can see you and isn't Incapacitated. | 2059-2066 |
| Falling Unconscious | At 0 Hit Points a creature is Unconscious "until you regain any Hit Points", and makes Death Saving Throws. | 2333-2337 |
| Death Saving Throws | Three failures and it dies; any damage at 0 Hit Points is a failure (two from a Critical Hit). | 2339-2361 |
| Healing Word | Bonus Action, 60 feet, a creature you can see regains 2d4 plus the spellcasting modifier. | 27911-27922 |

The SRD says nothing of how a creature someone else plays should choose. Everything in Decisions 3 to 7 is the
AI's choice, a **new rule**, written so that a player who comes back finds their character played the way a
careful, plain player would have played it.

## Goals

- A built spellcaster the AI plays casts its damage cantrips and levelled damage spells at foes, single targets
  and areas, catching no creature of its own side.
- It heals an ally at 0 Hit Points, and an ally (or itself) that is badly hurt.
- It never drops a Concentration spell it is keeping up.
- It spends spell slots by one plain rule, and keeps one for an emergency.
- The same state gives the same choice, with no dice and no clock: a recorded fight replays byte for byte.
- A party character played by the AI acts only on what the party knows, and uses no number players are not sent.
- The monster AI, for every creature with no `spells`, chooses exactly as it does now.
- No new state, no state version bump, no new content vocabulary in the first two stages.

Not in this spec: buffs and control (Bless, Hold Person, Shield of Faith) beyond naming what their stage needs
(Decision 8); Metamagic, Empowered Evocation and the other casting options; spells cast from items or through
features; summons, teleports and zones; anything outside a fight.

## The decisions

### Decision 1: who gets it

The casting AI plays a creature when all of these hold:

- it has a non-empty `spells` list and no `actions` (a built or hand-typed character; `makeEntity` gives every
  creature `spells: []`, so a pack monster never qualifies, and its play is unchanged);
- it is not in a form (`e.form`: the engine refuses a cast in Wild Shape, `engine/casting.js`), and not under an
  effect with `noSpells` (Rage);
- `aiStep` is called for it on its turn.

Who calls `aiStep` for a character is the DM's auto-play, and only for a character whose player is not playing it:

- **A character set aside under `standIn`** (`awayHow(s, e) === 'standIn'`): the player's own break, or the DM's
  `stepAway { actor, how: 'standIn' }`. This is the one way in for a character in the first stages.
- **A character with no player** (`owner` null, the DM's ally): the DM sets it aside under `standIn` to hand it
  to the AI, with the action that already exists. No new flag (question Q1).
- **Never a character whose player is present.** A character not set aside is its player's, or the DM's by hand;
  the auto-play does not touch it. A player who is offline is not a reason by itself: E20 says the hint on a lost
  link "must never act by itself" (DEBT T20), so the DM steps the character aside first.
- **A companion with spells** (none can exist today): the companion brain's `free` mode calls `withAttacks`, and
  so the casting below, with its `noAttack` limit (no spell with an attack roll, as `castSpell` already refuses).

`autoPlays(s, id, opts)` (ai.js) gains one case: a `kind: 'pc'` creature is auto-played exactly when
`awayHow(s, e) === 'standIn'`. The client's `idled()` drops its `cur.kind === 'npc'` test and asks `autoPlays`
alone (stage AC2). `aiStep` itself does not check who is present: it answers for whatever it is asked, as now
(the `standIn` test calls it directly).

### Decision 2: what it reads

- **A party creature reads what the party knows.** `aiStep` hands an unbonded party creature the same copy the
  companion brain uses, `knownTo(s, e)` (creatures `unknown` to the party are not in it). The move it already
  makes, and every target and area below, are worked out on that copy; a move onto a hidden creature is stopped
  and finds it by the engine's own rule (`walkKnown`, movement.js). A foe's caster (none today) reads the true
  state, as the monster AI does.
- **No monster numbers.** Players are not sent a monster's Armor Class, saving throw bonuses, Hit Points,
  resistances or immunities. The scores below use none of them, for any caster, so a party character's choice
  says nothing a player could not have known (question Q3). Targets are ordered nearest first, then by id; not by
  Hit Points, which `withActions` uses for monsters.
- **Its own side's numbers are known.** An ally's Hit Points and maximum, and whether it is at 0, dying or
  Stable, are in every party creature's open record. They are used freely.
- **Nothing is changed.** The AI never writes to the state. In particular `effectsOf` (durations.js) creates
  `s.effects` when it is missing; the AI reads `s.effects ?? []` instead.

### Decision 3: which spells it may cast (stage AC1)

A spell is a candidate for the caster when, read from its data and `spellProfile` (effects.js):

- it is in `e.spells`, its casting time is `action` or `bonus` (`sp.turn`), and its `time` is not `reaction`;
- it has no `choice` (Chromatic Orb's damage type), no `zone`, no `terrain`, no
  `summon` and no `teleport`, and its aim is `creature` or `area` (not `self` or `none`);
- every step in it, branches included (`walk`), is one of `attack`, `save`, `damage`, `heal`, `modifier`,
  `condition` and `move` (riders on a hit or a failed save, such as Ray of Frost's Speed or Thunderwave's push, are
  allowed and not scored); no `manual`, `counter`, `cure`, `reveal`, `kill` or `fall` step;
- it deals damage or heals, not both (Decision 4 scores one or the other);
- it does not need Concentration (stage AC1; Decision 6).

On the SRD pack as it is on main that admits 30 damage spells (Fire Bolt, Sacred Flame, Eldritch Blast, Ray of
Frost, Poison Spray, Vicious Mockery, Acid Splash, Magic Missile, Burning Hands, Guiding Bolt, Inflict Wounds,
Ray of Sickness, Dissonant Whispers, Thunderwave, Scorching Ray, Shatter, Fireball, Lightning Bolt, Blight,
Vitriolic Sphere, Contagion, Flame Strike, Chain Lightning, Circle of Death, Freezing Sphere, Harm, Finger of
Death, Sunburst, Meteor Swarm, Ice Knife) and 4 healing spells (Cure Wounds, Healing Word, Mass Healing Word,
Mass Cure Wounds). Befuddlement is not on it (since #1152): its `noCast` step is one `castShape` does not score, so the brain leaves the spell alone (DEBT T156 (5)). The list is not data: it is worked out from the steps, so a homebrew spell of the same shape
joins it. A test prints it from the pack and pins it (`ai-casting.test.js`), so a reviewer checks each entry once
against the SRD and a content change that moves a spell in or out shows up in review. A spell at tier `assist`
whose limit is only in its text (a target type, an object it ignites) is cast as the engine casts it, and the
engine's `manual` events tell the DM the rest, as they do when a player casts it.

What is checked before a candidate is offered, so that the engine does not refuse it (the caller ends the turn
on a refusal, which would waste it): the creature is up and not Incapacitated; the budget has the action or
Bonus Action (`s.encounter.budget`); a levelled spell has a slot of its level or higher (`e.slots`) and no slot
was spent this turn (`s.encounter.flags.slot`); an action spell is not cast with Action Surge's action after a
Magic action this turn (`flags['surge:<id>']` and `flags['magic:<id>']`); a target is within range
(`apart * FT`, Touch as 5 ft), not walled off (`unblocked`), one the caster can see (`canSee` is not `'no'`), in
the fight (`inFight`), and not the caster for a harmful spell; an area is laid out by the engine's own
`aimArea` (world.js, re-exported from engine.js for this), which applies range, walls and `types`. The stress
test (Testing) asserts that the engine refuses nothing the AI sends.

### Decision 4: the score

Every option for the action gets one number, its expected damage or healing, from the dice alone. No die is
rolled and nothing random is read.

- **Average dice.** The steps as this caster would cast them, from `scaleSteps(def, e.level, slot)` (cantrips by
  character level, levelled spells by slot): the average of `NdM+k` is `N × (M + 1) / 2 + k`; a step with `times`
  counts that many times; `heal` with `addMod` adds the caster's spellcasting modifier (`castAbilOf`).
- **How likely it lands (new rule).** Flat factors, the same for every target, because the true chances need
  monster numbers (Decision 2):
  - an attack roll: 0.65; with Disadvantage from the SRD's close-combat rule (a ranged spell attack while an
    enemy who can see the caster and is not Incapacitated is within 5 ft, lines 2059-2066): 0.65 × 0.65 = 0.42;
  - a save, no damage on a success: 0.5; a save for half: 0.75;
  - a damage step with no roll (Magic Missile's darts): 1.
- **Rays, darts and beams** (`target.creature.repeat`, `targetCount`) all go at one target, the first in order:
  their score is per ray, times the number of rays. Splitting them is a later refinement.
- **Several targets** (`count` above 1 without `repeat`, Chain Lightning's `within`): up to `count` foes in
  order, each scored.
- **Areas** score the sum over the foes caught. An area that would catch any creature of the caster's side
  (itself included, a companion, an ally at 0 Hit Points, who would suffer a death save failure, lines 2357-2359)
  is not a candidate at that spot; one with `choose` picks foes only, as `withActions`'s `aim` does now. Spots
  tried: each foe's place for a sphere or cylinder (within range), each foe's direction for a cone, line or cube
  from the caster, the caster's own place for an emanation. The best spot is the one catching the most foes,
  then the higher score, then the first in that order.
- **Weapons**, to compare: the best attack `withAttacks` would make now (or after its move in), at
  0.65 × the average of its `damage`, times the attacks the Attack action gives (`1 + features.extraAttack`).
  The Unarmed Strike is still only a last resort (`spareStrike`).
- **Healing** an ally: the average healing, capped at what it is missing (`maxHp - hp`).

Ties are broken by: the lower slot level, then the option that keeps the action (a Bonus Action spell), then the
spell's place in `e.spells`, then the target order. So the same state gives the same answer.

### Decision 5: the order of a turn, and the slots

`withAttacks` calls `casterStep(s, e, foes, lim)` first, for a creature that qualifies (Decision 1), when its
action or Bonus Action is still unspent and it is not in the middle of an Attack action (`budget.attacks`);
otherwise, and whenever `casterStep` returns null, `withAttacks` plays on as now. Being inside `withAttacks`, it is
reached both from `aiStep` (with the party's copy of Decision 2) and from the companion brain's `free` mode (with
`lim.noAttack`). Each call returns one action, as every AI step does.

**Free and paid.** A cantrip and a weapon attack are free. A levelled spell spends a slot, and slots come back
only with rests, so a player who comes back should not find them thrown away on one goblin.

**A hard fight (new rule)** is one where, on what the caster reads: the foes up and in the fight are at least as
many as the creatures of its side up and in the fight; or a creature of its side is at 0 Hit Points; or a creature
of its side (itself included) has a quarter of its Hit Point maximum or less.

The turn, in this order:

1. **An ally at 0 Hit Points**, dying first, then Stable, nearest first: heal it with a Bonus Action spell that
   reaches it (Healing Word), else with an action spell that reaches it, moving first to within Touch if the
   spell is Touch and a place within it is in reach this turn (`moveOptions`, the cheapest such place). This may
   spend any slot, even the one kept back (below).
2. **A badly hurt creature of its side** (a quarter of its maximum or less, itself included), in a hard fight:
   heal it with a Bonus Action spell if it has one; with an action spell only if the healing scores higher than
   the best damage option of step 3.
3. **The action.** The best-scoring option among free ones (cantrips, the weapon) and paid ones, where a paid
   option counts only when:
   - in a hard fight, it scores higher than the best free option;
   - otherwise, it is an area or several targets, catches two foes or more, and scores at least twice the best
     free option.
   A ranged option with nothing in range: the existing `approach` moves it nearer first, as for a ranged weapon.
4. **Then** anything `withAttacks` does now (a leftover move, the Dash, the end of the turn).

**Which slot.** The lowest slot level it has that can cast the spell; a higher one only when no lower is left,
and then scored at that level (`scaleSteps`). Never upcast by choice (question Q2).

**One kept back.** A caster that knows a healing spell of Decision 3 keeps its last slot of a level that can cast
it for step 1: steps 2 and 3 do not spend it. A caster with no healing spell keeps nothing back.

**One slot a turn** is the engine's rule (`flags.slot`, lines 23658-23664): after a Bonus Action Healing Word, a
levelled action spell is not a candidate that turn, and a cantrip or the weapon is.

**Amendment to Decision 5 (fix round 1 of #488, decided by the owner).** The rules above stand except where this says otherwise.

- **A hard fight** is one where foes able to act outnumber the creatures of its side able to act (a creature that is
  Incapacitated, dead or at 0 Hit Points does not count on either side), or a creature of its side is at 0 Hit Points,
  or one has a quarter of its maximum or less. "At least as many" is no longer enough: a fight of even numbers is not hard.
- **A slot spell is cast only if** its score is at least twice the best free option (a cantrip or the weapon), and either
  the fight is hard, or it is an area or several targets that catches two foes or more. Of the slot spells that qualify,
  the one cast is the lowest slot level whose score is within 25% of the best qualifying score (the best at an equal
  score by the order of step 3). A level 17 wizard against one goblin casts a cantrip.
- **A creature that has cast this turn does not close in.** `withAttacks` does not `approach` or Dash toward a foe after
  a cast (the flag `flags.slot` or `flags["magic:<id>"]` says it cast); it may still step away, or end its turn. Step 4
  of the turn is changed to that.
- **A ranged option that has nothing in range moves only as far as it must.** The caster's `approach` goes to the stoppable
  cell, within its Speed, from which the spell it means to cast (else its best ranged weapon) reaches a foe with a clear
  line, and of those cells the one that keeps the most distance from the foes (then the cheapest). If no cell it can
  reach gives a line, it does not Dash into melee: it ends its turn (or uses its weapon, if a foe is already beside it).
- **Ties between foes break by distance, then id, for a party creature** here and wherever the AI ranks foes (the weapon
  fall-through, `withActions`' order, `protect`'s `close` list), never by the foe's Hit Points, which a party creature must
  not use (Decision 2). A foe-side monster's tie by Hit Points is unchanged; a party-side creature (a companion's `protect` included) breaks ties by id.
- **`close` reads what the party knows.** Whether a foe next to the caster can see it (it takes Disadvantage on a ranged spell
  attack) is judged from what the party can know: a party creature does not read a foe's senses; it assumes the foe sees it,
  unless it is Blinded (an open condition).
- **Healing Word and Cure Wounds have no Undead or Construct exception** in SRD 5.2, and so the AI may cast them on any
  creature of its side, a skeleton or a construct among them. Left as the SRD has it.
- **For AC2.** `aiStep` reads the spell list of the table's pack (`SPELLS` and the homebrew overlay of a table's packs).
  The caller of AC2 (the DM's screen, the server) must install the table's overlay around the call (`using`, `registry.js`),
  as it does around `apply`; `aiStep` does not install it.

### Decision 6: Concentration

- **Stage AC1 starts none.** A Concentration spell is not a candidate (Decision 3). So the AI can never end a spell
  the caster's player was keeping up: a stand-in concentrating on its player's Bless keeps it.
- **Stage AC3** (buffs and control) may cast one only while the caster is concentrating on nothing
  (`s.effects` has no effect with `conc` and `source === e.id`). It never replaces a running one, however weak
  (question Q4 asks whether it may replace one that does nothing any more).
- Keeping Concentration (the save on damage) is the engine's, as for anyone.

### Decision 7: reactions

Shield and Counterspell are already reactions by standing instruction (`reactions.js`): `always`, `never`, `miss`
or `ask`, and a reaction that spends a slot defaults to `never`. The AI adds nothing: a stand-in keeps the
instructions its player set, and Shield, Counterspell, Hellish Rebuke and the Opportunity Attack fire or not by
them, inside the action that triggers them. An `ask` on a stand-in's reaction waits for an answer as for any
player's character: the prompt goes to the character's controller and to the DM, and the DM's auto-play waits
(`aiStep` returns null while `s.pending`), so the DM answers (question Q5).

### Decision 8: buffs and control, later (stage AC3)

Bless, Shield of Faith, Hold Person, Command, Sleep and the like need two things this spec does not settle:

- **A value.** What a +1d4 to three allies' attacks and saves, or a foe Paralyzed for a minute, is worth against
  damage now. A first reading: a buff on allies scores its average bonus times the attacks those allies are likely
  to make before it ends (by a fixed number of rounds); a disabling condition scores the foe's expected damage
  avoided. Both are guesses and need their own spec amendment and the owner's eye.
- **Target limits as data.** Hold Person affects a Humanoid only, and its data does not say so: `target.creature`
  has no `types` (only `target.area` does, for Turn Undead). The AI would cast it on a wolf, and the engine would
  let it. Before AC3, the vocabulary needs `target.creature.types` (schema.js, the engine's `creatures()` holding a
  spell to it, the SRD entries filled in): an engine and content change with its own amendment, as CLAUDE.md
  requires.

**Amended by stage AC3 (#2131).** The two things it needed are settled. The target limit is data on main (`target.creature.types`; a creature of another type is an *invalid target* by
the SRD's own rule: the cast and the slot are spent, nothing happens to it, and the caster's player is told no more than a made save tells). The value model is this. It is one table, `LASTING` in `ai.js`, and nothing else in the brain holds a number for it.

| Number | Value | Why |
|---|---|---|
| `rounds` | 3 | How many rounds a lasting effect is counted for. **A guess**: most fights are decided in three or four rounds. |
| `again` | 0.5 | The share of a condition left after each repeated save: the flat chance to fail (Decision 4). Three rounds are then 1 + 0.5 + 0.25 = 1.75 turns. |
| `fragile` | 1 | Rounds counted for a condition that damage or a shake ends (Sleep, Hypnotic Pattern). **A guess**: somebody hits the sleeper. |
| `lost` | 1 | The share of a foe's turn lost while it is Incapacitated, Paralyzed, Petrified, Stunned or Unconscious, or obeys a Command (`halt`). SRD: it takes no action. |
| `dulled` | 0.35 | The share lost with Disadvantage on its attacks (Blinded, Frightened, Poisoned, Restrained): 1 - 0.65, by the factors of Decision 4. Its spells that ask for a save are not dulled, which is ignored. |
| `opened` | 0.35 | What each able ally's turn gains against a creature that gives Advantage (Blinded, Paralyzed, Petrified, Restrained, Stunned, Unconscious): 1 - (1 - 0.65)^2 is 1.35 times 0.65. The critical hits of a neighbour are not counted. **A guess** that every ally turns on it. |
| `pay` | 2 | A slot, or a use of so many a day, must be worth this many times the best free option, as a damage spell must (Decision 5 as amended), and as many times what the caster's action does on an ordinary turn, with a foe in reach: so a caster with nobody in reach yet, or with its action spent, does not throw a slot at a small gain. |
| `nearly` | 0.5 | A lone foe at this share of its Hit Points or less is a fight nearly over. It is the one number players are told (Bloodied). **A guess** as to when a slot is wasted. |

- **A buff** (Bless, Shield of Faith): a creature's turn is what its best attack action does (`turnWorth`). A bonus to attack rolls is worth, for each ally there and up and able to act, its average over 20, over 0.65,
  times that ally's turn, times `rounds`. A bonus to Armor Class is worth the same share of one foe's turn, times the foes for each creature of its side (at most one). A bonus to saves is not counted, so Bless is worth a little more than its score.
- **A condition** (Hold Person, Hold Monster, Command, Fear, Sleep, Hypnotic Pattern, Hideous Laughter, Color Spray, Blindness, Bane by its die): the foe's turn, times the share lost, times the rounds, plus `opened` for the allies' turns, all times 0.5
  (the flat chance to fail a save, for every caster: a true save bonus is a number the caster cannot know, Decision 2). An area adds up the foes it catches and is never laid on its own side.
- **What a foe's turn is worth.** A monster reads the heroes' attacks and damage spells, as the monster AI reads the true state. A party creature is not sent a monster's attacks, so it takes the foes together to be a match for its side: the
  turns of its side added up, over the number of foes it knows of that can act. **A guess**, and it says nothing a player could not have known.
- **What a target is.** A party creature reads a foe's type only from what players are sent: its stat block, or the block of the form it is in, and nothing for a homebrew one. A creature whose type the caster does not know is not aimed at.
- **Concentration.** A Concentration spell is a candidate only while the caster concentrates on nothing (Decision 6). It never replaces one.
- **A fight nearly over** (`nearly`; one foe left that can act): no slot and no use is spent on a buff or a condition. Where the table hides foes' health from players, a party creature cannot tell and does not hold back.
- **Who it cannot touch.** A creature the spell can do nothing to is worth nothing and is not aimed at. A monster reads the true state, by the engine's own tests: an automatic success on the save (the Elf's Trance, and Immunity to Exhaustion, against Sleep) and immunity to the
  condition, its own, an aura's (Courage, Devotion) or a spell's. A party creature is not sent a monster's immunities, so it goes by the type it takes the foe for, and for Sleep alone: a Construct, an Ooze or an Undead is taken not to sleep. The SRD's words: "Creatures that don't sleep, such as
  elves, or that have Immunity to the Exhaustion condition automatically succeed on saves against this spell" (Sleep); Constructs "are magically created creatures", Undead "are spirits and the reanimated dead", Oozes "are gelatinous creatures" (Creature Type). That such creatures do not sleep is
  **our reading**, not a line of the SRD, which says a type has no rules of its own. It is right for all but three of the pack's (the Homunculus, the Vampire and its Spawn), which a party caster leaves awake; an Elemental or a Celestial it cannot tell, and tries.
- **Who makes no attack.** A mount its rider steers (SRD, Controlling a Mount: only Dash, Disengage and Dodge) and a companion that can't attack are worth nothing to Bless, and their turns count as no attacks wherever a turn is weighed.
- **Not twice.** A foe that cannot act, that has the condition, or that the same spell is on already is not counted, nor an ally the same spell is on.
- **What still is not cast:** a spell that only charms (Charm Person, Dominate, Suggestion), Modify Memory, a cast on itself alone (Blur, Mirror Image), and buffs the table has no number for (Haste, Aid, Heroism, Invisibility, Stoneskin, Slow, Faerie Fire, Banishment, Barkskin). They stay the DM's.
- **Turning it off.** There is no table setting for casting alone: a stand-in casts only while the table has the character set aside, and a monster only while the DM's screen plays the monsters. Both hold as they did, and a companion that can't attack (`noAttack`) casts no spell with an attack roll.

### Decision 9: a burst around the target (Ice Knife; #1167, DEBT T151)
A spell aimed at a creature whose steps include a `save` with `around` (Ice Knife: a ranged spell attack on one target, then a Dexterity save for the
target and every creature within 5 feet of it) is a candidate (Decision 3 no longer refuses it); `castShape` still refuses one aimed at an area, one with `repeat` and one that can target more than one creature (a homebrew spell of that shape: the multi-target path does not score the burst, so it could catch the caster's side).
- **Who is caught** is the engine's own test (`effects.js`, the `around` branch of the save step): every creature that is not dead, melded or a
  bonded thing, has a place, and is within `around` feet of the target by `apart` (`space.js`). That branch is inline in `effects.js` and not exported
  as a helper, so `damaging` repeats its one filter over `apart`; if the engine's test changes, this one must.
- **Never cast** at a target whose burst would catch the caster (judged from where it would cast: the caster's own place is the moved copy's when a cantrip is tried after a step, not the entity's old one) or any creature not hostile to the caster (its own side, a neutral). The AI then
  tries the next target; if every target is spoiled it casts something else, or nothing of its spells.
- **Score** of a target: the spell's worth for one creature (Decision 4: the attack, then the save's expected damage) plus, for each other hostile the
  burst catches, the worth of the save step alone at the slot's scaling. It aims at the target with the best score, the nearest on a tie. A cast that
  catches two or more is `several`, so the slot is spent on it as on an area spell (Decision 5); a lone target is a single-target cast.
- **Hidden creatures.** The AI counts a foe only if it is one of the foes it knows of (`foes`: not hidden from it, as for an area), so an unknown or
  hidden hostile beside the target adds nothing and changes no choice; a party creature reads the party's copy of the state (Decision 2), which
  leaves out creatures the party is not told of. A hidden creature of its own side is no problem the AI can know of, as for areas today. The engine
  still catches a hidden foe in the burst when the spell is cast.

## What stays the DM's

Not cast by the AI (the DM casts them by hand from the character's sheet, as now):

- spells that need a choice the AI does not make: a damage type (Chromatic Orb), a place to teleport to, a
  summon's choices and spaces, corpses, a zone or terrain's layout (Moonbeam, Spirit Guardians, Web);
- Concentration spells (until AC3), buffs and control;
- spells with a `manual`, `counter`, `cure`, `reveal`, `kill` or `fall` step (Spare the Dying, Revivify,
  Lesser Restoration, Dispel Magic);
- Reaction spells by any route but the standing instruction (Decision 7);
- rituals and spells longer than a Bonus Action; anything outside a fight;
- Metamagic, Empowered Evocation, Overchannel, Repelling Blast, a familiar delivering a touch (`deliver`), a cast
  through a feature (`via`: Divine Intervention, Magic Initiate) or from an item (`use`);
- a pack monster's `Spellcasting` trait: the DM casts from it by hand (stage 1 of DEBT M6, "Monster spellcasting (M6), stage 1" below); since M6's stage 3 (#1534, "Build notes: M6 stage 3" below) the AI casts from it the damage and healing spells of Decision 3, and the rest of this list holds for it too.

None of these is approximated: the AI does not cast them, so there is nothing to hand over. What a spell the AI
does cast cannot apply by itself, the engine hands to the DM with its `manual` events, as for a player.

## Testing

Every test builds its fight from a seed (`newGame(seed)`, the pregenerated party: Tavin the wizard with Fire
Bolt, Magic Missile and Burning Hands; Odessa the cleric with Sacred Flame, Cure Wounds, Healing Word and Shield
of Faith) and places goblins by hand, so each is a fixed fight that replays.

- **`packages/rules/test/ai-casting.test.js`** (AC1), on both grids:
  - the candidate list printed from the pack and pinned (Decision 3);
  - Tavin, set aside under `standIn`, one goblin at 60 ft, not a hard fight: Fire Bolt, not Magic Missile;
  - two goblins in a 15 ft cone of him and no ally in it: Burning Hands at the lowest slot; with Brenna in the
    cone: not cast there, and the next spot or Fire Bolt;
  - a goblin beside him: Fire Bolt at Disadvantage scores 0.42 × 5.5 = 2.3 and the dagger 0.65 × 4.5 = 2.9, so he
    stabs (the close-combat factor at work);
  - a hard fight (three goblins, not in one cone, against him alone): Magic Missile at the nearest goblin;
  - Odessa with Brenna at 0 Hit Points 40 ft away: Healing Word (Bonus Action) on Brenna, then Sacred Flame, in one
    turn; with Brenna at 0 Hit Points beside her and no Healing Word left: Cure Wounds after no move; 20 ft away:
    a move, then Cure Wounds;
  - the kept slot: a test cleric sheet with Guiding Bolt, Healing Word and one level 1 slot, in a hard fight, does
    not spend it on Guiding Bolt, and does on Healing Word for a downed ally;
  - one slot a turn: the same sheet with two slots, after Healing Word, casts Sacred Flame, not Guiding Bolt;
  - a Concentration spell already running (Odessa's Shield of Faith on Brenna) stays running through her turns;
  - hidden information: twin runs with a goblin the party does not know of beside the cone's best spot, and with
    no goblin there, give the same first action and the same events to every player until it is found;
  - determinism: `aiStep` on two `structuredClone`s of a state gives deep-equal answers, and does not change the
    state it reads (compared before and after).
- **`packages/rules/test/ai-casting-replay.test.js`** (AC1): the fights of `companions-brain-replay.test.js`,
  every creature played by `aiStep`, recorded on main before AC1: every creature with no `spells` chooses the same
  actions byte for byte. The pregenerated casters, which do change, are recorded again and pinned as the new
  replay, so a later change to the scores shows up as a changed recording.
- **`packages/rules/test/ai-casting-stress.test.js`** (AC1): the party all set aside under `standIn` against
  goblins and a pack Mage, auto-played for 200 rounds a grid (2,400 with `HEXTABLE_STRESS=full`, as the brain's
  loop): nothing the AI sends is refused, every turn ends within 25 steps, slots never go below zero, no
  Concentration effect of a caster ends by its own cast.
- **AC2** adds to `step-away.test.js`: `autoPlays` is true for a character under `standIn` and false for one under
  any other `how`, one not set aside, and one whose player is offline but not set aside. The client change is
  checked with the smoke pass that covers stepping away, at 1280x800 and 390x844.

## Job split

Each stage is one pull request with its own tests; every one leaves the valley playing as it does now for
monsters.

**AC1. Damage and healing.** Decisions 2 to 7. `casterStep`, the candidate filter, the score, the slot rule, the
party's `knownTo` copy for an unbonded party creature in `aiStep`. Files: `packages/rules/src/ai.js`;
`packages/rules/src/engine.js` (one re-export, `aimArea`, from `engine/world.js`; named here because AGENTS.md
asks for it). Tests: `packages/rules/test/ai-casting.test.js`, `ai-casting-replay.test.js`,
`ai-casting-stress.test.js` (and a kit file beside them if the loop needs one). No state change.

**AC2. The stand-in on the DM's screen.** Decision 1: `autoPlays` for a `standIn` character; `idled()` asks
`autoPlays` alone; a log line when the AI plays a set-aside character's turn ("Tavin is played by the stand-in"),
if `awayTurn` has none. Files: `packages/rules/src/ai.js`, `packages/client/app.js`,
`packages/rules/test/step-away.test.js`. Smoke: the stepping-away pass. Strikes the stand-in part of DEBT T20 (1).

**AC3. Buffs and control.** Decision 8. Built (#2131; "Build notes: buffs and conditions"). It needed its own spec amendment first (the value model and
`target.creature.types`). Files, when it comes: `content/schema.js`, `engine/world.js` (`creatures`),
`content/srd52/spells-*.js` (the type limits, checked against the SRD), `packages/rules/src/ai.js`.

**AC4. Refinements, if wanted.** Splitting rays and darts between foes; stepping out of a foe's reach before a
ranged spell (the guard's safe-step test, `guard()`, already says where that is no harm); casting outside a
fight. Each its own small job.

**DEBT.** AC1 and AC2 together strike T62 (2). AC1 adds a line for what it leaves (buffs and control, the
out-of-scope list above).

## Questions for the owner

Each has the default the jobs above are written to.

- **Q1. How does the DM hand a character with no player to the AI?** Default: by setting it aside under
  `standIn` (`stepAway { actor, how: 'standIn' }`), which exists and needs no new state; only in a fight, as
  stepping away is. The alternative is a per-character flag (`autoplay: true`, a DM action and a migration-free
  optional field), which would also work outside a fight and reads better in the tracker.
- **Q2. Slots.** Default: Decision 5 (free options first; a slot only in a hard fight, or for an area catching two
  or more at twice the free option's worth; the lowest slot; the last slot kept for a downed ally by a caster that
  can heal). The alternatives: spend freely (best score wins, slots or not), or a per-character instruction the
  player sets before stepping away (`thrifty` / `free`), stored beside the reaction instructions.
- **Q3. Hit chances.** Default: flat factors (0.65 to hit, 0.5 or 0.75 for a save) for every caster, so a party
  character's choice uses no monster number. The alternative is the true chance against the target's Armor Class
  and save bonus, for the DM's own creatures only, which picks better but plays a DM's ally with knowledge the
  players lack.
- **Q4. Concentration in AC3.** Default: never replace a running Concentration spell. The alternative: replace one
  whose every target is gone or at 0 Hit Points (a Bless on three fallen allies), which is no loss.
- **Q5. `ask` reactions on a stand-in.** Default: unchanged, the DM answers the prompt. The alternative: while a
  character is under `standIn`, its `ask` is read as `never` (or as `miss` for Shield), so the DM's auto-play never
  waits; that is an engine change in `reactions.js` and would be its own job.
- **Q6. Healing threshold.** Default: an ally is "badly hurt" at a quarter of its maximum or less, and healed with
  an action only when that beats the best damage. The alternative is half, which heals more and attacks less.

## Build notes (AC1, #487)

Built to the decisions above, on the owner questions' defaults (Q1 to Q6 as written). What was settled in building, where the spec
was silent or a choice had to be made; none of it changes a decision.

- **Where it lives.** `casterStep(s, e, foes, lim)` and `aiCastable(sp)` in `packages/rules/src/ai.js`. `withAttacks` calls
  `casterStep` first and takes a `lim` as `withActions` does; the companion brain's `free` mode passes `{ noAttack }` through to it (a
  sheet companion that can't attack casts only spells with no attack roll, and its weapon scores 0). `engine.js` re-exports `aimArea`.
  `aimArea` throws the engine's `RuleError`, which engine.js does not export, so the AI recognises it by its class name and rethrows
  anything else.
- **`aiStep` reads the party's copy for every unbonded party creature**, not only for casters (`knownTo`, as the brain does). A foe still
  reads the true state, so the monster AI's choices are unchanged (`ai-casting-replay.test.js`).
- **The candidate list** is `aiCastable(sp)`: 30 damage spells and 4 healing spells on the pack as it is, pinned in
  `ai-casting.test.js`. `Number.isFinite` of the spell's worth is part of the test, so a spell whose dice the AI cannot read is not cast.
- **Score.** The score of a step is worked out by walking its steps: `damage` (times `times`), `heal` (plus the modifier for `addMod`),
  `attack` (0.65 of `onHit`, the rest of `onMiss`) and `save` (0.5 of `onFail` on no damage on a success, 0.75 with `half`, the rest of
  `onSuccess`). The Disadvantage factor (0.65 x 0.65) applies to a `ranged` attack step while an enemy that sees the caster and is not
  Incapacitated is within 5 ft (the engine's own test, `rolls.js`); a `melee` spell attack (Inflict Wounds) is not reduced.
- **The weapon**, to compare, is worth 0.65 of its average damage times `1 + extraAttack`; a melee weapon counts when a foe is beside the
  caster or a place to stop beside one is in reach this turn; a ranged weapon with an enemy within 5 ft gets the same Disadvantage
  factor as a ranged spell (the spec gave the flat 0.65 for weapons; the same rule applies to a bow, and a bow must not beat a cantrip
  on a factor the cantrip is denied). The spare Unarmed Strike counts for nothing. On a tie the weapon wins (nothing is cast, and
  `withAttacks` attacks as it did before).
- **Step 1** tries every downed creature (dying first, then Stable, nearest first) for a cast that reaches it now (a Bonus Action spell,
  else an action spell) before it moves toward any of them; the move is to the cheapest place within Touch, never to the place it stands
  on, and only where the Touch spell would then reach (wall and sight checked from that place).
- **Step 2** takes the creature with the lowest share of its Hit Points first, then the nearest. Its action spell is cast only where it
  reaches now (no move) and heals more than step 3's best (the weapon included).
- **Healing several**: `Mass Healing Word` takes the creature to heal first and then those that are missing most; `Mass Cure Wounds`
  (an area that chooses) is aimed at each creature that is hurt in turn and picks hurt creatures of its own side only.
- **Rays** (`repeat`) are sent as `targets` listing the one foe once per ray (`target` when there is one ray).
- **The slot kept back** is counted over all slots of a level that can cast the lowest-level healing spell the caster knows: a damage
  spell may spend a slot of that kind only while another is left.
- **Fix round 1 (see the amendment to Decision 5).** Built as amended: no walk after a cast; the approach goes only as far as the
  chosen option needs (`plan` in `casterStep` tries each stoppable cell with the spell's own reach, keeps the one farthest from the
  foes); the slot rule is twice the best free option with the lowest slot within 25% of the best; a party creature breaks ties by
  distance then id (`byHp` in `ai.js` gives 0 for a party creature, so a foe-side monster is unchanged and every party-side creature, a companion's `protect` too, breaks ties by id); `close` assumes a foe sees a caster
  unless it is Blinded. A test of the `sight: los` stand-in pins that a fighter does not walk to a foe behind a shut door it cannot
  know of (`ai-casting.test.js`).
- **Tests.** `ai-casting.test.js` (the spec's list, on both grids, plus the gates, a badly hurt ally, and every spell of the list sent to
  the engine); `ai-casting-replay.test.js` with `fixtures/ai-casting-replay.json` (re-record with `HEXTABLE_RECORD=1`);
  `ai-casting-stress.test.js` (200 rounds a grid, 2,400 with `HEXTABLE_STRESS=full`); `ai-casting-kit.js`. `companions-brain-replay.test.js`
  plays the recorded fights whole (the party by `aiStep` too, the casters' spells put away, a whole-state digest) against
  `fixtures/c7-ai-replay.json`, re-recorded on the AC1 head because a party creature's tie rule changed on purpose (steps differ on
  4 of 7 fights); and `ai-casting-replay.test.js` plays them with the party passive against `fixtures/ai-casting-monsters.json`,
  recorded on main's `ai.js` before AC1: the monsters-byte-identical check.
- **Re-recorded for #1482 (a monster that Dashed walks on).** A monster that plays from its actions now uses its Dash's feet (`ai.js`
  `withActions`; DEBT T251 (2)), which changes what the monsters choose on purpose, so the two monster recordings were made again, and the
  casting one with them. Each by its test's own play code and a switch, never by hand: `HEXTABLE_RECORD_MONSTERS=1` for
  `fixtures/c7-ai-replay.json` (`companions-brain-replay.test.js`) and `fixtures/ai-casting-monsters.json`
  (`ai-casting-replay.test.js`), with `HEXTABLE_RECORD_NOTE` saying why (kept in the fixture's `rerecorded` list); `HEXTABLE_RECORD=1`
  for `fixtures/ai-casting-replay.json` as before. The monsters' switch is not the casting one, so re-recording the casters' fights
  never moves the monsters' pins. Run on the base without the change, the monsters' switch writes both fixtures back byte for byte.
  What changed: 1 of 7 fights in `c7-ai-replay.json` (hex valley seed 5, sight los), 6 of 7 in `ai-casting-monsters.json` (all but the
  square room) and 3 of 7 in `ai-casting-replay.json` (hex valley seed 1, square valley seeds 1 and 7). Every one first differs at the
  same choice: Wolf 1's first turn, where it walked its 40 feet, Dashed, and now walks 10 to 25 feet more to end beside a foe where it
  ended its turn 3 to 5 cells short; the rest of each fight follows from where it then stands. The other fights are byte for byte as
  they were.
- **Not done here:** AC2 (the DM's screen calls `aiStep` for a stand-in; `autoPlays` is unchanged; built in #490, below), buffs and control (AC3).

## Build notes (AC2, #490)

Built to Decision 1 and the AC2 job, on the owner questions' defaults (Q1: `standIn` is the handover, in a fight only; Q5: an `ask` waits for the DM).
What was settled in building; none of it changes a decision.

- **`autoPlays`** (`ai.js`): a `kind: 'pc'` creature is auto-played exactly when `awayHow(s, e) === 'standIn'`, checked before the bond test (a character
  is never a companion). Not set aside, asked but not granted, set aside under `dodge`, `end`, `endKeep` or `hold`, or a player merely offline: false. A
  monster is played as before, whether or not the DM set it aside. `aiStep` still does not check who is present.
- **A stand-in that drops to 0 in its own turn** (an Opportunity Attack as it moved) gets `endTurn` from `aiStep`, as a monster does (DEBT W24); a character
  at 0 that is not a stand-in is still left to its player (`null`).
- **`idled()`** (`app.js`) asks `autoPlays` alone; the `cur.kind === 'npc'` test is gone. It is the DM's screen only (`isDM()` and the DM's "Run monsters
  automatically"), so a stand-in is never played from two screens: a player's page never calls the AI. A table has one DM; a DM with the table open in two
  tabs would play from both, as for monsters (not new, not handled).
- **The overlay** is installed around the call by `aiAction` (`packages/client/standin.js`, a file added for this: `app.js` cannot be loaded in Node, and the
  call has to be tested). It runs `aiStep` under `using(overlay)` for the overlay the page's pack store keeps installed (`PK.store.installed()`); `using` of the
  installed overlay is a no-op re-entry, and a table with no homebrew has none. `packages/client/test/standin.test.js` shows a homebrew cantrip cast by a stand-in
  with the overlay and not cast without it. The server plays nothing, so it has nothing to install.
- **Dice.** An action the auto-play sends for a character (a stand-in) is thrown, when the table's dice are set to `throw`, by the device's monster setting
  ("auto-roll monsters"), not the player's "my own dice": nobody is throwing for a stand-in. A monster or a companion is as before.
- **Log lines** (`app.js`, `words`): `away` ("Tavin steps away: the stand-in plays Tavin's turns.", "asks to step away", other hows "steps away"), `back`
  ("is back.") and `awayTurn` under `standIn` ("Tavin is played by the stand-in."). Set aside on its own turn there is no `awayTurn` until its next turn
  (`dm.js`), so the `away` line is what says the screen plays from then on. The view sends these for a party creature only, so players see them for their
  own side and the log of a monster set aside stays silent, as the history already has it.
- **Smoke**: a new registered pass `standin` (`scripts/smoke/standin.mjs`, in the matrix of `.github/workflows/smoke.yml`): solo at 1280x800 and at 390x844 with
  touch, then a hosted table with a DM and a phone player. There is no tracker button or player's break button yet (DEBT T20), so the passes send the
  `stepAway` the button would.
- **Not done here:** the tracker control, the player's button, the hint on a lost link, "auto after N seconds" (T20 (1), what is left of it), and any buff or control spell (AC3).

## Monster spellcasting (M6), stage 1

Issue #1519 (DEBT M6, stage 1; the owner chose M6 on 23 Nov and put Cliff Keep first on 8 Dec). Cliff Keep's Warden is the SRD Archmage, whose
Spellcasting, Misty Step and Protective Magic were text the DM ran. Stage 1 is the DM's `cast` for a pack monster, by the SRD ("Spellcasting" in the
Monsters chapter: the block lists the spells and gives the ability, the DC "if any spells require a saving throw" and the attack bonus "if any spells
require an attack roll"; a spell is cast at its lowest level "unless noted otherwise and can't be cast at a higher level"; "a monster that requires
Material components has them"). The AI choosing to cast (stage 3) and the DM screen's controls (stage 2) are not part of it.

### What was decided

- **The shape a hero's feature already has.** A monster trait carries `cast: { ability, dc?, attack?, groups }` (`content/schema.js`). Each group is one
  line of the stat block's list: `{ spells, atWill: true }` or `{ spells, day: n }`, with `level` (the "level 7 version") and `self` ("self only"). A
  group is what a feature with `freeCast` is for a hero (Magic Initiate, Fey Touched, the 2014 Tiefling's Hellish Rebuke), and `makeEntity`
  (`engine/sheets.js`, `blockCasts`) makes one such feature on the creature for each group: `freeCast: { spells, atWill?, level?, self? }`, and for a
  group a day `uses: { max: n, recharge: 'long' }`. So nothing new casts: the `via` path of `castSpell` (`engine/casting.js`) casts the action spells,
  `freeReaction` (`engine/rolls.js`) the Reaction spells, `reactionsOf` (`reactions.js`) offers those as standing instructions, and a Long Rest gives
  the uses back as it does a hero's (`rests.js`). No new field is on a creature: `feats`, `uses` and `castAbil` are fields a hero has, classified in
  `view-fields.js`; a foe's record (`view-seen.js`, `seenRecord`) names its fields one by one and sends none of them.
- **"2/Day Each" is one group for each spell**, each with its own uses; a group of several spells shares one pool (Protective Magic: three a day,
  Counterspell or Shield). The features take the trait's id (a trait of one group: `misty-step`, `protective-magic`) or `<trait id>-<n>`
  (`spellcasting-1` ...), which the linter keeps apart from each other and from the other traits' ids.
- **The DM names only the spell.** A cast with no `via` by a creature made from a pack monster (not a character) that does not know the spell the
  ordinary way is cast through the feature that lists it: the at-will one first, then the first with a use left, else the first (whose refusal says
  no use is left). `via` may still name one. A spell the block does not list is refused ("doesn't know that spell"), so is a slot ("casts a spell at
  level 7, without a slot"; "at its own level, without a slot"), and so is a cast with no use left; a refused cast changes nothing.
- **The DC and the attack bonus are the stat block's, by arithmetic.** The creature's `castAbil` is the trait's ability, so `spellStats`
  (`engine/shared.js`) gives 8 + Proficiency Bonus + the modifier and Proficiency Bonus + the modifier, everywhere a spell of the creature asks (its
  cast, a zone's later turns, Counterspell's save). The linter holds `dc` and `attack`, as printed, equal to those (the Archmage: Intelligence 20,
  PB +4, DC 17). This was chosen over a field of the creature's own because `spellStats` is the one place every path reads, and it is not in the
  issue's files; of the 49 SRD monsters with Spellcasting, only the Adult Bronze Dragon prints a DC that differs (17 against 18: DEBT M12). Every
  trait that casts names the same ability (a creature has one `castAbil`), as the SRD's "using the same spellcasting ability as Spellcasting" does.
- **Components.** The SRD Archmage needs Material components and has them (its block does not say "requiring no Material components", which the
  dragons' do; the old text said otherwise and is corrected). The engine asks no creature for its components, so nothing is spent or checked; the
  spell's own components still count where they matter (a Verbal one gives a hiding caster away, Counterspell sees it cast). `freeCast.components:
  'none'` stays for Wild Companion; a group has no key for "no Material components" yet, since the one monster entered does not need it.
- **What the engine cannot do stays the DM's.** Mage Armor ("included in AC") cast on a monster is a `manual` event and changes nothing (rolls.js: a
  creature with no worked-out base AC). A spell longer than a turn is refused in a fight (DEBT M13). The Reaction spells start at `never`: the DM
  sets the Warden's instruction for Shield and Counterspell (`reactions`), as for any creature, until stage 3 lets the AI choose. (Since stage 3, #1534,
  Shield starts at `miss`; Counterspell was still `never` until #1594 made it "spells of level 1 or higher": "Build notes: M6 stage 3" and "Build notes: Counterspell by level".)

### Build notes (#1519)

- Data: the Archmage's three traits (`content/srd52/monsters-a-c.js`), every number compared with SRD 5.2.1 (Monsters, "Archmage"); the trait text is
  ours. Its tier stays `assist` (Mind Blank's condition immunity is still text).
- `content/schema.js`: `monsterCastProblems` (shape, the DC and attack arithmetic, the uses), the pack check (each spell is the SRD's or the pack's;
  `level` is no lower than a spell's own and not for a cantrip; a spell with a save needs `dc`, one with a spell attack roll needs `attack`), the
  homebrew shape, type, length and range tables (`cast.dc` 5 to 30, `cast.attack` −5 to 20, `groups.day` 1 to 6, `groups.level` 1 to 9, 12 groups of
  12 spells). `content/reader.js` reads a `cast` back (`traitCast`).
- `engine/sheets.js` (`blockCasts`, `makeEntity`), `engine/casting.js` (`blockVia`), `migrate.js` (a creature saved before gets the features and
  `castAbil`, every use unspent; no state version, as the version-10 backfill of actions: it runs on every load and finds nothing the second time).
- Tests: `packages/rules/test/monster-spellcasting.test.js` (the features; at will; per day, the refusal, the party's rest against one that names it;
  refusals; Lightning Bolt at level 7, 12d6, DC 17; Misty Step as a Bonus Action beside Cone of Cold; Shield and Counterspell from one pool with
  DC 17; the migration; the linter; the reader). `packages/server/test/twin-monster-spells.test.js`: a seen Warden with all its uses against none (it
  fails when `seenRecord` is given `uses`), and a Warden the party does not know of that casts at will, a use a day, and Mind Blank.
- Not done: the other 48 SRD monsters with Spellcasting (a content job; the shape fits most: the dragons' "level N version" is `level`, the hag's
  "self only" is `self`; it does not fit a restriction such as Shapechange "beast or humanoid only" or Disguise Self "24-hour duration", which stay
  text, nor the dragons' Multiattack swap of an attack for a use of Spellcasting, M1), the DM screen (stage 2) and the AI (stage 3).

## Build notes: M6 stage 3 (#1534)

The AI chooses to cast from a pack monster's stat block (DEBT M6, stage 3; T273 (4)). Built to Decisions 3 to 5 as they stand, with a line's uses in place of
slots; what was settled in building follows. None of it changes a decision for a built character, whose play is as before.

- **Who.** A creature made from a pack monster (not a character), as the engine's `blockVia` (`engine/casting.js`) reads one, with a line of its stat block
  (`blockLines` in `ai.js`: a feature with `freeCast.spells`, at will or with a use left; not one cast only on itself, `self`). `withActions` asks `casterStep`
  after its areas that catch two or more (a breath on two or more is taken first, as before) and before its Multiattack; `casterStep` returns null when no
  spell wins, and `withActions` plays on exactly as it did. A monster with no such line is never asked: every recorded fight replays byte for byte
  (`ai-casting-replay.test.js`, `companions-brain-replay.test.js`: the valley's monsters have none), and a Warden whose uses are all spent chooses what a
  Warden with no Spellcasting chooses (`ai-monster-casting.test.js`).
- **Candidates.** Each spell of each line, through Decision 3's filter (`castShape`) unchanged, cast through the line (`via`, never a slot) at the line's
  level (`freeCast.level`, else the spell's own), which stands in for the slot in the score (`scaleSteps`, `targetCount`) and in the order of step 3.
  The filter now lets a `remains` step through (what a kill leaves: Cone of Cold's frozen statue), which changes no score: Cone of Cold joins the list,
  30 damage spells and 4 healing spells on the pack (`ai-casting.test.js`); no pregenerated hero knows it.
- **Uses are the cost.** A line at will is free, as a cantrip is (the Lich's Fireball, the Night Hag's Magic Missile). A line so many a day is paid, as a
  slot is: amendment 1's rule decides (at least twice the best free option, and a hard fight or two foes caught), and of those that qualify the lowest
  level within a quarter of the best. A line that also casts a healing spell keeps its last use for step 1, as the slot kept back. One slot a turn
  (`flags.slot`) is not a line's: no slot is spent.
- **What the actions are worth** (`actionsScore`), the "best free option" a spell is weighed against for a monster: its Multiattack (for each list, the sum
  of each entry's best part times its count) or its best single attack aimed at a creature, each part at `worth` of its own steps with the flat
  factors of Decision 4 (no Armor Class, no save bonus), a ranged part at Disadvantage with an enemy beside it; a part counts where it reaches a foe now,
  or for a melee part where a step would put it beside one. For the Archmage that is four Arcane Bursts, 4 x 0.65 x 27 = 70.2: Cone of Cold at level 9
  (12d8, 40.5 a creature) is cast at four foes and not three; Lightning Bolt at level 7 (12d6, 31.5) at five and not four. The Mage's Fireball (level 4,
  two a day) and the Lich's at-will Fireball (level 5) are cast at foes bunched together. That is the rule as written; the owner may find it too thrifty
  for a monster (question below).
- **A cantrip out of reach** moves the caster to cast it, as for a hero, when that beats its actions; a monster never ends its turn for want of a place to
  cast from (it plays on from its actions).
- **Reactions.** A Reaction spell a pack monster holds only through a line of its stat block (the Archmage's Protective Magic) starts at `miss` when it
  adds to Armor Class (Shield: a use is spent only on a hit it turns into a miss, and on a Magic Missile aimed at it, which Shield blocks), as Parry
  does; its Counterspell stayed `never`, the DM's to set (`reactions.js`, `reactionsOf`), because `always` would spend the pool of three that
  Counterspell shares with Shield on the first cantrip cast within 60 feet and no instruction said "a spell of level 1 or more" (T295 (2)). #1594 added that
  instruction, and Counterspell now starts there ("Build notes: Counterspell by level" below). A hero's defaults are unchanged.
- **Misty Step is not cast** (T295 (1)): a monster with a melee part in its Multiattack walks to melee before it (`closeIn`), so a Bonus Action teleport
  out of reach would be walked back at once; AC1's order of a turn does not allow it cleanly. Built in #1545 ("Build notes: keeping distance" below).
- **What stays the DM's** is what stays the DM's for a hero (Decision 8, "What stays the DM's"): the Archmage's Fly, Invisibility, Mind Blank, Mage Armor,
  Detect Thoughts and the rest of its at-will list are never cast by the AI, so a monster whose best move is one of them plays as before.
- **Hidden information.** The monster reads what a foe reads (`there`, #1468): its choice is made without the creatures the party does not know of. A
  Warden the party does not know of that casts at creatures out of the party's sight sends players nothing (`twin-monster-cast.test.js`: against a
  goblin the party does not know of in its place in the order, whose turns the DM ends; and a dead Warden against none).
- **Tests.** `ai-monster-casting.test.js` (both grids: Cone of Cold at four, a use kept at two and with Lightning Bolt at four, Lightning Bolt at five,
  the Lich's at-will Fireball and no Fireball at one, the spent Warden as one with no Spellcasting, a fight played on every side with nothing refused,
  Shield on a hit it turns and not on one it cannot); `ai-casting.test.js` (the list, 30 and 4); `twin-monster-cast.test.js`.
- **The lead's rulings (V084).** (1) A use a day is spent by AC1's slot rule, twice the best free option (an Archmage casts Cone of Cold at four foes, not
  at three); it is not weighed at less than a slot. (2) Counterspell held through a stat block's line stays `never` by default; the DM sets it. (Changed by #1594: it starts at "spells of level 1 or higher".)
- **`dragons.test.js`** spends the adult red dragon's Spellcasting uses before its turn: with the party bunched together it now casts its Fireball, and
  the test checks its three Rends.

## Build notes: keeping distance (#1545)

A monster the AI plays from its actions keeps its distance with a Bonus Action teleport (DEBT T295 (1), left by #1534: "Misty Step is not cast" above). In `withActions`
(`ai.js`); no state change, no engine file.

- **The rule.** A monster that stands within a foe's reach, with a Bonus Action teleport it may cast (a line of its stat block, at will or with a use left, whose spell
  is a Bonus Action `teleport` that carries no one else: Misty Step, `teleportsOf`), and every part of its attack can be made at range for no less than at melee,
  casts the teleport first, then attacks at range. It plays on from where it landed: nothing walks it back in.
- **Within a foe's reach.** A foe able to act with a melee attack (`opportunityAttacks`) whose reach, the longest of its melee attacks (5 feet if none says more),
  takes in the monster and which it can see. A foe with no melee attack has no reach. Only the foes the monster is aware of count (`foes`): a hero it has not found, beside it, does not put it "in reach".
- **Every part at range.** The monster's Multiattack, each entry of each of its lists (the Archmage's four Arcane Bursts: melee or ranged, so each entry has both),
  or, with no Multiattack, its weapon attacks as one entry: each has a ranged attack among its alternatives, worth no less than its best melee one (`worth`, the flat
  factors of Decision 4, a ranged part at no Disadvantage since nothing will be beside it). A part with only a melee form (the dragons' Rends) fails the test, and
  such a monster plays as before.
- **Where.** The first of the places within the teleport's range that `teleportSpot` (the engine's own test, read over what the party knows of) would allow, that is
  out of every able foe's reach, and from which a ranged part reaches a foe it can see (range, nothing solid between, `partRefusal`); of those the one farthest outside
  the foes' reach (the smallest margin over all of them as large as possible), then the first the grid lists. No such place, and it plays as before. Nothing is
  random. A place is named only if the engine would accept the cast on the real state too (a creature the party does not know of standing there would refuse it, and the
  Warden would lose its turn), so the cast is never refused; the place then depends on that creature, which players see in where the Warden lands (T305).
- **Not in reach, or no teleport.** A monster not in reach of a foe does not teleport; one with no use of its teleport left (or no teleport line at all) plays
  as before. One that has moved or Dashed this turn (it walked in because nothing reached) does not teleport after it, so it is never sent out and in again.
- **After the teleport** (`stays`): a monster of the same kind whose Bonus Action is spent does not walk in to melee (`closeIn`) in the same turn, which would
  walk it straight back; its ranged parts are picked as the strike picks them (melee if one reaches, else ranged). The Bonus Action stands in for "it teleported": a
  monster with such a line, ranged parts throughout and its Bonus Action spent on something else also shoots from where it stands.
- **Order.** After an area that catches two or more and after `casterStep` (a spell that beats its actions is still cast), before the Multiattack. A teleport
  provokes no Opportunity Attack (SRD, Teleportation); the monster never walks away in its place (`disengaging` is not asked).
- **Left** (DEBT T305). A hero's Misty Step (a spell on the character's list; `castStep` serves a hero) and a monster with flat attack records (`withAttacks`) do not
  keep their distance; the teleport is weighed only against the monster's own attacks, and Dimension Door and the like are not chosen; where it lands is the farthest place
  out of reach, not the best for the next round.
- **Tests.** `packages/server/test/twin-keep-distance.test.js`: a creature the DM hid somewhere irrelevant changes nothing players are sent; one on the place the Warden would land
  on makes it land elsewhere, which players are sent (`todo`, "leak: #1546 (T305 (1))"). `ai-keep-distance.test.js` (both grids): the Warden beside a fighter casts Misty Step first, ends out of reach and makes four ranged Arcane Bursts, with no
  move and no Opportunity Attack; the last use; no use left, a melee-only part and a foe not in reach each play as with no Misty Step; the same choice on a copy; a fight
  played on every side with nothing refused. `ai-monster-casting.test.js`, `ai-casting*.test.js`, the replays and `dragons.test.js` pass unchanged.

## Build notes: Counterspell by level (#1594)

DEBT T295 (2), left by #1534: the Archmage's Protective Magic shares a pool of three between Counterspell and Shield, and its Counterspell was `never`, so a Warden never countered a spell on its own.

- **A fifth standing instruction, `leveled`** ("Spells of level 1 or higher", `WHEN.leveled` in `reactions.js`). It is taken as `always` is, but only against a spell whose own level is 1 or higher (the
  level of the spell, not of the slot it is cast with); a cantrip passes, and the Reaction and the use are kept. It is offered only for a Reaction spell whose trigger is a cast
  (`reaction.on === 'cast'`: Counterspell), after `never` and before `always`; Shield, Hellish Rebuke and every other reaction keep the options they had. `reactAgainst` (engine/resolve.js) reads it and is
  told the spell being cast by `counterWindow`; with no spell named it is not taken. The choice is not new state: it is a value of `e.reactions` as any other, so an instruction saved before is read as it was
  (`instruction` reads a value the reaction does not offer as the default).
- **The default.** The pack's `cast` groups have no key for a default, and the vocabulary is closed, so the data cannot say it. The default is therefore the monster's: a Reaction spell a pack monster holds only
  through a line of its stat block (`byBlock` in `reactionsOf`, as Shield's `miss` is) starts at `leveled` when it is set off by a cast. That is the Archmage today (the Mage's and the Lich's Protective Magic are still text for the DM, with no `cast` block, T331). A hero's default is unchanged: `never` for the DM's, `ask` for one a player runs.
- **Client.** The reaction sheet builds its select from the reaction's `options` and `WHEN`, so the new words ("Spells of level 1 or higher") come with `WHEN`; `reactionsheet.js` needed no change.
- **Texts.** Counterspell's `text` and the Archmage's Protective Magic text list the options.
- **Tests.** `counterspell-leveled.test.js` (both grids): the Archmage counters Magic Missile and not Fire Bolt by default, `always` counters both, `never` neither; not offered for Shield, Hellish Rebuke, the
  Opportunity Attack; a hero's defaults and an old saved instruction read as before; a creature that knows Counterspell and is set to `leveled`.

## Build notes: shaking an ally awake (#1657)

DEBT T354, left by #1612: `{ type: 'use', actor, shake }` wakes a creature from a part whose ending says `shake: true` (Sleep, Hypnotic Pattern, Eyebite's Asleep, the Pseudodragon's Sting), and the DM's monsters never sent it.

- **The candidate** (`shakeStep` in `ai.js`, asked in `aiStep` after the opening Hide and before the foes are required, so a monster that has found none is still beside its sleeping ally). A sleeper is an ally (same side, not itself) in the fight, up, not melded, that has a live part a shake ends (`shakeParts`); a creature the DM put to sleep by hand has none and is left to the DM. The monster must be able to act with its action still whole (not in the middle of a Multiattack).
- **Reach.** Within 5 feet now: the shake. Farther: it walks to the nearest place within 5 feet of the sleeper (`moveOptions`, the cheapest stop, the first by key on a tie) and shakes on the next step; not when a foe it knows of is in reach of it (the walk would be an Opportunity Attack). Nothing is guessed: the shake, after the walk if there is one, is applied to a copy of the state, and it is sent only if the engine accepts it and the sleeper is no longer Incapacitated after it (a sleeper still held by something else is not woken for nothing).
- **The weight** (flat guesses, as the factors of Decision 4). Waking is worth `SHAKE_TURNS` (2) of the sleeper's turns, a turn being the most its actions do by `worth` (`turnWorth`: its best Multiattack entry or single action, or a flat attack record's damage at `HIT`). Against it, the monster's own attack: one turn of its own if some foe is within its reach plus its walk (`farthest`, `moveLeft`), `KILL_TURNS` (3) if it would finish one (a foe's Hit Points no more than that turn's expected damage; a party creature played by the brain reads no monster's Hit Points and weighs no kill). It shakes if its weight is more. So a lone sleeper with no foe in reach is always woken, an ally as strong as itself is woken before a plain attack, and an attack that drops a foe is made instead; a sleeper with no attack is worth nothing.
- **What players are sent.** Only the `use` events the engine already makes: `view-events.js` drops the `std` of a creature the party does not know of and sends the `effectEnd` of the spell with no targets, so nothing changes there. A shaker the party knows of plans as the same table without a sleeper it does not know of would (`there`, #1468), so it does not shake one; one the party does not know of plans on the whole state.
- **Spells in the sleeper's worth** (#1661, DEBT T374 (1)). `shakeStep` weighs a sleeper by the larger of `turnWorth` (its attacks) and `spellWorth`: the most one of its damage spells does to one target by the casting brain's own value (`castShape`, then `worth` of the steps as `scaleSteps` has them at the slot, as `castStep`'s `perTarget`). A built caster's spell is read at the best slot it still has for it (a cantrip at none); a stat block's Spellcasting line at its own level while it is at will or has a use left. Healing and spells the casting brain does not cast count nothing; a sleeper with neither attack nor spell still weighs 0.
- **A companion shakes** (#1661, DEBT T374 (2)). `companionPlan` asks `shakeStep` in `protect` (a Find Steed's master Incapacitated) and in `free`, before the foes are required, with the master and the foes its attack would go for (in `protect`: those beside its master; in `free`: all it knows of, none for `noAttack`). It shakes its master, or an ally on its master's side, only when none of those is within its reach plus its walk: its own attack keeps priority and there is no weighing. The master is shaken whatever her turn is worth; another ally only if worth something. The same dry run through `apply` and the same `there` rule as the monster's; the walk stays within the leash and is not made by a steed carrying a rider. `guard` and `hold` do not ask (the engine would refuse the `use`).
- **Left** (DEBT T374, T375). Haste's extra action, Bonus Actions and Legendary Actions do not weigh or shake; the weights are flat; a companion in `guard` or `hold`; spells that are not damage.
- **Tests.** `ai-shake.test.js` (both grids): a goblin beside a sleeping goblin with no foe in reach shakes it; one three cells away walks, then shakes; one that can drop a foe at 1 Hit Point attacks instead, and the same foe, healthy, is left; a sleeper the DM laid by hand, one with no attack, an Incapacitated shaker; a hidden pair. `ai-casting-replay.test.js` passes with its goldens unchanged. #1661 adds, in the same file: a sleeping Mage with no Arcane Burst is shaken, with every use spent it is not; a pet shakes its sleeping master, walks up to her, attacks instead with a foe in reach, shakes with one out of reach or with `noAttack`, and does not shake a master the party does not know of.

## Build notes: buffs and conditions (AC3, #2131)

- **Target limits.** `target.creature.types`, its linter, the engine's rule for an invalid target and most of the entries were on main. Every spell of the pack aimed at a creature was read against the SRD text for a type its target must be; Awaken (Beast or Plant), Planar
  Binding (Celestial, Elemental, Fey or Fiend) and Animal Messenger (Beast) were the ones missing. The list is pinned in `target-types.test.js`, with the spells that name a type and set no limit. The limits on a corpse (Raise Dead, Resurrection, Reincarnate) stay text.
- **What it casts** is worked out from the data by `lastingShape` (`ai.js`), as damage and healing are by `castShape`: Bless and Shield of Faith; Bane, Blindness/Deafness (Blinded), Color Spray, Command (Halt), Fear, Flesh to Stone, Hideous Laughter, Hold Monster, Hold Person,
  Hypnotic Pattern, Irresistible Dance and Sleep. They are weighed in step 3 of the turn (Decision 5) with the damage spells, the cantrips and the attacks.
- **A slot spell of this kind needs no hard fight**, only one that is not nearly over. Healing (steps 1 and 2) and the last slot kept back come first, as before.
- **Which monsters it changes.** Hold Person by the Cultist Fanatic and Sleep by the Couatl and the Oni, against heroes whose turn is worth about twice theirs or more (in a trial, the Fanatic and the Couatl from about level 5, the Oni from about level 11). The Spirit Naga, the
  Incubus and the dragons that have Hold Monster, Fear or Command may cast them by the same rule; in the same trial their attacks were always worth more. The pregenerated heroes of the recorded fights choose as they did: every recording is unchanged.
- **Left.** `pay` holds a monster's use to twice its attack, by the ruling of V084 for damage: a Fanatic against low-level heroes attacks. Lower it for a stat block's uses if the DM wants them spent.
- **Tests.** `ai-lasting.test.js` (both grids); `twin-worlds.test.js` ("lasting spells"): a creature on ground nobody has explored, a foe or an ally of the caster, alive or dead, changes no choice.
